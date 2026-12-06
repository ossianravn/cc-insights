import assert from 'node:assert/strict';
import test from 'node:test';
import type { StepObservation } from '../core/observations.ts';
import { appendBatch, openLedger } from '../helper/ledger.mts';
import { allRequests } from '../helper/request-filter.mts';
import { exportRequests, readView, selectedRequests } from '../helper/views.mts';
import { comparison, comparisonCohort } from '../helper/comparison.mts';
import { loadHook } from './hook-harness.mts';

const paneState = loadHook<typeof import('../hooks/pane-state.ts')>('hooks/pane-state.ts');
const pane = loadHook<typeof import('../hooks/pane.tsx')>('hooks/pane.tsx');
const day = 86_400_000;
const comparisonEnd = Date.parse('2026-12-05T00:00:00Z');
const kit = {
  Box: 'Box', Button: 'Button', Text: 'Text', Select: 'Select', Svg: 'Svg', Input: 'Input',
} as unknown as Parameters<typeof pane.insightsPane>[0];

function trendState() {
  const state = paneState.newPaneState();
  state.location = { view: 'compare' };
  state.screen = 'compare';
  const iso = (days: number) => new Date(comparisonEnd - days * day).toISOString();
  state.trend.dates = { baseline: { start: iso(14), end: iso(7) }, current: { start: iso(7), end: iso(0) } };
  return state;
}

