CREATE TABLE native_proposals(
 native_id INTEGER PRIMARY KEY REFERENCES model_steps(id),
 names TEXT NOT NULL CHECK(json_valid(names)), complete INTEGER NOT NULL
);
INSERT INTO ledger_migrations(version) VALUES(10);
