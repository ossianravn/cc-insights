import type { DatabaseSync } from 'node:sqlite';
import type { ToolCounts } from '../core/trends.ts';

export type RequestPerformance = ToolCounts & { turn: string | null };

export function requestPerformance(db: DatabaseSync, ids: readonly number[]) {
  const performance = new Map<number, RequestPerformance>();
  if (!ids.length) return performance;
  const selected=db.prepare(`
    SELECT r.id,r.session_id,r.agent_id,r.proposed_tools,r.transcript_row_id,
      CASE WHEN t.turn_id IS NOT NULL THEN json_array(r.session_id,r.turn_id) END AS turn
    FROM ledger_requests r LEFT JOIN turns t ON r.scope='main' AND t.session_id=r.session_id
      AND t.turn_id=r.turn_id AND t.agent_key=''
    WHERE r.id IN (SELECT value FROM json_each(?))`);
  const archived=db.prepare(`
    SELECT CASE WHEN MIN(t.outcome)=MAX(t.outcome) THEN MIN(t.outcome) ELSE 'conflict' END outcome
    FROM transcript_memberships m JOIN transcript_tool_results t ON t.session_id=m.session_id
    WHERE m.response_id=? AND t.agent_key=? AND t.tool_use_id=?`);
  const native=db.prepare('SELECT outcome FROM tool_calls WHERE session_id=? AND agent_id IS ? AND tool_use_id=?');
  for (const row of selected.iterate(JSON.stringify(ids))) {
    const proposals=new Set<string>(JSON.parse(String(row.proposed_tools)));
    const result:RequestPerformance={turn:row.turn==null?null:String(row.turn),proposals:proposals.size,
      succeeded:0,errors:0,denied:0,other:0,unresolved:0};
    for (const id of proposals) {
      const outcome=row.session_id==null?null:row.transcript_row_id!=null
        ?archived.get(row.transcript_row_id,row.agent_id??'',id)?.outcome
        :native.get(row.session_id,row.agent_id??null,id)?.outcome;
      if (outcome==='succeeded') result.succeeded++;
      else if (outcome==='execution_error') result.errors++;
      else if (outcome==='denied') result.denied++;
      else if (outcome==null||outcome==='unresolved') result.unresolved++;
      else result.other++;
    }
    performance.set(Number(row.id),result);
  }
  return performance;
}
