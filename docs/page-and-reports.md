# The overview page and reports

## The overview page

You can also look at your sessions instead of asking about them. Say "show me the Claude Code overview", or start the skill by name with `/cc-insights:overview`: it builds a page and opens it in your browser.

The page compares sessions. Choose at the top what to set against what:

- **Periods**: before and since an update of Claude Code, or the last 7, 14 or 30 days against those before.
- **Thinking levels**: low, medium, high, xhigh and max beside each other.
- **Experiments**: Claude Code gives some sessions an identifier. They are set against the sessions without one from the same days. The logs do not say what an identifier switches on.

Then choose a model, a thinking level, a project and a measure. The line beside the measure gives the answer. Below it, each group has a row with one dot per session and its typical session marked, and **When** shows the same sessions on their days under the updates of Claude Code. Point at a dot, tap it, or use the arrow keys on a row, to read a session. **Every measure** shows all the measures at once; choose one to see it in the charts.

Further down, **What changed** lists the changes of each day, with Claude Code's own apart from those of your setup. **Ask Claude** words a question about what you are looking at, to copy into a session, and **What this rests on** says which sessions count.

A session counts once, however long it is, and needs at least 20 requests by the main agent. A difference is called clear only when the sessions themselves lie apart, and only between groups of at least five. It says that they differ, not why.

When the sessions of two groups did not start alike, a note under the answer says so and names the context each began with. It appears when the typical first request of one group carried at least a quarter more context than that of the other. The difference may then come from your own setup, or from another kind of session.

**The page is private.** It is one file, `pages/overview.html` in the data folder, and it needs no server and no connection. It holds numbers for each request and the names of your projects, tools, skills and instruction files, and no text from your conversations. It does not follow new requests by itself: build it again for that.

## Reports

The answer to a question can be saved as a page. Ask as before and add that you want a report:

> My context seems to fill up sooner than a few weeks ago. Find out whether something changed, and save the answer as a report I can attach to a bug report.

The agent writes the words and names the queries. `cc-insights report` runs the queries and draws the page, so the figures come from your logs and are not typed. Each claim stands with its figures and its query, and says whether it is recorded or inferred. A number in the text that no figure on the page shows is pointed out to the agent. The page ends with what the logs do not show.

Reports are kept in the `reports` folder of the data folder, each as a page and a `.json` file. The `.json` holds the figures as they were: change its words and run `cc-insights report` on it, and the same report is drawn again. The same question asked again on the same day replaces the report.

**The report is private, like the overview page. To share one,** ask for a version to share, or add `--share`. It also writes a page and a Markdown file without the names of your projects, folders, plugins and MCP servers; your figures, the models and the versions of Claude Code stay in. If the text or a table still holds one of those names, your user name, a path, an email address or an identifier, the shared files are not written, and the command says where it stands. It knows the names in your logs and no others: a customer mentioned only in the text is not caught, so read the file before you send it. cc-insights sends nothing itself.
