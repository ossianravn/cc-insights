import { parseComparisonDefinition, type ComparisonDefinition } from './comparisons.ts';
import { configuredSettings, evidenceObject } from './evidence.ts';
import { toolCounts, trendAnalysis, trendSelection } from './trend-codec.ts';
import type { TrendSelection } from './trends.ts';

export type Scope = 'main' | 'subagent' | 'unknown';
export type Effort = string | number | null;
export type RequestFilters = { sessionId: string | null; since: number | null; until?: number | null; scope: Scope | null };
export type GroupKey = { model: string; effort: Effort; scope: Scope };
export type ComparisonDrilldown = {
  definition: ComparisonDefinition; period: 'baseline' | 'current'; filtered: boolean; fingerprint?: string;
  selection?: TrendSelection;
  cohort?: 'model' | 'unresolved' | 'scoped' | 'level';
  level?: Exclude<Effort, null>;
};
export type ViewQuery =
  | { view: 'now'; sessionId: string; turnId: string | null; scope?: Scope | null }
  | { view: 'groups'; filters: RequestFilters; page: number }
  | { view: 'requests'; filters: RequestFilters; group: GroupKey | null; page: number;
      comparison?: ComparisonDrilldown; fingerprint?: string }
  | { view: 'detail'; id: number }
  | { view: 'compare'; definition: ComparisonDefinition; activeSession?: string }
  | { view: 'changes'; sessionId: string | null; page: number };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function record(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new Error('Insights expected a structured view object.');
  }
  return value;
}

function text(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 1024) {
    throw new Error('Insights expected a nonempty metadata string.');
  }
  return value;
}

function count(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error('Insights expected a nonnegative integer.');
  }
  return value;
}

function measure(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new Error('Insights expected a nonnegative measurement.');
  }
  return value;
}

function nullable<T>(value: unknown, parse: (value: unknown) => T): T | null {
  return value === null ? null : parse(value);
}

function list<T>(value: unknown, parse: (value: unknown) => T): T[] {
  if (!Array.isArray(value)) throw new Error('Insights expected a view list.');
  return value.map(parse);
}

function scope(value: unknown): Scope {
  if (value !== 'main' && value !== 'subagent' && value !== 'unknown') throw new Error('Unknown workload scope.');
  return value;
}

function effort(value: unknown): Effort {
  return typeof value === 'number' ? count(value) : nullable(value, text);
}

function group(value: unknown): GroupKey {
  const row = record(value);
  return { model: text(row.model), effort: effort(row.effort), scope: scope(row.scope) };
}

function filters(value: unknown): RequestFilters {
  const row = record(value);
  return {
    sessionId: nullable(row.sessionId, text),
    since: nullable(row.since, count),
    until: row.until === undefined ? null : nullable(row.until, count),
    scope: nullable(row.scope, scope),
  };
}

function comparisonDrilldown(value: unknown): ComparisonDrilldown {
  const row = record(value);
  if ((row.period !== 'baseline' && row.period !== 'current') || typeof row.filtered !== 'boolean') {
    throw new Error('Invalid comparison request selection.');
  }
  const cohort = row.cohort;
  if (cohort !== undefined && cohort !== 'model' && cohort !== 'unresolved' && cohort !== 'scoped' && cohort !== 'level') {
    throw new Error('Invalid comparison request cohort.');
  }
  const level = cohort === 'level' ? effort(row.level) : undefined;
  if (cohort === 'level' && level === null) throw new Error('A thinking level is required.');
  return { definition: parseComparisonDefinition(row.definition), period: row.period, filtered: row.filtered,
    fingerprint: row.fingerprint === undefined ? undefined : text(row.fingerprint),
    selection: row.selection === undefined ? undefined : trendSelection(row.selection), cohort, level: level ?? undefined };
}

export function parseViewQuery(value: unknown): ViewQuery {
  const row = record(value);
  switch (row.view) {
    case 'now':
      return { view: row.view, sessionId: text(row.sessionId), turnId: nullable(row.turnId, text),
        scope: row.scope === undefined ? undefined : nullable(row.scope, scope) };
    case 'groups':
      return { view: row.view, filters: filters(row.filters), page: count(row.page) };
    case 'requests':
      return { view: row.view, filters: filters(row.filters), group: nullable(row.group, group), page: count(row.page),
        comparison: row.comparison === undefined ? undefined : comparisonDrilldown(row.comparison),
        fingerprint: row.fingerprint === undefined ? undefined : text(row.fingerprint) };
    case 'detail':
      return { view: row.view, id: count(row.id) };
    case 'compare':
      return { view: row.view, definition: parseComparisonDefinition(row.definition),
        activeSession: row.activeSession === undefined ? undefined : text(row.activeSession) };
    case 'changes':
      return { view: row.view, sessionId: nullable(row.sessionId, text), page: count(row.page) };
    default:
      throw new Error('Unknown Insights view.');
  }
}

