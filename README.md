# Claude Code Insights

Claude Code Insights automatically indexes local conversation history across projects. Open Explore to see how tokens per request, tool outcomes and timing change by model and thinking level. Collection continues with the pane closed.

## Install

The verified Windows setup uses Claude Code terminal 2.1.337 or the 2.1.335 engine bundled with Claude Code Desktop, plus a separate Node.js 24 installation. The helper uses Node’s built-in SQLite driver and ships with its migrations. [Windows compatibility and verification](docs/phase-f.md)

Install once for your user account. For an unpublished checkout, replace the GitHub repository below with its absolute folder path.

```sh
claude plugin marketplace add ossianravn/cc-insights
claude plugin install cc-insights@cc-insights-dev --scope user
```

Restart Claude Code or open a new local Desktop Code session in any project. Run `/cc-insights` to open Explore. If upgrading a project-only installation, verify user enablement with `claude plugin list`, then run `claude plugin uninstall cc-insights@cc-insights-dev --scope local --keep-data` from that project. Keep local scope for isolated development.

Make `node` available to the Claude Code process. If the launcher uses a different path, set `CC_INSIGHTS_NODE` to the absolute path of the Node executable in the environment that launches it. [Node.js SQLite API](https://nodejs.org/download/release/latest-v24.x/docs/api/sqlite.html)

## Use the pane

**Explore** compares the last 30 calendar days with the preceding 30. The first selection uses your busiest recent model and its most common known thinking level. Use **Filters** to focus on a project, source or agent. **View supporting requests** lists both sets of requests. **Measurement coverage** shows how many requests recorded each measure and opens the requests behind each average.

**Period** and **Compared with** set the dates on every page of Explore, and the line below them shows the days that gives. **Choose dates…** opens a calendar: choose the first and the last day, and press **Apply**. The calendar shows the period before in grey, with the number of matching requests in each. Days follow your computer’s time zone unless you choose another in **Settings**.

To go deeper, choose a view under **Investigate** and press **Open**:

- **Reasoning and output** compares the tokens per request at every recorded level, for reasoning or for all output. Choose a level to see it below: its average or median by day, how much its requests differ, each Claude Code version and the largest or latest requests. Choose a request to see what it did.
- **Token consumption** shows what the tokens were made of: cache reads, cache creation, output and uncached input. Switch between the average request and the totals of the period. Choose a part to see it below: by day, how much requests differ, each Claude Code version, and the requests that used most or missed the cache. The totals list the conversations that used most. Only requests with all four counts are compared, so the parts add up.
- **Tool calls** lists every tool with its calls per 100 model requests and the share that failed. Switch to **Tokens returned** or **Tokens written** to see how much a call's result adds to the context and how much Claude writes to make the call, with each tool's share of the total. Search the list, or show the largest changes first. Choose a tool to see the same measures by day and by Claude Code version, and its latest or largest calls. Choose a call to see the request behind it: the tokens it read and wrote next to a typical request, how each of its calls ended, and the requests before and after it. For a failed call, it also shows the error Claude received.
- **Day by day**, under **Look further** on these pages, follows one measure over time, by day or by week, and marks unusual days. Choose a day to compare it with the other days of its period and to see the conversations and requests it was made of. From there, **Look further** repeats the comparison without that day.
- **Changes and updates** shows observations and unusual days. A nearby version or setting change alone cannot establish a cause.
- **Differences across projects** compares all work, paths measured in both periods and both periods weighted by the recent project mix.

Beyond Explore:

- **This conversation** follows the active conversation. Opening an older conversation from a request keeps it separate. **Back** restores the previous investigation.
- **Settings** shows local sources, import issues, time zone, coverage help and backup controls. A new installation uses the local calendar where available. Migrated UTC choices keep UTC.
- Run `/insights-probe` for persistence diagnostics. Run `node helper/main.mts report [session-id]` for totals or `node helper/main.mts export [session-id]` for versioned JSONL request records.

## Build and validate from source

Run `npm ci`, `npm run typecheck`, `npm test`, and `claude plugin validate .` in the checkout. Use `claude --plugin-dir .` for a development session. Use `npm pack --ignore-scripts` to build the runtime archive. Unpack it and register its `package` directory as a local marketplace to test the packaged build.

Run the `node helper/main.mts` commands in this README from the checkout or the unpacked package directory.

## Data location

On Windows, the database defaults to `%LOCALAPPDATA%/cc-insights/insights.sqlite`. Set `CC_INSIGHTS_DATA_DIR` to an absolute directory to override the default. The ledger stores usage counts, timestamps, model and configuration metadata, stable tool names and IDs, and the length in characters of each tool call and result. It omits prompt text, response text, tool arguments and tool results. When you open a request with a failed call, Explore reads that call's error from its local transcript and shows it. The error can quote a command or a file. It is read again each time and never stored in the ledger, the page cache or a saved investigation.

## Add exact reasoning counts

Run `node helper/main.mts enrich-reasoning <session-id> <transcript.jsonl> [subagent-transcript.jsonl ...]` with the paths for a recorded session. The helper adds counts when the transcript proves a unique tool-ID match in the same conversation and agent loop and agrees with the recorded final usage. Unmatched counts remain unknown. Repeating the command with the same files leaves the totals unchanged.

The report includes the count of requests with exact reasoning and the sum over those requests. Reasoning share uses the output tokens from that same set of requests. [Matching rules and verified results](docs/phase-b.md)

In Claude Code, `/cc-insights enrich` uses the active conversation's transcript and includes its subagent files when present.

## Explain changes and compare periods

Run `/cc-insights` for Explore. The history and trends aliases open the same selection. The session, settings, changes and requests arguments open those destinations directly.

Use **Summary and save** to title a local investigation. Reopen it from **Saved investigations**, export its JSON and readable text, or refresh as a new revision. The JSON contains a full local metadata snapshot, including other projects, paths and identifiers. Treat it as private. Run `node helper/main.mts replay-investigation <file.json>` offline to verify its fingerprint and recompute the results.

Earlier files keep their original methods. Use `replay-history` for history exports and `list-comparisons`, `export-comparison` and `replay-comparison` for older saved comparisons. [Measurement rules and limitations](docs/explore.md)

## Import and keep history

Normal startup schedules indexing even with the pane closed. **Settings** shows progress, problems, the last completed pass and an action to scan again. Keep Windows and WSL separate. Each installation uses its own local transcript folders and SQLite database. Add another folder on the same operating system under **Settings** or set `CC_INSIGHTS_ROOTS` using the platform path separator. Registered roots persist in the database. Matching response IDs count once. Source filters rely on recorded transcript links and can omit unlinked native requests.

Under **Filters**, type part of a project path to narrow a long list, or use **Next** and **Previous**. The current selection stays available while you search.

While a session stays open, the collector checks again about a minute after each pass. Large backlogs, unavailable shares and a sleeping host can extend that delay. It resumes committed work after restart. Removing logs leaves saved facts available. The recorded date span can contain gaps. Incomplete lines wait for a newline. Use `node helper/main.mts scan [additional-folder]` to run the same queue while Claude Code is closed. The following one-off importer remains available.

Run `node helper/main.mts import <transcript.jsonl-or-directory> [...]` to import selected sources, or `node helper/main.mts import --projects` to scan your Claude Code projects directory. The latter uses `CLAUDE_CONFIG_DIR` when set and otherwise starts at `~/.claude/projects`. For a conversation that ran subagents, include its subagent files or select the project directory.

Run the same import command to pick up appended records. Use `node helper/main.mts import-status` to see incomplete or missing files, archived responses, and the number of sessions where native records already supply the totals. The pane uses the same ledger as the CLI.

Insights catches up the active conversation using the local transcript path supplied by Claude Code. When a complete source covers already recorded native requests, it can supply the totals for both historical and new work. Capture status shows when catch-up is pending. Run `node helper/main.mts capture-status <session-id>` to inspect the last durable write and any recorded delivery gaps. [Import and recovery rules](docs/phase-d.md)

Ingested history stays in SQLite after Claude Code removes the original logs. Run `node helper/main.mts backup <new-sqlite-file>` for a standalone SQLite snapshot, or use `export` for JSONL response records.

Run `claude plugin uninstall cc-insights@cc-insights-dev --scope local` to remove the workspace plugin. The ledger and its exports live in the separate data directory. To remove them, close the sessions using that ledger and delete the directory.
