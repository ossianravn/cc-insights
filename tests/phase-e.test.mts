import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { fileURLToPath, URL } from 'node:url';
import type { AppendBatch, ConfigurationObservation, StepObservation } from '../core/observations.ts';
import type { ConfigurationSample } from '../core/evidence.ts';
import { parseViewReply } from '../core/views.ts';
import type { comparison, replayComparison } from '../helper/comparison.mts';

const helper = fileURLToPath(new URL('../helper/main.mts', import.meta.url));
const sessionId = 'synthetic-phase-e';

function sandbox(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), 'cc-insights-phase-e-'));
  const env = { ...process.env, CC_INSIGHTS_DATA_DIR: directory, CLAUDE_CONFIG_DIR: directory };
  const files = ['insights.sqlite', 'insights.sqlite-shm', 'insights.sqlite-wal', '.claude.json', 'session.jsonl', 'comparison.json'];
  t.after(() => {
    for (const file of files) rmSync(join(directory, file), { force: true });
    rmdirSync(directory);
  });
  function run<Result>(args: string[], input?: unknown): Result {
    const result = spawnSync(process.execPath, [helper, ...args], { encoding: 'utf8', env, input: JSON.stringify(input) });
    if (result.error) throw result.error;
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  }
  return {
    directory, run,
    append(...observations: AppendBatch['observations']) {
      return run(['append'], { version: 1, sessionId, entrypoint: 'cli', observations });
    },
    cache(value: string) { writeFileSync(join(directory, '.claude.json'), value); },
  };
}

function configuration(at: number, version: string, effort = 'low'): ConfigurationSample {
  return {
    observedAt: at, clientVersion: version, projectPath: 'fixture-project', builtAt: null, registeredTools: ['Read'],
    settings: { state: 'observed', model: 'sonnet', effort, thinkingEnabled: true, fastMode: false, promptCacheTtl: '5m' },
  };
}

function step(at: number, output: number, extra: Partial<StepObservation> = {}): StepObservation {
  return {
    kind: 'step', agentId: null, turnId: `turn-${at}`, index: 0, requestedModel: 'sonnet', reportedModel: 'sonnet',
    effort: 'low', effortSource: 'request_boundary', startedAt: at - 5, endedAt: at, stopReason: 'end_turn', proposedTools: [],
    usage: { input: 20, cacheRead: 80, cacheWrite: 0, output, reasoning: null },
    ...extra,
  };
}

function withConfiguration(request: StepObservation, sample: ConfigurationSample): StepObservation {
  return { ...request, diagnostics: { configuration: sample, messageCount: 6, priorContextTokens: 900, serverToolCount: null } };
}

test('configuration and cached assignment evidence stay attached to the request that observed them', t => {
  const work = sandbox(t);
  const now = Date.now();
  const cache = (atis: string | undefined, at: number) => JSON.stringify({
    oauthAccount: { organizationUuid: 'fixture-organization', credential: 'fixture-secret' },
    clientDataCacheSlots: {
      wrongOrganization: { model: 'sonnet', org: 'other', entrypoint: 'cli', at, data: { atis: 'wrong-org' } },
      otherSurface: { model: 'sonnet', org: 'fixture-organization', entrypoint: 'claude-desktop', at: at + 10, data: { atis: 'other-surface' } },
      rightSlot: { model: 'sonnet', org: 'fixture-organization', entrypoint: 'cli', at, data: { atis } },
    },
  });
  const initial: ConfigurationObservation = { kind: 'configuration', sample: configuration(now - 200, '2.1.fixture') };
  work.cache(cache('first-marker', now - 60_000));
  work.append(initial, withConfiguration(step(now, 30), initial.sample));
  work.cache(cache('stale-marker', now - 2 * 86_400_000));
  work.append(withConfiguration(step(now + 100, 40, { effort: 'high' }), configuration(now + 80, '2.1.fixture', 'high')));

  const firstView = parseViewReply(work.run(['request', '1']));
  assert.ok(firstView.view === 'detail' && firstView.diagnostics && firstView.row);
  const first = firstView.diagnostics;
  assert.equal(first.assignment?.marker, 'first-marker');
  assert.equal(first.assignment?.state, 'observed');
  assert.equal(first.assignment?.association, 'inferred');
  assert.equal(first.assignment?.match, 'model_org_entrypoint');
  assert.equal(first.entrypoint, 'cli');
  assert.equal(first.settings?.effort, 'low');
  assert.deepEqual([first.messageCount, first.priorContextTokens, first.toolCount], [6, 900, 1]);
  assert.equal(firstView.row.client_version, '2.1.fixture');
  const secondView = parseViewReply(work.run(['request', '2']));
  assert.ok(secondView.view === 'detail' && secondView.diagnostics);
  assert.equal(secondView.diagnostics.assignment?.state, 'stale');
  assert.equal(secondView.diagnostics.assignment?.association, null);
  assert.equal(secondView.diagnostics.settings?.effort, 'high');

  work.cache(cache('', now - 1_000));
  work.append(withConfiguration(step(now + 200, 5), initial.sample));
  work.cache(cache(undefined, now - 500));
  work.append(withConfiguration(step(now + 300, 6), initial.sample));
  work.cache('{broken');
  work.append(withConfiguration(step(now + 400, 7), initial.sample));
  const timeline = work.run<{ entries: { kind: string; details: { marker?: string; state?: string } }[] }>(['changes', sessionId]);
  const assignments = timeline.entries.filter(entry => entry.kind === 'assignment');
  assert.deepEqual(assignments.map(entry => entry.details.state), ['unreadable', 'missing', 'empty', 'stale', 'observed']);
  assert.deepEqual(assignments.flatMap(entry => entry.details.marker ? [entry.details.marker] : []), ['stale-marker', 'first-marker']);
  assert.equal(timeline.entries.filter(entry => entry.kind === 'configuration').length, 2);
  assert.doesNotMatch(JSON.stringify({ first, timeline }), /fixture-secret|fixture-organization/);
});

