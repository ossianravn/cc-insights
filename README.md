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

## Ask what changed

From 0.11.0 the plugin brings a command, `cc-insights`, and a skill that uses it. Start a new session after updating: Claude Code puts the command on the agent's path while the plugin is enabled.

Ask in plain words, in any project:

> Claude Code feels like it fills up its context faster than two weeks ago. Did something change?

The `investigate` skill has the agent do four things: check what the answer rests on, read what changed in the period (client versions, system prompt, tool definitions, request settings, and your own setup), compare the two periods on the same kind of work, and answer with the figures. The answer says which differences are recorded and which are inferred. It does not judge whether answers got better or worse: the logs hold counts, sizes and times. `/cc-insights:investigate` starts it by name.

The command also runs by hand: `bin/cc-insights` in the plugin's folder (`bin\cc-insights.cmd` in PowerShell). Every verb prints JSON, and lines to read with `--text`.

| Verb | What it does |
| --- | --- |
| `status` | What the answers rest on: the period covered, logs read, the archive, the last pass, and anything that needs attention |
| `scan [--all]` | Read the logs now |
| `changes [--since <date>] [--until <date>] [--kind <kind>] [--summary]` | What changed, in order; `--summary` counts per day |
| `compare <earlier> <recent>` or `compare --around <date> [--days 7]` | Two periods on a fixed set of measures, each with mean, median and the number of requests or conversations behind it. Filters: `--model`, `--effort`, `--project`, `--scope main\|subagent`, `--experiment <id>\|none`. A project is a folder, by path or by name, with everything beneath it |
| `shape-diff <hash> <hash>` | Two request shapes: what was added, removed and resized, and the changed lines |
| `request <id>` | One request with its settings, shape, tool calls and the requests around it |
| `sql "<select>"` | One read-only query against the views; `views` lists them |
| `page [--open] [--out <file>]` | Build the overview page, described below; `--open` shows it in the browser |
| `report <file.json> [--share] [--open]` | Save the answer to one question as a page, described below; `report --help` prints how to write the file |
| `archive on\|off\|images keep\|images leave-out` | Whether copies of the logs are kept, with or without embedded files |

A period is a day or a first and a last day: `2026-12-01..2026-12-07`. Days follow your computer's time zone.

`compare` measures, per request: context, uncached input, cache read, cache write, output and reasoning tokens, tool calls and response seconds. As rates: the share of context read from cache, output tokens per second, failed tool calls, and requests per finished turn. For the context limit: the largest context each conversation reached, the context before and after each automatic compaction, and compactions per 1,000 requests. Per conversation that began in the period: the context of its first request, and the size of what it started with (system prompt, tool definitions, instruction files, skill list, MCP server instructions, deferred tool list). It also shows the mix of each period by model, effort, project, main agent or subagent, client version and experiment, and says where the periods differ, because a difference between two weeks is often a difference in what you were doing.

Three things to know:

- A question has the logs read first when the last pass is more than ten minutes old. `--no-scan` skips that.
- The command needs Node.js 24 or later on the path, like the rest of the plugin, and says so when it is missing or older.
- In PowerShell the command is started through `cmd`, which fills in `%NAME%` and drops double quotes inside an argument. Give such a query with `sql --file <path>` or pipe it to `sql -`. Bash passes arguments as written.

## See it on a page

You can also look at your sessions instead of asking about them. Say "show me the Claude Code overview", or start the skill by name with `/cc-insights:overview`: it builds a page and opens it in your browser.

The page compares sessions. Choose at the top what to set against what:

- **Periods**: before and since an update of Claude Code, or the last 7, 14 or 30 days against those before.
- **Thinking levels**: low, medium, high, xhigh and max beside each other.
- **Experiments**: Claude Code gives some sessions an identifier. They are set against the sessions without one from the same days. The logs do not say what an identifier switches on.

