import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { URL, fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { openLedger } from '../helper/ledger.mts';

const helper = fileURLToPath(new URL('../helper/main.mts', import.meta.url));

function assistant(id: string, sessionId: string, output: number, agentId?: string) {
  return JSON.stringify({
    type: 'assistant', sessionId, requestId: `provider-${id}`, uuid: `row-${id}`, isSidechain: Boolean(agentId), agentId,
    effort: 'high', version: '2.1.348', entrypoint: 'sdk-cli', cwd: 'fixture-project', timestamp: '2026-12-18T12:00:00Z',
    message: { id, model: 'claude-sonnet-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: 'synthetic-' + id }], usage: {
      input_tokens: 20, cache_read_input_tokens: 0, cache_creation_input_tokens: 5, output_tokens: output,
    } },
  }) + '\n';
}

// A Claude Code profile with two logs, and a data folder of its own. Nothing of the real history is touched.
function workspace(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'cc-insights-archive-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const data = join(root, 'data'), projects = join(root, 'claude', 'projects');
  const main = join(projects, 'fixture-project', 'main.jsonl');
  const agent = join(projects, 'fixture-project', 'main', 'subagents', 'agent-one.jsonl');
  mkdirSync(join(projects, 'fixture-project', 'main', 'subagents'), { recursive: true });
  writeFileSync(main, assistant('one', 'main', 100) + assistant('two', 'main', 50));
  writeFileSync(agent, assistant('three', 'main', 25, 'one'));
  const environment = (folder: string) => ({ ...process.env, CC_INSIGHTS_DATA_DIR: folder,
    CLAUDE_CONFIG_DIR: join(root, 'claude'), CC_INSIGHTS_ROOTS: '', CC_INSIGHTS_ARCHIVE: '' });
  const run = (args: string[], folder = data) => {
    const result = spawnSync(process.execPath, [helper, ...args], { env: environment(folder), encoding: 'utf8' });
    if (result.error) throw result.error;
    return result;
  };
  // The replies are checked field by field below, so they stay untyped here.
  function json(args: string[], folder = data): any {
    const result = run(args, folder);
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  }
  const copies = () => {
    const db = openLedger(join(data, 'insights.sqlite'));
    try {
      return db.prepare('SELECT path, generation, stored FROM archive_files ORDER BY path, generation').all()
        .map(row => ({ path: String(row.path), generation: Number(row.generation),
          text: zlib.zstdDecompressSync(readFileSync(join(data, 'archive', String(row.stored)))).toString() }));
    } finally { db.close(); }
  };
  return { root, data, projects, main, agent, run, json, copies };
}

test('a pass indexes the logs and stores a copy of each, and the next pass has nothing to do', t => {
  const work = workspace(t);
  const first = work.json(['collect']);
  assert.equal(first.ran, true);
  assert.deepEqual([first.archive.new, first.archive.unchanged, first.archive.failed], [2, 0, 0]);
  assert.equal(work.json(['report']).totals.requests, 3);
  const copies = work.copies();
  assert.deepEqual(copies.map(copy => copy.path).sort(), [work.main, work.agent].sort());
  for (const copy of copies) assert.equal(copy.text, readFileSync(String(copy.path), 'utf8'));
  const second = work.json(['collect']);
  assert.deepEqual([second.archive.new, second.archive.grown, second.archive.unchanged], [0, 0, 2]);
  const status = work.json(['archive']);
  assert.deepEqual([status.enabled, status.logs, status.copies, status.originalsGone], [true, 2, 2, 0]);
  assert.equal(status.lastRun.archive.unchanged, 2);
});

test('a log that grew replaces its copy, and a log that was rewritten keeps the old copy beside the new', t => {
  const work = workspace(t);
  work.json(['collect']);
  const before = readFileSync(work.main, 'utf8');
  appendFileSync(work.main, assistant('four', 'main', 10));
  const grown = work.json(['collect']);
  assert.deepEqual([grown.archive.grown, grown.archive.rewritten, grown.archive.unchanged], [1, 0, 1]);
  assert.deepEqual(work.copies().filter(copy => copy.path === work.main).map(copy => [copy.generation, copy.text]),
    [[1, before + assistant('four', 'main', 10)]]);

  writeFileSync(work.main, assistant('five', 'main', 7));
  const rewritten = work.json(['collect']);
  assert.deepEqual([rewritten.archive.grown, rewritten.archive.rewritten], [0, 1]);
  assert.deepEqual(work.copies().filter(copy => copy.path === work.main).map(copy => [copy.generation, copy.text]),
    [[1, before + assistant('four', 'main', 10)], [2, assistant('five', 'main', 7)]]);
});

test('a second collector leaves at once while the first holds the lease', t => {
  const work = workspace(t);
  work.json(['archive']);
  const db = openLedger(join(work.data, 'insights.sqlite'));
  try {
    db.prepare('INSERT INTO collector_lock (id, owner, expires) VALUES (1, ?, ?)').run('another', Date.now() + 60_000);
    const started = Date.now();
    assert.deepEqual(work.json(['collect']), { ran: false, reason: 'Another collector is running.' });
    assert.ok(Date.now() - started < 5_000);
    assert.equal(existsSync(join(work.data, 'archive')), false);
    // A collector that died leaves a lease that runs out.
    db.prepare('UPDATE collector_lock SET expires = ?').run(Date.now() - 1);
    assert.equal(work.json(['collect']).archive.new, 2);
  } finally { db.close(); }
});

test('the ledger rebuilds from the archive alone, after the logs are gone', t => {
  const work = workspace(t);
  appendFileSync(work.main, assistant('four', 'main', 10));
  work.json(['collect']);
  writeFileSync(work.main, assistant('five', 'main', 7));
  work.json(['collect']);
  const original = work.json(['report']).totals;
  rmSync(work.projects, { recursive: true });
  assert.equal(work.json(['archive']).originalsGone, 2);

  const rebuilt = join(work.root, 'rebuilt');
  mkdirSync(rebuilt);
  const result = work.json(['rebuild', join(rebuilt, 'insights.sqlite')]);
  assert.deepEqual([result.logs, result.copies, result.requests], [2, 3, original.requests]);
  assert.deepEqual(work.json(['report'], rebuilt).totals, original);
  assert.deepEqual(readdirSync(rebuilt).filter(name => name.startsWith('rebuild-')), []);
  // The rebuilt ledger knows the logs by the paths they had.
  const db = openLedger(join(rebuilt, 'insights.sqlite'));
  try {
    assert.deepEqual(db.prepare('SELECT path FROM ingestion_cursors ORDER BY path').all().map(row => row.path), [work.main, work.agent].sort());
  } finally { db.close(); }
  assert.notEqual(work.run(['rebuild', join(rebuilt, 'insights.sqlite')]).status, 0);
});

test('with the archive turned off a pass still indexes and stores nothing, and a hook pass prints nothing', t => {
  const work = workspace(t);
  assert.deepEqual(work.json(['archive', 'off']), { archive: false });
  const off = work.json(['collect']);
  assert.equal(off.archive, null);
  assert.equal(work.json(['report']).totals.requests, 3);
  assert.equal(existsSync(join(work.data, 'archive')), false);
  assert.deepEqual(work.json(['archive', 'on']), { archive: true });
  const quiet = work.run(['collect', '--quiet']);
  assert.deepEqual([quiet.status, quiet.stdout, quiet.stderr], [0, '', '']);
  assert.equal(work.json(['archive']).copies, 2);
});
