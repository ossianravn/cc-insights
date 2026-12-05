# Changes and comparisons

Open `/cc-insights changes` for the timeline or `/cc-insights compare` for two adjacent 7- or 30-day periods. Compare shows all recorded work and a separate view filtered by the selected scope, model, effective effort, and step position. Each token statistic shows how many finalized requests supplied the measurement. Open either period's responses to inspect its membership, or save the displayed selection for export.

## What Insights observes

The collector samples configuration at startup and at the start of each main turn. A request can link to that snapshot and record the model, input effort, effective effort when verified, message count, and any reported server-side tool count. The previous context reading comes from Claude Code's window measurement before the turn. The tool inventory fingerprint identifies the set of registered tool names the mod saw at sampling time. The Changes view shows new values when a snapshot, main-request setting, or cached assignment changes. [Claude Code mod APIs](https://code.claude.com/docs/en/plugins/mods/api)

Configured model and effort are the top-level values read from Claude Code's merged settings. The hook records its incoming effort separately because later hooks and per-message activation can change what takes effect. The corrected resolver verifies the transcript field for main-thread Sonnet 5.5 requests on Claude Code 2.1.337's headless terminal entrypoint. Earlier hook and unverified transcript values remain available as observations with their provenance. The settings snapshot also records client build, entrypoint, project path, the configured thinking and fast-mode switches, and the configured prompt-cache TTL when available. [Per-message effort](https://platform.claude.com/docs/en/build-with-claude/effort-per-message)

The assignment reader checks the local Claude Code global configuration cache. It retains the observed marker and source time, with hashed environment and organization identifiers. The cache card labels missing, empty, unreadable, ambiguous, and stale evidence separately. Insights labels a link to a request as inferred when the model, signed-in organization, and entrypoint match and the cache timestamp falls within 24 hours before the request. The 24-hour freshness threshold is an Insights display rule. Older requests keep the observations captured at the time. Outgoing request headers and the assigned treatment are unavailable.

Run `/cc-insights enrich` to look for exact reasoning counts in the active conversation's transcript and its subagent files. Insights uses unique tool IDs and agreeing final usage to attach those counts. Missing matches and contradictory receipts leave reasoning unknown. Imported requests can have exact reasoning directly from their finalized transcript receipts. [Reasoning matching rules](phase-b.md)

## Compare and replay

The CLI accepts a JSON definition with two time ranges. Start is inclusive and end is exclusive. Give timestamps with a UTC offset or `Z`. The time zone is saved alongside the normalized boundaries.

```json
{
  "timeZone": "Europe/Copenhagen",
  "baseline": { "start": "2026-11-21T00:00:00+01:00", "end": "2026-11-28T00:00:00+01:00" },
  "current": { "start": "2026-11-28T00:00:00+01:00", "end": "2026-12-05T00:00:00+01:00" },
  "comparable": { "scope": "main", "position": "first", "effort": "high" }
}
```

Set `sessionId` to limit both periods to one conversation. Either period can select a `clientVersion` or `cachedAssignment`. The comparable-work filters also support `model`, `project`, `stopReason`, `reasoningCoverage` (`exact` or `unknown`), and inclusive `minPriorContext` and `maxPriorContext` values. A filter that needs an unobserved field excludes that request. Use `position: "unknown"` to select responses without a recorded step position.

```powershell
node helper/main.mts compare definition.json
node helper/main.mts save-comparison "First steps in two weeks" definition.json
node helper/main.mts list-comparisons
node helper/main.mts export-comparison "First steps in two weeks" comparison.json
node helper/main.mts replay-comparison comparison.json
node helper/main.mts changes
node helper/main.mts request <request-id>
```

The export freezes the selected request records, filters, metric versions, and both summaries. The replay command recomputes them from the export even when the ledger is absent. Earlier exports keep their original resolver and request values. If the live records change while the pane is open, refresh Compare before saving or drilling into that selection. Each completed request contributes one sample to each applicable distribution. Unknown values stay out of that metric's denominator. Reasoning coverage shows the exact sample size, and percentage changes are unknown when the earlier mean is zero or missing.

Run `node helper/main.mts export-csv [session-id]` for request-level CSV. Empty cells represent unknown values. The `export` command streams the same request metadata as JSONL.

## Verified behavior

The Windows terminal probe on Claude Code 2.1.337 ran a low-effort turn with a real Read, then resumed at high effort. The two periods contained 2 and 1 responses with 78 and 7 output tokens, respectively. Insights recorded the configuration change and an observed cache marker. Active-session enrichment verified one exact reasoning count of zero. The other responses retained unknown reasoning.

The saved comparison reproduced both summaries with no SQLite ledger present. Tests also cover replay after the live ledger changes, half-open time ranges, version filtering, configuration and assignment history, and exact reasoning with an unmatched response present. The new Compare and Changes commands were exercised in the terminal. The Desktop layout still needs a visual check.

## Corrective verification

The headless terminal probe compared the outgoing request settings with finalized Sonnet 5.5 transcript receipts. A high setting stayed active on a tool-result-only continuation after a downstream hook asked for low. The next user message activated low. A separate rewrite from high to low at a user-input boundary appeared as low in both the outgoing request and the finalized receipt. The probe exported to loopback and retained only the selected effort metadata.

The recovery tests cover an imported conversation catching up after a transcript append, a complete source taking over a native conversation, helper retry after an actual SQLite lock, reload after a failed helper call, and a lost acknowledgement. The native startup smoke check also verifies that the installed engine accepts the hooks and acknowledges a SQLite write. [Terminal probe](../probes/terminal.ps1)

A real terminal resume grew the test ledger from one imported response to three responses and 85 output tokens. All three responses had verified effort. A follow-up import consumed late transcript metadata without adding a finalized response. The next unchanged import read zero bytes.

A real fork put three inherited tool results under the fork's conversation, including one error. The ledger links those results to the original request and retains a conflict when copies disagree.

The comparison tests reproduce a pooled output mean of 910 versus 190 while high-effort output stays at 1,000 in both periods. They check the exact matching request IDs behind the filtered comparison and visibly different output coverage of 1/10 and 10/10. The earlier saved comparison still replays with its original resolver.
