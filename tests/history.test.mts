import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { appendFileSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { importHistory, requireLocalSource } from '../helper/history-import.mts';
import { openLedger } from '../helper/ledger.mts';
import { withViews } from '../helper/query.mts';

// A ledger and logs in a folder of their own. `ask` goes through the views, as every question does.
function workspace(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'cc-insights-history-')), ledger = join(root, 'insights.sqlite');
  t.after(() => rmSync(root, { recursive: true, force: true }));
  function using<Result>(run: (db: DatabaseSync) => Result): Result {
    const db = openLedger(ledger);
    try { return run(db); } finally { db.close(); }
  }
  return {
    root, ledger, using,
    path: (name: string) => join(root, name),
    read: (...paths: string[]) => using(db => importHistory(db, paths)),
    readElsewhere: (path: string) => new Promise<ReturnType<typeof importHistory>>((resolve, reject) => {
      execFile(process.execPath, [join(import.meta.dirname, 'import-log.mts'), ledger, path],
        (error, stdout) => (error ? reject(error) : resolve(JSON.parse(stdout))));
    }),
    ask: (sql: string): any[] => using(db => withViews(db).prepare(sql).all().map(row => ({ ...row }))),
    cursor: () => using(db => ({ ...db.prepare('SELECT status, generation, committed_bytes, invalid_rows FROM ingestion_cursors').get()! })),
  };
}

function assistant({
  id, sessionId = 'original', owner, output = 200, stop = 'end_turn', reasoning, effort = 'high', content = [], agentId, context = 25,
}: {
  id: string; sessionId?: string; owner?: string; output?: number; stop?: string | null;
  reasoning?: number; effort?: string | null; content?: object[]; agentId?: string; context?: number;
}): string {
  return JSON.stringify({
    type: 'assistant', sessionId, requestSessionId: owner, requestId: `provider-${id}`, uuid: `row-${id}`,
    isSidechain: Boolean(agentId), agentId, effort, version: '2.1.337', entrypoint: 'sdk-cli', cwd: 'fixture-project',
    timestamp: '2026-12-05T12:00:00Z',
    message: { id, model: 'claude-sonnet-5-5', stop_reason: stop, content, usage: {
      input_tokens: context - 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 5, output_tokens: output,
      output_tokens_details: reasoning === undefined ? undefined : { thinking_tokens: reasoning },
    } },
  }) + '\n';
}

const call = (id: string, name: string, input = {}) => ({ type: 'tool_use', id, name, input });
const back = (sessionId: string, ...results: object[]) =>
  JSON.stringify({ type: 'user', sessionId, message: { content: results.map(result => ({ type: 'tool_result', ...result })) } }) + '\n';

test('a log of another operating system is refused before it is opened', () => {
  for (const path of ['//wsl.localhost/Ubuntu/home/me', '\\\\wsl$\\Ubuntu\\home', '//?/UNC/wsl.localhost/Ubuntu']) {
    assert.throws(() => requireLocalSource(path, 'win32'), /separate/);
  }
  assert.throws(() => requireLocalSource('/mnt/c/Users/me/.claude/projects', 'linux'), /separate/);
  requireLocalSource('C:\\Users\\me\\.claude\\projects', 'win32');
  requireLocalSource('/home/me/.claude/projects', 'linux');
});

test('a ledger of the first version opens with everything it held', t => {
  const work = workspace(t);
  const first = new DatabaseSync(work.ledger);
  try {
    first.exec(readFileSync(join(import.meta.dirname, '..', 'db', 'migrations', '001-ledger.sql'), 'utf8'));
    first.exec(`PRAGMA user_version = 1; INSERT INTO sessions (session_id, entrypoint) VALUES ('old', 'terminal');
      INSERT INTO tool_calls (session_id, tool_use_id, turn_id, agent_id, name, outcome, started_at, ended_at)
      VALUES ('old', 'call', 'turn', NULL, 'Read', 'succeeded', 1, 3)`);
  } finally { first.close(); }
  writeFileSync(work.path('original.jsonl'), assistant({ id: 'one' }));
  assert.equal(work.read(work.path('original.jsonl')).finalizedResponses, 1);
  assert.deepEqual(work.ask('SELECT name, ended_at - started_at AS ms FROM main.tool_calls'), [{ name: 'Read', ms: 2 }]);
  assert.deepEqual(work.ask('SELECT id FROM requests'), [{ id: 'one' }]);
});