export function totals(value: unknown) {
  const row = record(value);
  return {
    requests: count(row.requests),
    complete_usage: count(row.complete_usage),
    output_usage: count(row.output_usage),
    exact_reasoning: count(row.exact_reasoning),
    observed_effort: count(row.observed_effort),
    processed_tokens: nullable(row.processed_tokens, count),
    output_tokens: nullable(row.output_tokens, count),
    known_reasoning: nullable(row.known_reasoning, count),
  };
}

function groupStats(value: unknown) {
  const row = record(value);
  return { ...group(row), ...totals(row),
    mean_processed: nullable(row.mean_processed, measure),
    mean_output: nullable(row.mean_output, measure),
    mean_reasoning: nullable(row.mean_reasoning, measure),
    median_processed: nullable(row.median_processed, measure),
    median_output: nullable(row.median_output, measure),
    median_reasoning: nullable(row.median_reasoning, measure),
    p95_processed: nullable(row.p95_processed, measure),
    p95_output: nullable(row.p95_output, measure),
    p95_reasoning: nullable(row.p95_reasoning, measure),
    effort_sources: list(row.effort_sources, source => {
      const item = record(source);
      return { state: text(item.state), requests: count(item.requests) };
    }),
  };
}

export function request(value: unknown) {
  const row = record(value);
  return { ...group(row),
    id: count(row.id),
    ended_at: nullable(row.ended_at, count),
    started_at: nullable(row.started_at, count),
    step_index: nullable(row.step_index, count),
    stop_reason: text(row.stop_reason),
    effort_state: text(row.effort_state),
    observed_effort: effort(row.observed_effort),
    effort_resolver_version: count(row.effort_resolver_version),
    identity_source: text(row.identity_source),
    project_path: nullable(row.project_path, text),
    client_version: nullable(row.client_version, text),
    input_tokens: nullable(row.input_tokens, count),
    cache_read_tokens: nullable(row.cache_read_tokens, count),
    cache_write_tokens: nullable(row.cache_write_tokens, count),
    processed_tokens: nullable(row.processed_tokens, count),
    output_tokens: nullable(row.output_tokens, count),
    reasoning_tokens: nullable(row.reasoning_tokens, count),
    reasoning_source: nullable(row.reasoning_source, text),
    reasoning_issue: nullable(row.reasoning_issue, text),
    proposed_count: count(row.proposed_count),
    activity: row.activity === undefined || row.activity === null ? null : toolCounts(row.activity),
  };
}

function tool(value: unknown) {
  const row = record(value);
  return { name: text(row.name), outcome: text(row.outcome), count: count(row.count) };
}

function parsePage(row: Record<string, unknown>) {
  return { page: count(row.page), pages: count(row.pages), total: count(row.total) };
}

function assignment(value: unknown) {
  const row = record(value);
  return {
    marker: nullable(row.marker, text), source: text(row.source), state: text(row.state),
    match: nullable(row.match, text), association: nullable(row.association, text),
    observedAt: count(row.observedAt), cacheAt: nullable(row.cacheAt, count), ageMs: nullable(row.ageMs, count),
  };
}

function diagnostics(value: unknown) {
  const row = record(value);
  const settings = evidenceObject(row.settings);
  return {
    requestedModel: nullable(row.requestedModel, text), reportedModel: nullable(row.reportedModel, text),
    messageId: nullable(row.messageId, text), providerRequestId: nullable(row.providerRequestId, text),
    configurationObservedAt: nullable(row.configurationObservedAt, count), builtAt: nullable(row.builtAt, text),
    entrypoint: nullable(row.entrypoint, text),
    settings: settings && configuredSettings(settings.state === 'observed'
      ? { ...settings, effortLevel: settings.effort, alwaysThinkingEnabled: settings.thinkingEnabled } : null),
    toolCount: nullable(row.toolCount, count), toolFingerprint: nullable(row.toolFingerprint, text),
    messageCount: nullable(row.messageCount, count), priorContextTokens: nullable(row.priorContextTokens, count),
    serverToolCount: nullable(row.serverToolCount, count), assignment: nullable(row.assignment, assignment),
  };
}

