CREATE TABLE native_effort_evidence (
    native_id INTEGER PRIMARY KEY REFERENCES model_steps(id),
    observed_effort TEXT CHECK (json_valid(observed_effort)),
    source TEXT NOT NULL CHECK (source IN ('hook_observed', 'request_boundary'))
) STRICT;

CREATE TABLE transcript_effort_evidence (
    transcript_id INTEGER PRIMARY KEY REFERENCES transcript_responses(id),
    resolver_version INTEGER NOT NULL
) STRICT;

CREATE TABLE transcript_effort_observations (
    transcript_id INTEGER NOT NULL REFERENCES transcript_responses(id),
    observed_effort TEXT NOT NULL CHECK (json_valid(observed_effort)),
    PRIMARY KEY (transcript_id, observed_effort)
) STRICT;

CREATE TABLE transcript_origins (
    transcript_id INTEGER NOT NULL REFERENCES transcript_responses(id),
    session_id TEXT NOT NULL REFERENCES sessions(session_id),
    path TEXT NOT NULL REFERENCES ingestion_cursors(path),
    PRIMARY KEY (transcript_id, session_id, path)
) STRICT;

CREATE INDEX transcript_origins_by_path ON transcript_origins(path);

CREATE TABLE transcript_native_links (
    transcript_id INTEGER PRIMARY KEY REFERENCES transcript_responses(id),
    native_id INTEGER NOT NULL UNIQUE REFERENCES model_steps(id)
) STRICT;

CREATE TABLE capture_state (
    session_id TEXT PRIMARY KEY NOT NULL REFERENCES sessions(session_id),
    transcript_status TEXT CHECK (transcript_status IN ('pending', 'caught_up', 'unavailable')),
    missing_native INTEGER,
    last_write_at INTEGER,
    checked_at INTEGER
) STRICT;

CREATE TABLE capture_gaps (
    id TEXT PRIMARY KEY NOT NULL,
    session_id TEXT NOT NULL REFERENCES sessions(session_id),
    observed_at INTEGER NOT NULL,
    dropped INTEGER NOT NULL CHECK (dropped > 0),
    reason TEXT NOT NULL
) STRICT;

CREATE TRIGGER mark_new_native_response_pending AFTER INSERT ON model_steps
WHEN NEW.stop_reason IS NOT NULL AND (SELECT source FROM session_accounting WHERE session_id = NEW.session_id) = 'transcript'
BEGIN
    INSERT INTO capture_state (session_id, transcript_status) VALUES (NEW.session_id, 'pending')
    ON CONFLICT (session_id) DO UPDATE SET transcript_status = 'pending', missing_native = NULL;
END;

CREATE TRIGGER mark_finalized_native_response_pending AFTER UPDATE OF stop_reason ON model_steps
WHEN OLD.stop_reason IS NULL AND NEW.stop_reason IS NOT NULL
     AND (SELECT source FROM session_accounting WHERE session_id = NEW.session_id) = 'transcript'
BEGIN
    INSERT INTO capture_state (session_id, transcript_status) VALUES (NEW.session_id, 'pending')
    ON CONFLICT (session_id) DO UPDATE SET transcript_status = 'pending', missing_native = NULL;
END;

CREATE VIEW transcript_request_facts AS
SELECT log.id, log.message_id, log.owner_session_id, log.ownership_conflict, log.scope, log.agent_id,
       log.requested_model, log.reported_model, log.stop_reason, log.observed_at, log.project_path, log.client_version,
       json_extract(log.usage, '$.input') AS input_tokens, json_extract(log.usage, '$.cacheRead') AS cache_read_tokens,
       json_extract(log.usage, '$.cacheWrite') AS cache_write_tokens, json_extract(log.usage, '$.output') AS output_tokens,
       json_extract(log.usage, '$.reasoning') AS reasoning_tokens,
       json_extract(log.usage, '$.input') + json_extract(log.usage, '$.cacheRead') +
       json_extract(log.usage, '$.cacheWrite') + json_extract(log.usage, '$.output') AS processed_tokens,
       (SELECT json_group_array(tool_use_id) FROM transcript_tool_proposals WHERE response_id = log.id) AS proposed_tools,
       CASE WHEN EXISTS (SELECT 1 FROM json_each(log.conflicts) WHERE value = 'reasoning') THEN 'conflict' END AS reasoning_issue,
       json_extract(log.effort, '$') AS observed_effort,
       CASE WHEN verified.transcript_id IS NOT NULL THEN json_extract(log.effort, '$') END AS effort,
       CASE
           WHEN EXISTS (SELECT 1 FROM json_each(log.conflicts) WHERE value = 'effort') THEN 'conflict'
           WHEN verified.transcript_id IS NOT NULL AND log.effort IS NOT NULL THEN 'transcript_verified'
           WHEN log.effort IS NOT NULL THEN 'transcript_observed'
           ELSE 'unknown'
       END AS effort_state
