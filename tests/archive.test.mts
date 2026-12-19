import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { URL, fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { archivedLogs, archiveStatus } from '../helper/archive.mts';
import { openLedger } from '../helper/ledger.mts';

const command = fileURLToPath(new URL('../helper/cli.mts', import.meta.url));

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
    CLAUDE_CONFIG_DIR: join(root, 'claude'), CC_INSIGHTS_ROOTS: '', CC_INSIGHTS_ARCHIVE: '', CC_INSIGHTS_ARCHIVE_IMAGES: '' });
  const run = (args: string[], folder = data) => {
    const result = spawnSync(process.execPath, [command, ...args], { env: environment(folder), encoding: 'utf8' });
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
  const archive = (): any => {
    const db = openLedger(join(data, 'insights.sqlite'));
    try { return archiveStatus(db, data); } finally { db.close(); }
  };
  const totals = (folder = data) => json(['sql', `SELECT count(*) AS requests, count(DISTINCT conversation) AS conversations,
    sum(scope = 'subagent') AS of_subagents, sum(context_tokens) AS context, sum(output_tokens) AS output FROM requests`, '--no-scan'], folder).rows[0];
  return { root, data, projects, main, agent, run, json, copies, archive, totals };
}

test('a pass indexes the logs and stores a copy of each, and the next pass has nothing to do', t => {
  const work = workspace(t);
  const first = work.json(['scan']);
  assert.equal(first.ran, true);
  assert.deepEqual([first.archive.new, first.archive.unchanged, first.archive.failed], [2, 0, 0]);
  assert.equal(work.totals().requests, 3);
  const copies = work.copies();
  assert.deepEqual(copies.map(copy => copy.path).sort(), [work.main, work.agent].sort());
  for (const copy of copies) assert.equal(copy.text, readFileSync(String(copy.path), 'utf8'));
  const second = work.json(['scan']);
  assert.deepEqual([second.archive.new, second.archive.grown, second.archive.unchanged], [0, 0, 2]);
  const status = work.archive();
  assert.deepEqual([status.enabled, status.logs, status.copies, status.originalsGone], [true, 2, 2, 0]);
  assert.equal(status.lastRun.archive.unchanged, 2);
});

test('a log that grew replaces its copy, and a log that was rewritten keeps the old copy beside the new', t => {
  const work = workspace(t);
  work.json(['scan']);
  const before = readFileSync(work.main, 'utf8');
  appendFileSync(work.main, assistant('four', 'main', 10));
  const grown = work.json(['scan']);
  assert.deepEqual([grown.archive.grown, grown.archive.rewritten, grown.archive.unchanged], [1, 0, 1]);
  assert.deepEqual(work.copies().filter(copy => copy.path === work.main).map(copy => [copy.generation, copy.text]),
    [[1, before + assistant('four', 'main', 10)]]);

  writeFileSync(work.main, assistant('five', 'main', 7));
  const rewritten = work.json(['scan']);
  assert.deepEqual([rewritten.archive.grown, rewritten.archive.rewritten], [0, 1]);
  assert.deepEqual(work.copies().filter(copy => copy.path === work.main).map(copy => [copy.generation, copy.text]),
    [[1, before + assistant('four', 'main', 10)], [2, assistant('five', 'main', 7)]]);
});

test('a second collector leaves at once while the first holds the lease', t => {
  const work = workspace(t);
  const db = openLedger(join(work.data, 'insights.sqlite'));
  try {
    db.prepare('INSERT INTO collector_lock (id, owner, expires) VALUES (1, ?, ?)').run('another', Date.now() + 60_000);
    const started = Date.now();
    assert.deepEqual(work.json(['scan']), { ran: false, reason: 'Another collector is running.' });
    assert.ok(Date.now() - started < 5_000);
    assert.equal(existsSync(join(work.data, 'archive')), false);
    // A collector that died leaves a lease that runs out.
    db.prepare('UPDATE collector_lock SET expires = ?').run(Date.now() - 1);
    assert.equal(work.json(['scan']).archive.new, 2);
  } finally { db.close(); }
});

