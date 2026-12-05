import type { ComparisonDefinition } from './comparisons.ts';

export const metrics = ['output', 'processed', 'reasoning', 'calls', 'errors', 'duration', 'turns'] as const;
export type Metric = typeof metrics[number];
export type Side = 'baseline' | 'current';
export type EffortEvidence = 'verified' | 'observed' | 'unresolved';

export type ToolCounts = {
  proposals: number;
  succeeded: number;
  errors: number;
  denied: number;
  other: number;
  unresolved: number;
};

export type Measurement = {
  id: number;
  ended_at: number;
  started_at?: number | null;
  output_tokens: number | null;
  processed_tokens: number | null;
  reasoning_tokens: number | null;
  performance?: ToolCounts & { turn: string | null };
};

export type Measure = {
  value: number | null;
  sum: number | null;
  n: number;
  covered: number;
  requests: number;
};

export type TrendPeriod = {
  requests: number;
  output: Measure;
  processed: Measure;
  reasoning: Measure;
  selected: Measure;
};

export type TrendPoint = {
  key: string;
  side: Side;
  at: number;
  start: number;
  end: number;
  requestId?: number;
  measure: Measure;
};

export type TrendSelection = {
  metric?: Metric;
  start?: number;
  end?: number;
  requestId?: number;
};

export type ChangeAnnotation = {
  key: string;
  at: number;
  kind: 'configuration' | 'assignment';
  details: Record<string, unknown>;
};

export type TrendAnalysis = {
  individual: boolean;
  baseline: TrendPeriod;
  current: TrendPeriod;
  allBaseline: Measure;
  allCurrent: Measure;
  modelBaseline: Measure;
  modelCurrent: Measure;
  points: TrendPoint[];
  levels: { effort: string | number; baseline: Measure; current: Measure }[];
  effort: { resolved: number; observedOnly: number; conflicting: number; unknown: number };
  annotations: ChangeAnnotation[];
};

export const metricNames: Record<Metric, string> = {
  output: 'Output tokens', processed: 'Processed tokens', reasoning: 'Reported reasoning tokens',
  calls: 'Completed tool calls', errors: 'Tool-error rate', duration: 'Request duration', turns: 'Requests per recorded turn',
};

export function scopedWork(definition: ComparisonDefinition): ComparisonDefinition {
  return { ...definition, comparable: {
    ...definition.comparable, model: undefined, effort: undefined, effortEvidence: undefined,
  } };
}

function completedTools(row: Measurement) {
  const tool = row.performance;
  if (!tool || tool.other > 0 || tool.unresolved > 0) return null;
  return tool.succeeded + tool.errors;
}

function duration(row: Measurement) {
  return row.started_at == null || row.ended_at < row.started_at ? null : row.ended_at - row.started_at;
}

function perRequest(metric: Metric, row: Measurement) {
  switch (metric) {
    case 'output': return row.output_tokens;
    case 'processed': return row.processed_tokens;
    case 'reasoning': return row.reasoning_tokens;
    case 'duration': return duration(row);
    case 'calls': return completedTools(row);
    // These measurements contribute through their own denominators.
    case 'errors': return row.performance && row.performance.succeeded + row.performance.errors > 0 ? row.performance.errors : null;
    case 'turns': return row.performance?.turn ? 1 : null;
  }
}

export function measure(rows: readonly Measurement[], metric: Metric): Measure {
  let sum = 0;
  let covered = 0;
  let executions = 0;
  const turns = new Set<string>();
  for (const row of rows) {
    const value = perRequest(metric, row);
    if (value === null) continue;
    sum += value;
    covered += 1;
    if (metric === 'errors' && row.performance) executions += row.performance.succeeded + row.performance.errors;
    if (metric === 'turns' && row.performance?.turn) turns.add(row.performance.turn);
  }
  const n = metric === 'errors' ? executions : metric === 'turns' ? turns.size : covered;
  return { value: n === 0 ? null : sum / n, sum: covered === 0 ? null : sum, n, covered, requests: rows.length };
}

export function selectMeasurements<T extends Measurement>(rows: readonly T[], selection: TrendSelection | undefined): T[] {
  if (selection === undefined) return [...rows];
  return rows.filter(row => (selection.requestId === undefined || row.id === selection.requestId) &&
    (selection.start === undefined || row.ended_at >= selection.start) &&
    (selection.end === undefined || row.ended_at < selection.end) &&
    (selection.metric === undefined || perRequest(selection.metric, row) !== null));
}