function step(index: number, reasoning: number | null): StepObservation {
  return {
    kind: 'step', turnId: 'turn', agentId: null, index, effort: 'high', effortSource: 'request_boundary',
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

test('native comparison controls isolate unchanged effort groups and drill into exactly their export rows', () => {
  const db = openLedger(':memory:');
  try {
    const observations = Array.from({ length: 20 }, (_, index) => {
      const recent = index >= 10;
      const high = recent ? index === 10 : index < 9;
      const endedAt = comparisonEnd - (recent ? 3 : 10) * day + index;
      return { ...step(0, null), turnId: `turn-${index}`, effort: high ? 'high' : 'low', startedAt: endedAt - 5, endedAt,
        usage: { input: 5, cacheRead: 10, cacheWrite: 20, output: high ? 1_000 : 100, reasoning: null } };
    });
    appendBatch(db, { version: 1, sessionId: 'probe', entrypoint: 'terminal', observations });
    const state = trendState();
    const load = () => {
      const reply = readView(db, paneState.viewQuery(state, 'probe'));
      state.presentation = { status: 'ready', reply };
      return reply;
    };
    const pooled = load();
    assert.ok(pooled.view === 'compare' && pooled.analysis);
    assert.deepEqual([pooled.analysis.allBaseline.value, pooled.analysis.allCurrent.value], [910, 190]);
    const choose = renderControl(pane.insightsPane(kit, state, async action => { paneState.navigate(state, action); }), 'effort');
    assert.equal(typeof choose?.onSelect, 'function');
    choose?.onSelect(JSON.stringify('high'));
    const selected = load();
    assert.ok(selected.view === 'compare' && selected.analysis);
    assert.equal(selected.definition.comparable.model, 'claude-sonnet-5-5');
    assert.equal(selected.definition.comparable.effort, 'high');
    assert.deepEqual([selected.summary.comparable.baseline.mean_output, selected.summary.comparable.current.mean_output], [1_000, 1_000]);

    const artifact = comparison(db, selected.definition);
    const expected = comparisonCohort(selected.definition, artifact.requests, 'baseline', true).reverse().map(row => row.id);
    assert.equal(paneState.navigate(state, 'measure:baseline'), true);
    const drilldown = load();
    assert.ok(drilldown.view === 'requests');
    assert.equal(drilldown.total, expected.length);
    assert.equal(drilldown.effortCoverage.requests, 10);
    assert.equal(paneState.navigate(state, 'next'), true);
    const rest = load();
    assert.ok(rest.view === 'requests');
    assert.deepEqual([...drilldown.rows, ...rest.rows].map(row => row.id), expected);
    const query = paneState.viewQuery(state, 'probe');
    assert.ok(query.view === 'requests');
    assert.deepEqual(selectedRequests(db, query).map(row => row.id), expected);
    const late = step(0, null);
    appendBatch(db, { version: 1, sessionId: 'probe', entrypoint: 'terminal', observations: [
      { ...late, turnId: 'late', endedAt: comparisonEnd - day, startedAt: comparisonEnd - day - 10 },
    ] });
    assert.throws(load, /Comparison data changed/);
  } finally { db.close(); }
});

function renderControl(value: unknown, key: string): { onSelect: (value: string) => void } | undefined {
  if (Array.isArray(value)) {
    for (const child of value) {
      const found = renderControl(child, key);
      if (found) return found;
    }
  } else if (value && typeof value === 'object' && 'props' in value) {
    const node = value as { key?: string; props: { onSelect?: (value: string) => void; children?: unknown } };
    const { props } = node;
    if (node.key === key && props.onSelect) return { onSelect: props.onSelect };
    return renderControl(props.children, key);
  }
  return undefined;
}

function renderedText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(renderedText).join('\n');
  const node = value as { props?: { children?: unknown; label?: string } } | null;
  return node?.props ? node.props.label ?? renderedText(node.props.children) : '';
}

test('Desktop draws the Insights pane without scroll data', async () => {
  const { register } = loadHook<{ register: (on: (...args: unknown[]) => void) => void }>('hooks/register.tsx');
  let draw: ((host: unknown, event: unknown) => unknown) | undefined;
  register((name, matcher, callback) => {
    if (name === 'ui.render' && matcher && typeof matcher === 'object' &&
        'requestId' in matcher && matcher.requestId === 'insights-usage' && typeof callback === 'function') {
      draw = (host, event) => callback(host, event);
    }
  });
  assert.ok(draw);
  const tree = await draw({ ui: { resolve: () => kit } }, {
    surface: 'desktop', component: 'Pane', requestId: 'insights-usage',
    props: { title: 'Insights', isFocused: true, bodyColumns: 45, placement: 'dock' },
    viewport: { columns: 45, rows: 35, isFullscreen: true },
  });
  assert.match(renderedText(tree), /Explore[\s\S]*This conversation[\s\S]*Settings[\s\S]*Reading local Claude Code history/);
});

test('the comparison pane labels different known token denominators and effort coverage', () => {
  const db = openLedger(':memory:');
  try {
    const observations = Array.from({ length: 20 }, (_, index) => {
      const recent = index >= 10;
      const endedAt = comparisonEnd - (recent ? 3 : 10) * day + index;
      return { ...step(0, index === 10 ? 0 : null), turnId: `coverage-${index}`,
        effort: index === 0 || recent ? 'high' : null,
        observedEffort: index === 2 ? 'high' : undefined,
        startedAt: endedAt - 5, endedAt,
        usage: index === 0 || recent ? { input: index === 0 ? null : 10, cacheRead: 0, cacheWrite: 0,
          output: 100, reasoning: index === 10 ? 0 : null } : null,
      };
    });
    appendBatch(db, { version: 1, sessionId: 'probe', entrypoint: 'terminal', observations });
    const state = trendState();
    state.presentation = { status: 'ready', reply: readView(db, paneState.viewQuery(state, 'probe')) };
    const screen = renderedText(pane.insightsPane(kit, state, async () => undefined));
    assert.match(screen, /Mean output tokens per request[\s\S]*Current n=10 · 10\/10 requests · previous 100 · n=1 · 1\/1 requests/);
    assert.match(screen, /Mean processed tokens[\s\S]*110[\s\S]*Previous Unavailable · n=10 · 10\/10 requests/);
    assert.match(screen, /Mean reported reasoning\s+0\s+Previous Unavailable · n=1 · 1\/10 requests/);
    assert.match(screen, /11 verified · 1 observed only · 0 conflicting · 8 unknown/);
    assert.match(screen, /Current n=10 · 10\/10 requests · previous n=1 · 1\/10 requests/);
  } finally { db.close(); }
});

test('a sparse reasoning point exports exactly its request and excludes unavailable counts', () => {
  const db = openLedger(':memory:');
  try {
    const first = comparisonEnd - day;
    appendBatch(db, { version: 1, sessionId: 'probe', entrypoint: 'terminal', observations: [
      { ...step(0, 0), startedAt: first - 50, endedAt: first },
      { ...step(1, null), startedAt: first - 50, endedAt: first },
    ] });
    const state = trendState();
    state.trend.metric = 'reasoning';
    const trend = readView(db, paneState.viewQuery(state, 'probe'));
    assert.ok(trend.view === 'compare' && trend.analysis);
    assert.deepEqual(trend.analysis.current.selected, { value: 0, sum: 0, requests: 2, n: 1, covered: 1 });
    const measured = trend.analysis.points.find(point => point.measure.n);
    assert.ok(measured?.requestId);
    state.presentation = { status: 'ready', reply: trend };
    assert.equal(paneState.navigate(state, `point:${measured.key}`), false);
    assert.equal(paneState.navigate(state, 'point-requests'), true);
    const query = paneState.viewQuery(state, 'probe');
    assert.ok(query.view === 'requests');
    assert.deepEqual(selectedRequests(db, query).map(row => [row.id, row.reasoning_tokens]), [[measured.requestId, 0]]);
  } finally { db.close(); }
});
