-- The experiment marker of a session, as Claude Code's logs record it. An identifier and nothing else: no record
-- says what it stands for. An empty marker is Claude Code recording that the session had none; a session without
-- a row has no such record.
CREATE TABLE session_experiments (
    session_id TEXT PRIMARY KEY,
    marker TEXT NOT NULL
) STRICT, WITHOUT ROWID;

-- Earlier logs are read once more for these records. As in migration 17, an unchanged file revisited only for
-- that must not switch the session's accounting source.
INSERT OR REPLACE INTO coverage_backfill
 SELECT path,file_identity,observed_size,modified_ns FROM ingestion_cursors
 WHERE parser_version<6 AND status IN ('complete','partial');

INSERT INTO ledger_migrations (version) VALUES (18);