test('the saved export reproduces both period summaries after new requests enter the ledger', t => {
  const work = sandbox(t);
  const start = Date.parse('2026-03-01T00:00:00Z');
  const boundary = start + 86_400_000;
  const end = boundary + 86_400_000;
  const old = (item: StepObservation) => withConfiguration(item, configuration(item.startedAt, '2.1.old'));
  const recent = (item: StepObservation) => withConfiguration(item, configuration(item.startedAt, '2.1.new'));
  const baselineMain = step(start, 100, { usage: { input: 20, cacheRead: 80, cacheWrite: 0, output: 100, reasoning: 0 } });
  const recentMain = step(boundary, 200, { usage: { input: 20, cacheRead: 80, cacheWrite: 0, output: 200, reasoning: 50 } });
  work.append(old(baselineMain), old(step(start + 1, 20, { agentId: 'child' })), old(step(start + 2, 50, { index: 1 })),
    recent(recentMain), recent(step(boundary + 1, 40, { agentId: 'child' })), recent(step(boundary + 2, 100, { index: 1 })),
    recent(step(end, 999)), old(step(boundary + 3, 900)));
  const iso = (value: number) => new Date(value).toISOString();
  const definition = {
    timeZone: 'Europe/Copenhagen',
    baseline: { start: iso(start), end: iso(boundary), clientVersion: '2.1.old' },
    current: { start: iso(boundary), end: iso(end), clientVersion: '2.1.new' },
    comparable: { model: 'sonnet', effort: 'low', scope: 'main', position: 'first', minPriorContext: 500 },
  };
  const report = work.run<ReturnType<typeof comparison>>(['compare'], definition);
  const { observed, comparable } = report.summary;
  assert.deepEqual([observed.baseline.requests, observed.current.requests, observed.baseline.output_tokens,
    observed.current.output_tokens], [3, 3, 170, 340]);
  assert.deepEqual([comparable.baseline.requests, comparable.current.requests,
    comparable.baseline.known_reasoning, comparable.current.known_reasoning], [1, 1, 0, 50]);
  assert.deepEqual(comparable.change.meanOutput, { absolute: 100, percent: 100 });
  assert.equal(report.requests.length, 6);
  const view = parseViewReply(work.run(['view'], { view: 'compare', definition }));
  assert.ok(view.view === 'compare');
  assert.equal(view.summary.comparable.current.requests, 1);
  work.run(['save-comparison', 'version check'], definition);

  work.append(recent(step(boundary + 5, 500)));
  assert.equal(work.run<ReturnType<typeof comparison>>(['compare'], definition).summary.observed.current.requests, 4);
  const exported = work.run(['export-comparison', 'version check']);
  assert.deepEqual(exported, report);
  const file = join(work.directory, 'comparison.json');
  work.run(['export-comparison', 'version check', file]);
  const replay = work.run<ReturnType<typeof replayComparison>>(['replay-comparison', file]);
  assert.equal(replay.matchesExport, true);
  assert.deepEqual(replay.summary, report.summary);
  assert.equal(replay.definition.timeZone, 'Europe/Copenhagen');
});

test('active-session enrichment adds a verified zero and leaves requests without a match unknown', t => {
  const work = sandbox(t);
  const tool = 'tool-fixture-read';
  work.append(step(1_000, 30, { stopReason: 'tool_use', proposedTools: [tool] }), step(2_000, 20));
  const path = join(work.directory, 'session.jsonl');
  writeFileSync(path, JSON.stringify({
    type: 'assistant', sessionId, isSidechain: false, requestId: 'provider-receipt',
    message: { id: 'response-receipt', model: 'sonnet', stop_reason: 'tool_use',
      content: [{ type: 'tool_use', id: tool, name: 'Read' }],
      usage: { input_tokens: 20, cache_read_input_tokens: 80, cache_creation_input_tokens: 0, output_tokens: 30,
        output_tokens_details: { thinking_tokens: 0 } },
    },
  }) + '\n');
  const result = work.run<{ added: number; remainingUnknown: number }>(['enrich-session', sessionId, path]);
  assert.deepEqual([result.added, result.remainingUnknown], [1, 1]);
  const detail = parseViewReply(work.run(['request', '1']));
  assert.ok(detail.view === 'detail' && detail.row);
  assert.equal(detail.row.reasoning_tokens, 0);
  assert.equal(detail.row.reasoning_source, 'transcript_tool_use_ids');
});
