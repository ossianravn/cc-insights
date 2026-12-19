# Compare sessions page and reports

The plugin makes two kinds of pages. The Compare sessions page shows your sessions in charts. A report keeps the answer to one question. Both are HTML files on your computer.

## Open the Compare sessions page

In Claude Code, type "Show me the Claude Code overview", or type this command:

```text
/cc-insights:overview
```

Claude opens the page in your browser. The top of the page shows when it was made. To include newer sessions, ask Claude for the page again. If a part of your history is missing, first ask Claude to run `cc-insights scan --all`.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/compare-dark.webp">
  <img alt="The Compare sessions page with example data. The comparison is Since 9.4.0, the model is Opus 5.5 and the thinking level is Xhigh. The measure is Output per request, and the result is 41% higher since 9.4.0. Each session is a dot." src="images/compare-light.webp">
</picture>
</p>

## Compare groups of sessions

1. Select a comparison: **Periods**, **Thinking levels** or **Experiments**.
2. Select the days, the model, the thinking level and the project.
3. Select a measure, such as **Output per request**.

| Comparison | Groups |
| --- | --- |
| Periods | Before and since an update of Claude Code, or the last 7, 14 or 30 days and the days before them. Both groups cover the same number of days. |
| Thinking levels | One group for each level: low, medium, high, xhigh and max |
| Experiments | One group for each [experiment marker](#experiment-markers), and the sessions without a marker |

To compare the days before and after another date, ask Claude. The command [`cc-insights compare`](command.md#compare-two-periods) accepts all dates.

The text beside the measure shows the result:

| Text | Meaning |
| --- | --- |
| 41% higher since 9.4.0 | The sessions in one group usually have higher values than the sessions in the other group. The typical values are at least 10% apart, or 1 point for a percentage. |
| no clear difference | The difference is smaller, or it can be a coincidence. |
| too few sessions to tell | A group has fewer than five sessions. |
| one level only | All sessions have the same thinking level. |
| no session with a marker | The sessions in these days have no experiment marker. |
| no marker recorded | The logs of these sessions contain no information about experiments. |
| no sessions with these choices | Select other days, or another model, level or project. |

Sometimes the page also shows **Started differently**. The sessions of one group then began with at least 25% more context. The difference in the result can come from your setup, such as a new MCP server, or from another type of work.

## Read the charts

- Each dot is one session. Point to a dot, or tap it, to see the project, the date, the number of requests and the Claude Code version.
- The vertical line and the **Typical** column show the median of the group.
- **When** shows the same sessions by date, with the updates of Claude Code.

With the keyboard, select a row and press the left or right arrow key to go through its sessions.

A request is one call to the model. One message from you usually starts several requests. The page includes sessions with 20 or more requests by the main agent. Each session has one value for each measure, so a long session and a short session count the same.

Below the charts are these sections:

| Section | Content |
| --- | --- |
| Every measure | The typical value of each measure for each group. Select a measure to show it in the charts. |
| What changed | The changes to Claude Code and to your setup, by date. Select a day to see the details. |
| Ask Claude | A question about the comparison on the screen. Copy it and paste it into Claude Code. |
| Saved reports | Links to your reports |
| What this rests on | The number of sessions and requests, the dates, and the state of the logs and the archive |

## Measures

| Measure | Meaning |
| --- | --- |
| Output per request | Tokens in a response, including reasoning |
| Reasoning per request | Tokens that Claude used for thinking |
| Tool calls per request | Number of tool calls in a response |
| Response time | Seconds from the request to the end of the response |
| Output per second | Output tokens divided by response time |
| Context per request | All tokens that were sent with a request |
| Context of the first request | Context at the start of the session |
| Context when compacted | Context size when Claude Code automatically replaced the conversation with a summary |
| Context read from cache | Share of the context that came from the cache |
| Failed tool calls | Share of the tool calls that returned an error |
| System prompt, Tool definitions, Instruction files, Skill list, MCP server instructions | Size at the start of the session, in characters |
| Deferred tool list | Size of the list of tools that Claude Code loads when Claude needs them, in characters |

## Experiment markers

Claude Code gives some sessions an experiment identifier. The page calls it a marker and shows its first six characters. Point to a dot to see the full identifier. The logs contain the identifier without a description.

The page compares the sessions that have a marker with sessions from the same days that have no marker. If fewer than five sessions on these days have no marker, the page uses sessions from the days before or after.

## Save a report

Add "and save it as a report" to your question. For example:

```text
Does my context fill up faster than two weeks ago? Find out why, and save it as a report.
```

Claude writes the text, and the plugin adds the figures from your logs. The report opens in your browser. A report calls a session a conversation.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/report-dark.webp">
  <img alt="A report with example data. The question is: When did the context at the start of a session increase? The answer is: On 12 November, from about 24,000 to about 40,000 tokens. A chart shows the context of each session." src="images/report-light.webp">
</picture>
</p>

A report contains:

- the question and the answer
- the findings, each with its figures and the query that made them
- a label for each finding: **Recorded in the logs** or **Inferred from the figures**
- a list of what the logs do not show

The plugin saves two files in the `reports` folder of the [data folder](data.md#data-folder): the page, and a `.json` file with the text and the figures. If you ask the same question again on the same day, the new report replaces the first one.

To change the text of a report, ask Claude to change it in the `.json` file and make the page again. The figures stay the same. To remove a report, delete its files.

## Share a report

Ask Claude for a version of the report to share. The plugin makes two more files, an HTML page and a Markdown file, with `-share` in their names.

| Left out of the shared version | Included in the shared version |
| --- | --- |
| Names of projects and folders | Figures and charts |
| Names of plugins and MCP servers | Names of models |
| Your user name, file paths, email addresses and identifiers | Versions of Claude Code |

The plugin removes these names from the lists and figures that it makes. In the text, it searches for them and tells Claude where they are. Claude then changes the text. The plugin makes the two files when the text has none of these names.

> [!IMPORTANT]
> Read the shared version before you send it. The plugin finds the names that are in your logs. It can miss the name of a customer, or a project with an ordinary name such as `dashboard`.
