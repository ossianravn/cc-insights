CREATE TABLE sessions (
    session_id TEXT PRIMARY KEY NOT NULL,
    entrypoint TEXT
) STRICT;

CREATE TABLE model_steps (
    id INTEGER PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(session_id),
    turn_id TEXT NOT NULL,
    agent_key TEXT NOT NULL,
    step_index INTEGER NOT NULL CHECK (step_index >= 0),
    requested_model TEXT NOT NULL,
    reported_model TEXT,
    effort TEXT,
    started_at INTEGER NOT NULL,
    ended_at INTEGER NOT NULL,
    stop_reason TEXT,
    input_tokens INTEGER CHECK (input_tokens >= 0),
    cache_read_tokens INTEGER CHECK (cache_read_tokens >= 0),
    cache_write_tokens INTEGER CHECK (cache_write_tokens >= 0),
    output_tokens INTEGER CHECK (output_tokens >= 0),
    reasoning_tokens INTEGER CHECK (reasoning_tokens >= 0 AND reasoning_tokens <= output_tokens),
    proposed_tools TEXT NOT NULL,
    UNIQUE (session_id, turn_id, agent_key, step_index)
) STRICT;

CREATE VIEW requests AS
SELECT id, session_id, turn_id, NULLIF(agent_key, '') AS agent_id, step_index,
       requested_model, reported_model, json_extract(effort, '$') AS effort,
       CASE WHEN effort IS NULL THEN 'unknown' ELSE 'client_resolved' END AS effort_state,
       'native_step' AS identity_source, started_at, ended_at, stop_reason,
       input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, reasoning_tokens,
       input_tokens + cache_read_tokens + cache_write_tokens + output_tokens AS processed_tokens,
       proposed_tools
FROM model_steps
WHERE stop_reason IS NOT NULL;

CREATE TABLE turns (
    session_id TEXT NOT NULL REFERENCES sessions(session_id),
    turn_id TEXT NOT NULL,
    agent_key TEXT NOT NULL,
    ended_at INTEGER NOT NULL,
    duration_ms INTEGER NOT NULL CHECK (duration_ms >= 0),
    reason TEXT NOT NULL CHECK (reason IN ('answer', 'aborted', 'refusal', 'error')),
    PRIMARY KEY (session_id, turn_id, agent_key)
) STRICT;

CREATE TABLE tool_calls (
    session_id TEXT NOT NULL REFERENCES sessions(session_id),
    tool_use_id TEXT NOT NULL,
    turn_id TEXT,
    agent_id TEXT,
    name TEXT NOT NULL,
    outcome TEXT NOT NULL CHECK (outcome IN ('succeeded', 'execution_error', 'denied', 'unresolved')),
    started_at INTEGER NOT NULL,
    ended_at INTEGER NOT NULL,
    PRIMARY KEY (session_id, tool_use_id)
) STRICT;
