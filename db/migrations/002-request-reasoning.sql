CREATE TABLE ledger_migrations (
    version INTEGER PRIMARY KEY
) STRICT;

CREATE TABLE request_reasoning (
    request_id INTEGER PRIMARY KEY REFERENCES model_steps(id),
    transcript_message_id TEXT NOT NULL,
    provider_request_id TEXT NOT NULL,
    tokens INTEGER NOT NULL CHECK (tokens >= 0),
    conflicted INTEGER NOT NULL DEFAULT 0 CHECK (conflicted IN (0, 1)),
    UNIQUE (transcript_message_id, provider_request_id)
) STRICT;

DROP VIEW requests;

CREATE VIEW requests AS
SELECT step.id, step.session_id, step.turn_id, NULLIF(step.agent_key, '') AS agent_id,
       step.step_index, step.requested_model, step.reported_model,
       json_extract(step.effort, '$') AS effort,
       CASE WHEN step.effort IS NULL THEN 'unknown' ELSE 'client_resolved' END AS effort_state,
       'native_step' AS identity_source, step.started_at, step.ended_at, step.stop_reason,
       step.input_tokens, step.cache_read_tokens, step.cache_write_tokens, step.output_tokens,
       COALESCE(step.reasoning_tokens, CASE WHEN evidence.conflicted = 0 THEN evidence.tokens END) AS reasoning_tokens,
       step.input_tokens + step.cache_read_tokens + step.cache_write_tokens + step.output_tokens AS processed_tokens,
       step.proposed_tools,
       CASE
           WHEN step.reasoning_tokens IS NOT NULL THEN 'native_usage'
           WHEN evidence.conflicted = 0 THEN 'transcript_tool_use_ids'
       END AS reasoning_source,
       CASE WHEN evidence.conflicted = 1 THEN 'conflict' END AS reasoning_issue
FROM model_steps AS step
LEFT JOIN request_reasoning AS evidence ON evidence.request_id = step.id
WHERE step.stop_reason IS NOT NULL;

INSERT INTO ledger_migrations (version) VALUES (2);