test('the ledger rebuilds from the archive alone, after the logs are gone', t => {
  const work = workspace(t);
  appendFileSync(work.main, assistant('four', 'main', 10));
  work.json(['scan']);
  writeFileSync(work.main, assistant('five', 'main', 7));
  work.json(['scan']);
  const original = work.totals();
  rmSync(work.projects, { recursive: true });
  assert.equal(work.archive().originalsGone, 2);

  const rebuilt = join(work.root, 'rebuilt');
  mkdirSync(rebuilt);
  const result = work.json(['rebuild', join(rebuilt, 'insights.sqlite')]);
  assert.deepEqual([result.logs, result.copies, result.requests, result.unreadable], [2, 3, original.requests, []]);
  assert.deepEqual(work.totals(rebuilt), original);
  assert.deepEqual(readdirSync(rebuilt).filter(name => name.startsWith('rebuild-')), []);
  // The rebuilt ledger knows the logs by the paths they had.
  const db = openLedger(join(rebuilt, 'insights.sqlite'));
  try {
    assert.deepEqual(db.prepare('SELECT path FROM ingestion_cursors ORDER BY path').all().map(row => row.path), [work.main, work.agent].sort());
  } finally { db.close(); }
  const again = work.run(['rebuild', join(rebuilt, 'insights.sqlite')]);
  assert.equal(again.status, 1);
  assert.match(again.stderr, /insights\.sqlite exists\. Name a new file/);
  assert.match(work.run(['rebuild', join(work.root, 'empty.sqlite')], rebuilt).stderr, /There is no archive at/);

  // A damaged copy is named and left out, and the others are read.
  const damaged = archivedLogs(join(work.data, 'archive')).find(copy => copy.path === work.agent)!.stored;
  writeFileSync(damaged, 'not a copy');
  const partial = work.json(['rebuild', join(work.root, 'partial.sqlite')]);
  assert.deepEqual([partial.logs, partial.copies, partial.unreadable], [1, 2, [damaged]]);
  assert.ok(partial.requests > 0 && partial.requests < original.requests);
});

test('a backup is one complete file, taken while the database is in use, and never replaces a file', t => {
  const work = workspace(t);
  assert.match(work.run(['backup', join(work.root, 'early.sqlite')]).stderr, /There is no database at/);
  work.json(['scan']);
  const inUse = openLedger(join(work.data, 'insights.sqlite'));
  const copies = join(work.root, 'copies');
  mkdirSync(copies);
  try {
    const target = join(copies, 'insights.sqlite');
    assert.deepEqual(work.json(['backup', target]), { path: target });
    assert.deepEqual(readdirSync(copies), ['insights.sqlite']);
    assert.deepEqual(work.totals(copies), work.totals());
    const again = work.run(['backup', target]);
    assert.equal(again.status, 1);
    assert.match(again.stderr, /insights\.sqlite exists\. Name a new file/);
  } finally { inUse.close(); }
  assert.match(work.run(['backup']).stderr, /backup takes one new file/);
});

test('with the archive turned off a pass still indexes and stores nothing, and a hook pass prints nothing', t => {
  const work = workspace(t);
  assert.deepEqual(work.json(['archive', 'off']), { archive: false, images: 'leave-out' });
  const off = work.json(['scan']);
  assert.equal(off.archive, null);
  assert.equal(work.totals().requests, 3);
  assert.equal(existsSync(join(work.data, 'archive')), false);
  assert.deepEqual(work.json(['archive', 'on']), { archive: true, images: 'leave-out' });
  const quiet = work.run(['scan', '--quiet']);
  assert.deepEqual([quiet.status, quiet.stdout, quiet.stderr], [0, '', '']);
  assert.equal(work.archive().copies, 2);
});

// What Claude Code writes when an image is pasted and when a tool reads one, with the things that must stay:
// a thinking signature, a short value, and a long value that only looks like a key inside a text.
// Like a real image, the bytes do not compress.
const noise = (seed: string, blocks: number) =>
  Buffer.concat(Array.from({ length: blocks }, (_, index) => createHash('sha256').update(seed + index).digest())).toString('base64');
