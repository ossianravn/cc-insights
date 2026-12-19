# The cc-insights command

The plugin puts `cc-insights` on the agent’s path, and Claude runs it when you ask a question. You can ask Claude to run any of these, or run the command yourself.

The command also runs by hand: `bin/cc-insights` in the plugin's folder (`bin\cc-insights.cmd` in PowerShell). Every verb prints JSON, and lines to read with `--text`.

| Verb | What it does |
| --- | --- |
| `status` | What the answers rest on: the period covered, logs read, the archive, the last pass, and anything that needs attention |
| `scan [--all]` | Read the logs now |
| `changes [--since <date>] [--until <date>] [--kind <kind>] [--summary]` | What changed, in order; `--summary` counts per day |
| `compare <earlier> <recent>` or `compare --around <date> [--days 7]` | Two periods on a fixed set of measures, each with mean, median and the number of requests or conversations behind it. Filters: `--model`, `--effort`, `--project`, `--scope main\|subagent`, `--experiment <id>\|none`. A project is a folder, by path or by name, with everything beneath it |
| `shape-diff <hash> <hash>` | Two request shapes: what was added, removed and resized, and the changed lines |
| `request <id>` | One request with its settings, shape, tool calls and the requests around it. For a failed tool call, the error that Claude received, read from the log or from its copy in the archive |
| `sql "<select>"` | One read-only query against the views; `views` lists them |
| `page [--open] [--out <file>]` | Build the [overview page](page-and-reports.md#the-overview-page); `--open` shows it in the browser |
| `report <file.json> [--share] [--open]` | Save the answer to one question as a [report](page-and-reports.md#reports); `report --help` prints how to write the file |
| `archive on\|off\|images keep\|images leave-out` | Whether copies of the logs are kept, with or without embedded files |
| `backup <new file>` | Copy the database to a new file |
| `rebuild <new file>` | Build a new database from the archive, beside the one in use |

A period is a day or a first and a last day: `2026-12-01..2026-12-07`. Days follow your computer's time zone.

## What compare measures

`compare` measures, per request: context, uncached input, cache read, cache write, output and reasoning tokens, tool calls and response seconds. As rates: the share of context read from cache, output tokens per second, failed tool calls, and requests per finished turn. For the context limit: the largest context each conversation reached, the context before and after each automatic compaction, and compactions per 1,000 requests. Per conversation that began in the period: the context of its first request, and the size of what it started with (system prompt, tool definitions, instruction files, skill list, MCP server instructions, deferred tool list). It also shows the mix of each period by model, effort, project, main agent or subagent, client version and experiment, and says where the periods differ, because a difference between two weeks is often a difference in what you were doing.

## What changed, and how it is decided

Three verbs answer from the record of [what was sent with each request](data.md#what-was-sent-with-each-request):

- `cc-insights changes --since 2026-12-01` lists what changed, in order: a new client version, a section of the system prompt or a tool definition that was added, changed or is no longer sent, a new beta flag or setting, a changed instruction file, MCP server or skill. `--until <date>` ends the period with that day, and `--kind tool` (repeatable) narrows it. A section or tool that is sent in several contents at once, because it follows the conversation or the setup, shows as a new variant with its sizes side by side, not as a growth.
- `cc-insights shape-diff <hash> <hash>` compares two request shapes: what was added, removed and resized, and for each changed part the lines that differ. The wording is read from the log or from its copy in the archive; with neither, the names and sizes remain. `changes --text` prints the two hashes beside each change.
- `cc-insights sql "<select>"` runs one read-only query against the views `requests`, `tool_calls`, `conversations`, `compactions`, `days`, `shapes`, `shape_parts`, `setups` and `changes`. `cc-insights views` lists their columns. The views are the stable way in; the tables behind them can change between versions.

A change is the first time something was sent, so everything in the first days of the records shows as new. A system prompt is followed per kind of request, because the main conversation and each kind of subagent have their own. "No longer sent" is said only of something that used to be sent as a rule and has been absent from at least 100 requests in at least 10 conversations.

## Good to know

- A question has the logs read first when the last pass is more than ten minutes old. `--no-scan` skips that.
- The command needs Node.js 24 or later on the path, like the rest of the plugin, and says so when it is missing or older.
- In PowerShell the command is started through `cmd`, which fills in `%NAME%` and drops double quotes inside an argument. Give such a query with `sql --file <path>` or pipe it to `sql -`. Bash passes arguments as written.