FROM transcript_responses AS log LEFT JOIN transcript_effort_evidence AS verified ON verified.transcript_id = log.id
WHERE log.stop_reason IS NOT NULL;

CREATE VIEW transcript_linked_tools AS
SELECT proposal.response_id, proposal.tool_use_id, COALESCE(proposal.name, 'Tool') AS name,
       CASE WHEN MIN(result.outcome) = MAX(result.outcome) THEN MIN(result.outcome) ELSE 'conflict' END AS outcome
FROM transcript_tool_proposals AS proposal
JOIN transcript_responses AS log ON log.id = proposal.response_id
JOIN transcript_memberships AS seen ON seen.response_id = log.id
JOIN transcript_tool_results AS result ON result.tool_use_id = proposal.tool_use_id
   AND result.session_id = seen.session_id AND result.agent_key = COALESCE(log.agent_id, '')
GROUP BY proposal.response_id, proposal.tool_use_id, proposal.name;

DROP VIEW analyzed_requests;
DROP VIEW ledger_tool_outcomes;
DROP VIEW ledger_requests;

CREATE VIEW ledger_requests AS
SELECT key.id, native.session_id, native.turn_id, native.agent_id, native.step_index,
       native.requested_model, native.reported_model,
       CASE WHEN log.effort_state = 'conflict' THEN NULL
            WHEN log.effort IS NOT NULL THEN log.effort
            WHEN evidence.source = 'request_boundary' THEN native.effort END AS effort,
       CASE WHEN log.effort_state = 'conflict' OR log.effort IS NOT NULL THEN log.effort_state
            WHEN evidence.source = 'request_boundary' AND native.effort IS NOT NULL THEN 'request_boundary'
            WHEN evidence.source = 'hook_observed' AND evidence.observed_effort IS NOT NULL THEN 'hook_observed'
            WHEN evidence.native_id IS NULL AND native.effort IS NOT NULL THEN 'legacy_observed'
            ELSE 'unknown' END AS effort_state,
       native.identity_source, native.started_at, native.ended_at, native.stop_reason,
       native.input_tokens, native.cache_read_tokens, native.cache_write_tokens, native.output_tokens,
       native.reasoning_tokens, native.processed_tokens, native.proposed_tools, native.reasoning_source, native.reasoning_issue,
       CASE WHEN native.agent_id IS NULL THEN 'main' ELSE 'subagent' END AS scope,
       log.project_path, log.client_version, NULL AS transcript_row_id,
       CASE WHEN evidence.native_id IS NOT NULL THEN json_extract(evidence.observed_effort, '$')
            ELSE native.effort END AS observed_effort,
       CASE WHEN log.effort IS NOT NULL OR evidence.native_id IS NOT NULL THEN 2 ELSE 1 END AS effort_resolver_version
