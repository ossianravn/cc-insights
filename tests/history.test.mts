import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, renameSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { URL, fileURLToPath } from 'node:url';
import type { AppendBatch } from '../core/observations.ts';
import type { ViewReply } from '../core/views.ts';
import type { importHistory, importStatus } from '../helper/history-import.mts';
import { openLedger, type report } from '../helper/ledger.mts';

const helper = fileURLToPath(new URL('../helper/main.mts', import.meta.url));

function workspace(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'cc-insights-history-'));
  const files = new Set(['insights.sqlite', 'insights.sqlite-shm', 'insights.sqlite-wal'].map(name => join(root, name)));
  const database = join(root, 'insights.sqlite');
  t.after(() => {
    for (const path of files) rmSync(path, { force: true });
    rmdirSync(root);
  });
  const env = { ...process.env, CC_INSIGHTS_DATA_DIR: root };
  const path = (name: string) => {
    const file = join(root, name);
    files.add(file);
    return file;
  };
  function run(args: string[], input?: unknown) {
    const result = spawnSync(process.execPath, [helper, ...args], { env, input: JSON.stringify(input), encoding: 'utf8' });
    if (result.error) throw result.error;
    return result;
  }
  function json<Result>(args: string[], input?: unknown): Result {
    const result = run(args, input);
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  }
  function concurrent<Result>(args: string[], input?: unknown): Promise<Result> {
    return new Promise((resolve, reject) => {
      const child = execFile(process.execPath, [helper, ...args], { env }, (error, stdout) => {
        if (error) reject(error);
        else {
          try { resolve(JSON.parse(stdout)); } catch (parseError) { reject(parseError); }
        }
      });
      child.stdin?.end(JSON.stringify(input));
    });
  }
  return {
    root, database, path, run, json, concurrent,
    importFiles: (...paths: string[]) => json<ReturnType<typeof importHistory>>(['import', ...paths]),
    status: () => json<ReturnType<typeof importStatus>>(['import-status']),
    totals: (session?: string) => json<ReturnType<typeof report>>(session ? ['report', session] : ['report']).totals,
  };
}

function batch(sessionId: string, output: number): AppendBatch {
  return {
    version: 1, sessionId, entrypoint: 'terminal',
    observations: [{
      kind: 'step', turnId: 'turn', index: 0, agentId: null, requestedModel: 'sonnet', reportedModel: 'claude-sonnet-5-5',
      effort: 'low', effortSource: 'request_boundary', startedAt: 100, endedAt: 200, stopReason: 'end_turn', proposedTools: [],
      usage: { input: 20, cacheRead: 0, cacheWrite: 5, output, reasoning: null },
    }],
  };
}

function assistant({
  id, sessionId = 'original', owner, output = 200, stop = 'end_turn', reasoning,
  effort = 'high', content = [], agentId, timestamp = '2026-12-05T12:00:00Z',
}: {
  id: string; sessionId?: string; owner?: string; output?: number; stop?: string | null;
  reasoning?: number; effort?: string | null; content?: object[]; agentId?: string; timestamp?: string;
}): string {
  return JSON.stringify({
    type: 'assistant', sessionId, requestSessionId: owner, requestId: `provider-${id}`, uuid: `row-${id}`,
    isSidechain: Boolean(agentId), agentId, effort, version: '2.1.337', entrypoint: 'sdk-cli', cwd: 'fixture-project',
    timestamp,
    message: { id, model: 'claude-sonnet-5-5', stop_reason: stop, content, usage: {
      input_tokens: 20, cache_read_input_tokens: 0, cache_creation_input_tokens: 5, output_tokens: output,
      output_tokens_details: reasoning === undefined ? undefined : { thinking_tokens: reasoning },
    } },
  }) + '\n';
}

test('independent helper processes isolate concurrent sessions and tolerate a lost acknowledgment', async t => {
  const work = workspace(t);
  const first = batch('terminal', 200);
  const other = batch('desktop', 75);
  await Promise.all([work.concurrent(['append'], first), work.concurrent(['append'], other)]);
  assert.deepEqual(work.json(['append'], first), { version: 1, committed: true });
  assert.equal(work.totals('terminal').output_tokens, 200);
  assert.equal(work.totals('desktop').output_tokens, 75);
  const { requests, output_tokens } = work.totals();
  assert.deepEqual([requests, output_tokens], [2, 275]);
});

