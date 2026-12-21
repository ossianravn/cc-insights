# Claude Code Insights

Claude Code Insights is a plugin for Claude Code. It shows how your token usage, response times and tool calls change over time. It also lists changes to Claude Code and to your setup, by date.

For example, it can show that:

- a Claude Code update changed the system prompt or a built-in tool
- a new MCP server added 24 tools to each session
- responses are longer at one thinking level than at another

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/compare-dark.webp">
  <img alt="The Compare sessions page. It compares output tokens per request before and after version 9.4.0. Each mark is one session. The median is 661 tokens before the update and 933 tokens after it. Blue diamonds are sessions with the experiment ID 5be1c0." src="docs/images/compare-light.webp">
</picture>
</p>

<sub>The Compare sessions page. All pictures in this file show example data.</sub>

## Install

You need:

- Claude Code, in the terminal or in the desktop app
- [Node.js 24](https://nodejs.org/en/download) or later
- Windows, macOS or Linux. The plugin is tested on Windows 11.

1. Add the marketplace. Run this command in a terminal:

   ```sh
   claude plugin marketplace add ossianravn/cc-insights
   ```

2. Install the plugin:

   ```sh
   claude plugin install cc-insights@cc-insights-dev --scope user
   ```

3. Start a new Claude Code session.
4. Type this message:

   ```text
   Show me the Claude Code overview
   ```

The plugin reads your Claude Code logs and opens the Compare sessions page in your browser.

The first reading takes up to one minute for each gigabyte of logs. The page can open before the reading is complete. It then shows a part of your history. To read all logs, ask Claude to run `cc-insights scan --all`. Then open the page again.

To update the plugin, run `claude plugin update cc-insights@cc-insights-dev`. Then start a new session.

## Compare sessions

The Compare sessions page compares groups of sessions. Each mark is one session. The **Median** column shows the middle value of the group: half of the sessions are higher, and half are lower. The page includes sessions with 20 or more requests.

| Comparison | Groups |
| --- | --- |
| Periods | Before and after a Claude Code update, or the last 7, 14 or 30 days and the same number of days before them |
| Thinking levels | Low, medium, high, xhigh and max |
| Experiments | Sessions with an experiment ID, and other sessions. Claude Code writes the ID in its logs. |

You can filter by model, thinking level and project. The page shows 16 measures, such as output, response time, context size, cache use and failed tool calls.

The page also lists changes by day. One column shows changes to Claude Code, such as the system prompt, built-in tools and beta flags. The other column shows changes to your setup, such as instruction files, skills and MCP servers. Open a day to see the size of each text before and after the change.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/changes-dark.webp">
  <img alt="The list of changes by date. Changes to Claude Code and changes to your setup are in separate columns. Two days are open. On 4 December, the Doing tasks section of the system prompt became 1,700 characters longer and the Bash tool 600 characters shorter. On 12 November, an MCP server named tickets is new, with 24 tools." src="docs/images/changes-light.webp">
</picture>
</p>

## Ask questions

You can ask Claude about your usage in any project. For example:

- Does my context fill up faster than two weeks ago?
- Are responses slower since the last update?
- What did the last update change in the system prompt and the tools?

Claude gets the figures from the plugin and answers in your session.

## Save a report

To save an answer, add "and save it as a report" to your question. A report is an HTML page with the question, the answer, figures and charts.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/report-dark.webp">
  <img alt="A report. The question is: When did the context at the start of a session increase? The answer is: On 12 November, from about 24,000 to about 40,000 tokens. A chart shows the context of each session." src="docs/images/report-light.webp">
</picture>
</p>

You can also ask for a version to share. The plugin removes the names of your projects, folders, plugins and MCP servers from this version. Read the report before you share it, because the text can contain other private information.

## Stored data

On Windows, the plugin stores its data in `%LOCALAPPDATA%\cc-insights`. This folder contains:

- **A database.** It contains figures, dates, and the names of projects, tools, skills and files.
- **An archive.** It contains compressed copies of your Claude Code logs, with the text of your conversations. Claude Code deletes its logs after 30 days by default. The plugin keeps the copies.

The plugin keeps its data on your computer. When you ask Claude a question, the figures and names in the answer become part of your session. Claude Code sends your session to Anthropic.

To stop the archive, ask Claude to run `cc-insights archive off`. To remove the copies, delete the `archive` folder. To prevent the archive, set the environment variable `CC_INSIGHTS_ARCHIVE` to `off` before you install the plugin.

The data stays when you uninstall the plugin. To remove it, delete the `cc-insights` folder.

## More information

- [Commands](docs/command.md)
- [Compare sessions page and reports](docs/page-and-reports.md)
- [Stored data](docs/data.md)
- [Upgrade notes](docs/upgrading.md)
- [Development](docs/development.md)
- [Report a problem](https://github.com/ossianravn/cc-insights/issues)

Claude Code Insights is an independent project.

License: [MIT](LICENSE)