test('reading goes on after a partial UTF-8 line, also with two readers, and discards provisional snapshots', async t => {
  const work = workspace(t);
  const path = work.path('original.jsonl');
  const first = assistant({ id: 'one', output: 50, stop: null }) +
    assistant({ id: 'one', reasoning: 0 }) + assistant({ id: 'one', reasoning: 0 }) + '{bad json}\n';
  const tail = Buffer.from(assistant({ id: 'two', effort: null, content: [{ type: 'text', text: 'synthetic-écho' }] }));
  const split = tail.indexOf(Buffer.from('é')) + 1;
  writeFileSync(path, Buffer.concat([Buffer.from(first), tail.subarray(0, split)]));
  const partial = work.read(path);
  assert.deepEqual([partial.committedBytes, partial.pendingTail, partial.invalidRows], [Buffer.byteLength(first), 1, 1]);
  assert.deepEqual(work.ask('SELECT id, output_tokens FROM requests'), [{ id: 'one', output_tokens: 200 }]);
  assert.equal(work.cursor().status, 'partial');
  assert.equal(work.read(path).committedBytes, 0);

  appendFileSync(path, tail.subarray(split));
  const both = await Promise.all([work.readElsewhere(path), work.readElsewhere(path)]);
  assert.equal(both.reduce((sum, run) => sum + run.finalizedResponses, 0), 1);
  assert.equal(both.reduce((sum, run) => sum + run.committedBytes, 0), tail.length);
  assert.equal(work.cursor().committed_bytes, Buffer.byteLength(first) + tail.length);
  // Zero is a measurement, and a figure the log does not give stays unknown.
  assert.deepEqual(work.ask('SELECT id, output_tokens, reasoning_tokens, effort FROM requests ORDER BY id'),
    [{ id: 'one', output_tokens: 200, reasoning_tokens: 0, effort: 'high' }, { id: 'two', output_tokens: 200, reasoning_tokens: null, effort: null }]);
  assert.equal(work.read(path).committedBytes, 0);
});

test('a write that fails takes its whole batch back, and the next reading succeeds', t => {
  const work = workspace(t);
  const path = work.path('fault.jsonl');
  writeFileSync(path, assistant({ id: 'one' }));
  work.using(db => db.exec(`
    CREATE TRIGGER reject_test_batch BEFORE UPDATE OF committed_bytes ON ingestion_cursors
    WHEN NEW.committed_bytes > OLD.committed_bytes BEGIN SELECT RAISE(ABORT, 'fixture cursor failure'); END
  `));
  assert.throws(() => work.read(path), /fixture cursor failure/);
  assert.deepEqual(work.ask('SELECT count(*) AS n FROM main.transcript_responses'), [{ n: 0 }]);
  assert.equal(work.cursor().committed_bytes, 0);
  work.using(db => db.exec('DROP TRIGGER reject_test_batch'));
  assert.equal(work.read(path).finalizedResponses, 1);
});

test('what was read stays when a log is cut short, replaced or deleted', t => {
  const work = workspace(t);
  const path = work.path('rotating.jsonl');
  writeFileSync(path, assistant({ id: 'one' }) + assistant({ id: 'two' }));
  assert.equal(work.read(work.root).finalizedResponses, 2);
  writeFileSync(path, assistant({ id: 'one' }));
  assert.equal(work.read(path).finalizedResponses, 0);
  renameSync(path, work.path('former.backup'));
  writeFileSync(path, assistant({ id: 'three', output: 100 }));
  assert.equal(work.read(path).finalizedResponses, 1);
  assert.equal(work.cursor().generation, 3);
  rmSync(path);
  assert.equal(work.read(work.root).missing, 1);
  assert.equal(work.cursor().status, 'missing');
  assert.deepEqual(work.ask('SELECT count(*) AS n, sum(output_tokens) AS output FROM requests'), [{ n: 3, output: 500 }]);
});

