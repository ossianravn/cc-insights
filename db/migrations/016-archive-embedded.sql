-- How many bytes of embedded files (images, PDFs) a copy leaves out. NULL: the copy is complete.
ALTER TABLE archive_files ADD COLUMN left_out_bytes INTEGER;

INSERT INTO ledger_migrations (version) VALUES (16);
