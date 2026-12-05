# Now and Requests

Open `/cc-insights` in Claude Code. The name distinguishes this pane from Claude Code's built-in `/insights` report. The pane occupies the terminal window while open and uses a native side pane in Desktop.

- **Now** shows the last completed main response, the active or last main turn, and the current conversation's totals. Current context is the engine's latest input window reading. The ledger totals count processed and output tokens across recorded responses. Now refreshes after committed observations while visible.
- **Requests** starts with completed responses grouped by model, effort, and main or subagent scope. The conversation, date range, and scope controls change the population. Selecting an effort group filters the response list to that group. The response list is newest first and paginates.
- **Response details** show input, cache read, cache write, output, reasoning coverage and source, model, effort, stop reason, and linked tool outcomes. The reasoning field distinguishes a reported zero from an unknown count. An unexecuted tool proposal contributes to the proposal count without an invented outcome.

On the terminal, press **N** for Now, **R** for Requests, **U** to refresh, the displayed number to open a group or response, and **B** to go back. Tab and Enter operate the controls, and Page Up and Page Down scroll. Esc closes the pane.

The views use observed model, effort, scope, conversation, and time. Imported responses can also show the project path and Claude Code version recorded in their transcript. The ledger stays local and collection runs independently of the pane. [Historical import](phase-d.md)

## Check both surfaces

The totals below record the Phase C check with the original effort resolver. The corrected resolver exposes those earlier hook labels as observations and leaves effective effort unresolved when it lacks verified evidence.

Use the Phase A probe sessions with the Phase B reasoning enrichment. The all-conversations view should show 10 responses, 302,649 processed tokens, 899 output tokens, and 6/10 exact reasoning coverage. Open Fable high effort, then select the second response in the group. Its detail should show 92,870 processed, 129 output, and 57 exact reasoning tokens from matched transcript usage. The newest response in that group has unknown reasoning.

In the Windows terminal, the full pane opened on Now and showed the terminal probe's 7 responses, 28,756 processed tokens, 613 output tokens, 4/7 exact reasoning coverage, and 4,992 current input tokens. Requests showed the all-conversation totals above. The Fable group listed unknown, 57, and 0 as distinct reasoning values. Opening the 57-token response showed its cache breakdown, reasoning source, and successful Read.

For Desktop, update the local installation with `claude plugin marketplace update cc-insights-dev` and `claude plugin update cc-insights@cc-insights-dev --scope local`, then open or reload a local Code session in this workspace. The same data and controls are available from `/cc-insights`.

The helper's `report` command returns effort totals and distributions. Its `export` command streams versioned JSONL rows with token metrics, their evidence state, and session and turn attribution. An optional session ID limits either command.

## Earlier audit

The earlier Windows log audit counted every finalized model response once, including responses that proposed several tools. It included reported zero thinking tokens in its exact-count sample. Its results varied by project and across weeks. The pane keeps the response count, reasoning coverage, model, effort, and workload scope visible so those comparison choices are explicit. [Earlier Claude Code log audit](codex://threads/01a23e10-8620-7990-a489-a3585fb727fe)
