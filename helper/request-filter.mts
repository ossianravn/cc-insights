import type { SQLInputValue } from 'node:sqlite';
import type { GroupKey, RequestFilters } from '../core/views.ts';

export const requestModel = 'COALESCE(reported_model, requested_model)';
export const requestScope = 'scope';
export const allRequests: RequestFilters = { sessionId: null, since: null, scope: null };

export function requestFilter(filters: RequestFilters, group: GroupKey | null = null) {
  const clauses: string[] = [];
  const values: SQLInputValue[] = [];
  if (filters.sessionId !== null) {
    clauses.push('session_id = ?');
    values.push(filters.sessionId);
  }
  if (filters.since !== null) {
    clauses.push('ended_at >= ?');
    values.push(filters.since);
  }
  if (filters.until != null) {
    clauses.push('ended_at < ?');
    values.push(filters.until);
  }
  if (filters.scope !== null) {
    clauses.push(`(${requestScope}) = ?`);
    values.push(filters.scope);
  }
  if (group !== null) {
    clauses.push(`${requestModel} = ?`, 'effort IS ?', `(${requestScope}) = ?`);
    values.push(group.model, group.effort, group.scope);
  }
  return { where: clauses.length ? 'WHERE ' + clauses.join(' AND ') : '', values };
}
