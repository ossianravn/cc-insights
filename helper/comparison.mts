import type { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { parseComparisonDefinition, type ComparableWork, type ComparisonDefinition, type Period } from '../core/comparisons.ts';
import { evidenceCount, evidenceObject, evidenceText } from '../core/evidence.ts';
import { summarizeRequests } from './effort-report.mts';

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
    session_id: nullableText(row.session_id), turn_id: nullableText(row.turn_id),
    effort: typeof row.effort === 'number' ? nullableCount(row.effort) : nullableText(row.effort),
    step_index: nullableCount(row.step_index), prior_context_tokens: nullableCount(row.prior_context_tokens),
    project: nullableText(row.project), client_version: nullableText(row.client_version),
    cached_assignment: nullableText(row.cached_assignment), assignment_state: nullableText(row.assignment_state),
    assignment_match: nullableText(row.assignment_match), reasoning_source: nullableText(row.reasoning_source),
    input_tokens: input, cache_read_tokens: read, cache_write_tokens: write,
    output_tokens: output, reasoning_tokens: reasoning, processed_tokens: processed,
  };
}

type SupportingRequest = ReturnType<typeof supportingRequest>;

function inPeriod(row: SupportingRequest, period: Period, sessionId?: string) {
  return row.ended_at >= Date.parse(period.start) && row.ended_at < Date.parse(period.end) &&
    (sessionId === undefined || row.session_id === sessionId) &&
    (period.clientVersion === undefined || row.client_version === period.clientVersion) &&
    (period.cachedAssignment === undefined || row.cached_assignment === period.cachedAssignment);
}

function comparable(row: SupportingRequest, filters: ComparableWork) {
  const prior = row.prior_context_tokens;
  const position = row.step_index === null ? 'unknown' : row.step_index === 0 ? 'first' : 'later';
  return (filters.model === undefined || row.model === filters.model) &&
    (filters.effort === undefined || row.effort === filters.effort) &&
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

function compareRows(definition: ComparisonDefinition, rows: SupportingRequest[]) {
  const baseline = rows.filter(row => inPeriod(row, definition.baseline, definition.sessionId));
  const current = rows.filter(row => inPeriod(row, definition.current, definition.sessionId));
  return {
    observed: summarizePair(baseline, current),
    comparable: summarizePair(baseline.filter(row => comparable(row, definition.comparable)),
      current.filter(row => comparable(row, definition.comparable))),
  };
}

const versions = { version: 1, metricVersion: 1, effortResolverVersion: 1, units: 'tokens' } as const;

export function comparison(db: DatabaseSync, definition: ComparisonDefinition) {
  const { baseline, current, sessionId } = definition;
  const rows = db.prepare(`
    SELECT id, session_id, turn_id, COALESCE(reported_model, requested_model) AS model, scope, effort, effort_state,
           step_index, ended_at, stop_reason, identity_source, input_tokens, cache_read_tokens, cache_write_tokens,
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
  return { ...versions, definition, summary: compareRows(definition, requests), requests };
}

export function saveComparison(db: DatabaseSync, name: string, definition: ComparisonDefinition) {
  const key = evidenceText(name)?.trim();
  if (!key || key.length > 128) throw new Error('Expected a comparison name of at most 128 characters.');
  const artifact = comparison(db, definition);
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
      artifact.effortResolverVersion !== versions.effortResolverVersion || artifact.units !== versions.units ||
      !Array.isArray(artifact.requests)) throw new Error('Unsupported comparison export.');
  const definition = parseComparisonDefinition(artifact.definition);
  const requests = artifact.requests.map(supportingRequest);
  if (new Set(requests.map(row => row.id)).size !== requests.length) throw new Error('Duplicate supporting request in export.');
  if (requests.some(row => !inPeriod(row, definition.baseline, definition.sessionId) &&
      !inPeriod(row, definition.current, definition.sessionId))) throw new Error('A supporting request is outside the saved filters.');
  const summary = compareRows(definition, requests);
  return { ...versions, definition, summary, supportingRequests: requests.length,
    matchesExport: isDeepStrictEqual(summary, artifact.summary) };
}
