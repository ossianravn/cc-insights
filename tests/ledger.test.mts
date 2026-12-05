import assert from 'node:assert/strict';
import test from 'node:test';
import type { AppendBatch, StepObservation, TokenUsage } from '../core/observations.ts';
import { appendBatch, openLedger, report } from '../helper/ledger.mts';
import { parseBatch } from '../helper/protocol.mts';

function step(index: number, effort: string, usage: TokenUsage | null): StepObservation {
  return {
    kind: 'step',
    turnId: 'fixture-turn',
    agentId: null,
    index,
    requestedModel: 'fixture-model',
    reportedModel: 'fixture-model',
    effort,
    effortSource: 'request_boundary',
    startedAt: 1_000,
    endedAt: 1_001,
    stopReason: 'end_turn',
    usage,
    proposedTools: [],
  };
}

const fixture: AppendBatch = {
  version: 1,
  sessionId: 'fixture-session',
  entrypoint: 'terminal',
  observations: [
    step(0, 'high', { input: 100, cacheRead: 900, cacheWrite: 0, output: 200, reasoning: 120 }),
    step(1, 'high', { input: 200, cacheRead: 0, cacheWrite: 800, output: 400, reasoning: null }),
    step(2, 'xhigh', { input: 100, cacheRead: 1_900, cacheWrite: 0, output: 600, reasoning: 450 }),
    step(3, 'xhigh', { input: 100, cacheRead: 0, cacheWrite: 1_900, output: 1_000, reasoning: 700 }),
  ],
};

test('a retried batch preserves the request totals and exact-reasoning coverage', () => {
  const db = openLedger(':memory:');
  try {
    const batch = parseBatch(JSON.stringify(fixture));
    appendBatch(db, batch);
    appendBatch(db, batch);
    const result = report(db, 'fixture-session');
    assert.deepEqual([
      result.totals.requests, result.totals.complete_usage, result.totals.output_usage,
      result.totals.exact_reasoning, result.totals.processed_tokens, result.totals.output_tokens,
      result.totals.known_reasoning, result.totals.observed_effort,
    ], [4, 4, 4, 3, 8_200, 2_200, 1_270, 4]);
    assert.deepEqual(result.effort.map(group => [
      group.effort, group.mean_processed, group.median_processed, group.p95_processed,
      group.mean_reasoning, group.reasoning_share,
    ]), [
      ['high', 1_300, 1_300, 1_390, 120, 0.6],
      ['xhigh', 2_800, 2_800, 2_980, 575, 0.71875],
    ]);
  } finally {
    db.close();
  }
});

test('a late final response replaces provisional usage on the same step', () => {
  const db = openLedger(':memory:');
  try {
    const early = { ...step(0, 'high', { input: null, cacheRead: null, cacheWrite: null, output: 50, reasoning: null }),
      stopReason: null };
    const final = step(0, 'high', { input: 20, cacheRead: 0, cacheWrite: 0, output: 200, reasoning: null });
    appendBatch(db, { ...fixture, observations: [early] });
    assert.equal(report(db, fixture.sessionId).totals.requests, 0);
    appendBatch(db, { ...fixture, observations: [final, early] });
    const result = report(db, fixture.sessionId);
    assert.equal(result.totals.requests, 1);
    assert.equal(result.totals.output_tokens, 200);
    assert.equal(result.unfinishedSteps, 0);
  } finally {
    db.close();
  }
});

test('missing usage and interrupted steps are distinct from reported zero', () => {
  const db = openLedger(':memory:');
  try {
    const zero = step(0, 'high', { input: null, cacheRead: 0, cacheWrite: 0, output: 5, reasoning: 0 });
    const missing = step(1, 'high', null);
    const incomplete = { ...step(2, 'high', null), stopReason: null };
    appendBatch(db, parseBatch(JSON.stringify({ ...fixture, observations: [zero, missing, incomplete] })));
    const result = report(db, 'fixture-session');
    assert.equal(result.totals?.requests, 2);
    assert.equal(result.totals?.complete_usage, 0);
    assert.equal(result.totals?.output_tokens, 5);
    assert.equal(result.totals?.exact_reasoning, 1);
    assert.equal(result.unfinishedSteps, 1);
    assert.equal(result.effort[0]?.mean_reasoning, 0);
    const invalid = step(3, 'high', { input: 0, cacheRead: 0, cacheWrite: 0, output: 1, reasoning: 2 });
    assert.throws(() => parseBatch(JSON.stringify({ ...fixture, observations: [invalid] })), /exceed/);
  } finally {
    db.close();
  }
});
