-- An unchanged file revisited only for tool coverage must not switch
-- the session's accounting source. Keep this guard across restarts.
CREATE TABLE coverage_backfill AS
 SELECT path,file_identity,observed_size,modified_ns FROM ingestion_cursors
 WHERE parser_version<3 AND status IN ('complete','partial');
CREATE UNIQUE INDEX coverage_backfill_path ON coverage_backfill(path);
INSERT INTO ledger_migrations(version) VALUES(13);
