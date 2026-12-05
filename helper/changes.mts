import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';

type JsonRow = Record<string, SQLOutputValue>;

function storedJson(value: SQLOutputValue | undefined): unknown {
  return typeof value === 'string' ? JSON.parse(value) : null;
}

export function assignmentEvidence(row: JsonRow) {
  if (typeof row.assignment_observed_at !== 'number') return null;
  const cacheAt = typeof row.assignment_cache_at === 'number' ? row.assignment_cache_at : null;
  return {
    marker: row.assignment_marker ?? null,
    state: row.assignment_state ?? 'unavailable',
    match: row.assignment_match ?? null,
    source: row.assignment_source ?? 'cached_config',
    association: row.assignment_association ?? null,
    observedAt: row.assignment_observed_at,
    cacheAt,
    ageMs: cacheAt === null || cacheAt > row.assignment_observed_at ? null : row.assignment_observed_at - cacheAt,
  };
}

export function requestEvidence(db: DatabaseSync, id: number) {
  const row = db.prepare(`
    SELECT request.*, log.message_id, log.provider_request_id
    FROM analyzed_requests AS request LEFT JOIN transcript_responses AS log ON log.id = request.transcript_row_id
    WHERE request.id = ?
  `).get(id);
  if (!row) return null;
  return {
    requestedModel: row.requested_model,
    reportedModel: row.reported_model,
    messageId: row.message_id,
    providerRequestId: row.provider_request_id,
    configurationObservedAt: row.configuration_observed_at,
    entrypoint: row.observed_entrypoint,
    builtAt: row.built_at,
    settings: storedJson(row.settings),
    toolCount: row.tool_count,
    toolFingerprint: row.tool_fingerprint,
    messageCount: row.message_count,
    priorContextTokens: row.prior_context_tokens,
    serverToolCount: row.server_tool_count,
    assignment: assignmentEvidence(row),
  };
}

export function changes(db: DatabaseSync, sessionId: string | null, page: number, pageSize: number) {
  const rows = db.prepare(`
    WITH configuration_changes AS (
      SELECT log.id, log.session_id, log.observed_at, 'configuration' AS kind,
        json_object('project', snapshot.project_path, 'clientVersion', snapshot.client_version,
          'builtAt', snapshot.built_at, 'entrypoint', snapshot.entrypoint, 'settings', json(snapshot.settings),
          'toolCount', snapshot.tool_count, 'toolFingerprint', snapshot.tool_fingerprint) AS details,
        log.snapshot_id AS value,
        LAG(log.snapshot_id) OVER (PARTITION BY log.session_id ORDER BY log.observed_at, log.id) AS previous
      FROM config_observations AS log JOIN config_snapshots AS snapshot ON snapshot.id = log.snapshot_id
      WHERE (:session IS NULL OR log.session_id = :session)
    ), cache_values AS (
      SELECT id, session_id, observed_at, model, entrypoint,
        json_object('model', model, 'entrypoint', entrypoint, 'state', state, 'marker', marker,
          'match', match, 'cacheAt', cache_at, 'source', source) AS details,
        json_array(state, marker, match, organization, environment) AS value
      FROM assignment_observations WHERE (:session IS NULL OR session_id = :session)
    ), assignment_changes AS (
      SELECT id, session_id, observed_at, 'assignment' AS kind, details, value,
        LAG(value) OVER (PARTITION BY session_id, model, entrypoint ORDER BY observed_at, id) AS previous
      FROM cache_values
    ), request_values AS (
      SELECT id, session_id, ended_at AS observed_at,
        json_object('model', COALESCE(reported_model, requested_model), 'effort', effort,
          'effortSource', effort_state) AS details,
        json_array(COALESCE(reported_model, requested_model), effort, effort_state) AS value
      FROM ledger_requests
      WHERE session_id IS NOT NULL AND ended_at IS NOT NULL AND scope = 'main'
        AND (:session IS NULL OR session_id = :session)
    ), request_changes AS (
      SELECT id, session_id, observed_at, 'request' AS kind, details, value,
        LAG(value) OVER (PARTITION BY session_id ORDER BY observed_at, id) AS previous FROM request_values
    ), events AS (
      SELECT * FROM configuration_changes UNION ALL SELECT * FROM assignment_changes UNION ALL SELECT * FROM request_changes
    )
    SELECT id, session_id, observed_at, kind, details
    FROM events WHERE value IS NOT previous ORDER BY observed_at DESC, kind, id DESC
    LIMIT :limit OFFSET :offset
  `).all({ ':session': sessionId, ':limit': pageSize + 1, ':offset': page * pageSize });
  return {
    page, hasMore: rows.length > pageSize,
    entries: rows.slice(0, pageSize).map(row => ({
      id: row.id, sessionId: row.session_id, observedAt: row.observed_at, kind: row.kind, details: storedJson(row.details),
    })),
  };
}
