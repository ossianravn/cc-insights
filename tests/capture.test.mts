import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { capture, captureStatus } from '../helper/capture.mts';
import { openLedger, report } from '../helper/ledger.mts';
import type { CaptureJob } from '../core/delivery.ts';
import { deliveryQueue } from '../core/delivery.ts';
import { loadHook, sharedStore } from './hook-harness.mts';

const sessionId = 'collector-probe';
const service = (job: CaptureJob, db: DatabaseSync) => JSON.stringify(capture(db, job));
type Handler = ($: unknown, event: unknown, next: (value: unknown) => unknown) => unknown;

function host(db: DatabaseSync, persistentStore = sharedStore()) {
  const hooks = new Map<string, Handler>();
  const { register } = loadHook<{ register: (on: (...args: unknown[]) => void) => void }>('hooks/register.tsx');
  register((name, ...args) => hooks.set(String(name), args.at(-1) as Handler));
  const timers: { callback: () => Promise<void>; enabled: boolean; delay:number }[] = [];
  let dispatch = (job: CaptureJob) => service(job, db);
  const engine = {
    plugin: { root: 'fixture' },
    store: persistentStore,
    session: {
      id: async () => sessionId, info: async () => ({ transcriptPath: '' }),
      version: async () => ({ version: '2.1.337' }),
      cwd: async () => 'fixture', usage: async () => ({ context: { tokens: 10 } }),
    },
    env: { get: async () => undefined },
    settings: { read: async () => ({ effortLevel: 'high' }) },
    tool: { list: async () => [] },
    ui: { log: () => undefined },
    command: { register: async () => undefined },
    process: {
      async run(_argv: string[], { stdin }: { stdin: string }) {
        if (_argv[2]==='tick') return {exitCode:0,stdout:'{"busy":false}',stderr:''};
        return { exitCode: 0, stdout: dispatch(JSON.parse(stdin)), stderr: '' };
      },
    },
    clock: {
      after(_delay: number, callback: () => Promise<void>) {
        const timer = { callback, enabled: true, delay:_delay };
        timers.push(timer);
        timers.sort((a,b)=>a.delay-b.delay);
        return { cancel() { timer.enabled = false; } };
      },
      sleep: async () => undefined,
    },
  };
  function invoke(event: string, value: unknown, next: (value: unknown) => unknown) {
    const run = hooks.get(event);
    assert.ok(run);
    return run(engine, value, next);
  }
  return {
    initialize: () => invoke('session.start', { surface: 'terminal' }, async value => value),
    failOrDeliver(action: (job: CaptureJob) => string) { dispatch = action; },
    invoke,
    async runTimer() {
      for (let timer = timers.shift(); timer; timer = timers.shift()) {
        if (timer.enabled) { await timer.callback(); return; }
      }
    },
  };
}

async function step(app: ReturnType<typeof host>, index: number, options = { tool: false }) {
  const result = {
    stopReason: options.tool ? 'tool_use' : 'end_turn',
    usage: { model: 'claude-sonnet-5-5', input_tokens: 20, cache_read_input_tokens: 0,
      cache_creation_input_tokens: 5, output_tokens: 100 },
  };
  const stream = app.invoke('turn.step', { index, turnId: 'live-turn', model: 'sonnet', effort: 'high' },
    async function* (event) {
      assert.equal((event as { effort: string }).effort, 'high');
      const applied = { ...event as object, effort: 'low' };
      assert.equal(applied.effort, 'low');
      if (options.tool) yield { kind: 'tool', id: 'tool-read' };
      yield { kind: 'text', text: 'synthetic' };
      return result;
    }) as AsyncGenerator<unknown, typeof result>;
  if (options.tool) assert.deepEqual((await stream.next()).value, { kind: 'tool', id: 'tool-read' });
  assert.deepEqual((await stream.next()).value, { kind: 'text', text: 'synthetic' });
  assert.equal((await stream.next()).value, result);
}

