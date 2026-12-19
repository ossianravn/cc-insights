# Stored data

This page describes the data that the plugin reads and stores. It also describes how to change, copy and delete that data.

## Data folder

| System | Folder |
| --- | --- |
| Windows | `%LOCALAPPDATA%\cc-insights` |
| macOS | `~/Library/Application Support/cc-insights` |
| Linux | `~/.local/share/cc-insights`, or `$XDG_DATA_HOME/cc-insights` |

| File or folder | Content |
| --- | --- |
| `insights.sqlite` | The database |
| `archive` | Compressed copies of your Claude Code logs |
| `pages` | The Compare sessions page |
| `reports` | Your saved reports |
| `settings.json` | Your settings for the archive |

The plugin keeps these files on your computer.

When you ask Claude a question, the figures and names in the answer become part of your session. If you ask why a tool call failed, the error message does too. Claude Code sends your session to Anthropic.

## Database

The database contains:

- **Figures:** the tokens, time and size of each request and tool call, compactions, and the session cost that Claude Code calculates
- **Names:** project folders, models, tools, skills, MCP servers, instruction files and the headings in the system prompt
- **Settings:** thinking level, maximum output, beta flags, cache settings and experiment identifiers
- **Hashes:** short codes that show when a text changed

The text of your conversations is in the logs and the archive. The plugin reads it there when you ask for an error message or for the lines that changed in a system prompt.

Response times, request settings, and the sizes of the system prompt and the tools are available from October 2026. Claude Code writes them to its logs from that month. For older sessions, these figures are empty.

## Archive

Claude Code deletes its logs after 30 days by default. The plugin keeps a compressed copy of each log, and the copy stays when Claude Code deletes the log.

> [!IMPORTANT]
> The copies contain the text of your conversations: your messages, the answers from Claude and the results of tools.

The archive uses about 6% of the size of the logs. The plugin replaces images and other embedded files with a short marker. If you keep them, the archive uses about 25%.

| To do this | Ask Claude to run |
| --- | --- |
| See the size of the archive | `cc-insights status` |
| Stop the copying | `cc-insights archive off` |
| Start the copying again | `cc-insights archive on` |
| Keep images and other embedded files | `cc-insights archive images keep` |
| Leave them out again | `cc-insights archive images leave-out` |

The copies stay until you delete them. To delete them, first stop the copying. Then delete the `archive` folder.

If you change the setting for images, the plugin also updates the existing copies. It can restore an image while Claude Code still has the log.

Claude Code stores large tool results outside the log files. The archive contains only the log files.

## When the plugin reads the logs

- **When a session starts.** The plugin reads new logs in the background, for at most one minute.
- **When you ask a question.** The plugin first reads new logs if the last reading was more than ten minutes ago.
- **When you run `cc-insights scan`.** Add `--all` to read until all logs are complete.

The first reading takes up to one minute for each gigabyte of logs. Later readings usually take less than a second.

## If new sessions are missing

1. Ask Claude to run `cc-insights status --text`. If the answer says that Node.js is missing or too old, install [Node.js 24](https://nodejs.org/en/download) or later. Then restart Claude Code.
2. Follow the instructions under **Needs attention**.
3. Look at the line that starts with **Hook**. It shows when the plugin last read the logs at the start of a session. If the line has no date, run `claude plugin list` in a terminal and make sure that the plugin is enabled.

## Log folders

The plugin reads the logs in `~/.claude/projects`. If `CLAUDE_CONFIG_DIR` is set, it reads the `projects` folder there.

To read more folders, set the environment variable `CC_INSIGHTS_ROOTS` to their full paths. Put `;` between the paths on Windows, and `:` on macOS and Linux. The plugin remembers the folders.

Windows and WSL each have their own logs, database and archive.

## Environment variables

| Variable | Value |
| --- | --- |
| `CC_INSIGHTS_DATA_DIR` | The full path of another data folder |
| `CC_INSIGHTS_ROOTS` | The full paths of more log folders |
| `CC_INSIGHTS_ARCHIVE` | `off` stops the archive, also after `cc-insights archive on` |
| `CC_INSIGHTS_ARCHIVE_IMAGES` | `keep` keeps images and other embedded files in the archive |

Add them under `env` in the settings of Claude Code, `~/.claude/settings.json`. For example:

```json
{
  "env": {
    "CC_INSIGHTS_ARCHIVE": "off"
  }
}
```

Then start a new session.

## Back up, rebuild or export the database

Ask Claude to run one of these commands:

| Command | Result |
| --- | --- |
| `cc-insights backup <new file>` | A copy of the database. You can make it while Claude Code is open. |
| `cc-insights rebuild <new file>` | A new database, made from the archive. The current database stays the same. |
| `cc-insights sql "SELECT * FROM requests" --limit 1000000 > requests.json` | A JSON file with all requests. The database has [more tables](command.md#query-the-database). |

A rebuilt database contains the requests from the logs in the archive. Your current database can also contain older requests, so keep it. If a copy in the archive is damaged, the command shows its name and continues.

To use a backup or a rebuilt database:

1. Close all Claude Code sessions.
2. In the [data folder](#data-folder), move the files that start with `insights.sqlite` to another folder.
3. Copy the new file to the data folder, and name it `insights.sqlite`.

## Delete the data

The data stays when you uninstall the plugin.

> [!WARNING]
> The data folder can contain the only copy of your older logs.

1. Uninstall the plugin:

   ```sh
   claude plugin uninstall cc-insights@cc-insights-dev
   ```

2. Close all Claude Code sessions.
3. Delete the [data folder](#data-folder).
