# Claude Code Insights

Claude Code Insights is an independent plugin for Claude Code. It shows how your token usage, response times and tool calls change over time. It also lists changes to Claude Code and to your setup, by date.

For example, it can show that:

- a Claude Code update changed the system prompt or a built-in tool
- a new MCP server added 24 tools to each session
- responses are longer at one thinking level than at another

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/result-dark.webp">
  <img alt="The Compare sessions page. It compares sessions before and after an update to Claude Code 9.4.0. Output tokens per request are 41% higher since the update: the median is 661 tokens before it and 933 tokens after it." src="docs/images/result-light.webp">
</picture>
</p>

<sub>The Compare sessions page. All pictures and answers in this file show example data.</sub>

**Contents:** [Install](#install) · [Three ways to use the plugin](#three-ways-to-use-the-plugin) · [Compare sessions](#compare-sessions) · [Ask questions](#ask-questions) · [Save a report](#save-a-report) · [Stored data](#stored-data) · [More information](#more-information)

## Install

You need:

- Claude Code, with the `claude` command in your terminal. After the installation, the plugin also works in the desktop app.
- [Node.js 24](https://nodejs.org/en/download) or later
- Windows, macOS or Linux. The plugin is tested on Windows 11.

> [!IMPORTANT]
> The plugin keeps copies of your Claude Code logs on your computer. The copies contain the text of your conversations. To prevent the copies, set the [environment variable](docs/data.md#environment-variables) `CC_INSIGHTS_ARCHIVE` to `off` before you install the plugin.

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

The plugin reads your Claude Code logs. Then the Compare sessions page opens in your browser.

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
| [Ask a question](#ask-questions) | Are responses slower since the last update? | Claude answers in your session. |
| [Save a report](#save-a-report) | Are responses slower since the last update? Save it as a report. | A page with the answer, figures and charts opens in your browser. |

## Compare sessions

The Compare sessions page compares groups of sessions. This picture compares three thinking levels:

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/guide-dark.webp">
  <img alt="The Compare sessions page with six numbered parts: 1 the comparison, 2 the filters, 3 the measure and the result, 4 the experiment IDs, 5 the marks and 6 the median. Output tokens per request are 43% higher at Xhigh than at High. The median is 283 tokens at Medium, 520 at High and 746 at Xhigh." src="docs/images/guide-light.webp">
</picture>
</p>

1. **Comparison.** Select **Periods**, **Thinking levels** or **Experiments**. **Periods** compares the days before and after a Claude Code update, or the last 7, 14 or 30 days with the days before them.
2. **Filters.** Select the period, the model and the project.
3. **Measure and result.** Select a measure, such as output tokens per request. The result is beside it. A request is one call to the model.
4. **Experiment ID.** Claude Code writes an experiment ID in the logs of some sessions. Each ID has its own colour and shape. A grey dot is a session without an ID.
5. **Marks.** Each mark is one session. Point to a mark to see its project and date. The page includes sessions with 20 or more requests.
6. **Median.** This is the middle value of the group: half of the sessions are higher, and half are lower.

A yellow box above the chart shows other differences between the groups. For example, one group has more sessions with an experiment ID. The result can then have more than one cause.

### See what went up or down

The table **All measures** shows 16 measures, such as response time, context size and failed tool calls. An arrow shows if a value went up or down. Bold is a clear difference: the medians are at least 10% apart, and the sessions of the groups overlap little. A grey value can be a coincidence.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/measures-dark.webp">
  <img alt="A part of the table All measures, before and since version 9.4.0. Three values went up clearly: output tokens per request by 41%, reasoning tokens per request by 44% and response time by 28%. The other values changed by 3% or less." src="docs/images/measures-light.webp">
</picture>
</p>

### See what changed each day

The list **Changes by day** has two columns. One column shows changes to Claude Code, such as the system prompt and built-in tools. The other column shows changes to your setup, such as skills, MCP servers and `CLAUDE.md` files. Open a day to see the size of each text before and after the change, in characters.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/changes-dark.webp">
  <img alt="The list of changes by day. Two days are open. On 4 December, the Doing tasks section of the system prompt became 1,700 characters longer and the Bash tool 600 characters shorter. On 12 November, an MCP server named tickets is new, with 24 tools." src="docs/images/changes-light.webp">
</picture>
</p>

## Ask questions

Claude gets the figures from the plugin and answers in your session. For example:

> **You:** What did the last update change in the system prompt and the tools?
>
> **Claude:** The update to Claude Code 9.4.0 on 4 December changed two texts. The sizes are in characters.
>
> | Text | Before | After | Change |
> | --- | --- | --- | --- |
> | "Doing tasks" in the system prompt | 7,915 | 9,615 | +1,700 |
> | Bash tool | 10,481 | 9,881 | −600 |

You can also ask:

- Does my context fill up faster than two weeks ago?
- Which tools fail most often?
- Which MCP servers add the most text to my sessions?

## Save a report

To save an answer, add "and save it as a report" to your question. A report is an HTML page with the question, the answer, figures and charts. It calls a session a conversation.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/report-dark.webp">
  <img alt="A report. The question is: When did the context at the start of a session increase? The answer is: On 12 November, from about 24,000 to about 40,000 tokens. A chart shows the context of each session." src="docs/images/report-light.webp">
</picture>
</p>

To share a report, type "Make a version of this report that I can share". The plugin removes the names of your projects, folders, plugins and MCP servers from this version. Read it before you share it, because the text can contain other private information.

## Stored data

The plugin reads the logs that Claude Code writes on your computer, and keeps its own data there too. On Windows, the folder is `%LOCALAPPDATA%\cc-insights`. [Stored data](docs/data.md#data-folder) shows the folders on macOS and Linux.

| In the folder | Content |
| --- | --- |
| Database | Figures, dates, and the names of projects, tools, skills and files |
| Archive | Compressed copies of your logs, with the text of your conversations. Claude Code deletes its logs after 30 days by default. The plugin keeps the copies. They use about 6% of the size of the logs. |
| Pages and reports | The Compare sessions page and your saved reports |

When a session starts, the plugin reads new logs in the background, for at most one minute. When you ask Claude a question, the figures and names in the answer become part of your session. Claude Code sends your session to Anthropic.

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
