# Development

This page is for people who change the code of the plugin. You need Git, Claude Code and [Node.js 24](https://nodejs.org/en/download) or later.

## Run the plugin from source

1. Clone the repository and install the development tools:

   ```sh
   git clone https://github.com/ossianravn/cc-insights
   cd cc-insights
   npm ci
   ```

2. Set `CC_INSIGHTS_DATA_DIR` to the full path of an empty folder. The plugin then keeps its test data apart from your own data.
3. Start Claude Code with the plugin from this folder:

   ```sh
   claude --plugin-dir .
   ```

To run only the command, use `node bin/cc-insights.mjs`.

## Check a change

```sh
npm run typecheck
npm test
claude plugin validate .
```

## Folders

| Folder | Content |
| --- | --- |
| `bin` | The programs that start the command |
| `helper` | The command: it reads the logs, keeps the archive and answers queries |
| `db` | The database tables, and the tables for `cc-insights sql` in `views.sql` |
| `page` | The Compare sessions page and the report page |
| `skills` | The instructions that Claude follows |
| `hooks` | The hook that reads new logs when a session starts |
| `probes` | The scripts that make the pictures |
| `tests` | The tests |

The [design notes](../.dev-docs/cc-insights-agent-plugin-format.md) describe the decisions and the measurements behind the plugin.

## Test the package

1. Build the package:

   ```sh
   npm pack --ignore-scripts
   ```

2. Unpack the file. It contains a folder with the name `package`.
3. Add that folder as a marketplace, with its full path:

   ```sh
   claude plugin marketplace add <full path of the folder>
   ```

4. Install the plugin for one project. Run this command in the folder of that project:

   ```sh
   claude plugin install cc-insights@cc-insights-dev --scope local
   ```

The marketplace has the same name as the published one, and replaces it. To go back to the published plugin, run these commands:

```sh
claude plugin marketplace remove cc-insights-dev
claude plugin marketplace add ossianravn/cc-insights
claude plugin install cc-insights@cc-insights-dev --scope user
```

## Update the pictures

The pictures in the README and in `docs` show example data. Two scripts make them:

```sh
node probes/readme-history.mts <new folder>
node probes/readme-pictures.mjs <new folder> docs/images <folder of a project that has Playwright>
```

The first script writes example logs, and makes the Compare sessions page and a report from them. The second script takes the pictures, in light and dark.

The alternative texts contain figures from the pictures. If the figures change, change the alternative texts in the README and in `docs/page-and-reports.md`.
