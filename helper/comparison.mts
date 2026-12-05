import type { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { parseComparisonDefinition, type ComparableWork, type ComparisonDefinition, type Period } from '../core/comparisons.ts';
import { evidenceCount, evidenceObject, evidenceText } from '../core/evidence.ts';
import { measure, scopedWork } from '../core/trends.ts';
import { fingerprint } from './assignment.mts';
import { summarizeRequests } from './effort-report.mts';
import { requestPerformance } from './request-performance.mts';

function nullableText(value: unknown) {
  if (value === null) return null;
  const parsed = evidenceText(value);
  if (parsed === null) throw new Error('Invalid comparison request metadata.');
  return parsed;
}

function nullableCount(value: unknown) {
  if (value === null) return null;
  const parsed = evidenceCount(value);
  if (parsed === null) throw new Error('Invalid comparison request count.');
  return parsed;
}

function performance(value: unknown) {
  if (value === undefined) return undefined;
  const row = evidenceObject(value);
  const proposals = evidenceCount(row?.proposals), succeeded = evidenceCount(row?.succeeded), errors = evidenceCount(row?.errors);
  const denied = evidenceCount(row?.denied), other = evidenceCount(row?.other), unresolved = evidenceCount(row?.unresolved);
  if (!row || proposals === null || succeeded === null || errors === null || denied === null || other === null || unresolved === null) {
    throw new Error('Invalid comparison tool counts.');
  }
  return { proposals, succeeded, errors, denied, other, unresolved, turn: nullableText(row.turn) };
}

function supportingRequest(value: unknown) {
  const row = evidenceObject(value);
  if (!row) throw new Error('Invalid supporting request.');
  const id = nullableCount(row.id);
  const endedAt = nullableCount(row.ended_at);
  const model = nullableText(row.model);
  const outcome = nullableText(row.stop_reason);
  const identity = nullableText(row.identity_source);
  const provenance = nullableText(row.effort_state);
  const scope = row.scope;
  if (id === null || id < 1 || endedAt === null || !model || !outcome || !identity || !provenance ||
      (scope !== 'main' && scope !== 'subagent' && scope !== 'unknown')) {
    throw new Error('A supporting request is missing its identity, time, or scope.');
  }
  const input = nullableCount(row.input_tokens);
  const read = nullableCount(row.cache_read_tokens);
  const write = nullableCount(row.cache_write_tokens);
  const output = nullableCount(row.output_tokens);
  const reasoning = nullableCount(row.reasoning_tokens);
  const processed = input === null || read === null || write === null || output === null ? null : input + read + write + output;
  if (reasoning !== null && output !== null && reasoning > output) throw new Error('Invalid exact reasoning count.');
  return {
    id, model, scope, ended_at: endedAt, stop_reason: outcome, identity_source: identity, effort_state: provenance,
    started_at: row.started_at === undefined ? undefined : nullableCount(row.started_at),
    performance: performance(row.performance),
    session_id: nullableText(row.session_id), turn_id: nullableText(row.turn_id),
    effort: typeof row.effort === 'number' ? nullableCount(row.effort) : nullableText(row.effort),
    observed_effort: row.observed_effort === undefined ? undefined
      : typeof row.observed_effort === 'number' ? nullableCount(row.observed_effort) : nullableText(row.observed_effort),
    effort_resolver_version: row.effort_resolver_version === undefined ? undefined : nullableCount(row.effort_resolver_version),
    step_index: nullableCount(row.step_index), prior_context_tokens: nullableCount(row.prior_context_tokens),
    project: nullableText(row.project), client_version: nullableText(row.client_version),
    cached_assignment: nullableText(row.cached_assignment), assignment_state: nullableText(row.assignment_state),
    assignment_match: nullableText(row.assignment_match), reasoning_source: nullableText(row.reasoning_source),
    input_tokens: input, cache_read_tokens: read, cache_write_tokens: write,
    output_tokens: output, reasoning_tokens: reasoning, processed_tokens: processed,
  };
}

export type SupportingRequest = ReturnType<typeof supportingRequest>;

function inPeriod(row: SupportingRequest, period: Period, sessionId?: string) {
  return row.ended_at >= Date.parse(period.start) && row.ended_at < Date.parse(period.end) &&
    (sessionId === undefined || row.session_id === sessionId) &&
    (period.clientVersion === undefined || row.client_version === period.clientVersion) &&
    (period.cachedAssignment === undefined || row.cached_assignment === period.cachedAssignment);
}

function comparable(row: SupportingRequest, filters: ComparableWork) {
  const prior = row.prior_context_tokens;
  const position = row.step_index === null ? 'unknown' : row.step_index === 0 ? 'first' : 'later';
  const selectedEffort = filters.effortEvidence === 'observed' ? row.observed_effort : row.effort;
  const applicable = filters.effortEvidence === 'verified' ? row.effort !== null
    : filters.effortEvidence === 'observed' ? row.observed_effort != null
    : filters.effortEvidence === 'unresolved' ? row.effort === null : true;
  return (filters.model === undefined || row.model === filters.model) &&
    applicable && (filters.effort === undefined || selectedEffort === filters.effort) &&
    (filters.scope === undefined || row.scope === filters.scope) &&
    (filters.project === undefined || row.project === filters.project) &&
    (filters.position === undefined || position === filters.position) &&
    (filters.stopReason === undefined || row.stop_reason === filters.stopReason) &&
    (filters.reasoningCoverage === undefined || (row.reasoning_tokens === null ? 'unknown' : 'exact') === filters.reasoningCoverage) &&
    (filters.minPriorContext === undefined || (prior !== null && prior >= filters.minPriorContext)) &&
    (filters.maxPriorContext === undefined || (prior !== null && prior <= filters.maxPriorContext));
}

function change(baseline: number | null, current: number | null) {
  const absolute = baseline === null || current === null ? null : current - baseline;
  return { absolute, percent: absolute === null || baseline === null || baseline === 0 ? null : 100 * absolute / baseline };
}

function summarizePair(baselineRows: SupportingRequest[], currentRows: SupportingRequest[]) {
  const baseline = summarizeRequests(baselineRows);
  const current = summarizeRequests(currentRows);
  return {
    baseline, current,
    change: {
      meanProcessed: change(baseline.mean_processed, current.mean_processed),
      meanOutput: change(baseline.mean_output, current.mean_output),
      meanExactReasoning: change(baseline.mean_reasoning, current.mean_reasoning),
    },
  };
}

export function comparisonCohort(definition: ComparisonDefinition, rows: SupportingRequest[],
  period: 'baseline' | 'current', filtered: boolean) {
  return rows.filter(row => inPeriod(row, definition[period], definition.sessionId) &&
    (!filtered || comparable(row, definition.comparable)));
}

function compareRows(definition: ComparisonDefinition, rows: SupportingRequest[]) {
  const baseline = comparisonCohort(definition, rows, 'baseline', false);
  const current = comparisonCohort(definition, rows, 'current', false);
  const selectedBaseline = comparisonCohort(definition, rows, 'baseline', true);
  const selectedCurrent = comparisonCohort(definition, rows, 'current', true);
  const metric = definition.metric;
  const mixed = metric ? scopedWork(definition) : null;
  return {
    observed: summarizePair(baseline, current),
    comparable: summarizePair(selectedBaseline, selectedCurrent),
    ...(metric && mixed ? { metric: { baseline: measure(selectedBaseline, metric), current: measure(selectedCurrent, metric),
      allBaseline: measure(comparisonCohort(mixed, baseline, 'baseline', true), metric),
      allCurrent: measure(comparisonCohort(mixed, current, 'current', true), metric) } } : {}),
  };
}

const versions = { version: 1, metricVersion: 1, effortResolverVersion: 2, units: 'tokens' } as const;

export function comparisonChoices(requests: SupportingRequest[], filters: ComparableWork) {
  const { model, effort: _effort, effortEvidence: _evidence, ...selected } = filters;
  const scoped = requests.filter(row => comparable(row, selected));
  const models = [...new Set(scoped.map(row => row.model))].sort();
  const modelRows = scoped.filter(row => model === undefined || row.model === model);
  const efforts = [...new Set(modelRows.map(row => row.effort))].sort((a, b) => String(a).localeCompare(String(b)));
  const observed = [...new Set(modelRows.map(row => row.observed_effort).filter(value => value != null))]
    .sort((a, b) => String(a).localeCompare(String(b)));
  const projects = [...new Set(requests.map(row => row.project).filter(value => value !== null))].sort();
  return { models, efforts, observed, projects };
}

export function comparison(db: DatabaseSync, definition: ComparisonDefinition) {
  const { baseline, current, sessionId } = definition;
  const rows = db.prepare(`
    SELECT id, session_id, turn_id, COALESCE(reported_model, requested_model) AS model, scope, effort, effort_state,
           observed_effort, effort_resolver_version,
           step_index, started_at, ended_at, stop_reason, identity_source, input_tokens, cache_read_tokens, cache_write_tokens,
           output_tokens, reasoning_tokens, reasoning_source, prior_context_tokens,
           observed_project_path AS project, observed_client_version AS client_version,
           assignment_marker AS cached_assignment, assignment_state, assignment_match
    FROM analyzed_requests
    WHERE ((ended_at >= ? AND ended_at < ?) OR (ended_at >= ? AND ended_at < ?))
      AND (? IS NULL OR session_id = ?)
    ORDER BY ended_at, id
  `).iterate(Date.parse(baseline.start), Date.parse(baseline.end), Date.parse(current.start), Date.parse(current.end),
    sessionId ?? null, sessionId ?? null);
  const requests = Array.from(rows, supportingRequest).filter(row =>
    inPeriod(row, baseline, sessionId) || inPeriod(row, current, sessionId));
  if (definition.metric === 'calls' || definition.metric === 'errors' || definition.metric === 'turns') {
    const measured = requestPerformance(db, requests.map(row => row.id));
    for (const row of requests) row.performance = measured.get(row.id);
  }
  return { ...versions, definition, summary: compareRows(definition, requests), requests };
}

export function comparisonFingerprint(artifact: ReturnType<typeof comparison>) {
  return fingerprint(JSON.stringify([parseComparisonDefinition(artifact.definition), artifact.requests]));
}

export function requireComparisonSnapshot(artifact: ReturnType<typeof comparison>, expected: string | undefined) {
  if (expected !== undefined && comparisonFingerprint(artifact) !== expected) {
    throw new Error('Comparison data changed. Return to Trends to use the current requests.');
  }
}

export function saveComparison(db: DatabaseSync, name: string, definition: ComparisonDefinition, expected?: string) {
  const key = evidenceText(name)?.trim();
  if (!key || key.length > 128) throw new Error('Expected a comparison name of at most 128 characters.');
  const artifact = comparison(db, definition);
  requireComparisonSnapshot(artifact, expected);
  db.prepare('INSERT INTO saved_comparisons (name, created_at, payload) VALUES (?, ?, ?)')
    .run(key, Date.now(), JSON.stringify(artifact));
  return { name: key, supportingRequests: artifact.requests.length };
}

export function exportComparison(db: DatabaseSync, name: string) {
  const row = db.prepare('SELECT payload FROM saved_comparisons WHERE name = ?').get(name);
  if (typeof row?.payload !== 'string') throw new Error('Saved comparison was not found.');
  return row.payload;
}

export function replayComparison(value: unknown) {
  const artifact = evidenceObject(value);
  if (artifact?.version !== versions.version || artifact.metricVersion !== versions.metricVersion ||
      (artifact.effortResolverVersion !== 1 && artifact.effortResolverVersion !== versions.effortResolverVersion) ||
      artifact.units !== versions.units ||
      !Array.isArray(artifact.requests)) throw new Error('Unsupported comparison export.');
  const definition = parseComparisonDefinition(artifact.definition);
  const requests = artifact.requests.map(supportingRequest);
  if (new Set(requests.map(row => row.id)).size !== requests.length) throw new Error('Duplicate supporting request in export.');
  if (requests.some(row => !inPeriod(row, definition.baseline, definition.sessionId) &&
      !inPeriod(row, definition.current, definition.sessionId))) throw new Error('A supporting request is outside the saved filters.');
  const summary = compareRows(definition, requests);
  return { ...versions, effortResolverVersion: artifact.effortResolverVersion, definition, summary, supportingRequests: requests.length,
    matchesExport: isDeepStrictEqual(summary, artifact.summary) };
}
