-- Copies of the log files, kept after Claude Code deletes the originals.
-- A log that grows keeps its generation; a log that was rewritten starts a new one, and the old copy stays.
CREATE TABLE archive_files (
    path TEXT NOT NULL,
    generation INTEGER NOT NULL CHECK (generation >= 1),
    stored TEXT NOT NULL UNIQUE,
    raw_bytes INTEGER NOT NULL CHECK (raw_bytes >= 0),
    raw_sha256 TEXT NOT NULL,
    stored_bytes INTEGER NOT NULL CHECK (stored_bytes >= 0),
    modified_ns TEXT NOT NULL,
    first_at INTEGER NOT NULL,
    last_at INTEGER NOT NULL,
    PRIMARY KEY (path, generation)
) STRICT;

-- One collector at a time for the whole machine.
CREATE TABLE collector_lock (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    owner TEXT NOT NULL,
    expires INTEGER NOT NULL
) STRICT;

CREATE TABLE collector_runs (
    id INTEGER PRIMARY KEY,
    started_at INTEGER NOT NULL,
    ended_at INTEGER NOT NULL,
    result TEXT NOT NULL CHECK (json_valid(result))
) STRICT;

INSERT INTO ledger_migrations (version) VALUES (15);
