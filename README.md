# Claude Code Insights

**Claude Code feels different. Find out what changed, and whether it was an update or your own setup.**

A Claude Code plugin that answers from the logs Claude Code already keeps on your computer. Works in the terminal and in the desktop app. Tested on Windows 11 only, so far.

**[Install](#install)** &nbsp;·&nbsp; [Ask](#ask-what-changed) &nbsp;·&nbsp; [Compare](#compare-your-sessions) &nbsp;·&nbsp; [Save and share](#save-the-answer-and-share-it) &nbsp;·&nbsp; [Your data](#what-it-keeps-and-where)

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/report-dark.webp">
  <img alt="A question and its answer. Every session seems to start with a fuller context than it used to. Was it the update on 9 November? No, it was your own setup: sessions have started with about 40,000 tokens since 12 November, up from 24,000, because an MCP server was added that day. A chart shows the step on 12 November, three days after the update." src="docs/images/report-light.webp">
</picture>
</p>

<sub>A question and its answer, saved as a report. The pictures on this page show an invented history: its projects, versions and figures are made up.</sub>

## Ask what changed

Ask Claude in plain words, in any project:

- Does my context fill up faster than two weeks ago?
- Are responses slower since the last update?
- What did the last update change in the system prompt and the tools?

Claude looks it up and answers with figures. It can tell an update from your own setup because the logs record what Claude Code sends with each request: the system prompt, the tools, the settings, your instruction files, skills and MCP servers. For the system prompt and the tools, it can also show you the lines that differ.

The [Compare sessions](#compare-your-sessions) page lists every change on its day, Claude Code's on one side and yours on the other:

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/changes-dark.webp">
  <img alt="The list of what changed each day. Updates of Claude Code stand in one column, changes to your setup in the other. 12 November is open and shows that an MCP server named tickets was added, with 24 tools." src="docs/images/changes-light.webp">
</picture>
</p>

The answers rest on counts, sizes and times. They can show that Claude writes less or calls fewer tools, but not whether its work got better or worse.

## Compare your sessions

Say "show me the Claude Code overview", and the page **Compare sessions** opens in your browser. Each dot is one session, and the upright line marks the typical one, the median.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/compare-dark.webp">
  <img alt="The page Compare sessions. Output per request is 41% higher since version 9.4.0: one row of dots for the sessions before the update, one for those since, and the same sessions on a timeline with the update marked." src="docs/images/compare-light.webp">
</picture>
</p>

You choose what to set against what, and which of 16 measures to look at, from output and response time to context, cache and failed tool calls.

| Compare by | What stands side by side |
| --- | --- |
| **Periods** | Before and since an update, or the last 7, 14 or 30 days against those before |
| **Thinking levels** | Low, medium, high, xhigh and max |
| **Experiments** | Sessions that Claude Code marked with an experiment identifier, and unmarked ones from the same days. The logs do not say what an identifier switches on |

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/levels-dark.webp">
  <img alt="Thinking levels compared. Medium, high and xhigh each have a row with one dot per session, and output per request is 43% higher at xhigh than at high." src="docs/images/levels-light.webp">
</picture>
</p>

The page calls a difference clear only with at least five sessions on each side, and only when it stands out from the usual spread between sessions. It warns you when one side began with much more context than the other, since the difference may then come from your setup. [How the page decides](docs/page-and-reports.md#the-overview-page)

## Save the answer, and share it

Add "and save it as a report" to your question, and you get a page like the one at the top. Each claim stands beside its figures, which come straight from your logs.

For a bug report or a colleague, ask for a version to share. It leaves out the names of your projects, folders, plugins and MCP servers. Read it before you send it. [What is left out, and what is not](docs/page-and-reports.md#reports)

## What it keeps, and where

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/flow-dark.webp">
  <img alt="On your computer, Claude Code's logs are read into a ledger of figures and names, and copied into an archive. Answers, the page Compare sessions and reports are made from the ledger." src="docs/images/flow-light.webp">
</picture>
</p>

The plugin itself sends nothing, and the page and the reports are files on your computer too. When you ask Claude a question, the figures it looks up, project names included, become part of that session and go to Anthropic like the rest of it.

**The archive is the one place with the text of your conversations.** It is on from the start and holds compressed copies of the logs, about 6% of their size, so that your history outlives Claude Code's own cleanup. To do without it, ask Claude to run `cc-insights archive off`, and delete the `archive` folder. To have no copy made at all, set the environment variable `CC_INSIGHTS_ARCHIVE` to `off` before you install.

Everything is in one folder, `%LOCALAPPDATA%\cc-insights` on Windows. Uninstalling the plugin leaves it in place; delete the folder to remove your history. [What is stored, and how to remove it](docs/data.md)

## Install

You need Claude Code and [Node.js 24](https://nodejs.org/en/download) or later. The plugin is written for macOS and Linux too, but nobody has tried it there yet.

1. Run these two commands in a terminal:

   ```sh
   claude plugin marketplace add ossianravn/cc-insights
   ```

   ```sh
   claude plugin install cc-insights@cc-insights-dev --scope user
   ```

   `cc-insights-dev` is only the name of the marketplace the plugin comes from.

2. Start a new Claude Code session, in any project, and say:

   ```text
   Show me the Claude Code overview
   ```

The Compare sessions page opens with the history Claude Code still has, normally the last 30 days, and it grows from there. The first time, the logs in `~/.claude/projects` have to be read, which takes up to a minute per gigabyte. If the page says that some are still waiting, ask Claude to run `cc-insights scan --all`.

After that, the plugin reads what is new in the background when a session starts. All it adds to your own context is the description of two skills, about 600 characters.

## More

- Claude Code's built-in `/insights` is something else: it reports on how you work with Claude Code, while this plugin finds out what changed
- [The command behind the answers](docs/command.md): every verb, every measure, and read-only SQL over your history
- [Updating](docs/upgrading.md), and what changed in each version
- [Build it from source](docs/development.md)
- The older [`/cc-insights` pane](docs/pane.md) still comes with the plugin, until a later version removes it
- Something wrong or missing? [Open an issue](https://github.com/ossianravn/cc-insights/issues)

An independent project, not made by or affiliated with Anthropic. Released under the [MIT license](LICENSE).
