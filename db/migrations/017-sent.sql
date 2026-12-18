-- What was sent with each request, as Claude Code's logs record it since about October 2026.
-- Settings, names, sizes, hashes and times only. No prompt text, no tool definition text.

-- One row per request to the model. `request_id` is the id of the log's `api-request` record,
-- which the response's record names as its `requestRef`.
CREATE TABLE sent_requests (
    request_id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    agent_id TEXT,
    observed_at INTEGER,
    client_version TEXT,
    query_source TEXT,
    shape_hash TEXT,
    model TEXT,
    effort TEXT,
    max_tokens INTEGER,
    thinking TEXT,
    context_management TEXT,
    beta_set INTEGER REFERENCES sent_beta_sets(id),
    cache TEXT,
    thread TEXT,
    kept_messages INTEGER,
    -- Settings this version of the parser has no column for, as JSON, so that a new one is not lost.
    other_settings TEXT,
    source_path TEXT NOT NULL
) STRICT;
CREATE INDEX sent_requests_shape ON sent_requests(shape_hash);
CREATE INDEX sent_requests_time ON sent_requests(observed_at);
CREATE INDEX sent_requests_source ON sent_requests(query_source, observed_at, session_id);

-- The beta flags of a request: a sorted JSON list, stored once per distinct list.
CREATE TABLE sent_beta_sets (
    id INTEGER PRIMARY KEY,
    flags TEXT NOT NULL UNIQUE
) STRICT;

-- A request shape: one combination of system prompt and tool definitions, under Claude Code's own hash.
-- `source_path` names a log that holds the shape in full, which is where the wording is read from.
CREATE TABLE sent_shapes (
    hash TEXT PRIMARY KEY,
    observed_at INTEGER,
    client_version TEXT,
    system_blocks INTEGER NOT NULL,
    system_size INTEGER NOT NULL,
    tool_count INTEGER NOT NULL,
    tools_size INTEGER NOT NULL,
    source_path TEXT NOT NULL
) STRICT;

-- One system prompt block or one tool definition, by content. Sizes are characters.
CREATE TABLE sent_parts (
    hash TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('system', 'tool')),
    name TEXT,
    origin TEXT,
    server TEXT,
    size INTEGER NOT NULL
) STRICT;

CREATE TABLE sent_shape_parts (
    shape_hash TEXT NOT NULL,
    kind TEXT NOT NULL,
    position INTEGER NOT NULL,
    part_hash TEXT NOT NULL,
    PRIMARY KEY (shape_hash, kind, position)
) STRICT, WITHOUT ROWID;
CREATE INDEX sent_shape_parts_part ON sent_shape_parts(part_hash);

-- What a conversation was set up with: instruction files, the skill listing, MCP servers, deferred tools,
-- agent types. One row per distinct thing seen in a conversation.
CREATE TABLE setup_items (
    session_id TEXT NOT NULL,
    agent_id TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL,
    name TEXT NOT NULL,
    hash TEXT NOT NULL,
    size INTEGER NOT NULL,
    item_count INTEGER,
    detail TEXT,
    observed_at INTEGER,
    PRIMARY KEY (session_id, agent_id, kind, name, hash)
) STRICT, WITHOUT ROWID;
CREATE INDEX setup_items_kind ON setup_items(kind, name, hash);

-- The skills of one listing, stored once per distinct listing (a `setup_items` row of kind 'skills' names it by hash).
CREATE TABLE listed_skills (
    listing_hash TEXT NOT NULL,
    name TEXT NOT NULL,
    digest TEXT NOT NULL,
    PRIMARY KEY (listing_hash, name)
) STRICT, WITHOUT ROWID;

-- The parts of a response's usage the ledger did not keep, and which request it answers.
CREATE TABLE response_details (
    message_id TEXT PRIMARY KEY,
    request_id TEXT,
    speed TEXT,
    service_tier TEXT,
    cache_write_1h INTEGER,
    cache_write_5m INTEGER,
    cache_requested TEXT
) STRICT;
CREATE INDEX response_details_request ON response_details(request_id);

CREATE TABLE compactions (
    record_id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    agent_id TEXT,
    observed_at INTEGER,
    trigger TEXT,
    pre_tokens INTEGER,
    post_tokens INTEGER,
    duration_ms INTEGER
) STRICT;
CREATE INDEX compactions_session ON compactions(session_id);

-- The cost Claude Code itself recorded for a session: its latest figure.
CREATE TABLE session_costs (
    session_id TEXT PRIMARY KEY,
    cost_usd REAL NOT NULL,
    api_ms INTEGER,
    tool_ms INTEGER,
    wall_ms INTEGER,
    lines_added INTEGER,
    lines_removed INTEGER,
    started_at INTEGER
) STRICT;

-- Earlier logs are read once more for these records. As in migrations 13 and 14, an unchanged
-- file revisited only for that must not switch the session's accounting source.
INSERT OR REPLACE INTO coverage_backfill
 SELECT path,file_identity,observed_size,modified_ns FROM ingestion_cursors
 WHERE parser_version<5 AND status IN ('complete','partial');

INSERT INTO ledger_migrations (version) VALUES (17);