FROM requests AS native
JOIN ledger_request_ids AS key ON key.native_id = native.id
JOIN session_accounting AS accounting ON accounting.session_id = native.session_id
LEFT JOIN native_effort_evidence AS evidence ON evidence.native_id = native.id
LEFT JOIN transcript_native_links AS link ON link.native_id = native.id
LEFT JOIN transcript_request_facts AS log ON log.id = link.transcript_id AND log.ownership_conflict = 0
WHERE accounting.source = 'native'
UNION ALL
SELECT COALESCE(native_key.id, archive_key.id), CASE WHEN log.ownership_conflict = 0 THEN log.owner_session_id END,
       native.turn_id, log.agent_id, native.step_index, COALESCE(native.requested_model, log.requested_model),
       log.reported_model, log.effort, log.effort_state, 'transcript_response', native.started_at,
       COALESCE(native.ended_at, log.observed_at), log.stop_reason, log.input_tokens,
       log.cache_read_tokens, log.cache_write_tokens, log.output_tokens, log.reasoning_tokens, log.processed_tokens,
       log.proposed_tools, CASE WHEN log.reasoning_tokens IS NOT NULL THEN 'transcript_usage' END,
       log.reasoning_issue, log.scope, CASE WHEN log.ownership_conflict = 0 THEN log.project_path END, log.client_version, log.id,
       COALESCE(json_extract(evidence.observed_effort, '$'), native.effort, log.observed_effort), 2
FROM transcript_request_facts AS log
JOIN ledger_request_ids AS archive_key ON archive_key.transcript_id = log.id
JOIN session_accounting AS accounting ON accounting.session_id = log.owner_session_id
LEFT JOIN transcript_native_links AS link ON link.transcript_id = log.id AND log.ownership_conflict = 0
LEFT JOIN requests AS native ON native.id = link.native_id AND native.session_id = log.owner_session_id
LEFT JOIN ledger_request_ids AS native_key ON native_key.native_id = native.id
LEFT JOIN native_effort_evidence AS evidence ON evidence.native_id = native.id
WHERE accounting.source = 'transcript' AND (
    log.ownership_conflict = 0 OR NOT EXISTS (
        SELECT 1 FROM transcript_memberships AS seen JOIN session_accounting AS owner USING (session_id)
        WHERE seen.response_id = log.id AND owner.source = 'native'
    )
);

CREATE VIEW ledger_tool_outcomes AS
SELECT calls.session_id, calls.name, calls.outcome
FROM tool_calls AS calls LEFT JOIN session_accounting AS accounting USING (session_id)
WHERE COALESCE(accounting.source, 'native') = 'native'
UNION ALL
SELECT log.session_id, tools.name, tools.outcome
FROM ledger_requests AS log JOIN transcript_linked_tools AS tools ON tools.response_id = log.transcript_row_id
WHERE log.session_id IS NOT NULL;

CREATE VIEW analyzed_requests AS
SELECT request.*,
       COALESCE(request.project_path, snapshot.project_path) AS observed_project_path,
       COALESCE(request.client_version, snapshot.client_version) AS observed_client_version,
       snapshot.built_at, snapshot.settings, snapshot.tool_count, snapshot.tool_fingerprint,
       snapshot.entrypoint AS observed_entrypoint, configuration.observed_at AS configuration_observed_at,
       diagnostic.message_count, diagnostic.prior_context_tokens, diagnostic.server_tool_count,
       assignment.id AS assignment_observation_id, assignment.state AS assignment_state,
       assignment.match AS assignment_match, assignment.marker AS assignment_marker,
       assignment.observed_at AS assignment_observed_at, assignment.cache_at AS assignment_cache_at,
       assignment.source AS assignment_source,
       CASE WHEN assignment.state = 'observed' AND assignment.match = 'model_org_entrypoint'
                 AND assignment.cache_at <= request.started_at AND request.started_at - assignment.cache_at <= 86400000
            THEN 'inferred' END AS assignment_association
FROM ledger_requests AS request
JOIN ledger_request_ids AS key ON key.id = request.id
LEFT JOIN request_diagnostics AS diagnostic ON diagnostic.native_id = key.native_id
LEFT JOIN config_observations AS configuration ON configuration.id = diagnostic.config_observation_id
LEFT JOIN config_snapshots AS snapshot ON snapshot.id = configuration.snapshot_id
LEFT JOIN assignment_observations AS assignment ON assignment.id = diagnostic.assignment_observation_id;

INSERT INTO ledger_migrations (version) VALUES (6);
