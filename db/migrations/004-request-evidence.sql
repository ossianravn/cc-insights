CREATE TABLE config_snapshots (
    id INTEGER PRIMARY KEY,
    fingerprint TEXT NOT NULL UNIQUE,
    environment TEXT NOT NULL,
    client_version TEXT,
    built_at TEXT,
    project_path TEXT,
    entrypoint TEXT,
    settings TEXT NOT NULL CHECK (json_valid(settings)),
    tool_count INTEGER,
    tool_fingerprint TEXT
) STRICT;

CREATE TABLE config_observations (
    id INTEGER PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(session_id),
    snapshot_id INTEGER NOT NULL REFERENCES config_snapshots(id),
    observed_at INTEGER NOT NULL,
    UNIQUE (session_id, observed_at, snapshot_id)
) STRICT;

CREATE TABLE assignment_observations (
    id INTEGER PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(session_id),
    environment TEXT NOT NULL,
    model TEXT NOT NULL,
    entrypoint TEXT,
    organization TEXT,
    observed_at INTEGER NOT NULL,
    cache_at INTEGER,
    state TEXT NOT NULL,
    match TEXT,
    marker TEXT,
    source TEXT NOT NULL DEFAULT 'cached_config' CHECK (source = 'cached_config')
) STRICT;

CREATE TABLE request_diagnostics (
    native_id INTEGER PRIMARY KEY REFERENCES model_steps(id),
    config_observation_id INTEGER REFERENCES config_observations(id),
    assignment_observation_id INTEGER REFERENCES assignment_observations(id),
    message_count INTEGER,
    prior_context_tokens INTEGER,
    server_tool_count INTEGER
) STRICT;

CREATE INDEX assignment_session_time ON assignment_observations(session_id, observed_at);

CREATE VIEW analyzed_requests AS
SELECT request.*,
       COALESCE(request.project_path, snapshot.project_path) AS observed_project_path,
       COALESCE(request.client_version, snapshot.client_version) AS observed_client_version,
       snapshot.built_at, snapshot.settings, snapshot.tool_count, snapshot.tool_fingerprint,
       snapshot.entrypoint AS observed_entrypoint,
       configuration.observed_at AS configuration_observed_at,
       diagnostic.message_count, diagnostic.prior_context_tokens, diagnostic.server_tool_count,
       assignment.id AS assignment_observation_id, assignment.state AS assignment_state,
       assignment.match AS assignment_match, assignment.marker AS assignment_marker,
       assignment.observed_at AS assignment_observed_at, assignment.cache_at AS assignment_cache_at,
       assignment.source AS assignment_source,
       CASE WHEN assignment.state = 'observed' AND assignment.match = 'model_org_entrypoint'
                 AND assignment.cache_at <= request.started_at
                 AND request.started_at - assignment.cache_at <= 86400000
            THEN 'inferred' END AS assignment_association
FROM ledger_requests AS request
JOIN ledger_request_ids AS key ON key.id = request.id
LEFT JOIN request_diagnostics AS diagnostic ON diagnostic.native_id = key.native_id
LEFT JOIN config_observations AS configuration ON configuration.id = diagnostic.config_observation_id
LEFT JOIN config_snapshots AS snapshot ON snapshot.id = configuration.snapshot_id
LEFT JOIN assignment_observations AS assignment ON assignment.id = diagnostic.assignment_observation_id;

CREATE TABLE saved_comparisons (
    name TEXT PRIMARY KEY NOT NULL,
    created_at INTEGER NOT NULL,
    payload TEXT NOT NULL CHECK (json_valid(payload))
) STRICT;

INSERT INTO ledger_migrations (version) VALUES (4);
