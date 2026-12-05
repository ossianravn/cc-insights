import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { arch, cpus, platform, release, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import type { AppendBatch, StepObservation } from '../core/observations.ts';

const [packageDir, claudeExe = 'claude'] = process.argv.slice(2);
if (!packageDir) throw new Error('Usage: node probes/phase-f-benchmark.mts <unpacked-plugin> <claude-executable>');
const plugin = resolve(packageDir);
const helper = join(plugin, 'helper', 'main.mts');
const root = mkdtempSync(join(tmpdir(), 'cc insights benchmark '));
const workspace = join(root, 'workspace');
mkdirSync(workspace);
const samples = 7;
const fixtureRows = 5_000;
const time = Date.now();

function directory(prefix: string) { return mkdtempSync(join(root, prefix + '-')); }

function stats(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const round = (value: number | undefined) => Number(value?.toFixed(1));
  return { runs: sorted.length, medianMs: round(sorted[Math.floor(sorted.length / 2)]),
    minMs: round(sorted[0]), maxMs: round(sorted.at(-1)) };
}

function runHelper(db: string, operation: string, args: string[] = [], stdin = '') {
  return new Promise<{ ms: number; body: string }>((done, fail) => {
    const start = performance.now();
    const child = spawn(process.execPath, [helper, operation, ...args], { cwd: workspace,
      env: { ...process.env, CC_INSIGHTS_DATA_DIR: db }, timeout: 15_000 });
    let stdout = '', stderr = '';
    child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    child.on('error', fail);
    child.on('close', code => {
      if (code !== 0) fail(new Error(`${operation} failed (${code}): ${stderr.trim()}`));
      else done({ ms: performance.now() - start, body: stdout });
    });
    child.stdin.end(stdin);
  });
}

function ledger(db: string) {
  const sqlite = new DatabaseSync(join(db, 'insights.sqlite'), { readOnly: true });
  try {
    const usage = sqlite.prepare('SELECT COUNT(*) AS requests, COALESCE(SUM(output_tokens), 0) AS output FROM ledger_requests').get();
    const capture = sqlite.prepare('SELECT MAX(last_write_at) AS write FROM capture_state').get();
    return { requests: usage?.requests, output: usage?.output, write: capture?.write };
  } finally { sqlite.close(); }
}

async function nativeStartup(enabled: boolean, idle = false) {
  const config = directory('host'), db = join(config, 'ledger');
  const args = ['-p', '--verbose', '--input-format', 'stream-json', '--output-format', 'stream-json',
    '--no-session-persistence', '--strict-mcp-config', '--setting-sources', 'project'];
  if (enabled) args.push('--plugin-dir', plugin);
  const start = performance.now();
  const child = spawn(claudeExe, args, { cwd: workspace, timeout: 22_000,
    env: { ...process.env, CLAUDE_CONFIG_DIR: config, CC_INSIGHTS_DATA_DIR: db, CC_INSIGHTS_NODE: process.execPath },
  });
  const exited = new Promise<void>(resolveExit => child.once('close', () => resolveExit()));
  const reader = createInterface({ input: child.stdout });
  child.stderr.resume();
  const init = new Promise<{ ms: number }>((done, fail) => {
    child.once('error', fail);
    reader.once('close', () => fail(new Error('Claude closed before its initialize response.')));
    reader.on('line', line => {
      const event = JSON.parse(line);
      if (event.type !== 'control_response' || event.response?.request_id !== 'benchmark-init') return;
      try {
        assert.equal(event.response.subtype, 'success');
        const command = event.response.response.commands.some((item: { name: string }) => item.name === 'cc-insights');
        assert.equal(command, enabled);
        done({ ms: performance.now() - start });
      } catch (error) { fail(error); }
    });
    child.stdin.write(JSON.stringify({
      type: 'control_request', request_id: 'benchmark-init', request: { subtype: 'initialize', hooks: {} },
    }) + '\n');
  });
  try {
    const ready = await init;
    if (enabled) assert.equal(typeof ledger(db).write, 'number', 'a measured startup included a committed observation');
    if (!idle) return { ...ready, idle: null };
    const before = ledger(db);
    await sleep(5_000);
    const after = ledger(db);
    assert.deepEqual(after, before);
    return { ...ready, idle: { intervalMs: 5_000, durableStateChanged: false } };
  } finally {
    child.stdin.end();
    await exited;
  }
}

function observation(turnId: string, index: number): StepObservation {
  return { kind: 'step', turnId, agentId: null, index, effort: 'high', effortSource: 'request_boundary',
    requestedModel: 'sonnet', reportedModel: 'claude-sonnet-5-5',
    startedAt: time - 100, endedAt: time + index, stopReason: 'end_turn', proposedTools: [],
    usage: { input: 20, cacheRead: 180, cacheWrite: 10, output: 100, reasoning: 0 } };
}

function turn(sessionId: string, parts: number): AppendBatch[] {
  return Array.from({ length: parts }, (_, index) => ({
    version: 1, sessionId, entrypoint: 'terminal', observations: [observation(sessionId + '-turn', index)],
  }));
}

async function deliver(db: string, batches: AppendBatch[]) {
  const call = await runHelper(db, 'capture', [], JSON.stringify({ version: 1, batches, gaps: [], transcript: null }));
  assert.equal(JSON.parse(call.body).committed, true);
  return call.ms;
}

async function measureTurn(batched: boolean) {
  const db = directory('turn');
  await runHelper(db, 'report');
  const parts = turn('turn-run', 4);
  const elapsed: number[] = [];
  if (batched) elapsed.push(await deliver(db, parts));
  else for (const part of parts) elapsed.push(await deliver(db, [part]));
  const { requests, output, write } = ledger(db);
  assert.deepEqual({ requests, output, committed: typeof write === 'number' }, { requests: 4, output: 400, committed: true });
  return { elapsed, total: elapsed.reduce((total, ms) => total + ms, 0) };
}

async function measureSharedDb() {
  const db = directory('shared');
  await runHelper(db, 'report');
  const batches = Array.from({ length: 4 }, (_, index) => turn(`worker-${index}`, 4));
  const start = performance.now();
  await Promise.all(batches.map(batch => deliver(db, batch)));
  const ms = performance.now() - start;
  const { requests, output } = ledger(db);
  assert.deepEqual({ requests, output }, { requests: 16, output: 1_600 });
  await deliver(db, batches[0] ?? []);
  assert.equal(ledger(db).requests, 16, 'retrying a committed batch adds no requests');
  return ms;
}

function transcript() {
  const path = join(root, 'history.jsonl');
  const timestamp = new Date(time).toISOString();
  const lines = Array.from({ length: fixtureRows }, (_, index) => JSON.stringify({
    type: 'assistant', sessionId: 'history-fixture', isSidechain: false, uuid: `row-${index}`,
    requestId: `request-${index}`, entrypoint: 'sdk-cli', version: '2.1.337', timestamp, effort: 'high',
    message: { id: `message-${index}`, model: 'claude-sonnet-5-5', stop_reason: 'end_turn', content: [],
      usage: { input_tokens: 20, cache_read_input_tokens: 180, cache_creation_input_tokens: 10,
        output_tokens: 100, reasoning_tokens: 0 } },
  }));
  const bytes = Buffer.from(lines.join('\n') + '\n', 'utf8');
  writeFileSync(path, bytes);
  return { path, bytes: bytes.length };
}

async function measureImport(fixture: ReturnType<typeof transcript>) {
  const db = directory('import');
  await runHelper(db, 'report');
  const first = await runHelper(db, 'import', [fixture.path]);
  const imported = JSON.parse(first.body);
  assert.equal(imported.finalizedResponses, fixtureRows);
  assert.equal(imported.committedBytes, fixture.bytes);
  assert.equal(imported.invalidRows, 0);
  const again = await runHelper(db, 'import', [fixture.path]);
  assert.equal(JSON.parse(again.body).committedBytes, 0);
  assert.equal(ledger(db).requests, fixtureRows);
  return { cold: first.ms, unchanged: again.ms };
}

assert.equal(JSON.parse(readFileSync(join(plugin, '.claude-plugin', 'plugin.json'), 'utf8')).name, 'cc-insights');
const startupWithout: number[] = [], startupWith: number[] = [];
const oneAtATime: number[] = [], batched: number[] = [], oneHelper: number[] = [];
const shared: number[] = [], importCold: number[] = [], importUnchanged: number[] = [];
const fixture = transcript();
for (let index = 0; index < samples; index++) {
  for (const enabled of index % 2 ? [true, false] : [false, true]) {
    (enabled ? startupWith : startupWithout).push((await nativeStartup(enabled)).ms);
  }
  for (const batch of index % 2 ? [true, false] : [false, true]) {
    const measured = await measureTurn(batch);
    (batch ? batched : oneAtATime).push(measured.total);
    if (!batch) oneHelper.push(...measured.elapsed);
  }
  shared.push(await measureSharedDb());
  const imported = await measureImport(fixture);
  importCold.push(imported.cold);
  importUnchanged.push(imported.unchanged);
}
const idle = (await nativeStartup(true, true)).idle;
console.log(JSON.stringify({
  host: { platform: platform(), release: release(), arch: arch(), cpu: cpus()[0]?.model, logicalCpus: cpus().length,
    node: process.version },
  startup: { withoutPlugin: stats(startupWithout), withPlugin: stats(startupWith) },
  persistence: { oneHelperPerResponse: stats(oneHelper), fourSequentialCalls: stats(oneAtATime), fourResponsesBatched: stats(batched) },
  sharedLedger: { concurrentSessions: 4, responsesPerSession: 4, ...stats(shared) },
  import: { fixtureRows, bytes: fixture.bytes, first: stats(importCold), unchanged: stats(importUnchanged) },
  idle,
}, null, 2));
