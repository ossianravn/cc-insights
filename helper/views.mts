import type { DatabaseSync } from 'node:sqlite';
import { parseViewReply, request, type ViewQuery } from '../core/views.ts';
import { selectMeasurements } from '../core/trends.ts';
import { fingerprint } from './assignment.mts';
import { captureStatus } from './capture.mts';
import { assignmentEvidence, changes, requestEvidence } from './changes.mts';
import { comparison, comparisonChoices, comparisonCohort, comparisonFingerprint, requireComparisonSnapshot } from './comparison.mts';
import { effortReport } from './effort-report.mts';
import { transaction } from './ledger.mts';
import { allRequests, requestFilter, requestModel, requestScope } from './request-filter.mts';
import { requestPerformance } from './request-performance.mts';
import { analyzeTrends, resolveComparison, trendCohort } from './trend-view.mts';

type RequestQuery = Extract<ViewQuery, { view: 'requests' }>;
const requestColumns = `
  id, ${requestModel} AS model, effort, effort_state, observed_effort, effort_resolver_version, ${requestScope} AS scope, step_index,
  identity_source, observed_project_path AS project_path, observed_client_version AS client_version,
  started_at, ended_at, stop_reason, input_tokens, cache_read_tokens, cache_write_tokens,
  processed_tokens, output_tokens, reasoning_tokens, reasoning_source, reasoning_issue,
  json_array_length(proposed_tools) AS proposed_count
`;
const counts = `
  COUNT(*) AS requests, COUNT(processed_tokens) AS complete_usage, COUNT(output_tokens) AS output_usage,
  COUNT(effort) AS observed_effort, COUNT(reasoning_tokens) AS exact_reasoning, SUM(processed_tokens) AS processed_tokens,
  SUM(output_tokens) AS output_tokens, SUM(reasoning_tokens) AS known_reasoning
`;
const latestFirst = 'ORDER BY ended_at DESC, id DESC';

function withActivity<T extends { id?: unknown }>(db: DatabaseSync, rows: T[]) {
  const performance = requestPerformance(db, rows.flatMap(row => typeof row.id === 'number' ? [row.id] : []));
  return rows.map(row => ({ ...row, activity: typeof row.id === 'number' ? performance.get(row.id) ?? null : null }));
}

function pageOf(total: number, requestedPage: number, size: number) {
  const pages = Math.max(1, Math.ceil(total / size));
  const page = Math.min(requestedPage, pages - 1);
  return { total, page, pages };
}

function now(db: DatabaseSync, query: Extract<ViewQuery, { view: 'now' }>) {
  const accounting = db.prepare('SELECT source FROM session_accounting WHERE session_id = ?').get(query.sessionId)?.source ?? null;
  const latest = db.prepare(`
    SELECT ${requestColumns}, turn_id, assignment_marker, assignment_state, assignment_match,
      assignment_observed_at, assignment_cache_at, assignment_source, assignment_association
    FROM analyzed_requests
    WHERE session_id = ? AND scope = 'main' ${latestFirst} LIMIT 1
  `).get(query.sessionId) ?? null;
  const turnId = query.turnId ?? latest?.turn_id ?? null;
  const { where, values } = requestFilter({ ...allRequests, sessionId: query.sessionId, scope: query.scope ?? null });
  const summary = db.prepare(`SELECT ${counts} FROM ledger_requests ${where}`).get(...values);
  const recent = db.prepare(`SELECT ${requestColumns} FROM analyzed_requests ${where} ${latestFirst} LIMIT 8`).all(...values);
  const recordedTurn = turnId === null ? null : db.prepare(`
    SELECT ${counts} FROM ledger_requests WHERE session_id = ? AND turn_id = ? AND scope = 'main'
  `).get(query.sessionId, turnId);
  const turn = accounting === 'transcript' && recordedTurn?.requests === 0 ? null : recordedTurn;
  const tools = turnId === null || turn === null ? [] : accounting === 'transcript' ? db.prepare(`
    SELECT t.name, t.outcome, COUNT(*) AS count
    FROM ledger_requests AS r JOIN transcript_linked_tools AS t ON r.transcript_row_id = t.response_id
    WHERE r.session_id = ? AND r.turn_id = ? AND r.scope = 'main' GROUP BY t.name, t.outcome ORDER BY t.name, t.outcome
  `).all(query.sessionId, turnId) : db.prepare(`
    SELECT name, outcome, COUNT(*) AS count FROM tool_calls
    WHERE session_id = ? AND turn_id = ? AND agent_id IS NULL GROUP BY name, outcome ORDER BY name, outcome
  `).all(query.sessionId, turnId);
  const timing = turnId === null ? null : db.prepare(`
    SELECT duration_ms, reason FROM turns WHERE session_id = ? AND turn_id = ? AND agent_key = ''
  `).get(query.sessionId, turnId);
  return { view: query.view, latest: latest ? withActivity(db, [latest])[0] : null, summary, turn, tools, accounting,
    recent: withActivity(db, recent), turnDuration: timing?.duration_ms ?? null, turnReason: timing?.reason ?? null,
    assignment: latest ? assignmentEvidence(latest) : null, capture: captureStatus(db, query.sessionId) };
}

