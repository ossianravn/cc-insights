import type { DatabaseSync } from 'node:sqlite';
import { parseViewReply, request, type ViewQuery } from '../core/views.ts';
import { effortReport } from './effort-report.mts';
import { transaction } from './ledger.mts';
import { allRequests, requestFilter, requestModel, requestScope } from './request-filter.mts';

const requestColumns = `
  id, ${requestModel} AS model, effort, effort_state, ${requestScope} AS scope, step_index,
  started_at, ended_at, stop_reason, input_tokens, cache_read_tokens, cache_write_tokens,
  processed_tokens, output_tokens, reasoning_tokens, reasoning_source, reasoning_issue,
  json_array_length(proposed_tools) AS proposed_count
`;
const counts = `
  COUNT(*) AS requests, COUNT(processed_tokens) AS complete_usage, COUNT(output_tokens) AS output_usage,
  COUNT(reasoning_tokens) AS exact_reasoning, SUM(processed_tokens) AS processed_tokens,
  SUM(output_tokens) AS output_tokens, SUM(reasoning_tokens) AS known_reasoning
`;
const latestFirst = 'ORDER BY ended_at DESC, id DESC';

function pageOf(total: number, requestedPage: number, size: number) {
  const pages = Math.max(1, Math.ceil(total / size));
  const page = Math.min(requestedPage, pages - 1);
  return { total, page, pages };
}

function now(db: DatabaseSync, query: Extract<ViewQuery, { view: 'now' }>) {
  const latest = db.prepare(`
    SELECT ${requestColumns}, turn_id FROM requests
    WHERE session_id = ? AND agent_id IS NULL ${latestFirst} LIMIT 1
  `).get(query.sessionId) ?? null;
  const turnId = query.turnId ?? latest?.turn_id ?? null;
  const summary = db.prepare(`SELECT ${counts} FROM requests WHERE session_id = ?`).get(query.sessionId);
  const turn = turnId === null ? null : db.prepare(`
    SELECT ${counts} FROM requests WHERE session_id = ? AND turn_id = ? AND agent_id IS NULL
  `).get(query.sessionId, turnId);
  const tools = turnId === null ? [] : db.prepare(`
    SELECT name, outcome, COUNT(*) AS count FROM tool_calls
    WHERE session_id = ? AND turn_id = ? AND agent_id IS NULL GROUP BY name, outcome ORDER BY name, outcome
  `).all(query.sessionId, turnId);
  return { view: query.view, latest, summary, turn, tools };
}

function groups(db: DatabaseSync, query: Extract<ViewQuery, { view: 'groups' }>) {
  const result = effortReport(db, query.filters);
  const size = 3;
  const paging = pageOf(result.effort.length, query.page, size);
  const start = paging.page * size;
  return { view: query.view, ...paging, summary: result.totals, groups: result.effort.slice(start, start + size) };
}

function requests(db: DatabaseSync, query: Extract<ViewQuery, { view: 'requests' }>) {
  const { where, values } = requestFilter(query.filters, query.group);
  const total = db.prepare(`SELECT COUNT(*) AS count FROM requests ${where}`).get(...values)?.count;
  if (typeof total !== 'number') throw new Error('Insights could not count requests.');
  const size = 6;
  const paging = pageOf(total, query.page, size);
  const rows = db.prepare(`
    SELECT ${requestColumns} FROM requests ${where} ${latestFirst} LIMIT ? OFFSET ?
  `).all(...values, size, paging.page * size);
  return { view: query.view, ...paging, rows };
}

function detail(db: DatabaseSync, query: Extract<ViewQuery, { view: 'detail' }>) {
  const row = db.prepare(`SELECT ${requestColumns} FROM requests WHERE id = ?`).get(query.id) ?? null;
  const tools = db.prepare(`
    SELECT calls.name, calls.outcome, COUNT(*) AS count
    FROM requests AS request
    JOIN json_each(request.proposed_tools) AS proposal
    JOIN tool_calls AS calls ON calls.tool_use_id = proposal.value
      AND calls.session_id = request.session_id AND calls.agent_id IS request.agent_id
    WHERE request.id = ? GROUP BY calls.name, calls.outcome ORDER BY calls.name, calls.outcome
  `).all(query.id);
  return { view: query.view, row, tools };
}

export function readView(db: DatabaseSync, query: ViewQuery) {
  return transaction(db, () => {
    switch (query.view) {
      case 'now': return parseViewReply({ version: 1, ...now(db, query) });
      case 'groups': return parseViewReply({ version: 1, ...groups(db, query) });
      case 'requests': return parseViewReply({ version: 1, ...requests(db, query) });
      case 'detail': return parseViewReply({ version: 1, ...detail(db, query) });
    }
  }, 'read');
}

export function* exportRequests(db: DatabaseSync, sessionId: string | null) {
  const { where, values } = requestFilter({ ...allRequests, sessionId });
  const rows = db.prepare(`
    SELECT ${requestColumns}, session_id, turn_id FROM requests ${where} ${latestFirst}
  `).iterate(...values);
  for (const row of rows) {
    yield { version: 1, session_id: row.session_id, turn_id: row.turn_id, ...request(row) };
  }
}
