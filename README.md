# Claude Code Insights

Claude Code Insights records request usage, effort, and tool outcomes to local SQLite. It groups completed responses by recorded effort and keeps missing usage visible. It collects live data with the pane closed and can import older Claude Code transcripts.

## Try the development build

- Install Node.js 24 and make `node` available to the Claude Code engine, or set `CC_INSIGHTS_NODE` to an absolute Node executable path.
- Run `claude --plugin-dir .` from the repository. Enter `/cc-insights` to open Now or `/cc-insights requests` to open Requests.
- In the pane, select an effort group to browse its responses. Select a response for its input, cache, output, exact reasoning evidence, and tool outcomes.
- Run `/insights-probe` for persistence diagnostics. Run `node helper/main.mts report [session-id]` for totals or `node helper/main.mts export [session-id]` for versioned JSONL request records.
- Run `npm test`, `npm run typecheck`, and `claude plugin validate .` to check the local build.

On Windows, the database defaults to `%LOCALAPPDATA%/cc-insights/insights.sqlite`. Set `CC_INSIGHTS_DATA_DIR` to an absolute directory to override the default. The ledger contains metadata and counts. It stores tool names and stable tool IDs without storing tool arguments, prompt text, or response text.

## Add exact reasoning counts

Run `node helper/main.mts enrich-reasoning <session-id> <transcript.jsonl> [subagent-transcript.jsonl ...]` with the paths for a recorded session. The helper adds counts when the transcript proves a unique tool-ID match in the same conversation and agent loop and agrees with the recorded final usage. Unmatched counts remain unknown. Repeating the command with the same files leaves the totals unchanged.

The report includes the count of requests with exact reasoning and the sum over those requests. Reasoning share uses the output tokens from that same set of requests. [Matching rules and verified results](docs/phase-b.md)

In Claude Code, `/cc-insights enrich` uses the active conversation's transcript and includes its subagent files when present.

## Explain changes and compare periods

Open `/cc-insights changes` for configuration, resolved model and effort, and cached assignment observations. Open `/cc-insights compare` to compare adjacent periods, narrow to main-thread or subagent work, and open the requests that contribute to each period.

The helper can save a comparison and export its exact supporting requests. Use `replay-comparison` to reproduce the exported results without the live ledger. [Comparison definitions and commands](docs/phase-e.md)

## Import and keep history

Run `node helper/main.mts import <transcript.jsonl-or-directory> [...]` to import selected sources, or `node helper/main.mts import --projects` to scan your Claude Code projects directory. The latter uses `CLAUDE_CONFIG_DIR` when set and otherwise starts at `~/.claude/projects`. For a conversation that ran subagents, include its subagent files or select the project directory.

Run the same import command to pick up appended records. Use `node helper/main.mts import-status` to see incomplete or missing files, archived responses, and the number of sessions where native records already supply the totals. Now and Requests use the same ledger as the CLI.

An unrecorded conversation can use its transcript as the source for usage. Run import again after resuming one of those conversations to include new responses. A conversation that already has native records keeps them as its accounting source. To report the full transcript for such a conversation, import it into a separate ledger using `CC_INSIGHTS_DATA_DIR`. [Import rules and verified results](docs/phase-d.md)

Ingested history stays in SQLite after Claude Code removes the original logs. Run `node helper/main.mts backup <new-sqlite-file>` for a standalone SQLite snapshot, or use `export` for JSONL response records. To delete the Insights history, close the sessions using the ledger and remove its data directory.

The same ledger supplies the [Now and Requests views](docs/phase-c.md).
