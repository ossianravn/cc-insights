import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import type { RequestFilters } from '../core/views.ts';
import { requestFilter, requestModel, requestScope } from './request-filter.mts';

type UsageRow = Partial<Record<'effort' | 'turn_id' | 'session_id' | 'processed_tokens' | 'output_tokens' |
  'reasoning_tokens', SQLOutputValue>>;
type Dimensions = { model: SQLOutputValue; effort: SQLOutputValue; scope: SQLOutputValue };
type Samples = {
  requests: number;
  observedEffort: number;
  turns: Set<string>;
  sessions: Set<SQLOutputValue>;
  processed: number[];
  output: number[];
  reasoning: number[];
  pairedReasoning: number;
  pairedOutput: number;
  pairedRequests: number;
};

function samples(): Samples {
  return {
    requests: 0,
    observedEffort: 0,
    turns: new Set<string>(),
    sessions: new Set<SQLOutputValue>(),
    processed: [],
    output: [],
    reasoning: [],
    pairedReasoning: 0,
    pairedOutput: 0,
    pairedRequests: 0,
  };
}

function add(sample: Samples, row: UsageRow) {
  sample.requests += 1;
  if (typeof row.effort === 'string' || typeof row.effort === 'number') sample.observedEffort += 1;
  if (typeof row.turn_id === 'string') sample.turns.add(JSON.stringify([row.session_id, row.turn_id]));
  if (typeof row.session_id === 'string') sample.sessions.add(row.session_id);
  if (typeof row.processed_tokens === 'number') sample.processed.push(row.processed_tokens);
  if (typeof row.output_tokens === 'number') sample.output.push(row.output_tokens);
  if (typeof row.reasoning_tokens !== 'number') return;
  sample.reasoning.push(row.reasoning_tokens);
  if (typeof row.output_tokens === 'number') {
    sample.pairedOutput += row.output_tokens;
    sample.pairedReasoning += row.reasoning_tokens;
    sample.pairedRequests += 1;
  }
}

function percentile(sorted: readonly number[], proportion: number): number | null {
  const position = proportion * (sorted.length - 1);
  const lower = sorted[Math.floor(position)];
  const upper = sorted[Math.ceil(position)];
  if (lower === undefined || upper === undefined) return null;
  return lower + (position - Math.floor(position)) * (upper - lower);
}

function distribution(values: number[]) {
  const sum = values.length ? values.reduce((total, value) => total + value, 0) : null;
  values.sort((left, right) => left - right);
  return { count: values.length, sum, mean: sum === null ? null : sum / values.length,
    median: percentile(values, 0.5), p95: percentile(values, 0.95) };
}

function summarize(sample: Samples) {
  const processed = distribution(sample.processed);
  const output = distribution(sample.output);
  const reasoning = distribution(sample.reasoning);
  return {
    requests: sample.requests,
    turns: sample.turns.size,
    sessions: sample.sessions.size,
    observed_effort: sample.observedEffort,
    complete_usage: processed.count,
    processed_tokens: processed.sum,
    mean_processed: processed.mean,
    median_processed: processed.median,
    p95_processed: processed.p95,
    output_usage: output.count,
    output_tokens: output.sum,
    mean_output: output.mean,
    median_output: output.median,
    p95_output: output.p95,
    exact_reasoning: reasoning.count,
    known_reasoning: reasoning.sum,
    mean_reasoning: reasoning.mean,
    median_reasoning: reasoning.median,
    p95_reasoning: reasoning.p95,
    reasoning_share_requests: sample.pairedRequests,
    reasoning_share: sample.pairedOutput === 0 ? null : sample.pairedReasoning / sample.pairedOutput,
  };
}

export function summarizeRequests(rows: Iterable<UsageRow>) {
  const sample = samples();
  for (const row of rows) add(sample, row);
  return summarize(sample);
}

export function effortReport(db: DatabaseSync, filters: RequestFilters) {
  const totals = samples();
  const groups = new Map<string, { dimensions: Dimensions; values: Samples; sources: Map<string, number> }>();
  const { where, values } = requestFilter(filters);
  const rows = db.prepare(`
    SELECT session_id, turn_id, ${requestModel} AS model, effort, effort_state, ${requestScope} AS scope,
           processed_tokens, output_tokens, reasoning_tokens
    FROM ledger_requests ${where}
    ORDER BY model, effort, scope
  `).iterate(...values);
  for (const row of rows) {
    const dimensions = { model: row.model ?? null, effort: row.effort ?? null, scope: row.scope ?? null };
    const key = JSON.stringify(dimensions);
    const group = groups.get(key) ?? { dimensions, values: samples(), sources: new Map<string, number>() };
    const source = typeof row.effort_state === 'string' ? row.effort_state : 'unknown';
    group.sources.set(source, (group.sources.get(source) ?? 0) + 1);
    add(group.values, row);
    add(totals, row);
    groups.set(key, group);
  }
  return { totals: summarize(totals),
    effort: [...groups.values()].map(({ dimensions, values, sources }) => ({
      ...dimensions, ...summarize(values),
      effort_state: sources.size === 1 ? sources.keys().next().value ?? 'unknown' : 'mixed',
      effort_sources: [...sources].map(([state, requests]) => ({ state, requests })),
    })) };
}
