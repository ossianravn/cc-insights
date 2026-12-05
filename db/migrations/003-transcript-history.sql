CREATE TABLE session_accounting (
    session_id TEXT PRIMARY KEY NOT NULL REFERENCES sessions(session_id),
    source TEXT NOT NULL CHECK (source IN ('native', 'transcript'))
) STRICT;

INSERT INTO session_accounting (session_id, source)
SELECT DISTINCT session_id, 'native' FROM model_steps;

CREATE TABLE ingestion_cursors (
    path TEXT PRIMARY KEY NOT NULL,
    file_identity TEXT NOT NULL,
    generation INTEGER NOT NULL CHECK (generation >= 1),
    committed_bytes INTEGER NOT NULL CHECK (committed_bytes >= 0),
    observed_size INTEGER NOT NULL CHECK (observed_size >= committed_bytes),
    modified_ns TEXT NOT NULL,
    checkpoint TEXT NOT NULL,
    parser_version INTEGER NOT NULL,
    invalid_rows INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL CHECK (status IN ('complete', 'partial', 'pending', 'missing', 'changed'))
) STRICT;

CREATE TABLE transcript_responses (
    id INTEGER PRIMARY KEY,
    message_id TEXT NOT NULL UNIQUE,
    provider_request_id TEXT,
    owner_session_id TEXT NOT NULL REFERENCES sessions(session_id),
    explicit_owner INTEGER NOT NULL CHECK (explicit_owner IN (0, 1)),
    ownership_conflict INTEGER NOT NULL DEFAULT 0 CHECK (ownership_conflict IN (0, 1)),
    agent_id TEXT,
    scope TEXT NOT NULL CHECK (scope IN ('main', 'subagent', 'unknown')),
    requested_model TEXT,
    reported_model TEXT NOT NULL,
    effort TEXT,
    observed_at INTEGER,
    stop_reason TEXT,
    usage TEXT NOT NULL,
    conflicts TEXT NOT NULL DEFAULT '[]',
    project_path TEXT,
    client_version TEXT,
    source_path TEXT NOT NULL REFERENCES ingestion_cursors(path),
    source_record_id TEXT
) STRICT;

CREATE TABLE transcript_memberships (
    response_id INTEGER NOT NULL REFERENCES transcript_responses(id),
    session_id TEXT NOT NULL REFERENCES sessions(session_id),
    PRIMARY KEY (response_id, session_id)
) STRICT;

CREATE TABLE transcript_tool_proposals (
    response_id INTEGER NOT NULL REFERENCES transcript_responses(id),
    tool_use_id TEXT NOT NULL,
    name TEXT,
    PRIMARY KEY (response_id, tool_use_id)
) STRICT;

CREATE TABLE transcript_tool_results (
    session_id TEXT NOT NULL REFERENCES sessions(session_id),
    agent_key TEXT NOT NULL,
    tool_use_id TEXT NOT NULL,
    outcome TEXT NOT NULL CHECK (outcome IN ('succeeded', 'reported_error', 'conflict')),
    PRIMARY KEY (session_id, agent_key, tool_use_id)
) STRICT;

CREATE TABLE ledger_request_ids (
    id INTEGER PRIMARY KEY,
    native_id INTEGER UNIQUE REFERENCES model_steps(id),
    transcript_id INTEGER UNIQUE REFERENCES transcript_responses(id),
    CHECK ((native_id IS NULL) <> (transcript_id IS NULL))
) STRICT;

INSERT INTO ledger_request_ids (id, native_id) SELECT id, id FROM model_steps;

CREATE TRIGGER register_native_step AFTER INSERT ON model_steps BEGIN
    INSERT INTO session_accounting (session_id, source) VALUES (NEW.session_id, 'native')
    ON CONFLICT (session_id) DO NOTHING;
    INSERT INTO ledger_request_ids (native_id) VALUES (NEW.id);
END;

CREATE TRIGGER register_transcript_response AFTER INSERT ON transcript_responses BEGIN
    INSERT INTO ledger_request_ids (transcript_id) VALUES (NEW.id);