Then choose a model, a thinking level, a project and a measure. The line beside the measure gives the answer. Below it, each group has a row with one dot per session and its typical session marked, and **When** shows the same sessions on their days under the updates of Claude Code. Point at a dot, tap it, or use the arrow keys on a row, to read a session. **Every measure** shows all the measures at once; choose one to see it in the charts.

Further down, **What changed** lists the changes of each day, with Claude Code's own apart from those of your setup. **Ask Claude** words a question about what you are looking at, to copy into a session, and **What this rests on** says which sessions count.

A session counts once, however long it is, and needs at least 20 requests by the main agent. A difference is called clear only when the sessions themselves lie apart, and only between groups of at least five. It says that they differ, not why.

When the sessions of two groups did not start alike, a note under the answer says so and names the context each began with. It appears when the typical first request of one group carried at least a quarter more context than that of the other. The difference may then come from your own setup, or from another kind of session.

**The page is private.** It is one file, `pages/overview.html` in the data folder, and it needs no server and no connection. It holds numbers for each request and the names of your projects, tools, skills and instruction files, and no text from your conversations. It does not follow new requests by itself: build it again for that.

Upgrading from 0.11.0 needs no action. One command answers differently: `compare --project` now counts sessions that worked from a folder beneath the project, which it used to leave out.

Upgrading to 0.14.0 needs no action. The page compares sessions, where it used to compare all requests of two periods, so its figures differ from those of the earlier page and of `compare`, which still counts requests. The charts by day and the list of largest shifts are gone; the measures the page no longer shows are in `compare`. The logs are read once more for the experiment identifiers, about half a minute per gigabyte, spread over the passes at the next session starts; `cc-insights scan --all` does it in one go.

## Keep an answer as a report

From 0.13.0 the answer to a question can be saved as a page. Ask as before and add that you want a report:

> My context seems to fill up sooner than a few weeks ago. Find out whether something changed, and save the answer as a report I can attach to a bug report.

The agent writes the words and names the queries. `cc-insights report` runs the queries and draws the page, so the figures come from your logs and are not typed. Each claim stands with its figures and its query, and says whether it is recorded or inferred. A number in the text that no figure on the page shows is pointed out to the agent. The page ends with what the logs do not show.

Reports are kept in the `reports` folder of the data folder, each as a page and a `.json` file. The `.json` holds the figures as they were: change its words and run `cc-insights report` on it, and the same report is drawn again. The same question asked again on the same day replaces the report.

**The report is private, like the overview page. To share one,** ask for a version to share, or add `--share`. It also writes a page and a Markdown file without the names of your projects, folders, plugins and MCP servers; your figures, the models and the versions of Claude Code stay in. If the text or a table still holds one of those names, your user name, a path, an email address or an identifier, the shared files are not written, and the command says where it stands. It knows the names in your logs and no others: a customer mentioned only in the text is not caught, so read the file before you send it. cc-insights sends nothing itself.

Upgrading from 0.12.0 needs no action. Start a new session to get the skill that offers a report.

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

## The log archive

From 0.9.0, Insights also keeps a compressed copy of every Claude Code log file in the `archive` folder beside the database, and keeps it after Claude Code deletes the original. **The copies hold the text of the logs: your prompts, Claude's answers and tool results.** Images and other files embedded in the logs are left out unless you ask to keep them. The copies stay on your computer. The database above still stores none of that text.

The archive exists because the log format is internal to Claude Code and changes between versions. With the copies, a later version of Insights can read records from old logs that this version does not understand yet, and the database can be built again from scratch.

