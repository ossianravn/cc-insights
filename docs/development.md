# Development

## Build and validate from source

Run `npm ci`, `npm run typecheck`, `npm test`, and `claude plugin validate .` in the checkout. Use `claude --plugin-dir .` for a development session. Use `npm pack --ignore-scripts` to build the runtime archive. Unpack it and register its `package` directory as a local marketplace to test the packaged build.

Run the `node helper/main.mts` commands in these documents from the checkout or the unpacked package directory.

To install a checkout in place of the published plugin, give its absolute folder path to `claude plugin marketplace add`. Keep local scope for isolated development.

## The pictures in the README

The pictures show example data. Two scripts make them:

```sh
node probes/readme-history.mts <new folder>
node probes/readme-pictures.mjs <new folder> docs/images <folder of a project that has Playwright>
```

The first script writes example logs, reads them, and builds the Compare sessions page and the report in `probes/readme-report.json`. The second script takes the pictures, in light and dark. The alternative texts in the README contain figures from the pictures. Change them when the pictures change.

## Design and measurement notes

- [The plugin's format, decisions and checks](../.dev-docs/cc-insights-agent-plugin-format.md)
- [Measurement rules and limitations](explore.md) of the earlier pane
- Verification by phase: [A](phase-a.md), [B](phase-b.md), [C](phase-c.md), [D](phase-d.md), [E](phase-e.md), [F](phase-f.md)