test('import resumes after a partial UTF-8 line and discards provisional snapshots', async t => {
  const work = workspace(t);
  const path = work.path('original.jsonl');
  const first = assistant({ id: 'one', output: 50, stop: null }) +
    assistant({ id: 'one', reasoning: 0 }) + assistant({ id: 'one', reasoning: 0 }) + '{bad json}\n';
  const tail = Buffer.from(assistant({ id: 'two', effort: null, content: [{ type: 'text', text: 'synthetic-écho' }] }));
  const split = tail.indexOf(Buffer.from('é')) + 1;
  writeFileSync(path, Buffer.concat([Buffer.from(first), tail.subarray(0, split)]));
  const partial = work.importFiles(path);
  assert.equal(partial.committedBytes, Buffer.byteLength(first));
  assert.equal(partial.pendingTail, 1);
  assert.equal(partial.invalidRows, 1);
  assert.equal(work.totals().output_tokens, 200);
  assert.equal(work.status().files[0]?.status, 'partial');
  assert.equal(work.importFiles(path).committedBytes, 0);

  appendFileSync(path, tail.subarray(split));
  const concurrent = await Promise.all([
    work.concurrent<ReturnType<typeof importHistory>>(['import', path]),
    work.concurrent<ReturnType<typeof importHistory>>(['import', path]),
  ]);
  assert.equal(concurrent.reduce((sum, run) => sum + run.finalizedResponses, 0), 1);
  assert.equal(concurrent.reduce((sum, run) => sum + run.committedBytes, 0), tail.length);
  assert.equal(work.status().files[0]?.committed_bytes, Buffer.byteLength(first) + tail.length);
  const { requests, output_tokens, exact_reasoning, known_reasoning, observed_effort } = work.totals();
  assert.deepEqual([requests, output_tokens, exact_reasoning, known_reasoning, observed_effort], [2, 400, 1, 0, 1]);
  assert.equal(work.importFiles(path).committedBytes, 0);
  assert.doesNotMatch(work.run(['export']).stdout, /synthetic-écho/);
});

test('a failed cursor update rolls back observations and the helper can retry', t => {
  const work = workspace(t);
  const path = work.path('fault.jsonl');
  writeFileSync(path, assistant({ id: 'one' }));
  const create = openLedger(work.database);
  try {
    create.exec(`
      CREATE TRIGGER reject_test_batch BEFORE UPDATE OF committed_bytes ON ingestion_cursors
      WHEN NEW.committed_bytes > OLD.committed_bytes BEGIN SELECT RAISE(ABORT, 'fixture cursor failure'); END
    `);
  } finally { create.close(); }
  const failed = work.run(['import', path]);
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /fixture cursor failure/);
  assert.equal(work.totals().requests, 0);
  assert.equal(work.status().files[0]?.committed_bytes, 0);
  assert.deepEqual(work.status().responses, { finalized: 0, unfinished: 0, ownership_conflicts: 0 });

  const retry = openLedger(work.database);
  try { retry.exec('DROP TRIGGER reject_test_batch'); } finally { retry.close(); }
  assert.equal(work.importFiles(path).finalizedResponses, 1);
  assert.equal(work.totals().requests, 1);
});

