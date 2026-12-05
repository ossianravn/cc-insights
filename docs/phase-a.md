# Claude Code compatibility probes

## Accounting decision

Use the native finalized step result for the first live ledger. The installed terminal declarations give the collector a conversation ID, a turn ID, a step index, and a subagent ID when applicable. They expose model usage and the client-resolved effort. The result has no provider request or message ID. The ledger uses the native step identity once and records its visibility as `native_step`. A step with no stop reason stays outside finalized-request counts. Turn totals add no usage.

The terminal and Desktop ship separate engines. The terminal initially generated declarations on 2.1.325 and auto-updated to 2.1.337 before the recorded probe. The Desktop distribution present on disk included 2.1.335. The shared transport uses the one-shot process API and checks the helper's acknowledgment after SQLite commits. The persistent process API was introduced in 2.1.336. [Mod APIs](https://code.claude.com/docs/en/plugins/mods/api)

To inspect the installed contract, run `rg --no-ignore -n "TurnStepInput|SessionInfo" .claude-plugin/types/claude-code/index.d.ts`. Searching the ignored generated directory with `--hidden` alone skips it.

## Terminal evidence

On Windows, run `./probes/terminal.ps1` from the repository. It checks the helper with a local command, asks Sonnet to read a deliberately missing file and a fixture, delegates a foreground read, then resumes the same conversation at a higher effort.

The recorded 2.1.337 run produced four low-effort main-thread responses and two low-effort subagent responses during the first prompt. The high-effort follow-up added one response. Reopening the ledger returned seven requests, 28,756 processed tokens, and 613 output tokens. The ledger recorded one real Read error, two successful Reads, and one successful Agent call.

Run `node probes/compare-transcript.mts <session-id> <probe-transcript-path>` against the synthetic session's JSONL file to check the joins. The transcript contained five unique main-thread responses, each with a provider request ID and an exact reasoning count. On three responses, unique tool-use IDs linked the transcript response to the native step. The two responses without tool calls lacked a deterministic join. Phase B implements this enrichment route. [Matching rules and verified results](phase-b.md)

## Desktop check

Install the local marketplace plugin for this workspace with `claude plugin install cc-insights --scope local --marketplace .`. Open the same folder in a local Claude Desktop Code session. Check the engine in `/status`. Use `/insights-probe pane` to open the status pane and close it before asking Claude to read `probes/fixture.txt`. Run `/insights-probe` to check the committed request and tool counts in SQLite.

The recorded Windows Desktop session ran 2.1.335 and committed three high-effort Fable responses with the pane closed. One read failed and one succeeded. The helper returned the committed counts from SQLite, and the native pane opened and closed. The collector hook observed the `api_request` telemetry event. Correlation with telemetry was outside this check.

## Coverage limits

The prototype records native step completions, tool executions, and turn outcomes. It has no physical-attempt accounting or historical importer yet. It observes collector telemetry event names when they are delivered, and does not change any telemetry destination. Managed installations require a separate validation with the guard active. [Claude Code mod management](https://code.claude.com/docs/en/plugins/mods/admin)
