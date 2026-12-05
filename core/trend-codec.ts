import { evidenceCount, evidenceObject, evidenceText } from './evidence.ts';
import { metrics, type Metric, type Measure, type ToolCounts, type TrendAnalysis, type TrendSelection } from './trends.ts';

function object(value: unknown) {
  const row = evidenceObject(value);
  if (!row) throw new Error('Invalid Insights measurement object.');
  return row;
}

function count(value: unknown) {
  const parsed = evidenceCount(value);
  if (parsed === null) throw new Error('Invalid Insights measurement count.');
  return parsed;
}

function number(value: unknown) {
  if (value === null || typeof value === 'number' && Number.isFinite(value) && value >= 0) return value;
  return invalid();
}

function invalid(): never {
  throw new Error('Invalid Insights trend data.');
}

function text(value: unknown) { return evidenceText(value) ?? invalid(); }

function list<T>(value: unknown, parse: (value: unknown) => T): T[] {
  return Array.isArray(value) ? value.map(parse) : invalid();
}

export function isMetric(value: unknown): value is Metric {
  return metrics.some(metric => metric === value);
}

export function trendSelection(value: unknown): TrendSelection {
  const row = object(value);
  const metric = row.metric === undefined ? undefined : isMetric(row.metric) ? row.metric : invalid();
  const start = row.start === undefined ? undefined : count(row.start);
  const end = row.end === undefined ? undefined : count(row.end);
  if ((start === undefined) !== (end === undefined) || (start !== undefined && end !== undefined && end <= start)) {
    invalid();
  }
  return { metric, start, end, requestId: row.requestId === undefined ? undefined : count(row.requestId) };
}

export function toolCounts(value: unknown): ToolCounts {
  const row = object(value);
  return { proposals: count(row.proposals), succeeded: count(row.succeeded), errors: count(row.errors),
    denied: count(row.denied), other: count(row.other), unresolved: count(row.unresolved) };
}

function measure(value: unknown): Measure {
  const row = object(value);
  return { value: number(row.value), sum: number(row.sum), n: count(row.n), covered: count(row.covered),
    requests: count(row.requests) };
}

function period(value: unknown) {
  const row = object(value);
  return { requests: count(row.requests), output: measure(row.output), processed: measure(row.processed),
    reasoning: measure(row.reasoning), selected: measure(row.selected) };
}

export function trendAnalysis(value: unknown): TrendAnalysis {
  const row = object(value);
  const effort = object(row.effort);
  return { individual: row.individual === true, baseline: period(row.baseline), current: period(row.current),
    allBaseline: measure(row.allBaseline), allCurrent: measure(row.allCurrent),
    modelBaseline: measure(row.modelBaseline), modelCurrent: measure(row.modelCurrent),
    effort: { resolved: count(effort.resolved), observedOnly: count(effort.observedOnly),
      conflicting: count(effort.conflicting), unknown: count(effort.unknown) },
    points: list(row.points, value => {
      const point = object(value);
      if (point.side !== 'baseline' && point.side !== 'current') invalid();
      return { key: text(point.key), side: point.side, at: count(point.at), start: count(point.start), end: count(point.end),
        requestId: point.requestId === undefined ? undefined : count(point.requestId), measure: measure(point.measure) };
    }),
    levels: list(row.levels, value => {
      const level = object(value);
      return { effort: typeof level.effort === 'number' ? count(level.effort) : text(level.effort),
        baseline: measure(level.baseline), current: measure(level.current) };
    }),
    annotations: list(row.annotations, value => {
      const event = object(value);
      if (event.kind !== 'configuration' && event.kind !== 'assignment') invalid();
      return { key: text(event.key), kind: event.kind, at: count(event.at), details: object(event.details) };
    }),
  };
}