test('a downstream rewrite leaves input effort distinct until a verified receipt can resolve it', async t => {
  const db = openLedger(':memory:');
  const directory = mkdtempSync(join(tmpdir(), 'cc-effort-'));
  const path = join(directory, sessionId + '.jsonl');
  t.after(() => { db.close(); rmSync(path, { force: true }); rmdirSync(directory); });
  const app = host(db);
  await app.initialize();
  await app.runTimer(); // Startup discovery runs independently of the capture timer.
  await step(app, 0, { tool: true });
  await app.runTimer();
  const before = db.prepare('SELECT id, effort, observed_effort, effort_state FROM ledger_requests').get();
  assert.deepEqual({ ...before }, { id: 1, effort: null, observed_effort: 'high', effort_state: 'hook_observed' });
  writeFileSync(path, JSON.stringify({
    type: 'assistant', sessionId, isSidechain: false, requestId: 'synthetic-response', effort: 'low',
    version: '2.1.337', entrypoint: 'sdk-cli',
    message: { id: 'synthetic-message', model: 'claude-sonnet-5-5', stop_reason: 'tool_use',
      usage: { input_tokens: 20, cache_read_input_tokens: 0, cache_creation_input_tokens: 5, output_tokens: 100 },
      content: [{ type: 'tool_use', id: 'tool-read', name: 'Read' }],
    },
  }) + '\n');
  assert.equal(capture(db, { batches: [], gaps: [], transcript: { sessionId, path } }).transcript, 'caught_up');
  const after = db.prepare('SELECT id, effort, observed_effort, effort_state FROM ledger_requests').get();
  assert.deepEqual({ ...after }, { id: before?.id, effort: 'low', observed_effort: 'high', effort_state: 'transcript_verified' });
});

test('reload retries failed writes and a lost acknowledgement produces one copy of each response', async t => {
  const db = openLedger(':memory:');
  t.after(() => db.close());
  const store = sharedStore();
  const first = host(db, store);
  await first.initialize();
  first.failOrDeliver(() => { throw new Error('synthetic SQLite busy'); });
  await step(first, 0);
  await first.runTimer();
  await step(first, 1);
  assert.equal(report(db, sessionId).totals.requests, 0);
  assert.equal((await deliveryQueue(store, null).read()).pending.length, 2);

  const restarted = host(db, store);
  let lostAcknowledgement = false;
  restarted.failOrDeliver(job => {
    const reply = service(job, db);
    if (!lostAcknowledgement && job.batches.some(batch => batch.observations.some(observation => observation.kind === 'step'))) {
      lostAcknowledgement = true;
      return '{}';
    }
    return reply;
  });
  await restarted.initialize();
  assert.equal(lostAcknowledgement, true);
  const { requests, output_tokens } = report(db, sessionId).totals;
  assert.deepEqual([requests, output_tokens], [2, 200]);
  assert.deepEqual(await deliveryQueue(store, null).read(), { pending: [], gaps: [] });
});

