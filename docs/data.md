# What is stored, and where

## Data location

On Windows, the database defaults to `%LOCALAPPDATA%/cc-insights/insights.sqlite`. On macOS the folder is `~/Library/Application Support/cc-insights`, and on Linux `~/.local/share/cc-insights`, or `cc-insights` in `XDG_DATA_HOME` when that is set. Set `CC_INSIGHTS_DATA_DIR` to an absolute directory to override the default. The ledger stores usage counts, timestamps, model and configuration metadata, stable tool names and IDs, and the length in characters of each tool call and result. It omits prompt text, response text, tool arguments and tool results.

`cc-insights request <id>` shows the error text of a failed tool call. The command reads the text from the log, or from its copy in the archive, each time you ask. The error can quote a command or a file.

## Which logs are read

Insights reads the logs of Claude Code in `~/.claude/projects`, or in the `projects` folder of `CLAUDE_CONFIG_DIR` when that is set. To read logs from more folders, set the environment variable `CC_INSIGHTS_ROOTS` to the absolute paths. Separate them with `;` on Windows and with `:` on macOS and Linux. Insights remembers the folders in the database.

Windows and WSL each have their own logs, database and archive.

## What was sent with each request

From 0.10.0, the database also records what Claude Code sent with each request, for the requests whose logs hold it (Claude Code writes these records since October 2026):

- **Request settings:** model, effort, maximum output, thinking, context management, beta flags and cache marks.
- **Request shapes:** every combination of system prompt and tool definitions that was sent, with the size of each section of the system prompt and of each tool definition, and where each tool comes from (built in, an MCP server or a plugin).
- **Setup of a conversation:** instruction files, the skills listed and the MCP servers, each with its size and a hash.
- Speed, service tier and cache lifetime of each response, compactions, and Claude Code's own cost figure for a session.
- **Experiment**, from 0.14.0: the identifier Claude Code gave a session, or that it gave none.

The database holds names, sizes, hashes and times: the headings of the system prompt's sections, tool names, the paths of instruction files, skill and server names. It holds none of their wording.

## The log archive

From 0.9.0, Insights also keeps a compressed copy of every Claude Code log file in the `archive` folder beside the database, and keeps it after Claude Code deletes the original. **The copies hold the text of the logs: your prompts, Claude's answers and tool results.** Images and other files embedded in the logs are left out unless you ask to keep them. The copies stay on your computer. The database above still stores none of that text.

The archive exists because the log format is internal to Claude Code and changes between versions. With the copies, a later version of Insights can read records from old logs that this version does not understand yet, and the database can be built again from scratch.

- A hook starts one pass in the background when a session starts. It indexes what the logs gained and copies the logs that changed. A pass with nothing new takes under a second. The first pass after upgrading copies all existing logs, about ten seconds per gigabyte, for at most a minute per session start.
- Expect the archive to take about 6 percent of the logs' size.
- About half of the bytes in the logs are images and PDFs that were pasted, read or returned by a tool, stored as text that does not compress. A copy replaces each with a marker holding its length and hash (`cc-insights:left-out:base64:<length>:sha256:<hash>`) and is otherwise the log byte for byte. `cc-insights archive images keep` keeps them instead, at about a quarter of the logs' size, and `cc-insights archive images leave-out` goes back. After a change the next passes bring the copies into the chosen form; an image that was left out comes back only while Claude Code still has the log.
- `cc-insights status` shows how much is stored and what the last pass did.
- `cc-insights archive off` stops the copying, and `cc-insights archive on` resumes it. Turning it off keeps the copies already made; delete the `archive` folder to remove them. Set the environment variable `CC_INSIGHTS_ARCHIVE` to `off` before installing to have none made.
- `cc-insights scan` runs a pass by hand, and `cc-insights scan --all` works until nothing is left.

The hook starts `node` from the path of the Claude Code process. Where `node` is missing the hook fails without a message and nothing is archived, which `cc-insights status` shows as no last pass.

The archive covers the `.jsonl` logs. Files Claude Code stores beside them, such as large tool outputs, are not copied. Uninstalling the plugin removes neither the database nor the archive; delete the data folder to remove both.

## Copy or rebuild the database

- `cc-insights backup <new file>` copies the database to a new file. It works while Claude Code is open.
- `cc-insights rebuild <new file>` builds a new database from the archive. The database in use stays as it is. If a copy in the archive is damaged, the command leaves it out and names it.
- `cc-insights sql "SELECT * FROM requests" --limit 1000000` prints every request as JSON. `cc-insights views` lists what else you can export.
