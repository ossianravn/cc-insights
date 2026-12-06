CREATE TABLE history_sources (
 root TEXT PRIMARY KEY, pass INTEGER DEFAULT 0, completed INTEGER, requested INTEGER DEFAULT 1
);
CREATE TABLE history_work (
 id INTEGER PRIMARY KEY AUTOINCREMENT, root TEXT NOT NULL, path TEXT NOT NULL, after_name TEXT,
 UNIQUE(root,path)
);
CREATE TABLE history_files (
 root TEXT, path TEXT, pass INTEGER, issue TEXT, is_file INTEGER, PRIMARY KEY(root,path)
);
CREATE TABLE history_lock (id INTEGER PRIMARY KEY, owner TEXT, expires INTEGER);
CREATE INDEX history_work_root ON history_work(root,id);
CREATE INDEX history_results_tool ON transcript_tool_results(tool_use_id,session_id,agent_key);
INSERT INTO ledger_migrations(version) VALUES(7);
