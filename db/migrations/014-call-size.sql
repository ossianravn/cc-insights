-- How many characters Claude wrote for a call, how many came back, and how much text stood beside the calls.
-- Counts only: the text itself stays in the transcript.
ALTER TABLE transcript_tool_proposals ADD COLUMN size INTEGER;
ALTER TABLE transcript_tool_results ADD COLUMN size INTEGER;
CREATE TABLE response_text(
 response_id INTEGER NOT NULL REFERENCES transcript_responses(id),record_key TEXT NOT NULL,size INTEGER NOT NULL,
 PRIMARY KEY(response_id,record_key)
) WITHOUT ROWID;
-- Earlier transcripts are read once more for the counts. As in migration 13, an unchanged
-- file revisited only for that must not switch the session's accounting source.
INSERT OR REPLACE INTO coverage_backfill
 SELECT path,file_identity,observed_size,modified_ns FROM ingestion_cursors
 WHERE parser_version<4 AND status IN ('complete','partial');
INSERT INTO ledger_migrations(version) VALUES(14);