const picture = noise('picture', 100);
const page = noise('page', 150);
const signature = Buffer.from('a synthetic signature, '.repeat(100)).toString('base64');
const pasted = JSON.stringify({
  type: 'user', sessionId: 'main', uuid: 'row-pasted', timestamp: '2026-12-18T12:00:01Z',
  message: { role: 'user', content: [
    { type: 'text', text: `é quoted "data":"${picture}" stays, it is text` },
    { type: 'image', source: { type: 'base64', media_type: 'image/png', data: picture } },
    { type: 'tool_result', tool_use_id: 'toolu_one', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: page } }] },
    { type: 'image', source: { type: 'base64', media_type: 'image/gif', data: 'R0lGODlhAQABAAAAACw=' } },
  ] },
  toolUseResult: { type: 'image', file: { base64: page, type: 'image/png', originalSize: 5400 } },
}) + '\n';
const thought = JSON.stringify({
  type: 'assistant', sessionId: 'main', requestId: 'provider-thought', uuid: 'row-thought', timestamp: '2026-12-18T12:00:02Z',
  version: '2.1.348', entrypoint: 'sdk-cli', cwd: 'fixture-project', effort: 'high',
  message: { id: 'thought', model: 'claude-sonnet-5-5', stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '', signature }],
    usage: { input_tokens: 20, cache_read_input_tokens: 0, cache_creation_input_tokens: 5, output_tokens: 9 } },
}) + '\n';
const marker = (value: string) => `cc-insights:left-out:base64:${value.length}:sha256:${createHash('sha256').update(value).digest('hex')}`;

test('a copy leaves out embedded files, each replaced by its length and hash, and nothing else changes', t => {
  const work = workspace(t);
  appendFileSync(work.main, pasted + thought);
  const first = work.json(['scan']);
  assert.deepEqual([first.archive.new, first.archive.failed], [2, 0]);
  const expected = JSON.parse(pasted);
  expected.message.content[1].source.data = marker(picture);
  expected.message.content[2].content[0].source.data = marker(page);
  expected.toolUseResult.file.base64 = marker(page);
  const copy = () => work.copies().filter(copy => copy.path === work.main).at(-1)!.text;
  const original = readFileSync(work.main, 'utf8');
  // Everything outside the three values comes back byte for byte.
  assert.equal(copy(), original.replace(pasted, JSON.stringify(expected) + '\n'));
  const status = work.archive();
  assert.deepEqual([status.images, status.leftOutBytes, status.completeCopies], ['leave-out', picture.length + 2 * page.length, 0]);
  assert.equal(work.totals().requests, 4);

  // The copy is still known as the same log when the log grows, although it no longer holds the same bytes.
  appendFileSync(work.main, assistant('four', 'main', 10) + pasted);
  const grown = work.json(['scan']);
  assert.deepEqual([grown.archive.grown, grown.archive.rewritten, grown.archive.unchanged], [1, 0, 1]);
  assert.equal(copy().split(marker(picture)).length - 1, 2);

  // Asked to keep them, the copies are made again from the logs, complete.
  assert.deepEqual(work.json(['archive', 'images', 'keep']), { archive: true, images: 'keep' });
  const kept = work.json(['scan']);
  assert.deepEqual([kept.archive.recopied, kept.archive.unchanged, kept.archive.converted], [2, 0, 0]);
  assert.equal(copy(), readFileSync(work.main, 'utf8'));
  assert.equal(work.archive().completeCopies, 2);
  assert.equal(work.json(['scan']).archive.unchanged, 2);
});

test('complete copies of logs that are gone are rewritten without their embedded files, and still rebuild the ledger', t => {
  const work = workspace(t);
  appendFileSync(work.main, pasted + thought);
  work.json(['archive', 'images', 'keep']);
  work.json(['scan']);
  writeFileSync(work.main, pasted + assistant('five', 'main', 7));
  work.json(['scan']);
  const totals = work.totals();
  const before = work.archive();
  assert.deepEqual([before.copies, before.completeCopies], [3, 3]);
  rmSync(work.projects, { recursive: true });

  work.json(['archive', 'images', 'leave-out']);
  const pass = work.json(['scan']);
  assert.deepEqual([pass.archive.converted, pass.archive.failed, pass.archive.logs], [3, 0, 0]);
  assert.ok(pass.archive.freedBytes > 0);
  const after = work.archive();
  assert.deepEqual([after.copies, after.completeCopies, after.rawBytes], [3, 0, before.rawBytes]);
  assert.ok(after.storedBytes < before.storedBytes);
  for (const copy of work.copies().filter(copy => copy.path === work.main)) {
    assert.ok(!copy.text.includes(`"data":"${picture}"}`) && copy.text.includes(marker(picture)));
    assert.ok(copy.text.includes(`é quoted \\"data\\":\\"${picture}\\" stays`));
  }
  assert.equal(work.json(['scan']).archive.converted, 0);

  const rebuilt = join(work.root, 'rebuilt');
  mkdirSync(rebuilt);
  work.json(['rebuild', join(rebuilt, 'insights.sqlite')]);
  assert.deepEqual(work.totals(rebuilt), totals);
});