test('truncation, replacement, deletion, and a live backup preserve ingested history', t => {
  const work = workspace(t);
  const path = work.path('rotating.jsonl');
  writeFileSync(path, assistant({ id: 'one' }) + assistant({ id: 'two' }));
  assert.equal(work.importFiles(work.root).finalizedResponses, 2);

  writeFileSync(path, assistant({ id: 'one' }));
  assert.equal(work.importFiles(path).finalizedResponses, 0);
  assert.equal(work.totals().requests, 2);

  const replaced = work.path('former.backup');
  renameSync(path, replaced);
  writeFileSync(path, assistant({ id: 'three', output: 100 }));
  assert.equal(work.importFiles(path).finalizedResponses, 1);
  const db = new DatabaseSync(work.database, { readOnly: true });
  try { assert.equal(db.prepare('SELECT generation FROM ingestion_cursors').get()?.generation, 3); }
  finally { db.close(); }
  rmSync(path);
  assert.equal(work.importFiles(work.root).missing, 1);
  assert.equal(work.status().files[0]?.status, 'missing');
  assert.equal(work.totals().output_tokens, 500);

  const copy = work.path('backup.sqlite');
  work.path('backup.sqlite-wal');
  work.path('backup.sqlite-shm');
  assert.deepEqual(work.json(['backup', copy]), { path: copy });
  assert.equal(work.run(['backup', copy]).status, 1);
  const backup = new DatabaseSync(copy, { readOnly: true });
  try {
    assert.equal(backup.prepare('PRAGMA journal_mode').get()?.journal_mode, 'delete');
    assert.equal(backup.prepare('PRAGMA quick_check').get()?.quick_check, 'ok');
    assert.equal(backup.prepare('SELECT COUNT(*) AS count FROM ledger_requests').get()?.count, 3);
  } finally { backup.close(); }
});

test('forked history keeps its original owner and session-level source choice prevents duplicates', t => {
  const work = workspace(t);
  const fork = work.path('fork.jsonl');
  const original = work.path('original.jsonl');
  const another = work.path('another.jsonl');
  work.json(['append'], batch('native', 99));
  writeFileSync(fork, assistant({ id: 'original-1', sessionId: 'fork', owner: 'original', output: 45 }) +
    assistant({ id: 'native-1', sessionId: 'fork', owner: 'native', output: 99 }) +
    assistant({ id: 'branch-1', sessionId: 'fork', output: 45, effort: 'low' }));
  assert.equal(work.importFiles(fork).finalizedResponses, 3);
  assert.equal(work.totals('original').output_tokens, 45);
  assert.equal(work.totals('fork').output_tokens, 45);
  assert.equal(work.totals('native').output_tokens, 99);

  writeFileSync(original, assistant({ id: 'original-1', output: 45 }));
  assert.equal(work.importFiles(original).finalizedResponses, 0);
  work.json(['append'], batch('fork', 45));
  assert.equal(work.totals('fork').output_tokens, 45);

  writeFileSync(another, assistant({ id: 'unknown-1', sessionId: 'one' }) +
    assistant({ id: 'unknown-1', sessionId: 'two' }));
  work.importFiles(another);
  assert.equal(work.totals('one').requests, 0);
  assert.equal(work.totals('two').requests, 0);
  assert.equal(work.status().responses?.ownership_conflicts, 1);
  assert.equal(work.status().nativeSessionsWithImportedEvidence, 1);
  assert.equal(work.totals().output_tokens, 389);
});

test('imported response details show exact usage and every linked tool outcome', t => {
  const work = workspace(t);
  const path = work.path('responses.jsonl');
  const tool = (id: string) => ({ type: 'tool_use', id, name: 'Read' });
  writeFileSync(path, assistant({ id: 'read', stop: 'tool_use', reasoning: 15, content: [tool('r1'), tool('r2')] }) +
    assistant({ id: 'read', stop: 'tool_use', reasoning: 15, content: [tool('r3')] }) +
    JSON.stringify({
      type: 'user', sessionId: 'original', message: { content: [
        { type: 'tool_result', tool_use_id: 'r1' },
        { type: 'tool_result', tool_use_id: 'r2', is_error: false },
        { type: 'tool_result', tool_use_id: 'r3', is_error: true },
      ] },
    }) + '\n' +
    assistant({ id: 'child', agentId: 'child', effort: 'xhigh', reasoning: 0 }));
  work.importFiles(path);
  const now = work.json<ViewReply>(['view'], { view: 'now', sessionId: 'original', turnId: 'unsourced' });
  assert.ok(now.view === 'now' && now.latest);
  assert.equal(now.accounting, 'transcript');
  assert.equal(now.turn, null);
  assert.deepEqual([now.summary.requests, now.summary.exact_reasoning, now.summary.known_reasoning], [2, 2, 15]);
  assert.equal(now.latest.step_index, null);
  assert.equal(now.latest.effort_state, 'transcript_verified');
  const detail = work.json<ViewReply>(['view'], { view: 'detail', id: now.latest.id });
  assert.ok(detail.view === 'detail' && detail.row);
  assert.deepEqual([detail.row.project_path, detail.row.client_version, detail.row.reasoning_source],
    ['fixture-project', '2.1.337', 'transcript_usage']);
  const outcomes = [
    { name: 'Read', outcome: 'reported_error', count: 1 },
    { name: 'Read', outcome: 'succeeded', count: 2 },
  ];
  assert.deepEqual(detail.tools, outcomes);
  assert.deepEqual(work.json<ReturnType<typeof report>>(['report', 'original']).tools, outcomes);
});