- A hook starts one pass in the background when a session starts. It indexes what the logs gained and copies the logs that changed. A pass with nothing new takes under a second. The first pass after upgrading copies all existing logs, about ten seconds per gigabyte, for at most a minute per session start.
- Expect the archive to take about 6 percent of the logs' size.
- About half of the bytes in the logs are images and PDFs that were pasted, read or returned by a tool, stored as text that does not compress. A copy replaces each with a marker holding its length and hash (`cc-insights:left-out:base64:<length>:sha256:<hash>`) and is otherwise the log byte for byte. `node helper/main.mts archive images keep` keeps them instead, at about a quarter of the logs' size, and `archive images leave-out` goes back. After a change the next passes bring the copies into the chosen form; an image that was left out comes back only while Claude Code still has the log.
- `node helper/main.mts archive` shows how much is stored and what the last pass did.
- `node helper/main.mts archive off` stops the copying, and `archive on` resumes it. Turning it off keeps the copies already made; delete the `archive` folder to remove them.
- `node helper/main.mts collect` runs a pass by hand, and `collect --all` works until nothing is left.
- `node helper/main.mts rebuild <new-sqlite-file>` builds a new database from the archive alone. It does not touch the one in use.

The hook starts `node` from the path of the Claude Code process; `CC_INSIGHTS_NODE` applies to the pane only. Where `node` is missing the hook fails without a message and nothing is archived, which `archive` shows as no last pass.

The archive covers the `.jsonl` logs. Files Claude Code stores beside them, such as large tool outputs, are not copied. Uninstalling the plugin removes neither the database nor the archive; delete the data folder to remove both.

Upgrading from 0.8.x needs no action: the pane works as before, and the archive fills from the next session start. Upgrading from 0.9.0, which kept the embedded files, needs none either: the next passes rewrite its copies without them. Run `archive images keep` before the next session starts if you want them kept.

## What was sent with each request

From 0.10.0, the database also records what Claude Code sent with each request, for the requests whose logs hold it (Claude Code writes these records since October 2026):

- **Request settings:** model, effort, maximum output, thinking, context management, beta flags and cache marks.
- **Request shapes:** every combination of system prompt and tool definitions that was sent, with the size of each section of the system prompt and of each tool definition, and where each tool comes from (built in, an MCP server or a plugin).
- **Setup of a conversation:** instruction files, the skills listed and the MCP servers, each with its size and a hash.
- Speed, service tier and cache lifetime of each response, compactions, and Claude Code's own cost figure for a session.
- **Experiment**, from 0.14.0: the identifier Claude Code gave a session, or that it gave none.

The database holds names, sizes, hashes and times: the headings of the system prompt's sections, tool names, the paths of instruction files, skill and server names. It holds none of their wording.

Three verbs of the `cc-insights` command (see "Ask what changed" above) answer from it.

- `cc-insights changes --since 2026-12-01` lists what changed, in order: a new client version, a section of the system prompt or a tool definition that was added, changed or is no longer sent, a new beta flag or setting, a changed instruction file, MCP server or skill. `--until <date>` ends the period with that day, and `--kind tool` (repeatable) narrows it. A section or tool that is sent in several contents at once, because it follows the conversation or the setup, shows as a new variant with its sizes side by side, not as a growth.
- `cc-insights shape-diff <hash> <hash>` compares two request shapes: what was added, removed and resized, and for each changed part the lines that differ. The wording is read from the log or from its copy in the archive; with neither, the names and sizes remain. `changes --text` prints the two hashes beside each change.
- `cc-insights sql "<select>"` runs one read-only query against the views `requests`, `tool_calls`, `conversations`, `compactions`, `days`, `shapes`, `shape_parts`, `setups` and `changes`. `cc-insights views` lists their columns. The views are the stable way in; the tables behind them can change between versions.

A change is the first time something was sent, so everything in the first days of the records shows as new. A system prompt is followed per kind of request, because the main conversation and each kind of subagent have their own. "No longer sent" is said only of something that used to be sent as a rule and has been absent from at least 100 requests in at least 10 conversations.

Upgrading to 0.10.0 needs no action. The logs are read once more for the new records, about half a minute per gigabyte, spread over the passes at the next session starts; `node helper/main.mts collect --all` does it in one go. A log that is already gone is read from its copy in the archive.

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
