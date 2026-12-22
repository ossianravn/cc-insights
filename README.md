# Claude Code Insights

Claude Code Insights is an independent plugin for Claude Code. It shows how reasoning, token usage, response times and tool calls change over time. It also lists changes to Claude Code and to your setup, by date.

For example, it can show:

- if Claude uses more or less reasoning after a Claude Code update
- how much reasoning Claude uses at each thinking level
- if sessions with an experiment ID use less reasoning than other sessions
- what an update changed in the system prompt and the built-in tools
- how much text a new MCP server adds to each session

![The Compare sessions page. It compares sessions before and after an update to Claude Code 9.4.0. Reasoning tokens per request are 58% higher since the update: the median is 333 tokens before it and 527 tokens after it.](docs/images/result.webp)

<sub>The Compare sessions page. All pictures and answers in this file show example data.</sub>

Reasoning is the thinking that Claude does before it answers or uses a tool. It is measured in tokens. A request is one call to the model. One message from you usually starts several requests. An experiment ID is a code that Claude Code writes in the logs of some sessions.

**Contents:** [Install](#install) · [Three ways to use the plugin](#three-ways-to-use-the-plugin) · [Compare sessions](#compare-sessions) · [Ask questions](#ask-questions) · [Save a report](#save-a-report) · [Stored data](#stored-data) · [More information](#more-information)

## Install

You need:

- Claude Code, with the `claude` command in your terminal. After the installation, the plugin also works in the desktop app.
- [Node.js 24](https://nodejs.org/en/download) or later
- Windows, macOS or Linux. The plugin is tested on Windows 11.

> [!IMPORTANT]
> The plugin keeps copies of your Claude Code logs on your computer. The copies contain the text of your conversations. To prevent the copies, set `CC_INSIGHTS_ARCHIVE` to `off` under `env` in `~/.claude/settings.json` before you install the plugin. [Environment variables](docs/data.md#environment-variables) shows an example.

1. Add the marketplace. Run this command in a terminal:

   ```sh
   claude plugin marketplace add ossianravn/cc-insights
   ```

2. Install the plugin. The name of the marketplace is `cc-insights-dev`:

   ```sh
   claude plugin install cc-insights@cc-insights-dev --scope user
   ```

3. Start a new Claude Code session.
4. Type this message:

   ```text
   Show me the Claude Code overview
   ```

The plugin reads your Claude Code logs. Then the Compare sessions page opens in your browser. It shows the sessions that are already in your logs. Claude Code keeps its logs for 30 days by default.

If you have more than one gigabyte of logs in `~/.claude/projects`, the page can open before all logs are read. In that case, ask Claude to run `cc-insights scan --all`. Then type the message again.

To update the plugin, run this command in a terminal. Then start a new session.

```sh
claude plugin update cc-insights@cc-insights-dev
```

## Three ways to use the plugin

Type your request in Claude Code, in any project:

| Task | Example of what to type | Result |
| --- | --- | --- |
| [Compare sessions](#compare-sessions) | Show me the Claude Code overview | A page with charts opens in your browser. |
| [Ask a question](#ask-questions) | Did reasoning change after the last update? | Claude answers in your session. |
| [Save a report](#save-a-report) | Did reasoning change after the last update? Save it as a report. | A page with the answer, figures and charts opens in your browser. |

## Compare sessions

The Compare sessions page compares groups of your sessions. There are three comparisons:

| Comparison | Example of what it shows |
| --- | --- |
| **Periods** | Reasoning before and after a Claude Code update |
| **Thinking levels** | Reasoning at Medium, High and Xhigh |
| **Experiments** | Reasoning in sessions with and without an experiment ID |

### Parts of the page

This picture compares three thinking levels. The thinking level is the effort level that you set with `/effort` in Claude Code.

![The Compare sessions page with six numbered parts: 1 the comparison, 2 the filters, 3 the measure and the result, 4 the experiment IDs, 5 the marks and 6 the median. Reasoning tokens per request are 189% higher at Xhigh than at Medium. The median is 144 tokens at Medium, 252 at High and 415 at Xhigh.](docs/images/guide.webp)

1. **Comparison.** Select **Periods**, **Thinking levels** or **Experiments**.
2. **Filters.** Select the period, the model and the project. The other two comparisons also have a filter for the thinking level.
3. **Measure and result.** Select a measure, such as reasoning tokens per request. The result is beside the measure or below it.
4. **Experiment IDs.** Each ID has its own colour and shape. A grey dot is a session without an ID. The number is the number of sessions.
5. **Marks.** Each mark is one session. A mark further to the right has a higher value. Point to a mark to see its project and date. The page includes sessions with 20 or more requests by the main agent.
6. **Median.** This is the middle value of the group: half of the sessions are higher, and half are lower.

In this example, the median is 144 reasoning tokens per request at Medium, 252 at High and 415 at Xhigh.

### Before and after an update

**Periods** compares the days before and after a Claude Code update. It can also compare the last 7, 14 or 30 days with the days before them.

The first picture in this file shows this comparison for version 9.4.0. The chart **Sessions by date** shows the same sessions by date:

![The chart Sessions by date, from 19 November to 18 December. A vertical line shows the update to version 9.4.0 on 4 December. The horizontal line for the median is at 333 reasoning tokens per request before the update and at 527 after it.](docs/images/dates.webp)

The vertical lines show the updates of Claude Code. The horizontal lines show the median of each period. In this example, the median is 333 reasoning tokens per request before the update and 527 after it. The blue diamonds are sessions with an experiment ID.

### With and without an experiment ID

Claude Code writes an experiment ID in the logs of some sessions. The logs contain the ID without a description of the experiment.

**Experiments** compares the sessions that have an ID with the sessions from the same days that have none:

![The comparison Experiments. Sessions with the experiment ID 5be1c0 have a median of 234 reasoning tokens per request. Sessions without an ID on the same days have a median of 376. The result is 38% lower with the experiment ID.](docs/images/experiments.webp)

In this example, 7 sessions from 24 November to 3 December have the ID `5be1c0`. Their median is 234 reasoning tokens per request. The 15 sessions without an ID on the same days have a median of 376. The result is 38% lower with the ID.

The first row and the last row show the sessions before and after these days. The last row starts with the update to version 9.4.0 on 4 December. An update can also change the reasoning, so the result uses only the sessions from the same days.

### Other differences between the groups

The page also compares how much context the sessions started with, and how many sessions have an experiment ID. For thinking levels and experiments, it also compares the Claude Code versions. If the groups are different there, a yellow box shows it:

![A comparison of the days before and after version 9.4.0 in one project. Reasoning tokens per request are 73% higher since 9.4.0. A yellow box says that the groups also differ in other ways: 0 of 7 sessions since 9.4.0 have an experiment ID, and 5 of 16 before 9.4.0.](docs/images/differences.webp)

This example shows one project. Before the update, 5 of 16 sessions have an experiment ID. Since the update, 0 of 7 sessions have one. The difference in reasoning can come from the update, from the experiment or from both. To compare only the sessions without an ID, ask Claude.

### All measures

The table **All measures** shows 16 measures, such as reasoning, response time, context size and failed tool calls. Select a measure in the table to show it in the charts. [Measures](docs/page-and-reports.md#measures) explains each one.

![A part of the table All measures, before and since version 9.4.0. Three values are in bold: reasoning tokens per request are 58% higher, response time is 28% higher and output tokens per request are 27% higher. The other values are in grey and changed by 10% or less.](docs/images/measures.webp)

An arrow shows if a value went up or down. Bold is a clear difference: the medians are at least 10% apart, and the values of the two groups overlap little. A grey value can be a coincidence.

In this example, reasoning is 58% higher, response time is 28% higher and output is 27% higher. Output tokens include the reasoning tokens.

### Changes by day

The list **Changes by day** has two columns. One column shows changes to Claude Code, such as the system prompt and built-in tools. The other column shows changes to your setup, such as skills, MCP servers and `CLAUDE.md` files. Open a day to see the size of each text before and after the change, in characters.

![The list of changes by day. Two days are open. On 4 December, the Doing tasks section of the system prompt became 1,700 characters longer and the Bash tool 600 characters shorter. On 12 November, an MCP server named tickets is new, with 24 tools.](docs/images/changes.webp)

In this example, the update on 4 December made one section of the system prompt longer and the text of the Bash tool shorter. On 12 November, a new MCP server added 24 tools.

To see the changed lines, ask Claude. For example, type "Show me what changed in the system prompt on 4 December".

## Ask questions

Claude gets the figures from the plugin and answers in your session. For example:

> **You:** Did reasoning change after the last update?
>
> **Claude:** Yes. Since the update to Claude Code 9.4.0 on 4 December, reasoning is 68% higher. These figures are for Opus 5.5 at the thinking level Xhigh:
>
> | | 19 Nov – 3 Dec | 4–18 Dec |
> | --- | --- | --- |
> | Reasoning tokens per request (median) | 322 | 542 |
> | Requests | 1,432 | 1,332 |
>
> Some sessions before the update have an experiment ID. Without these sessions, the median before the update is 353, and reasoning is 53% higher.
>
> The update also made the section "Doing tasks" of the system prompt 1,700 characters longer. The logs show that both happened on the same day. They do not show if one caused the other.

The figures in an answer come from all requests. The Compare sessions page uses one value for each session, and only sessions with 20 or more requests. For this reason, the same comparison has different figures: 68% higher here, and 58% higher on the page.

You can also ask:

- Do sessions with an experiment ID use less reasoning than other sessions?
- Which of my projects use the most reasoning?
- Does my context fill up faster than two weeks ago?
- Which tools fail most often?
- Which MCP servers add the most text to my sessions?

## Save a report

To save an answer, add "and save it as a report" to your question. A report is an HTML page with the question, the answer, figures and charts. This picture shows the first part of a report:

![A report. The question is: Did reasoning change after the last update? The answer is: Yes. The median was 322 reasoning tokens per request before the update to Claude Code 9.4.0 on 4 December, and is 542 since then. A chart shows the median of each day.](docs/images/report.webp)

In a report, a session is called a conversation.

To share a report, type "Make a version of this report that I can share". The plugin removes the names of your projects, folders, plugins and MCP servers from this version. Read it before you share it, because the text can contain other private information.

## Stored data

The plugin reads the logs that Claude Code writes on your computer. It keeps its own data on your computer too. On Windows, the folder is `%LOCALAPPDATA%\cc-insights`. [Stored data](docs/data.md#data-folder) shows the folders on macOS and Linux.

| In the folder | Content |
| --- | --- |
| Database | Figures, dates, and the names of projects, tools, skills and files |
| Archive | Compressed copies of your logs, with the text of your conversations. Claude Code deletes its logs after 30 days by default. The plugin keeps the copies. They use about 6% of the size of the logs. |
| Pages and reports | The Compare sessions page and your saved reports |

When a session starts, the plugin reads new logs in the background, for at most one minute. When you ask Claude a question, the figures and names in the answer become part of your session. Claude Code sends your session to Anthropic.

### Stop the archive or remove the plugin

> [!WARNING]
> The archive can contain the only copy of your older logs.

| Task | Instruction |
| --- | --- |
| Stop the archive | Ask Claude to run `cc-insights archive off`. |
| Delete the copies | Stop the archive. Then delete the `archive` folder. |
| Remove the plugin | Run `claude plugin uninstall cc-insights@cc-insights-dev` in a terminal. The data stays. |
| Remove the data | Remove the plugin and close all Claude Code sessions. Then delete the `cc-insights` folder. |

## More information

| Page | Content |
| --- | --- |
| [Compare sessions page and reports](docs/page-and-reports.md) | All parts of the page, all measures, and how to share a report |
| [Commands](docs/command.md) | The `cc-insights` command, and queries in the database |
| [Stored data](docs/data.md) | The data folder, the archive, settings, backups, and help if new sessions are missing |
| [Upgrade notes](docs/upgrading.md) | What is different in each version |
| [Development](docs/development.md) | How to run, test and change the plugin |

To get help or report a problem, [open an issue](https://github.com/ossianravn/cc-insights/issues).

License: [MIT](LICENSE)