test('importing a complete transcript retains both the old and live requests', t => {
  const work = workspace(t);
  const path = work.path('resumed.jsonl');
  work.json(['append'], batch('resumed', 200));
  writeFileSync(path, assistant({ id: 'old', sessionId: 'resumed', output: 100 }) +
    assistant({ id: 'new', sessionId: 'resumed', output: 200 }));
  work.importFiles(path);
  assert.deepEqual([work.totals('resumed').requests, work.totals('resumed').output_tokens], [2, 300]);
  work.importFiles(path);
  assert.deepEqual([work.totals('resumed').requests, work.totals('resumed').output_tokens], [2, 300]);
});

test('capture catches up an imported conversation after the transcript writer resumes', t => {
  const work = workspace(t);
  const path = work.path('resumed.jsonl');
  const transcript = { sessionId: 'resumed', path };
  writeFileSync(path, assistant({ id: 'old', sessionId: 'resumed', output: 100 }));
  work.importFiles(path);
  const capture = (batches: AppendBatch[]) =>
    work.json<{ transcript: string }>(['capture'], { batches, gaps: [], transcript });
  assert.equal(capture([batch('resumed', 200)]).transcript, 'pending');
  assert.deepEqual([work.totals('resumed').requests, work.totals('resumed').output_tokens], [1, 100]);
  const pending = work.json<{ transcript_status: string; missing_native: number; last_write_at: number }>(
    ['capture-status', 'resumed']);
  assert.equal(pending.transcript_status, 'pending');
  assert.equal(pending.missing_native, 1);
  assert.ok(pending.last_write_at > 0);

  appendFileSync(path, assistant({ id: 'new', sessionId: 'resumed', output: 200 }));
  assert.equal(capture([]).transcript, 'caught_up');
  assert.equal(capture([batch('resumed', 200)]).transcript, 'caught_up');
  assert.deepEqual([work.totals('resumed').requests, work.totals('resumed').output_tokens], [2, 300]);

  appendFileSync(path, assistant({ id: 'recovered-after-restart', sessionId: 'resumed', output: 50 }));
  assert.equal(capture([]).transcript, 'caught_up');
  assert.deepEqual([work.totals('resumed').requests, work.totals('resumed').output_tokens], [3, 350]);
});

test('an older receipt with the same usage cannot satisfy a newer live request', t => {
  const work = workspace(t);
  const path = work.path('resumed.jsonl');
  const transcript = { sessionId: 'resumed', path };
  writeFileSync(path, assistant({ id: 'old', sessionId: 'resumed', output: 100 }));
  work.importFiles(path);
  const live = batch('resumed', 100);
  const [step] = live.observations;
  assert.ok(step?.kind === 'step');
  const startedAt = Date.parse('2026-12-05T12:01:00Z');
  const capture = (batches: AppendBatch[]) =>
    work.json<{ transcript: string }>(['capture'], { batches, gaps: [], transcript });
  assert.equal(capture([{ ...live, observations: [{ ...step, startedAt, endedAt: startedAt + 1 }] }]).transcript, 'pending');
  appendFileSync(path, assistant({ id: 'new', sessionId: 'resumed', output: 100, timestamp: '2026-12-05T12:01:01Z' }));
  assert.equal(capture([]).transcript, 'caught_up');
  assert.deepEqual([work.totals('resumed').requests, work.totals('resumed').output_tokens], [2, 200]);
});

test('an actual busy ledger can retry a capture without duplicating acknowledged work', async t => {
  const work = workspace(t);
  const blocker = openLedger(work.database);
  const job = { batches: [batch('busy', 200)], gaps: [], transcript: null };
  try {
    blocker.exec('BEGIN IMMEDIATE');
    await assert.rejects(work.concurrent(['capture'], job), /database is locked|database is busy/i);
    blocker.exec('ROLLBACK');
    work.json(['capture'], job);
    work.json(['capture'], job);
    assert.deepEqual([work.totals('busy').requests, work.totals('busy').output_tokens], [1, 200]);
  } finally { blocker.close(); }
});