test('the command is known before startup reaches the database, and waits for the saved selection', async () => {
  const commands = new Map<string, Handler>();
  let start: Handler | undefined;
  const { register } = loadHook<{ register: (on: (...args: unknown[]) => void) => void }>('hooks/register.tsx');
  register((name, ...args) => {
    const matcher = args[0] as { command?: string };
    if (name === 'command.run' && matcher.command) commands.set(matcher.command, args.at(-1) as Handler);
    if (name === 'session.start') start = args.at(-1) as Handler;
  });
  const registered: string[] = [], asked: Record<string, string>[] = [], saved: unknown[] = [];
  let readSelection = () => {}, finishWrite = () => {};
  const selectionRead = new Promise<void>(resolve => { readSelection = resolve; });
  const writeFinished = new Promise<void>(resolve => { finishWrite = resolve; });
  const store = sharedStore();
  const engine = {
    plugin: { root: 'fixture' },
    store: {
      ...store,
      async get(key: string, options?: { isVersioned: boolean }) {
        if (options?.isVersioned) return store.get(key);
        await selectionRead;
        return key === 'insights.explore.v1' ? { model: 'saved-model', zone: 'Europe/Copenhagen' } : undefined;
      },
      async set(key: string, value: unknown, condition?: { ifVersion: number }) {
        if (condition) return store.set(key, value, condition);
        saved.push(value);
      },
    },
    session: {
      id: async () => sessionId, info: async () => ({ transcriptPath: '' }),
      version: async () => ({ version: '2.1.347' }), cwd: async () => 'fixture',
    },
    env: { get: async () => undefined }, settings: { read: async () => ({}) }, tool: { list: async () => [] },
    ui: { log: () => undefined, invalidate: () => undefined, open: async () => ({ isPlaced: true }),
      scroll: async () => ({}) },
    command: { register: async ({ name }: { name: string }) => { registered.push(name); } },
    process: {
      async run(argv: string[], { stdin }: { stdin: string }) {
        if (argv[2] === 'capture') { await writeFinished; return { exitCode: 1, stdout: '', stderr: 'synthetic' }; }
        const selection = JSON.parse(stdin) as Record<string, string>;
        asked.push(selection);
        return { exitCode: 0, stdout: JSON.stringify({ blocks: [], selection, at: Date.now() }), stderr: '' };
      },
    },
    clock: { after: () => ({ cancel: () => undefined }), sleep: async () => undefined },
  };
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const run = commands.get('cc-insights');
  assert.ok(start && run);

  const starting = start(engine, { surface: 'desktop' }, value => value);
  await settle();
  assert.deepEqual(registered, ['cc-insights', 'insights-probe']);

  // Typed while the saved selection is still being read: nothing is asked for, and nothing is saved over it.
  const opening = run(engine, { args: '' }, value => value);
  await settle();
  assert.deepEqual([asked.length, saved.length], [0, 0]);
  readSelection();
  await opening; // The database write is still held, so opening did not wait for it.
  assert.deepEqual(asked.map(({ model, zone, active }) => ({ model, zone, active })),
    [{ model: 'saved-model', zone: 'Europe/Copenhagen', active: sessionId }]);
  assert.equal((saved[0] as Record<string, string>).model, 'saved-model');
  finishWrite();
  await starting;
});

test('downstream errors and generator cancellation still pass through the collector', async t => {
  const db = openLedger(':memory:');
  t.after(() => db.close());
  const app = host(db);
  const failure = new Error('synthetic downstream failure');
  const broken = app.invoke('turn.step', { index: 0, turnId: 'turn' }, async function* () {
    throw failure;
  }) as AsyncGenerator;
  await assert.rejects(broken.next(), error => error === failure);
  let closed = false;
  const cancelled = app.invoke('turn.step', { index: 0, turnId: 'turn' }, async function* () {
    try { yield { kind: 'text', text: 'synthetic' }; } finally { closed = true; }
  }) as AsyncGenerator;
  await cancelled.next();
  await cancelled.return(undefined);
  assert.equal(closed, true);
  assert.equal(report(db, sessionId).totals.requests, 0);
});

test('a bounded queue records an overflow durably and an acknowledgement replay does not add another gap', async t => {
  const db = openLedger(':memory:');
  t.after(() => db.close());
  const queue = deliveryQueue(sharedStore(), null);
  for (let index = 0; index < 65; index += 1) {
    await queue.enqueue({ id: `write-${index}`, transcript: null, batch: { version: 1, sessionId, entrypoint: 'terminal',
      observations: [{ kind: 'turn', turnId: `turn-${index}`, agentId: null, endedAt: index, durationMs: 1, reason: 'answer' }],
    } }, index);
  }
  const snapshot = await queue.read();
  assert.equal(snapshot.pending.length, 64);
  assert.equal(snapshot.gaps.length, 1);
  const job = { batches: [], gaps: snapshot.gaps, transcript: null };
  capture(db, job);
  capture(db, job);
  assert.equal(captureStatus(db, sessionId)?.dropped, 1);
});
