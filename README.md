# Claude Code Insights

Claude Code Insights records request usage, effort, and tool outcomes to local SQLite. It groups completed responses by verified effective effort and shows observed inputs and unresolved values separately. It collects live data with the pane closed and can import older Claude Code transcripts.

## Install

The verified Windows setup uses Claude Code terminal 2.1.337 or the 2.1.335 engine bundled with Claude Code Desktop, plus a separate Node.js 24 installation. The helper uses Node’s built-in SQLite driver and ships with its migrations. [Windows compatibility and verification](docs/phase-f.md)

Install from the folder where you want to collect usage.

```sh
claude plugin marketplace add ossianravn/cc-insights
claude plugin install cc-insights@cc-insights-dev --scope local
```

Open or restart a local Claude Code session in that folder, then run `/insights-probe` to confirm SQLite acknowledged a write. In Claude Code Desktop, open the same folder in a local **Code** session. Run `/cc-insights` to open Session or return to your last screen. [Claude Code marketplace installation](https://code.claude.com/docs/en/plugins/create-marketplace)

Make `node` available to the Claude Code process. If the launcher uses a different path, set `CC_INSIGHTS_NODE` to the absolute path of the Node executable in the environment that launches it. [Node.js SQLite API](https://nodejs.org/download/release/latest-v24.x/docs/api/sqlite.html)

## Use the pane

- Session shows the latest request, the main turn, conversation totals by scope, and recent requests. Select a request to see input, cache, exact reasoning evidence, and tool outcomes. The capture indicator shows delivery and import status.
- Trends defaults to the current 14 calendar days and the preceding 14, with one model and verified thinking level on the main thread. Select a thinking level or a chart point to see its contributing requests. Filters also offers an observed-thinking analysis and comparison saving.
- Run `/insights-probe` for persistence diagnostics. Run `node helper/main.mts report [session-id]` for totals or `node helper/main.mts export [session-id]` for versioned JSONL request records.

## Build and validate from source

Run `npm ci`, `npm run typecheck`, `npm test`, and `claude plugin validate .` in the checkout. Use `claude --plugin-dir .` for a development session. Use `npm pack --ignore-scripts` to build the runtime archive. Unpack it and register its `package` directory as a local marketplace to test the packaged build.

Run the `node helper/main.mts` commands in this README from the checkout or the unpacked package directory.

## Data location

On Windows, the database defaults to `%LOCALAPPDATA%/cc-insights/insights.sqlite`. Set `CC_INSIGHTS_DATA_DIR` to an absolute directory to override the default. The ledger stores usage counts, timestamps, model and configuration metadata, and stable tool names and IDs. It omits prompt text, response text, and tool arguments.

## Add exact reasoning counts

Run `node helper/main.mts enrich-reasoning <session-id> <transcript.jsonl> [subagent-transcript.jsonl ...]` with the paths for a recorded session. The helper adds counts when the transcript proves a unique tool-ID match in the same conversation and agent loop and agrees with the recorded final usage. Unmatched counts remain unknown. Repeating the command with the same files leaves the totals unchanged.

The report includes the count of requests with exact reasoning and the sum over those requests. Reasoning share uses the output tokens from that same set of requests. [Matching rules and verified results](docs/phase-b.md)

In Claude Code, `/cc-insights enrich` uses the active conversation's transcript and includes its subagent files when present.

## Explain changes and compare periods

Open `/cc-insights trends` for date ranges, per-request means, and sample coverage. Use the chart selector to inspect individual requests in sparse histories or buckets in longer histories. Open a change to see its observed evidence and compare the periods around it. `/cc-insights changes` and `/cc-insights requests` still open their histories directly.

Save the current comparison from Filters. A comparison's request drilldowns use the same cohort, including any selected metric or point. Export selected requests from the drilldown to a JSON file in the ledger's `exports` folder. Use `replay-comparison` to reproduce a saved comparison export without the live ledger. [Comparison definitions and commands](docs/phase-e.md)

## Import and keep history

Run `node helper/main.mts import <transcript.jsonl-or-directory> [...]` to import selected sources, or `node helper/main.mts import --projects` to scan your Claude Code projects directory. The latter uses `CLAUDE_CONFIG_DIR` when set and otherwise starts at `~/.claude/projects`. For a conversation that ran subagents, include its subagent files or select the project directory.

Run the same import command to pick up appended records. Use `node helper/main.mts import-status` to see incomplete or missing files, archived responses, and the number of sessions where native records already supply the totals. The pane uses the same ledger as the CLI.

Insights catches up the active conversation using the local transcript path supplied by Claude Code. When a complete source covers already recorded native requests, it can supply the totals for both historical and new work. Capture status shows when catch-up is pending. Run `node helper/main.mts capture-status <session-id>` to inspect the last durable write and any recorded delivery gaps. [Import and recovery rules](docs/phase-d.md)

Ingested history stays in SQLite after Claude Code removes the original logs. Run `node helper/main.mts backup <new-sqlite-file>` for a standalone SQLite snapshot, or use `export` for JSONL response records.

Run `claude plugin uninstall cc-insights@cc-insights-dev --scope local` to remove the workspace plugin. The ledger and its exports live in the separate data directory. To remove them, close the sessions using that ledger and delete the directory.
