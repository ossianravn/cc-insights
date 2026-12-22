# Compare sessions page and reports

The plugin makes two kinds of pages. The Compare sessions page shows your sessions in charts. A report keeps the answer to one question. Both are HTML files on your computer.

## Open the Compare sessions page

In Claude Code, type "Show me the Claude Code overview", or type this command:

```text
/cc-insights:overview
```

Claude opens the page in your browser. The page is light. To change it to dark, use the switch at the top. The page keeps your choice.

The top of the page shows when it was made. To include newer sessions, ask Claude for the page again. If a part of your history is missing, first ask Claude to run `cc-insights scan --all`.

![The Compare sessions page with example data. The period is Since 9.4.0, the model is Opus 5.5 and the thinking level is Xhigh. The measure is Reasoning tokens per request, and the result is 58% higher since 9.4.0. Each mark is one session. Blue diamonds are sessions with the experiment ID 5be1c0.](images/compare.webp)

## Compare groups of sessions

1. Select a comparison: **Periods**, **Thinking levels** or **Experiments**.
2. Select the days, the model, the thinking level and the project.
3. Select a measure, such as **Reasoning tokens per request**.

| Comparison | Groups |
| --- | --- |
| Periods | Before and since an update of Claude Code, or the last 7, 14 or 30 days and the days before them. Both groups cover the same number of days. |
| Thinking levels | One group for each level: low, medium, high, xhigh and max. The thinking level is the effort level that you set with `/effort` in Claude Code. |
| Experiments | One group for each [experiment ID](#experiment-ids), and the sessions without an experiment ID |

To compare the days before and after another date, ask Claude. The command [`cc-insights compare`](command.md#compare-two-periods) accepts all dates.

The text beside the measure shows the result:

| Text | Meaning |
| --- | --- |
| 58% higher since 9.4.0 | The sessions in one group usually have higher values than the sessions in the other group. The medians are at least 10% apart, or 1 point for a percentage. |
| no clear difference | The difference is smaller, or it can be a coincidence. |
| too few sessions to compare | A group has fewer than five sessions. |
| only one thinking level in use | All sessions have the same thinking level. |
| no session has an experiment ID | The sessions in these days have no experiment ID. |
| no record of experiments for these sessions | The logs of these sessions contain no information about experiments. |
| no sessions match these filters | Select other days, or another model, level or project. |

A yellow box shows other differences between the groups that can affect the result:

- **Claude Code version.** The share of sessions that started in a certain version or a later one is at least 40 points higher in one group. The box shows this for thinking levels and experiments. An example is "2 of 12 sessions with 5be1c0 started in Claude Code 9.4.0, and 9 of 12 without an experiment ID on the same days". For periods, **Sessions by date** shows the updates.
- **Context at the start.** The sessions of one group began with at least 25% more context. The cause can be your setup, such as a new MCP server, or another type of work.
- **Experiment IDs.** The share of sessions with an experiment ID is at least 25 points higher in one group.

![A comparison of the days before and after version 9.4.0 in one project, with example data. Reasoning tokens per request are 73% higher since 9.4.0. The yellow box says that 0 of 7 sessions since 9.4.0 have an experiment ID, and 5 of 16 before 9.4.0.](images/differences.webp)

## Read the charts

- Each mark is one session. Point to a mark, or tap it, to see the project, the date, the number of requests, the Claude Code version and the experiment ID.
- The colour and shape of a mark show its experiment ID. A grey dot is a session without one. The line **Experiment ID** above the chart explains the marks. Point to an ID there to show only its sessions.
- The vertical line and the **Median** column show the median of the group. This is the middle value: half of the sessions are higher, and half are lower. One extreme session has little effect on it.
- **Sessions by date** shows the same sessions by date, with the updates of Claude Code.

With the keyboard, select a row and press the left or right arrow key to go through its sessions.

A request is one call to the model. One message from you usually starts several requests. The page includes sessions with 20 or more requests by the main agent. Each session has one value for each measure, so a long session and a short session count the same.

Below the charts are these sections:

| Section | Content |
| --- | --- |
| All measures | The median of each measure for each group, and the change between the groups. An arrow shows if a value went up or down. Bold is a clear difference, and grey can be a coincidence. Select a measure to show it in the charts. |
| Changes by day | The changes to Claude Code and to your setup. Each day shows how many texts became longer or shorter, and how many are new. Open a day to see each text with its size before and after the change. |
| Ask Claude about this comparison | A question about the comparison on the screen. Copy it and paste it into Claude Code. |
| Saved reports | Links to your reports |
| About the data | The meaning of the terms, the number of sessions and requests, the dates, and the state of the logs and the archive |

## Measures

Each session has one value for each measure. For reasoning tokens, this value is the median of all requests in the session. In half of the requests Claude used more tokens for thinking, and in half it used fewer.

| Measure | Value of a session |
| --- | --- |
| Output tokens per request | Median number of tokens that Claude generated per request, including reasoning |
| Reasoning tokens per request | Median number of tokens that Claude used for thinking per request |
| Tool calls per request | Average number of tool calls per request |
| Response time | Median time from a request to the end of its response, in seconds |
| Output tokens per second | All output tokens divided by the total response time |
| Context tokens per request | Median number of tokens that were sent per request: system prompt, tools, files and the conversation so far |
| Context tokens at session start | Number of tokens that were sent with the first request |
| Context tokens when compacted | Median size of the context when Claude Code automatically replaced the conversation with a summary |
| Context read from cache | Share of the context that came from the cache |
| Failed tool calls | Share of the tool calls that returned an error |
| System prompt, Tool definitions, Instruction files, Skill list, MCP server instructions | Size at the start of the session, in characters |
| Deferred tool list | Size of the list of tools that Claude Code loads when Claude needs them, in characters |

## Experiment IDs

Claude Code gives some sessions an experiment ID, such as `5be1c07a92d4f3e8`. The page shows its first six characters. Point to a mark to see the full ID. The logs contain the ID without a description.

**Experiments** compares the sessions that have an ID with sessions from the same days that have none. If fewer than five sessions on these days have no ID, the page uses sessions from the days before or after.

![The comparison Experiments with example data. Sessions with the experiment ID 5be1c0 have a median of 234 reasoning tokens per request. Sessions without an ID on the same days have a median of 376. The result is 38% lower with the experiment ID.](images/experiments.webp)

The sessions without an ID can be in several rows: the days before the ID, the same days, and the days after it. The result uses the row with the same days.

## Save a report

Add "and save it as a report" to your question. For example:

```text
Did reasoning change after the last update? Find out what else changed, and save it as a report.
```

Claude writes the text, and the plugin adds the figures from your logs. The report opens in your browser. A report calls a session a conversation.

![A report with example data. The question is: Did reasoning change after the last update? The answer is: Yes. The median was 322 reasoning tokens per request before the update to Claude Code 9.4.0 on 4 December, and is 542 since then. A chart shows the median of each day.](images/report.webp)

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
