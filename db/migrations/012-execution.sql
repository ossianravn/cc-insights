CREATE TABLE execution_stage(session_id TEXT,tool_use_id TEXT,ran INTEGER,PRIMARY KEY(session_id,tool_use_id));
INSERT INTO ledger_migrations(version) VALUES(12);
