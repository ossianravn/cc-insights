# The cc-insights command

`cc-insights` reads your Claude Code logs and shows figures and changes. Claude runs the command when you ask a question about your usage. You can also ask Claude to run a specific command:

```text
Run cc-insights changes --since 2026-11-10 --until 2026-11-20 --text
```

This is the result with example data:

```text
What was sent is recorded from 2026-10-20T07:43:44Z to 2026-12-18T19:11:05Z (11,973 requests).

2026-11-12
  09:08  mcp server       tickets  added  2,600 characters
  09:08  tool             24 tools of tickets  added  (+58,772 characters)  [with 9.2.0]

2026-11-18
  07:35  instruction file C:/work/web-shop/CLAUDE.md  changed  9,400 → 12,690 characters (+3,290)
```

`[with 9.2.0]` is the version of Claude Code at that time.

Give the commands on this page to Claude. To type them in your own terminal, use [the full path of the command](#use-the-command-in-your-own-terminal).

Each command prints JSON. Add `--text` to get lines of text. These words are in the results:

- A **request** is one call to the model.
- A **turn** is your message and all requests that answer it.
- A **conversation** is a session.

## Commands

| Command | Result |
| --- | --- |
| `status` | The period, the number of requests, the logs, the archive, and problems that need attention |
| `changes` | [Changes to Claude Code and to your setup](#list-changes), by date |
| `shape-diff <hash> <hash>` | [The differences between two versions](#list-changes) of the system prompt and the tools |
| `compare <earlier> <recent>` | [Two periods](#compare-two-periods) beside each other |
| `request <id>` | [One request](#look-at-one-request), its tool calls and the reason why a call failed |
| `sql "<select>"` | The result of [a database query](#query-the-database) |
| `views` | The tables and columns for `sql` |
| `page [--open] [--out <file>]` | The [Compare sessions page](page-and-reports.md). `--open` opens it in the browser. |
| `report <file> [--share] [--open]` | A [report](page-and-reports.md#save-a-report). `report --help` describes the file. |
| `scan [--all]` | Reads new logs now. `--all` reads until all logs are complete. |
| `archive on`, `archive off` | Starts or stops the [archive](data.md#archive) |
| `archive images keep`, `archive images leave-out` | Keeps images in the archive, or leaves them out |
| `backup <new file>` | [A copy of the database](data.md#back-up-rebuild-or-export-the-database) |
| `rebuild <new file>` | A new database, made from the archive |
| `help` | A list of all commands and options |

A date has the form `2026-11-10`. Dates and days use the time zone of your computer. In JSON and in the text, a time that ends with `Z` is in UTC.

For a file, give the full path, or a name to use the current folder.

The command first reads new logs if the last reading was more than ten minutes ago. Add `--no-scan` to get an answer without this step.

## List changes

| Option for `changes` | Effect |
| --- | --- |
| `--since <date>` | Starts the list on this day |
| `--until <date>` | Ends the list on this day |
| `--kind <kind>` | Shows one kind of change. You can use the option more than once. |
| `--summary` | Shows the number of changes for each day |

The kinds are `"client version"`, `model`, `"request setting"`, `"beta flag"`, `"system prompt"`, `tool`, `"instruction file"`, `"mcp server"` and `skill`. The client version is the version of Claude Code.

A change has the date when it first appears in your logs. On the first days of your history, everything is listed as new.

- **Added** or **changed** means that a request contained the new text for the first time.
- **No longer sent** means that something was in most requests, and has been absent for at least 100 requests in 10 conversations.
- **Variant** means that Claude Code uses two or more texts at the same time. For example, a tool description can depend on your plugins.

### See the changed text

Some changes show the word `shape-diff` and two hashes. Each hash is a code for one combination of system prompt and tools. To see what is different between them, use the two hashes:

```text
cc-insights shape-diff 10cccccccc 41cccccccc --text
```

The result lists what was added, changed and removed, with the changed lines. The command reads the lines from your logs or from the archive. `--no-wording` shows only names and sizes.

## Compare two periods

A period is one day, or a first day and a last day with two dots between them:

```text
cc-insights compare 2026-11-19..2026-12-03 2026-12-04..2026-12-18 --text
```

To compare the days before and after a date, use `--around`. `--days` sets the number of days on each side. The default is 7:

```text
cc-insights compare --around 2026-12-04 --days 15 --text
```

This is a part of the result with example data. `n` is the number of requests:

```text
Per request            earlier mean  median      n  recent mean  median      n  change in mean     in median  n counts
---------------------  ------------  ------  -----  -----------  ------  -----  --------------  ------------  --------
context tokens               91,064  85,109  2,949       97,719  93,105  3,177    +6,656 (+7%)  +7,996 (+9%)  requests
reasoning tokens                318     230  2,949          516     377  3,177     +197 (+62%)   +147 (+64%)  requests
response seconds               12.0    10.0  2,949         14.6    12.5  3,177    +2.66 (+22%)  +2.47 (+25%)  requests
```

| Filter | Includes |
| --- | --- |
| `--model <model>` | One model, such as `claude-opus-5-5` |
| `--effort <level>` | One thinking level: `low`, `medium`, `high`, `xhigh` or `max` |
| `--project <folder>` | One project folder and its subfolders. Use the path or the name. |
| `--scope main` or `--scope subagent` | Requests by the main agent, or by subagents |
| `--experiment <id>` or `--experiment none` | Conversations with one experiment identifier, or without one. Use the full identifier, from the end of the result. |

The result contains:

- **Per request:** tokens for context, input, cache, output and reasoning, the number of tool calls, and response time
- **Rates:** context read from the cache, output tokens per second, failed tool calls, and requests per turn
- **Context limit:** the largest context of each conversation, and the context before and after each automatic compaction
- **Start of a conversation:** the context of the first request, and the sizes of the system prompt, tools, instruction files, skills and MCP servers
- **Mix of requests:** the share of each model, thinking level, project, Claude Code version and experiment

A few very large requests can change the mean. They have little effect on the median. A `*` shows that a figure comes from fewer than 30 values.

If the mix is different in the two periods, the command suggests a filter. The figures then compare the same type of work.

To find out if a difference is clear, use the [Compare sessions page](page-and-reports.md#compare-groups-of-sessions). It compares sessions, and `compare` compares requests, so the figures are different.

## Look at one request

`request` shows the settings, the tokens, the tool calls and the requests before and after. For a failed tool call, it also shows the error message. The message can contain private text, and becomes part of your session when Claude runs the command.

To find the requests with failed tool calls, use this query:

```text
cc-insights sql "SELECT at, name, request FROM tool_calls WHERE outcome = 'reported_error' ORDER BY at DESC LIMIT 5" --text
```

Then use an id from the column `request`:

```text
cc-insights request <id> --text
```

## Query the database

`sql` runs one `SELECT` query. For example:

```text
cc-insights sql "SELECT name, count(*) AS calls, sum(outcome = 'reported_error') AS failed FROM tool_calls GROUP BY name ORDER BY calls DESC LIMIT 5" --text
```

```text
name   calls  failed
-----  -----  ------
Read   4898   124
Bash   4521   95
Edit   3744   74
Grep   1953   40
Write  619    18
```

| Table | One row for each |
| --- | --- |
| `requests` | Response from a model, with its tokens, time and settings |
| `tool_calls` | Tool call, with its size and outcome |
| `conversations` | Conversation, with its totals and its cost |
| `compactions` | Compaction, with the context before and after |
| `days` | Day, with its totals |
| `changes` | Change to Claude Code or to your setup |
| `setups` | Instruction file, skill list or MCP server of a conversation |
| `shapes` | Combination of system prompt and tools |
| `shape_parts` | Section of a system prompt, or tool, in a combination |

`cc-insights views --text` lists the columns. These tables keep their names when the plugin is updated.

The result has at most 200 rows. To get more, add `--limit <rows>`.

In PowerShell, a query that contains `%` or `"` can change before it reaches the command. Save the query in a file, and use the file:

```text
cc-insights sql --file query.sql --text
```

## Use the command in your own terminal

In Claude Code, the command is available to Claude as `cc-insights`. In your own terminal, use its full path:

1. Find the folder of the plugin. Run this command and look for `installPath` under `cc-insights`:

   ```sh
   claude plugin list --json
   ```

2. Run `bin/cc-insights` in that folder. In PowerShell, run `bin\cc-insights.cmd`.

The folder changes when you update the plugin.