END;

CREATE INDEX transcript_owner ON transcript_responses (owner_session_id, observed_at DESC);

CREATE VIEW ledger_requests AS
SELECT key.id, native.session_id, native.turn_id, native.agent_id, native.step_index,
       native.requested_model, native.reported_model, native.effort, native.effort_state,
       native.identity_source, native.started_at, native.ended_at, native.stop_reason,
       native.input_tokens, native.cache_read_tokens, native.cache_write_tokens, native.output_tokens,
       native.reasoning_tokens, native.processed_tokens, native.proposed_tools, native.reasoning_source,
       native.reasoning_issue, CASE WHEN native.agent_id IS NULL THEN 'main' ELSE 'subagent' END AS scope,
       NULL AS project_path, NULL AS client_version, NULL AS transcript_row_id
FROM requests AS native
JOIN ledger_request_ids AS key ON key.native_id = native.id
JOIN session_accounting AS accounting ON accounting.session_id = native.session_id
WHERE accounting.source = 'native'
UNION ALL
SELECT key.id, CASE WHEN log.ownership_conflict = 0 THEN log.owner_session_id END,
       NULL, log.agent_id, NULL, log.requested_model, log.reported_model, json_extract(log.effort, '$'),
       CASE
           WHEN EXISTS (SELECT 1 FROM json_each(log.conflicts) WHERE value = 'effort') THEN 'conflict'
           WHEN log.effort IS NOT NULL THEN 'transcript_observed'
           ELSE 'unknown'
       END,
       'transcript_response', NULL, log.observed_at, log.stop_reason,
       json_extract(log.usage, '$.input'), json_extract(log.usage, '$.cacheRead'),
       json_extract(log.usage, '$.cacheWrite'), json_extract(log.usage, '$.output'), json_extract(log.usage, '$.reasoning'),
       json_extract(log.usage, '$.input') + json_extract(log.usage, '$.cacheRead') +
       json_extract(log.usage, '$.cacheWrite') + json_extract(log.usage, '$.output'),
       (SELECT json_group_array(tool_use_id) FROM transcript_tool_proposals WHERE response_id = log.id),
       CASE WHEN json_extract(log.usage, '$.reasoning') IS NOT NULL THEN 'transcript_usage' END,
       CASE WHEN EXISTS (SELECT 1 FROM json_each(log.conflicts) WHERE value = 'reasoning') THEN 'conflict' END,
       log.scope, CASE WHEN log.ownership_conflict = 0 THEN log.project_path END, log.client_version, log.id
FROM transcript_responses AS log
JOIN ledger_request_ids AS key ON key.transcript_id = log.id
JOIN session_accounting AS accounting ON accounting.session_id = log.owner_session_id
WHERE log.stop_reason IS NOT NULL AND (
    (log.ownership_conflict = 0 AND accounting.source = 'transcript') OR
    (log.ownership_conflict = 1 AND accounting.source = 'transcript' AND NOT EXISTS (
        SELECT 1 FROM transcript_memberships AS seen JOIN session_accounting AS owner USING (session_id)
        WHERE seen.response_id = log.id AND owner.source = 'native'
    ))
);

CREATE VIEW ledger_tool_outcomes AS
SELECT calls.session_id, calls.name, calls.outcome
FROM tool_calls AS calls
LEFT JOIN session_accounting AS accounting USING (session_id)
WHERE COALESCE(accounting.source, 'native') = 'native'
UNION ALL
SELECT log.session_id, COALESCE(proposal.name, 'Tool'), result.outcome
FROM ledger_requests AS log
JOIN transcript_tool_proposals AS proposal ON proposal.response_id = log.transcript_row_id
JOIN transcript_tool_results AS result ON result.tool_use_id = proposal.tool_use_id
  AND result.session_id = log.session_id AND result.agent_key = COALESCE(log.agent_id, '')
GROUP BY log.session_id, result.agent_key, proposal.tool_use_id, proposal.name, result.outcome;

INSERT INTO ledger_migrations (version) VALUES (3);
