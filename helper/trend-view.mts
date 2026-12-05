import type { DatabaseSync } from 'node:sqlite';
import type { ComparisonDefinition } from '../core/comparisons.ts';
import type { ComparisonDrilldown } from '../core/views.ts';
import { evidenceText } from '../core/evidence.ts';
import { measure, scopedWork, type ChangeAnnotation, type Metric, type Side, type TrendAnalysis, type TrendPoint } from '../core/trends.ts';
import { changes } from './changes.mts';
import { comparison, comparisonCohort, type SupportingRequest } from './comparison.mts';

const day = 86_400_000;

export function trendCohort(definition: ComparisonDefinition, cohort: ComparisonDrilldown['cohort'],
  level?: ComparisonDrilldown['level']): ComparisonDefinition {
  const filters = definition.comparable;
  switch (cohort) {
    case 'scoped': return scopedWork(definition);
    case 'model': return { ...definition, comparable: { ...filters, effort: undefined, effortEvidence: undefined } };
    case 'unresolved': return { ...definition, comparable: { ...filters, effort: undefined, effortEvidence: 'unresolved' } };
    case 'level': return { ...definition, comparable: { ...filters, effort: level } };
    default: return definition;
  }
}

export function resolveComparison(db: DatabaseSync, definition: ComparisonDefinition, preferredModel: string | null) {
  const first = comparison(db, definition);
  if (!definition.metric) return first;
  const selectedWork = scopedWork(definition);
  const eligible = new Set([...comparisonCohort(selectedWork, first.requests, 'baseline', true),
    ...comparisonCohort(selectedWork, first.requests, 'current', true)].map(row => row.id));
  const candidates = first.requests.filter(row => eligible.has(row.id));
  const model = definition.comparable.model ?? (preferredModel && candidates.some(row => row.model === preferredModel)
    ? preferredModel : candidates.at(-1)?.model ?? preferredModel ?? undefined);
  const models = candidates.filter(row => model === undefined || row.model === model);
  const evidence = definition.comparable.effortEvidence;
  const discovered = evidence === 'observed' ? models.findLast(row => row.observed_effort != null)?.observed_effort
    : evidence === 'verified' ? models.findLast(row => row.effort !== null)?.effort : undefined;
  const effort = definition.comparable.effort ?? discovered ?? undefined;
  if (model === definition.comparable.model && effort === definition.comparable.effort) return first;
  const selected = { ...definition, comparable: { ...definition.comparable, model, effort } };
  return comparison(db, selected);
}

function points(rows: SupportingRequest[], side: Side, period: ComparisonDefinition[Side], metric: Metric,
  individual: boolean): TrendPoint[] {
  if (individual) {
    return rows.map(row => ({ key: `${side}-request-${row.id}`, side, at: row.ended_at, start: row.ended_at,
      end: row.ended_at + 1, requestId: row.id, measure: measure([row], metric) }));
  }
  const start = Date.parse(period.start);
  const end = Date.parse(period.end);
  const step = Math.max(1, Math.ceil((end - start) / (36 * day))) * day;
  const buckets: TrendPoint[] = [];
  let index = 0;
  for (let from = start; from < end; from += step) {
    const to = Math.min(end, from + step);
    const first = index;
    while (index < rows.length && (rows[index]?.ended_at ?? to) < to) index += 1;
    buckets.push({ key: `${side}-bucket-${from}`, side, at: from + (to - from) / 2,
      start: from, end: to, measure: measure(rows.slice(first, index), metric) });
  }
  return buckets;
}

function periodMeasures(rows: SupportingRequest[], metric: Metric) {
  return { requests: rows.length, output: measure(rows, 'output'), processed: measure(rows, 'processed'),
    reasoning: measure(rows, 'reasoning'), selected: measure(rows, metric) };
}