function populationCoverage(db: DatabaseSync, filters: Extract<ViewQuery, { view: 'requests' }>['filters']) {
  const { where, values } = requestFilter(filters);
  return db.prepare(`
    SELECT COUNT(*) AS requests, COUNT(effort) AS resolved,
      COUNT(CASE WHEN effort_state = 'conflict' THEN 1 END) AS conflicts,
      COUNT(CASE WHEN effort IS NULL AND observed_effort IS NOT NULL THEN 1 END) AS observationsOnly
    FROM ledger_requests ${where}
  `).get(...values);
}

function groups(db: DatabaseSync, query: Extract<ViewQuery, { view: 'groups' }>) {
  const result = effortReport(db, query.filters);
  const size = 3;
  const paging = pageOf(result.effort.length, query.page, size);
  const start = paging.page * size;
  return { view: query.view, ...paging, summary: result.totals, groups: result.effort.slice(start, start + size),
    effortCoverage: populationCoverage(db, query.filters) };
}

function comparisonRequests(db: DatabaseSync, drill: NonNullable<RequestQuery['comparison']>) {
  const { definition, period, filtered, fingerprint, selection } = drill;
  const artifact = comparison(db, definition);
  requireComparisonSnapshot(artifact, fingerprint);
  const population = comparisonCohort(definition, artifact.requests, period, false);
  const cohort = filtered || drill.cohort
    ? comparisonCohort(trendCohort(definition, drill.cohort, drill.level), population, period, true) : population;
  const selected = selectMeasurements(cohort, selection);
  return { selected, effortCoverage: {
    requests: population.length, resolved: population.filter(row => row.effort !== null).length,
    conflicts: population.filter(row => row.effort_state === 'conflict').length,
    observationsOnly: population.filter(row => row.effort === null && row.observed_effort != null).length,
  } };
}

function requestSnapshot(db: DatabaseSync, query: RequestQuery, filter: ReturnType<typeof requestFilter>) {
  const { where, values } = filter;
  const row = db.prepare(`
    SELECT COUNT(*) AS count, json_group_array(id ORDER BY id) AS ids FROM ledger_requests ${where}
  `).get(...values);
  if (typeof row?.count !== 'number' || typeof row.ids !== 'string') throw new Error('Insights could not count requests.');
  const current = fingerprint(row.ids);
  if (query.fingerprint && query.fingerprint !== current) throw new Error('The request selection changed. Open the list again.');
  return { total: row.count, fingerprint: current };
}

function requests(db: DatabaseSync, query: RequestQuery) {
  const size = 6;
  if (query.comparison) {
    const { selected, effortCoverage } = comparisonRequests(db, query.comparison);
    const paging = pageOf(selected.length, query.page, size);
    const ids = [...selected].reverse().slice(paging.page * size, (paging.page + 1) * size).map(row => row.id);
    const rows = db.prepare(`
      SELECT ${requestColumns} FROM analyzed_requests WHERE id IN (SELECT value FROM json_each(?)) ${latestFirst}
    `).all(JSON.stringify(ids));
    return { view: query.view, ...paging, rows: withActivity(db, rows), effortCoverage };
  }
  const filter = requestFilter(query.filters, query.group);
  const { where, values } = filter;
  const snapshot = requestSnapshot(db, query, filter);
  const paging = pageOf(snapshot.total, query.page, size);
  const rows = db.prepare(`
    SELECT ${requestColumns} FROM analyzed_requests ${where} ${latestFirst} LIMIT ? OFFSET ?
  `).all(...values, size, paging.page * size);
  return { view: query.view, ...paging, fingerprint: snapshot.fingerprint, rows: withActivity(db, rows),
    effortCoverage: populationCoverage(db, query.filters) };
}

