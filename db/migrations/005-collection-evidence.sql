CREATE TABLE reasoning_conflict_receipts (
    request_id INTEGER NOT NULL REFERENCES request_reasoning(request_id),
    receipt TEXT NOT NULL CHECK (json_valid(receipt)),
    PRIMARY KEY (request_id, receipt)
) STRICT;

INSERT INTO ledger_migrations (version) VALUES (5);