export function analyzeTrends(db: DatabaseSync, definition: ComparisonDefinition, requests: SupportingRequest[]): TrendAnalysis {
  const metric = definition.metric ?? 'output';
  const baseline = comparisonCohort(definition, requests, 'baseline', true);
  const current = comparisonCohort(definition, requests, 'current', true);
  const scoped = trendCohort(definition, 'scoped');
  const allBaseline = comparisonCohort(scoped, requests, 'baseline', true);
  const allCurrent = comparisonCohort(scoped, requests, 'current', true);
  const beforeEffort = trendCohort(definition, 'model');
  const earlierLevels = comparisonCohort(beforeEffort, requests, 'baseline', true);
  const recentLevels = comparisonCohort(beforeEffort, requests, 'current', true);
  const population = [...new Map([...earlierLevels, ...recentLevels].map(row => [row.id, row])).values()];
  const readEffort = (row: SupportingRequest) =>
    definition.comparable.effortEvidence === 'observed' ? row.observed_effort : row.effort;
  const efforts = [...new Set(population.flatMap(row => {
    const effort = readEffort(row);
    return effort == null ? [] : [effort];
  }))].sort((a, b) => String(a).localeCompare(String(b)));
  const levels = efforts.map(effort => ({ effort,
    baseline: measure(earlierLevels.filter(row => readEffort(row) === effort), metric),
    current: measure(recentLevels.filter(row => readEffort(row) === effort), metric),
  }));
  const sessions = [...new Set(population.flatMap(row => row.session_id ?? []))];
  const start = Math.min(Date.parse(definition.baseline.start), Date.parse(definition.current.start));
  const end = Math.max(Date.parse(definition.baseline.end), Date.parse(definition.current.end));
  const annotations = annotationsFor(db, definition, sessions, start, end);
  const individual = metric !== 'turns' && baseline.length + current.length <= 12;
  return {
    individual, baseline: periodMeasures(baseline, metric), current: periodMeasures(current, metric),
    allBaseline: measure(allBaseline, metric), allCurrent: measure(allCurrent, metric),
    modelBaseline: measure(earlierLevels, metric), modelCurrent: measure(recentLevels, metric),
    points: [...points(baseline, 'baseline', definition.baseline, metric, individual),
      ...points(current, 'current', definition.current, metric, individual)],
    levels, annotations,
    effort: {
      resolved: population.filter(row => row.effort !== null).length,
      conflicting: population.filter(row => row.effort_state === 'conflict').length,
      observedOnly: population.filter(row => row.effort === null && row.observed_effort != null &&
        row.effort_state !== 'conflict').length,
      unknown: population.filter(row => row.effort === null && row.observed_effort == null &&
        row.effort_state !== 'conflict').length,
    },
  };
}

function annotationsFor(db: DatabaseSync, definition: ComparisonDefinition, sessions: string[], start: number, end: number) {
  if (!sessions.length) return [];
  const entries = changes(db, definition.sessionId ?? null, 0, 64, { start, end, sessions }).entries.reverse();
  const lastForProject = new Map<string, { version: string; session: string }>();
  const annotations: ChangeAnnotation[] = [];
  for (const event of entries) {
    const { kind, observedAt, sessionId, details } = event;
    if ((kind !== 'configuration' && kind !== 'assignment') || typeof observedAt !== 'number' || typeof sessionId !== 'string') continue;
    if (kind === 'configuration') {
      const project = evidenceText(Reflect.get(details, 'project'));
      const version = evidenceText(Reflect.get(details, 'clientVersion'));
      if (project && version) {
        const earlier = lastForProject.get(project);
        lastForProject.set(project, { version, session: sessionId });
        if (!details.previousVersion && earlier && earlier.session !== sessionId && earlier.version !== version) {
          annotations.push({ key: `${kind}-${event.id}`, at: observedAt, kind,
            details: { ...details, previousVersion: earlier.version, versionAssociation: 'cross-session' } });
          continue;
        }
      }
    } else if (definition.comparable.model && Reflect.get(details, 'model') !== definition.comparable.model) continue;
    annotations.push({ key: `${kind}-${event.id}`, at: observedAt, kind, details });
  }
  return annotations.reverse().slice(0, 16);
}
