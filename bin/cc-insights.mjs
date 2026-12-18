#!/usr/bin/env node
// Started by the launchers beside it. Plain JavaScript, so that an older Node.js gets a sentence instead of a
// syntax error: the command itself is TypeScript that Node.js runs directly, and it uses Node's own SQLite.
const major = Number(process.versions.node.split('.')[0]);
if (major < 24) {
  process.stderr.write(`cc-insights needs Node.js 24 or later; the node on the path is ${process.version}. Install a newer one from https://nodejs.org and start Claude Code again.\n`);
  process.exit(1);
}
// The command finds its files from where it is installed. It is given none of the plugin's variables when
// an agent runs it, so it reads none of them.
await import('../helper/cli.mts');
