import assert from 'node:assert/strict';
import test from 'node:test';
import type { StepObservation } from '../core/observations.ts';
import { appendBatch, openLedger } from '../helper/ledger.mts';
import { allRequests } from '../helper/request-filter.mts';
import { exportRequests, readView } from '../helper/views.mts';

function step(index: number, reasoning: number | null): StepObservation {
  return {
    kind: 'step', turnId: 'turn', agentId: null, index, effort: 'high',
    requestedModel: 'sonnet', reportedModel: 'claude-sonnet-5-5',
    startedAt: 1_000 + index, endedAt: 2_000 + index, stopReason: 'tool_use',
    proposedTools: [`read-${index}`],
    usage: { input: 5, cacheRead: 10, cacheWrite: 20, output: 100, reasoning },
  };
}

test('Now shows the newest main response and preserves known zero in the drill-down', () => {
  const db = openLedger(':memory:');
  try {
    appendBatch(db, { version: 1, sessionId: 'probe', entrypoint: 'terminal', observations: [
      step(0, null), step(1, 0), { ...step(2, 15), agentId: 'child', turnId: 'child-turn' },
      { kind: 'tool', turnId: 'turn', agentId: null, toolUseId: 'read-1', name: 'Read',
        outcome: 'execution_error', startedAt: 2_001, endedAt: 2_010 },
    ] });
    const now = readView(db, { view: 'now', sessionId: 'probe', turnId: null });
    assert.ok(now.view === 'now' && now.latest);
    assert.equal(now.latest.step_index, 1);
    assert.equal(now.latest.reasoning_tokens, 0);
    assert.equal(now.turn?.requests, 2);
    assert.equal(now.summary.requests, 3);
    assert.equal(now.summary.exact_reasoning, 2);
    assert.deepEqual(now.tools, [{ name: 'Read', outcome: 'execution_error', count: 1 }]);
    const detail = readView(db, { view: 'detail', id: now.latest.id });
    assert.ok(detail.view === 'detail' && detail.row);
    assert.equal(detail.row.processed_tokens, 135);
    assert.equal(detail.row.reasoning_source, 'native_usage');
    assert.deepEqual(detail.tools, now.tools);
  } finally {
    db.close();
  }
});

test('effort groups, filtered request pages, and export use the same finalized records', () => {
  const db = openLedger(':memory:');
  try {
    appendBatch(db, { version: 1, sessionId: 'probe', entrypoint: 'desktop', observations: [
      ...Array.from({ length: 8 }, (_, index) => step(index, index === 7 ? 57 : null)),
      { ...step(9, null), stopReason: null },
    ] });
    appendBatch(db, { version: 1, sessionId: 'other', entrypoint: 'terminal', observations: [
      { ...step(0, null), effort: null, agentId: 'child' },
    ] });
    const filters = { ...allRequests, sessionId: 'probe', since: 2_001 };
    const groups = readView(db, { view: 'groups', filters, page: 0 });
    assert.ok(groups.view === 'groups');
    assert.equal(groups.summary.requests, 7);
    assert.equal(groups.summary.processed_tokens, 945);
    assert.equal(groups.summary.exact_reasoning, 1);
    assert.equal(groups.summary.known_reasoning, 57);
    const [group] = groups.groups;
    assert.ok(group);
    const page = readView(db, { view: 'requests', filters, group, page: 0 });
    assert.ok(page.view === 'requests');
    assert.deepEqual(page.rows.map(row => row.step_index), [7, 6, 5, 4, 3, 2]);
    const tail = readView(db, { view: 'requests', filters, group, page: 999 });
    assert.ok(tail.view === 'requests');
    assert.equal(tail.page, 1);
    assert.equal(tail.rows[0]?.step_index, 1);
    assert.equal(tail.rows[0]?.reasoning_tokens, null);
    assert.deepEqual([...exportRequests(db, 'probe')].map(row => row.step_index), [7, 6, 5, 4, 3, 2, 1, 0]);
  } finally {
    db.close();
  }
});