function comparisonTotals(value: unknown) {
  const row = record(value);
  return { ...totals(row), turns: count(row.turns), sessions: count(row.sessions),
    mean_processed: nullable(row.mean_processed, measure), mean_output: nullable(row.mean_output, measure),
    median_processed: nullable(row.median_processed ?? null, measure), p95_processed: nullable(row.p95_processed ?? null, measure),
    median_output: nullable(row.median_output ?? null, measure), p95_output: nullable(row.p95_output ?? null, measure),
    median_reasoning: nullable(row.median_reasoning ?? null, measure), p95_reasoning: nullable(row.p95_reasoning ?? null, measure) };
}

function comparisonPair(value: unknown) {
  const row = record(value);
  return { baseline: comparisonTotals(row.baseline), current: comparisonTotals(row.current) };
}

function effortCoverage(value: unknown) {
  const row = record(value);
  return { requests: count(row.requests), resolved: count(row.resolved), conflicts: count(row.conflicts),
    observationsOnly: count(row.observationsOnly) };
}

function capture(value: unknown) {
  const row = record(value);
  return { transcript_status: nullable(row.transcript_status, text), missing_native: nullable(row.missing_native, count),
    last_write_at: nullable(row.last_write_at, count), dropped: count(row.dropped), pending_files: count(row.pending_files),
    imported_files: count(row.imported_files ?? 0), accounting: nullable(row.accounting ?? null, text) };
}

function changeEvent(value: unknown) {
  const row = record(value);
  const kind = row.kind;
  if (kind !== 'configuration' && kind !== 'assignment' && kind !== 'request') throw new Error('Unknown change type.');
  return { id: count(row.id), sessionId: text(row.sessionId), observedAt: count(row.observedAt), kind,
    details: record(row.details) };
}

export function parseViewReply(value: unknown) {
  const row = record(value);
  if (row.version !== 1) throw new Error('Unsupported Insights view protocol.');
  switch (row.view) {
    case 'now':
      if (row.accounting !== null && row.accounting !== 'native' && row.accounting !== 'transcript') {
        throw new Error('Unknown Insights accounting source.');
      }
      return { view: row.view, summary: totals(row.summary), turn: nullable(row.turn, totals),
        latest: nullable(row.latest, request), tools: list(row.tools, tool), accounting: row.accounting,
        assignment: nullable(row.assignment, assignment), capture: capture(row.capture),
        recent: list(row.recent ?? [], request), turnDuration: nullable(row.turnDuration ?? null, count),
        turnReason: nullable(row.turnReason ?? null, text) };
    case 'groups':
      return { view: row.view, ...parsePage(row), summary: totals(row.summary), groups: list(row.groups, groupStats),
        effortCoverage: effortCoverage(row.effortCoverage) };
    case 'requests':
      return { view: row.view, ...parsePage(row), rows: list(row.rows, request), effortCoverage: effortCoverage(row.effortCoverage),
        fingerprint: nullable(row.fingerprint ?? null, text) };
    case 'detail':
      return { view: row.view, row: nullable(row.row, request), tools: list(row.tools, tool),
        diagnostics: nullable(row.diagnostics, diagnostics) };
    case 'compare': {
      const summary = record(row.summary);
      const choices = record(row.choices);
      return { view: row.view, definition: parseComparisonDefinition(row.definition),
        summary: { observed: comparisonPair(summary.observed), comparable: comparisonPair(summary.comparable) },
        choices: { models: list(choices.models, text), efforts: list(choices.efforts, effort),
          observed: list(choices.observed ?? [], effort), projects: list(choices.projects ?? [], text) },
        fingerprint: text(row.fingerprint), analysis: row.analysis == null ? null : trendAnalysis(row.analysis),
        capture: row.capture == null ? null : capture(row.capture) };
    }
    case 'changes':
      if (typeof row.hasMore !== 'boolean') throw new Error('Invalid timeline page.');
      return { view: row.view, page: count(row.page), hasMore: row.hasMore, entries: list(row.entries, changeEvent) };
    default:
      throw new Error('Unknown Insights view reply.');
  }
}

export type ViewReply = ReturnType<typeof parseViewReply>;
export type ViewTotals = ReturnType<typeof totals>;
export type RequestRow = ReturnType<typeof request>;
