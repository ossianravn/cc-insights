# Development

## Build and validate from source

Run `npm ci`, `npm run typecheck`, `npm test`, and `claude plugin validate .` in the checkout. Use `claude --plugin-dir .` for a development session. Use `npm pack --ignore-scripts` to build the runtime archive. Unpack it and register its `package` directory as a local marketplace to test the packaged build.

To run the `cc-insights` command from the checkout, use `node bin/cc-insights.mjs`. Set `CC_INSIGHTS_DATA_DIR` to another folder to keep your own database out of a test.

To install a checkout in place of the published plugin, give its absolute folder path to `claude plugin marketplace add`. Keep local scope for isolated development.

## The pictures in the README

The pictures show example data. Two scripts make them:

```sh
node probes/readme-history.mts <new folder>
node probes/readme-pictures.mjs <new folder> docs/images <folder of a project that has Playwright>
```

The first script writes example logs, reads them, and builds the Compare sessions page and the report in `probes/readme-report.json`. The second script takes the pictures, in light and dark. The alternative texts in the README contain figures from the pictures. Change them when the pictures change.

## Design notes

[The plugin's format, decisions and checks](../.dev-docs/cc-insights-agent-plugin-format.md)
