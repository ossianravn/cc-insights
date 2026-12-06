# Claude Code Insights

Claude Code Insights automatically indexes local conversation history across projects. Open History to see how tokens per request, tool outcomes and timing change by model and thinking level. Collection continues with the pane closed.

## Install

The verified Windows setup uses Claude Code terminal 2.1.337 or the 2.1.335 engine bundled with Claude Code Desktop, plus a separate Node.js 24 installation. The helper uses Node’s built-in SQLite driver and ships with its migrations. [Windows compatibility and verification](docs/phase-f.md)

Install once for your user account. For an unpublished checkout, replace the GitHub repository below with its absolute folder path.

```sh
claude plugin marketplace add ossianravn/cc-insights
claude plugin install cc-insights@cc-insights-dev --scope user
```

Restart Claude Code or open a new local Desktop Code session in any project. Run `/cc-insights` to open History. If upgrading a project-only installation, verify user enablement with `claude plugin list`, then run `claude plugin uninstall cc-insights@cc-insights-dev --scope local --keep-data` from that project. Keep local scope for isolated development.

Make `node` available to the Claude Code process. If the launcher uses a different path, set `CC_INSIGHTS_NODE` to the absolute path of the Node executable in the environment that launches it. [Node.js SQLite API](https://nodejs.org/download/release/latest-v24.x/docs/api/sqlite.html)

## Use the pane

History starts with the last 30 UTC calendar days across projects. It uses your selected model or the most frequent model. The model list includes older models with zero requests in the interval. Choose **All retained dates** to see older usage. Each thinking group shows its mean and how many requests supplied that measurement. Observed settings can differ from the effective setting. Missing values leave gaps. Zero counts as a measurement.

Use **View requests** to select a group and date, then open a receipt. **Compare previous period** adds an equal interval. **Changes** can split the interval at an observation. Export a comparison and run `node helper/main.mts replay-history <export.json>` to recompute its groups offline. The separate Trends screen retains the older comparison workflow.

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

Normal startup schedules indexing even with the pane closed. **Sources** shows progress, problems, the last completed pass and an action to scan again. Keep Windows and WSL separate. Each installation uses its own local transcript folders and SQLite database. Add another folder on the same operating system under **Sources** or set `CC_INSIGHTS_ROOTS` using the platform path separator. Registered roots persist in the database. Matching response IDs count once. Source filters rely on recorded transcript links and can omit unlinked native requests.

Under **Filters**, type part of a project path to narrow a long list, or use **Next** and **Previous**. The current selection stays available while you search.

While a session stays open, the collector checks again about a minute after each pass. Large backlogs, unavailable shares and a sleeping host can extend that delay. It resumes committed work after restart. Removing logs leaves saved facts available. The recorded date span can contain gaps. Incomplete lines wait for a newline. Use `node helper/main.mts scan [additional-folder]` to run the same queue while Claude Code is closed. The following one-off importer remains available.

Run `node helper/main.mts import <transcript.jsonl-or-directory> [...]` to import selected sources, or `node helper/main.mts import --projects` to scan your Claude Code projects directory. The latter uses `CLAUDE_CONFIG_DIR` when set and otherwise starts at `~/.claude/projects`. For a conversation that ran subagents, include its subagent files or select the project directory.

Run the same import command to pick up appended records. Use `node helper/main.mts import-status` to see incomplete or missing files, archived responses, and the number of sessions where native records already supply the totals. The pane uses the same ledger as the CLI.

Insights catches up the active conversation using the local transcript path supplied by Claude Code. When a complete source covers already recorded native requests, it can supply the totals for both historical and new work. Capture status shows when catch-up is pending. Run `node helper/main.mts capture-status <session-id>` to inspect the last durable write and any recorded delivery gaps. [Import and recovery rules](docs/phase-d.md)

Ingested history stays in SQLite after Claude Code removes the original logs. Run `node helper/main.mts backup <new-sqlite-file>` for a standalone SQLite snapshot, or use `export` for JSONL response records.

Run `claude plugin uninstall cc-insights@cc-insights-dev --scope local` to remove the workspace plugin. The ledger and its exports live in the separate data directory. To remove them, close the sessions using that ledger and delete the directory.
