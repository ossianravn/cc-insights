# Upgrade notes

This page describes what is different in each version, and what you have to do.

To update the plugin:

1. Run this command in a terminal:

   ```sh
   claude plugin update cc-insights@cc-insights-dev
   ```

2. Start a new Claude Code session.

Your history stays in the database.

## Version 0.16.3

No action is needed. The Compare sessions page explains each measure more clearly. For example, the text below **Reasoning tokens per request** now says that the value of a session is a median. The figures are the same.

## Version 0.16.2

No action is needed. On the Compare sessions page, the yellow box now also shows when the groups started in different versions of Claude Code. This is for thinking levels and experiments. [Compare groups of sessions](page-and-reports.md#compare-groups-of-sessions) explains the box.

## Version 0.16.1

No action is needed. This version removes a vertical scrollbar from the table **All measures** on the Compare sessions page.

## Version 0.16.0

No action is needed. The Compare sessions page has a new layout:

- The page is light, also when your computer uses dark mode. To change it to dark, use the switch at the top of the page.
- The colour and shape of a mark show the experiment ID of a session, in all comparisons. Earlier versions called the ID a marker, and showed it on **Experiments** only.
- The column **Typical** is now **Median**. The figures are the same.
- The names of measures now contain their unit, such as **Output tokens per request**.
- The table of measures shows how much each value went up or down.
- The list of changes shows the size of each text before and after the change.

## Version 0.15.0

This version removes the pane inside Claude Code, and its commands `/cc-insights` and `/insights-probe`. You now ask Claude, open the Compare sessions page, or use the `cc-insights` command.

1. If you saved investigations in the pane, open them there and export them before you update.
2. Update the plugin.
3. Restart all open Claude Code sessions. Before the restart, a session can still show the pane, and the pane can show an error.

| Before | Now |
| --- | --- |
| `/cc-insights`, to look at your usage | Ask Claude for the overview, or type `/cc-insights:overview` |
| `/cc-insights`, to find out what changed | Ask Claude your question |
| The pane shows why a tool call failed | [`cc-insights request <id>`](command.md#look-at-one-request) |
| More log folders, in the settings of the pane | [`CC_INSIGHTS_ROOTS`](data.md#log-folders). The plugin still reads the folders that you added in the pane. |
| `node helper/main.mts collect` | `cc-insights scan` |
| `node helper/main.mts archive` | `cc-insights archive` |
| `node helper/main.mts rebuild` | `cc-insights rebuild <new file>` |
| `node helper/main.mts backup` | `cc-insights backup <new file>` |
| `node helper/main.mts export` | [`cc-insights sql`](data.md#back-up-rebuild-or-export-the-database) |

The pane measured the run time of each tool call. The database keeps the run times from earlier versions. New tool calls have no run time.

## Version 0.14.0

No action is needed.

- The page now compares sessions. Earlier versions compared requests, so the figures are different. `cc-insights compare` still compares requests.
- The page has fewer measures, and the charts by day are gone. `cc-insights compare` shows all measures.
- The plugin reads all logs again to find the experiment identifiers. It does this during the next session starts, and needs about 30 seconds for each gigabyte. To do it immediately, ask Claude to run `cc-insights scan --all`.

## Version 0.13.0

No action is needed. You can now save an answer as a [report](page-and-reports.md#save-a-report).

## Version 0.12.0

No action is needed. `cc-insights compare --project` now includes sessions in the subfolders of the project.

## Version 0.10.0

No action is needed. The plugin reads all logs again to record the request settings, and the sizes of the system prompt and the tools. It does this during the next session starts, and needs about 30 seconds for each gigabyte. To do it immediately, ask Claude to run `cc-insights scan --all`.

## Version 0.9.1

The archive now leaves out images and other embedded files. The plugin also removes them from existing copies. To keep them, run `cc-insights archive images keep` before you start a new session.

## Version 0.9.0

No action is needed. The plugin now keeps a [copy of your logs](data.md#archive), from the next session start.

## Change an installation for one project to all projects

If you installed the plugin for one project only, you can install it for all projects:

1. Install the plugin for your user account:

   ```sh
   claude plugin install cc-insights@cc-insights-dev --scope user
   ```

2. Run this command in the folder of the project:

   ```sh
   claude plugin uninstall cc-insights@cc-insights-dev --scope local --keep-data
   ```