test('a forked conversation counts each response once, under the conversation it came from', t => {
  const work = workspace(t);
  const fork = work.path('fork.jsonl'), original = work.path('original.jsonl'), another = work.path('another.jsonl');
  writeFileSync(fork, assistant({ id: 'original-1', sessionId: 'fork', owner: 'original', output: 45, stop: 'tool_use', content: [call('read-1', 'Read')] }) +
    back('fork', { tool_use_id: 'read-1', is_error: true }) + assistant({ id: 'branch-1', sessionId: 'fork', output: 46, effort: 'low' }));
  assert.equal(work.read(fork).finalizedResponses, 2);
  writeFileSync(original, assistant({ id: 'original-1', output: 45, stop: 'tool_use', content: [call('read-1', 'Read')] }) + back('original', { tool_use_id: 'read-1' }));
  assert.equal(work.read(original).finalizedResponses, 0);
  assert.deepEqual(work.ask('SELECT id, conversation, output_tokens, tool_calls FROM requests ORDER BY output_tokens'), [
    { id: 'original-1', conversation: 'original', output_tokens: 45, tool_calls: 1 },
    { id: 'branch-1', conversation: 'fork', output_tokens: 46, tool_calls: 0 }]);
  assert.deepEqual(work.ask('SELECT name, conversation, outcome FROM tool_calls'), [{ name: 'Read', conversation: 'original', outcome: 'succeeded' }]);

  // Two logs that each claim the same response: it is kept once and marked.
  writeFileSync(another, assistant({ id: 'unknown-1', sessionId: 'one' }) + assistant({ id: 'unknown-1', sessionId: 'two' }));
  work.read(another);
  assert.deepEqual(work.ask('SELECT message_id, ownership_conflict FROM main.transcript_responses WHERE ownership_conflict'), [{ message_id: 'unknown-1', ownership_conflict: 1 }]);
});

test('calls keep their outcome and the length of what was written and returned, and nothing of the text', t => {
  const work = workspace(t);
  const path = work.path('calls.jsonl'), text = (n: number) => 'kept-out '.repeat(n).slice(0, n);
  writeFileSync(path, assistant({ id: 'm1', stop: 'tool_use', content: [{ type: 'text', text: text(40) }, call('a', 'Bash', { command: text(33) }), call('b', 'Read', { file_path: text(31) })] }) +
    // A response can be spread over several rows.
    assistant({ id: 'm1', stop: 'tool_use', content: [call('c', 'mcp__files__search')] }) +
    back('original', { tool_use_id: 'a', is_error: true, content: text(240) }, { tool_use_id: 'b', is_error: false, content: [{ type: 'text', text: text(50) }] }) +
    assistant({ id: 'm2', stop: 'tool_use', agentId: 'child', content: [call('d', 'Skill')] }) +
    JSON.stringify({ type: 'user', sessionId: 'original', agentId: 'child', isSidechain: true, message: { content: [{ type: 'tool_result', tool_use_id: 'd', content: 'Launching' }] } }) + '\n' +
    // The text of a skill follows in a row of its own and belongs to the call that loaded it.
    JSON.stringify({ type: 'user', sessionId: 'original', agentId: 'child', isSidechain: true, isMeta: true, sourceToolUseID: 'd', message: { content: [{ type: 'text', text: text(1000) }] } }) + '\n');
  work.read(path);
  const expected = [
    { id: 'a', request: 'm1', agent: null, origin: 'built in', input_size: 40, result_size: 240, outcome: 'reported_error' },
    { id: 'b', request: 'm1', agent: null, origin: 'built in', input_size: 40, result_size: 50, outcome: 'succeeded' },
    { id: 'c', request: 'm1', agent: null, origin: 'mcp', input_size: 0, result_size: null, outcome: null },
    { id: 'd', request: 'm2', agent: 'child', origin: 'built in', input_size: 0, result_size: 1000, outcome: 'succeeded' }];
  const calls = () => work.ask('SELECT id, request, agent, origin, input_size, result_size, outcome FROM tool_calls ORDER BY id');
  assert.deepEqual(calls(), expected);
  // Reading the log again, as after an upgrade of the parser, changes nothing.
  work.using(db => db.exec('UPDATE ingestion_cursors SET parser_version = 3'));
  work.read(path);
  assert.deepEqual(calls(), expected);
  work.using(db => db.exec('PRAGMA wal_checkpoint(TRUNCATE)'));
  for (const name of readdirSync(work.root).filter(name => name !== 'calls.jsonl')) {
    assert.ok(!readFileSync(join(work.root, name)).includes('kept-out'), name);
  }
});
