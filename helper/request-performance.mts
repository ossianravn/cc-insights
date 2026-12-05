import type { DatabaseSync } from 'node:sqlite';
import type { ToolCounts } from '../core/trends.ts';

export type RequestPerformance = ToolCounts & { turn: string | null };

export function requestPerformance(db: DatabaseSync, ids: readonly number[]) {
  const performance = new Map<number, RequestPerformance>();
  const query = db.prepare(`
    WITH selected AS (
      SELECT r.id, r.session_id, r.turn_id, r.scope, r.agent_id, r.proposed_tools, r.transcript_row_id, r.identity_source
      FROM json_each(?) AS wanted JOIN ledger_requests AS r ON r.id = wanted.value
    ), calls AS (
      SELECT r.id, tool.tool_use_id, tool.outcome
      FROM selected AS r JOIN transcript_linked_tools AS tool ON tool.response_id = r.transcript_row_id
      WHERE r.identity_source = 'transcript_response' AND r.session_id IS NOT NULL
      UNION
      SELECT r.id, calls.tool_use_id, calls.outcome
      FROM selected AS r JOIN json_each(r.proposed_tools) AS proposal
      JOIN tool_calls AS calls ON calls.session_id = r.session_id AND calls.agent_id IS r.agent_id
        AND calls.tool_use_id = proposal.value
      WHERE r.identity_source <> 'transcript_response'
    ), counts AS (
      SELECT id, COUNT(*) AS linked,
        SUM(outcome = 'succeeded') AS succeeded, SUM(outcome = 'execution_error') AS errors,
        SUM(outcome = 'denied') AS denied, SUM(outcome = 'unresolved') AS unconfirmed,
        SUM(outcome NOT IN ('succeeded', 'execution_error', 'denied', 'unresolved')) AS other
      FROM calls GROUP BY id
    )
    SELECT r.id, json_array_length(r.proposed_tools) AS proposals,
      COALESCE(c.succeeded, 0) AS succeeded, COALESCE(c.errors, 0) AS errors,
      COALESCE(c.denied, 0) AS denied, COALESCE(c.other, 0) AS other,
      MAX(0, json_array_length(r.proposed_tools) - COALESCE(c.linked, 0)) + COALESCE(c.unconfirmed, 0) AS unresolved,
      CASE WHEN t.turn_id IS NOT NULL THEN json_array(r.session_id, r.turn_id) END AS turn
    FROM selected AS r LEFT JOIN counts AS c ON c.id = r.id
    LEFT JOIN turns AS t ON r.scope = 'main' AND t.session_id = r.session_id AND t.turn_id = r.turn_id AND t.agent_key = ''
  `);
  // Keep the joins bounded even when the date range covers a large archive.
  for (let start = 0; start < ids.length; start += 512) {
    for (const row of query.iterate(JSON.stringify(ids.slice(start, start + 512)))) {
      const { id, proposals, succeeded, errors, denied, other, unresolved, turn } = row;
      if (typeof id !== 'number' || typeof proposals !== 'number' || typeof succeeded !== 'number' ||
          typeof errors !== 'number' || typeof denied !== 'number' || typeof other !== 'number' ||
          typeof unresolved !== 'number' || (turn !== null && typeof turn !== 'string')) {
        throw new Error('Stored request performance is invalid.');
      }
      performance.set(id, { proposals, succeeded, errors, denied, other, unresolved, turn });
    }
  }
  return performance;
}
