-- Discovery replaces inventory entries even when no request changed.
DROP TRIGGER rev_history_files_INSERT;
DROP TRIGGER rev_history_files_UPDATE;
DROP TRIGGER rev_history_files_DELETE;
CREATE TRIGGER new_source_membership BEFORE INSERT ON history_files
WHEN NEW.is_file=1 AND NOT EXISTS(SELECT 1 FROM history_files WHERE root=NEW.root AND path=NEW.path AND is_file=1)
BEGIN UPDATE explore_revision SET n=n+1; END;
CREATE INDEX history_file_membership ON history_files(path,root);
INSERT INTO ledger_migrations(version) VALUES(9);
