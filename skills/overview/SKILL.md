---
name: overview
description: Open a page of Claude Code's history in the browser, two periods side by side with every update and setup change marked. Use when the user wants to see or browse their usage or what changed over time. For why something changed, use investigate.
---

# Open the overview page

Run `cc-insights page --open --text`. It reads the logs, builds one HTML file from the local ledger and hands it to the browser. Done when the reply names the file and says that it was handed to the browser.

Then give the user the file's path and, in one sentence, where to begin: choose a period at the top, or **Since an update**. The page recalculates every figure itself, so a question about another period, model or project needs no new build; new requests do.

- A reply that nothing could open the file: give the path and ask the user to open it.
- The ledger holds no requests yet: run `cc-insights scan --all`, then build again.
- A question about the cause of something on the page: continue with the `investigate` skill.

The page names projects, tools and instruction files. It stays a file on this computer: publish or send it only when the user asks for exactly that.

If `cc-insights` is not found, run `node "${CLAUDE_PLUGIN_ROOT}/bin/cc-insights.mjs"` in its place. It needs Node.js 24 or later; when that is missing, tell the user so and stop.