export function selectedRequests(db: DatabaseSync, query: RequestQuery) {
  return transaction(db, () => {
    const selection = query.comparison ? comparisonRequests(db, query.comparison) : null;
    const filter = selection
      ? { where: 'WHERE id IN (SELECT value FROM json_each(?))', values: [JSON.stringify(selection.selected.map(row => row.id))] }
      : requestFilter(query.filters, query.group);
    if (!selection) requestSnapshot(db, query, filter);
    const { where, values } = filter;
    const rows = db.prepare(`
      SELECT ${requestColumns}, session_id, turn_id FROM analyzed_requests ${where} ${latestFirst}
    `).all(...values);
    return withActivity(db, rows).map(row => ({ ...request(row), session_id: row.session_id, turn_id: row.turn_id }));
  }, 'read');
}

function detail(db: DatabaseSync, query: Extract<ViewQuery, { view: 'detail' }>) {
  const row = db.prepare(`SELECT ${requestColumns} FROM analyzed_requests WHERE id = ?`).get(query.id) ?? null;
  const tools = row?.identity_source === 'transcript_response' ? db.prepare(`
    SELECT tool.name, tool.outcome, COUNT(*) AS count
    FROM ledger_requests AS request
    JOIN transcript_linked_tools AS tool ON tool.response_id = request.transcript_row_id
    WHERE request.id = ? AND request.session_id IS NOT NULL
    GROUP BY tool.name, tool.outcome ORDER BY tool.name, tool.outcome
  `).all(query.id) : db.prepare(`
    SELECT calls.name, calls.outcome, COUNT(*) AS count
    FROM ledger_requests AS request
    JOIN json_each(request.proposed_tools) AS proposal
    JOIN tool_calls AS calls ON calls.tool_use_id = proposal.value
      AND calls.session_id = request.session_id AND calls.agent_id IS request.agent_id
    WHERE request.id = ? GROUP BY calls.name, calls.outcome ORDER BY calls.name, calls.outcome
  `).all(query.id);
  return { view: query.view, row: row ? withActivity(db, [row])[0] : null,
    tools, diagnostics: row === null ? null : requestEvidence(db, query.id) };
}

export function readView(db: DatabaseSync, query: ViewQuery) {
  return transaction(db, () => {
    switch (query.view) {
      case 'now': return parseViewReply({ version: 1, ...now(db, query) });
      case 'groups': return parseViewReply({ version: 1, ...groups(db, query) });
      case 'requests': return parseViewReply({ version: 1, ...requests(db, query) });
      case 'detail': return parseViewReply({ version: 1, ...detail(db, query) });
      case 'compare': {
        const preferred = query.activeSession === undefined ? null : db.prepare(`
          SELECT ${requestModel} AS model FROM ledger_requests WHERE session_id = ? AND scope = 'main' ${latestFirst} LIMIT 1
        `).get(query.activeSession)?.model;
        const artifact = resolveComparison(db, query.definition, typeof preferred === 'string' ? preferred : null);
        const { summary, definition, requests } = artifact;
        return parseViewReply({ version: 1, view: query.view, summary, definition,
          choices: comparisonChoices(requests, definition.comparable), fingerprint: comparisonFingerprint(artifact),
          analysis: definition.metric ? analyzeTrends(db, definition, requests) : null,
          capture: query.activeSession ? captureStatus(db, query.activeSession) : null });
      }
      case 'changes':
        return parseViewReply({ version: 1, view: query.view, ...changes(db, query.sessionId, query.page, 5) });
    }
  }, 'read');
}

export function* exportRequests(db: DatabaseSync, sessionId: string | null) {
  const { where, values } = requestFilter({ ...allRequests, sessionId });
  const rows = db.prepare(`
    SELECT ${requestColumns}, session_id, turn_id FROM analyzed_requests ${where} ${latestFirst}
  `).iterate(...values);
  for (const row of rows) {
    const { activity: _activity, ...fields } = request(row);
    yield { version: 1, session_id: typeof row.session_id === 'string' ? row.session_id : null,
      turn_id: typeof row.turn_id === 'string' ? row.turn_id : null, ...fields };
  }
}

const csvColumns = [
  'version', 'id', 'session_id', 'turn_id', 'model', 'effort', 'effort_state', 'observed_effort',
  'effort_resolver_version', 'scope', 'step_index',
  'identity_source', 'client_version', 'project_path', 'started_at', 'ended_at', 'stop_reason',
  'input_tokens', 'cache_read_tokens', 'cache_write_tokens', 'processed_tokens', 'output_tokens',
  'reasoning_tokens', 'reasoning_source', 'reasoning_issue', 'proposed_count',
] as const;

function csvCell(value: string | number | null) {
  if (value === null) return '';
  const text = String(value);
  return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
}

export function* exportRequestCsv(db: DatabaseSync, sessionId: string | null) {
  yield csvColumns.join(',');
  for (const row of exportRequests(db, sessionId)) yield csvColumns.map(column => csvCell(row[column])).join(',');
}
