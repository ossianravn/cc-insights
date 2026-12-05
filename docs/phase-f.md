# Phase F packaging and validation

The 0.5.0 runtime archive was built from the Windows checkout on 5 December 2026. A fresh Claude profile installed the unpacked package from a directory with spaces and acknowledged a SQLite write. The package includes the mod, helper, migrations, and user documentation. Node.js 24 supplies the SQLite driver and runs the TypeScript helper directly. [Node.js SQLite API](https://nodejs.org/download/release/latest-v24.x/docs/api/sqlite.html)

## Compatibility

| Environment | Evidence |
| --- | --- |
| Windows 11 x64, Claude Code terminal 2.1.337, Node 24.19.0 | Fresh archive installation, real capture with the pane closed, reload and resume, request export, saved comparison replay, and interruption |
| Windows 11 x64, Claude Code Desktop with engine 2.1.335, Node 24.19.0 | Session and Trends verified in the Windows app after reloading the local 0.5.0 install. Changing the thinking level and opening its supporting requests were exercised on 0.4.2. The bundled engine rendered the 0.5.0 package at two widths and passed real capture, resume, and interruption probes through its SDK |
| Other operating systems, managed installations, and cloud sessions | Compatibility still needs verification |

The standalone local validator passed with warnings. Its catalog checks flag the missing distribution license and icon, and the directory has a separate submission review for executable mod hooks. The GitHub marketplace path and local package are the distribution paths exercised here. [Claude Code plugin manifest reference](https://code.claude.com/docs/en/plugins/manifest-reference)

## Package and first-use checks

From the checkout, build with `npm pack --ignore-scripts`. Extract `cc-insights-0.5.0.tgz` into an empty staging directory. Run these commands from a project where you want the plugin enabled.

```sh
claude plugin validate <staging-directory>/package
claude plugin marketplace add <staging-directory>/package
claude plugin install cc-insights@cc-insights-dev --scope local
```

In a new local Code session, run `/insights-probe` and look for acknowledged observations. Open `/cc-insights session` and select **Trends** to verify the two views. For a separate install test, use a temporary `CLAUDE_CONFIG_DIR` and `CC_INSIGHTS_DATA_DIR`. The latter must be an absolute path.

The documented GitHub marketplace installation was also exercised in a clean profile against commit `6c68f44`, which provides version 0.4.2. The 0.5.0 archive is available from the source build described above.

## Real terminal capture

The packaged plugin recorded seven unique requests across a multi-step turn and a resumed turn. A Read failed as intended and the foreground child agent completed its separate read. The collector caught up with both transcript files and reported zero missing native rows, pending files, or dropped observations.

The JSONL export contained those same seven request IDs. The saved comparison replayed with four Low and one High main-thread requests, preserving both periods’ output totals.

| Scope and verified thinking | Requests | Processed tokens | Output tokens |
| --- | ---: | ---: | ---: |
| Main, Low | 4 | 18,033 | 461 |
| Main, High | 1 | 5,001 | 7 |
| Child agent, unknown effective level | 2 | 5,731 | 143 |
| Total | 7 | 28,765 | 611 |

All seven requests had an exact reasoning count of zero in this run. The separate interruption probe stopped a real response after its first text arrived. SQLite recorded the turn as aborted and counted zero completed requests for it.

The same live probe through Desktop's bundled engine recorded seven requests and 625 output tokens, including two child-agent requests. It recorded the Read failure and caught up with both transcript files. Effective effort remained unknown for these seven requests because the 2.1.335 receipt has no verified resolver mapping. The bundled engine also recorded an interrupted response as an aborted turn with zero completed requests.

From the checkout, these commands exercise the same paths. Use a disposable absolute `CC_INSIGHTS_DATA_DIR` for the terminal probe and pass its printed session ID to the verification script.

```powershell
./probes/terminal.ps1 -PluginDir <staging-directory>/package
node probes/phase-f-verify.mts <staging-directory>/package <probe-ledger-directory> <probe-session-id>
node probes/phase-f-interrupt.mts <staging-directory>/package (Get-Command claude).Source
```

## Observer measurements

Measurements used the unpacked 0.5.0 package, Windows 11 build 26200, an Intel Core i9-13900H with 20 logical CPUs, Node 24.19.0, and Claude Code 2.1.337. Startup pairs alternated order on the same machine and used fresh profiles. Each installed startup included a successful collector write. Capture and import measurements used prepared SQLite schemas and timed each helper launch through its acknowledgment. Each scenario checked row totals or import coverage.

| Operation | Runs | Median | Range |
| --- | ---: | ---: | ---: |
| Headless initialize without Insights | 7 | 2,199 ms | 2,180–2,246 ms |
| Headless initialize with Insights | 7 | 2,729 ms | 2,702–2,792 ms |
| One response delivered by one helper | 28 | 108 ms | 100–130 ms |
| Four responses, four sequential helper calls | 7 | 425 ms | 416–482 ms |
| Four responses, one batched helper call | 7 | 113 ms | 105–134 ms |
| Four concurrent sessions, four responses each in one shared ledger | 7 | 181 ms | 176–207 ms |
| First import of 5,000 responses based on a 2.22 MB fixture | 7 | 348 ms | 338–422 ms |
| Repeat import of the same file | 7 | 107 ms | 97–117 ms |

Startup added 529 ms at the median in this headless check. Active capture timings cover helper launch and persistence. The unchanged import read zero additional bytes. After the first successful write in a five-second idle sample, the recorded usage and durable-write timestamp stayed the same. In the concurrent check, all sixteen responses were counted exactly once, including after a retry.

A batch of four was close to the cost of one helper invocation. Keep the existing bounded batching and end-of-turn flush. The current import measurements give no evidence that import query tuning is needed for files of this size.

```powershell
node probes/phase-f-benchmark.mts <staging-directory>/package (Get-Command claude).Source
```

## Accounting coverage

The released request ledger verifies main and recorded child-agent usage. Effective effort and exact reasoning depend on evidence available for each request. Auxiliary cache warm-ups still need request-level verification. The generated engine declaration for `model.fork` describes summed usage across its completions and the effort of the final response, so a fork total alone cannot establish individual request usage or effort.