test('background ticks from other sessions stay out of the writer\'s way', t => {
  const work = workspace(t);
  const blocker = openLedger(work.database);
  const tick = (mode: string) => {
    const result = spawnSync(process.execPath, [helper, 'tick', mode, ''], { encoding: 'utf8',
      env: { ...process.env, CC_INSIGHTS_DATA_DIR: work.root, CLAUDE_CONFIG_DIR: work.root } });
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  };
  try {
    blocker.exec('BEGIN IMMEDIATE');
    // No lease: the tick needs the write lock, finds it held, and skips its slice quietly.
    assert.deepEqual(tick('due'), { steps: 0, busy: true, locked: true });
    blocker.exec('ROLLBACK');
    blocker.prepare('INSERT INTO history_lock VALUES(1,?,?)').run('another-session', Date.now() + 60_000);
    blocker.exec('BEGIN IMMEDIATE');
    // Another session holds the lease: the tick only reads, so the held write lock never stops it.
    const skipped = tick('due');
    assert.equal(skipped.steps, 0);
    assert.equal(skipped.locked, undefined);
  } finally { blocker.exec('ROLLBACK'); blocker.close(); }
});

test('the effort group and drilldown pool equally resolved requests with different sources', t => {
  const work = workspace(t);
  const archive = work.path('archive.jsonl');
  const native = batch('live', 100);
  const [step] = native.observations;
  assert.ok(step?.kind === 'step');
  work.json(['append'], { ...native, observations: [{ ...step, effort: 'high' }] });
  writeFileSync(archive, assistant({ id: 'historical', sessionId: 'archive', output: 500 }));
  work.importFiles(archive);
  const filters = { sessionId: null, since: null, scope: null };
  const groups = work.json<ViewReply>(['view'], { view: 'groups', filters, page: 0 });
  assert.ok(groups.view === 'groups');
  assert.equal(groups.groups.length, 1);
  const [group] = groups.groups;
  assert.equal(group?.requests, 2);
  assert.equal(group?.output_tokens, 600);
  assert.deepEqual(new Set(group?.effort_sources.map(source => source.state)),
    new Set(['transcript_verified', 'request_boundary']));
  const list = work.json<ViewReply>(['view'], { view: 'requests', filters, group, page: 0 });
  assert.ok(list.view === 'requests');
  assert.equal(list.total, group?.requests);
  assert.deepEqual(list.rows.map(row => row.output_tokens), [500, 100]);
});

test('copied fork results remain linked to the original response and conflicts remain visible', t => {
  const work = workspace(t);
  const fork = work.path('fork.jsonl');
  const original = work.path('original.jsonl');
  const proposal = { type: 'tool_use', id: 'read-1', name: 'Read' };
  const outcome = (sessionId: string, isError: boolean) => JSON.stringify({
    type: 'user', sessionId, message: { content: [{ type: 'tool_result', tool_use_id: proposal.id, is_error: isError }] },
  }) + '\n';
  writeFileSync(fork, assistant({ id: 'original-1', sessionId: 'fork', owner: 'original', stop: 'tool_use', content: [proposal] }) +
    outcome('fork', true));
  work.importFiles(fork);
  const latest = work.json<ViewReply>(['view'], { view: 'now', sessionId: 'original', turnId: null });
  assert.ok(latest.view === 'now' && latest.latest);
  const detail = () => work.json<Extract<ViewReply, { view: 'detail' }>>(['request', String(latest.latest?.id)]);
  assert.deepEqual(detail().tools, [{ name: 'Read', outcome: 'reported_error', count: 1 }]);
  assert.equal(work.totals('fork').requests, 0);
  writeFileSync(original, assistant({ id: 'original-1', stop: 'tool_use', content: [proposal] }) + outcome('original', false));
  work.importFiles(original);
  assert.deepEqual(detail().tools, [{ name: 'Read', outcome: 'conflict', count: 1 }]);
});
