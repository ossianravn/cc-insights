# Upgrading

Update with `claude plugin update cc-insights@cc-insights-dev`, then start a new session. Your history is kept.

## To 0.15.0

This version removes the pane inside Claude Code, with its commands `/cc-insights` and `/insights-probe`. The skills and the `cc-insights` command replace it.

1. If you saved investigations in the pane, open them there and export them before you update.
2. Update the plugin.
3. Restart the Claude Code sessions that are open. Until then, a session can still show the pane, and the pane can show an error.

| Before | Now |
| --- | --- |
| `/cc-insights`, to look at your usage | Ask Claude for the overview, or type `/cc-insights:overview` |
| `/cc-insights`, to find out what changed | Ask Claude your question |
| The error of a failed tool call, in the pane | `cc-insights request <id>` |
| More log folders, in the settings of the pane | [`CC_INSIGHTS_ROOTS`](data.md#which-logs-are-read). Folders that you added in the pane are still read |
| `node helper/main.mts collect`, `archive` and `rebuild` | `cc-insights scan`, `archive` and `rebuild` |
| `node helper/main.mts backup` | `cc-insights backup <new file>` |
| `node helper/main.mts export` | [`cc-insights sql`](data.md#copy-or-rebuild-the-database) |

The pane recorded the run time of each tool call. The logs hold no run time, so new tool calls are recorded without it. All earlier records stay in the database.

## To 0.14.0

No action is needed. The page compares sessions, where it used to compare all requests of two periods, so its figures differ from those of the earlier page and of `compare`, which still counts requests. The charts by day and the list of largest shifts are gone; the measures the page no longer shows are in `compare`. The logs are read once more for the experiment identifiers, about half a minute per gigabyte, spread over the passes at the next session starts; `cc-insights scan --all` does it in one go.

## To 0.13.0

No action is needed. Start a new session to get the skill that offers a report.

## To 0.12.0

No action is needed. One command answers differently: `compare --project` now counts sessions that worked from a folder beneath the project, which it used to leave out.

## To 0.10.0

No action is needed. The logs are read once more for the new records, about half a minute per gigabyte, spread over the passes at the next session starts; `cc-insights scan --all` does it in one go. A log that is already gone is read from its copy in the archive.

## To 0.9.0

From 0.8.x no action is needed: the pane works as before, and the archive fills from the next session start. Upgrading from 0.9.0, which kept the embedded files, needs none either: the next passes rewrite its copies without them. Run `cc-insights archive images keep` before the next session starts if you want them kept.

## From a project-only installation

Verify that the plugin is enabled for your user account with `claude plugin list`, then run `claude plugin uninstall cc-insights@cc-insights-dev --scope local --keep-data` from that project.
