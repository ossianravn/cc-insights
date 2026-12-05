# Exact reasoning in the request ledger

The live native step remains the accounting record. The enrichment command reads only the transcript files supplied for one recorded session. It groups content blocks by transcript response ID. A match requires the same agent loop, a unique and complete set of tool-use IDs, and agreement on the reported model, stop reason, input, cache read, cache write, and output counts. The transcript must carry the provider request ID and a finalized, valid reasoning count.

The helper stores the source IDs and exact count in a table keyed by the existing request. The request view exposes the transcript source and keeps unresolved counts null. A second import adds no usage. Contradictory verified receipts for a request make its reasoning count unavailable and flag the conflict. Responses with no stable tool ID stay unknown under this rule. The additive migration records its own version and keeps the base database readable and writable by the Phase A helper already installed in Desktop.

## Results on the Phase A turns

| Surface and scope | Model | Effort | Requests | Processed | Output | Known reasoning | Exact coverage |
|---|---|---|---:|---:|---:|---:|---:|
| Terminal main | Sonnet 5.5 | Low | 4 | 18,021 | 449 | 0 | 3/4 |
| Terminal subagent | Sonnet 5.5 | Low | 2 | 5,736 | 157 | 0 | 1/2 |
| Terminal resumed main | Sonnet 5.5 | High | 1 | 4,999 | 7 | Unknown | 0/1 |
| Desktop main | Fable 5.2 | High | 3 | 273,893 | 286 | 57 | 2/3 |

The recorded request count, effort groups, processed totals, and output totals matched the SQLite backup taken before the migration. Across the two sessions that was 10 requests, 302,649 processed tokens, and 899 output tokens. The selected main and subagent transcripts independently reproduced the counts and usage totals for each loop. Five matched responses reported zero reasoning. The Desktop group reported 57 reasoning tokens across the two covered responses, or 57 of the 203 output tokens on those responses.

## Reproduce the checks

- Run `node helper/main.mts enrich-reasoning <session-id> <transcript.jsonl> [subagent-transcript.jsonl ...]`.
- Run `node helper/main.mts report <session-id>` to read request-weighted effort groups. Each metric has its own sample count. Median and p95 use linear interpolation at `p × (n − 1)`.
- Run `node probes/verify-reasoning.mts <pre-migration.sqlite> <session-id> <transcript.jsonl> [subagent-transcript.jsonl ...]` for these complete probe traces. It compares effort groups with the backup, usage with the transcripts, and each persisted reasoning count with its source.
- Run `npm test` and `npm run typecheck` for the migration, duplicate receipts, mismatches, conflicts, provisional usage, and report calculations.
