---
name: overview
description: Open a page in the browser that compares Claude Code sessions, before and after an update, by thinking level, or with and without an experiment identifier, and lists what changed each day. Use when the user wants to see or browse their usage, or how sessions differ. For why something changed, use investigate.
---

# Open the overview page

Run `cc-insights page --open --text`. It reads the logs, builds one HTML file from the local ledger and hands it to the browser. Done when the reply names the file and says that it was handed to the browser.

Then give the user the file's path and, in one sentence, where to begin: **Periods**, **Thinking levels** or **Experiments** at the top, then a measure. The page works out every figure itself, so another comparison, model or project needs no new build; new requests do.

- A reply that nothing could open the file: give the path and ask the user to open it.
- The ledger holds no requests yet: run `cc-insights scan --all`, then build again.
- A question about the cause of something on the page: continue with the `investigate` skill.

The page names projects, tools and instruction files. It stays a file on this computer: publish or send it only when the user asks for exactly that.

If `cc-insights` is not found, run `node "${CLAUDE_PLUGIN_ROOT}/bin/cc-insights.mjs"` in its place. It needs Node.js 24 or later; when that is missing, tell the user so and stop.
