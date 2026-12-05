# Historical import and recovery

The helper imports complete JSONL records from explicitly selected Claude Code transcript files. It writes usage, effort, timestamps, model, project, client version, and tool metadata to the same SQLite ledger used by Now, Requests, and the CLI. It discards prompt text, response text, tool arguments, and tool output.

## Accounting

- The first finalized transcript response establishes transcript accounting for a previously unrecorded conversation. For a conversation with native steps, Insights keeps the native totals until a complete direct transcript source covers those steps. The switch replaces the overlapping accounting source for the whole conversation.
- Unique tool IDs and agreeing finalized usage can link a native request to its transcript receipt. The link preserves its request ID and live diagnostics. A count of compatible receipts guards coverage for the whole-source switch. A receipt dated before a live request cannot cover that request. Timestamps never create a request identity.
- The transcript adapter keys finalized usage by message ID and stores the provider request ID when present. It merges content blocks from the same response. A final receipt replaces provisional usage. Disagreeing final counts or effort values become unknown. Missing fields and reported zero remain distinct.
- Claude Code 2.1.337 writes `requestSessionId` for copied records in a fork. A copied response contributes to the originating conversation. If records with the same message ID disagree on ownership and no explicit owner settles it, the response can contribute only to the overall total and only when its known conversations use transcript accounting.
- Imported tool results link to proposals using transcript membership, agent, and tool ID. Matching copies share one outcome under the original request. Disagreeing results show a conflict. Start time, duration, and native turn or step stay unknown when no matching evidence supplies them.
- Claude Code supplies the active transcript path. Insights catches up that source at startup and after main turns, with bounded retries when the final record arrives late. The Now view and `capture-status` show pending and unavailable sources. Historical directory scans remain explicit imports.

## Recovery

The importer records each source path, parser version, file generation, byte offset, size, modification time, and status. It commits parsed facts and their new offset in one transaction. Other helper processes can retry the same import. A trailing line without a newline waits for a later pass, including when a UTF-8 character is split across writes. Malformed complete records and complete records above 8 MiB are reported as invalid.

A replacement, truncation, changed committed boundary, same-size rewrite with a new modification time, or parser version change causes a replay from the beginning of that file. The importer checks hashes of the first and last 4 KiB of the committed portion. When a selected source disappears, the status becomes missing and prior facts remain queryable. The cursor continues from the last committed byte after interruption.

The collector keeps pending batches in Claude Code's local plugin store until SQLite acknowledges them. Retries reuse stable ledger identities. A full queue records a capture gap, which the helper persists when it becomes available. The capture status reports gaps and the last durable write.

The backup command uses SQLite's online backup API to produce a standalone file while the ledger is open. It requires a new destination. [Import and backup commands](../README.md#import-and-keep-history)

## Phase D verification

Fixture F uses actual helper subprocesses and temporary databases. It covers concurrent writers, lost acknowledgments, a forced transaction rollback, restart, a split UTF-8 line, concurrent import of the same appended bytes, replay, truncation, replacement, deletion, and reopening an online backup.

The live check used synthetic probes from Claude Code terminal 2.1.337 and Desktop 2.1.335, plus their child-agent and fork records. An ordinary terminal resume added one response to the fork. The importer consumed 10,437 appended bytes and continued to associate inherited responses with the original session. Repeating the import consumed zero bytes.

| Test ledger | Completed responses | Processed tokens | Output tokens | Exact reasoning coverage |
|---|---:|---:|---:|---:|
| Transcript-only before resume | 11 | 305,038 | 906 | 11/11 |
| Transcript-only after resume | 12 | 307,512 | 940 | 12/12 |
| Copy of Phase C ledger before import | 10 | 302,649 | 899 | 6/10 |
| Same copy after import | 12 | 307,512 | 940 | 8/12 |

Both ledgers retained the same totals after deletion of the four disposable transcript copies. The Phase C copy retained the original terminal and Desktop totals, including their existing reasoning coverage. The fork itself had two newly generated responses and 41 output tokens. These results record the original Phase D gate. [Corrective verification](phase-e.md#corrective-verification)
