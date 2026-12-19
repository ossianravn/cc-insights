import { readFileSync } from 'node:fs';

// The pane of version 0.14 and earlier started this script. A session that was open while its plugin folder was
// updated still has the pane loaded and goes on calling it: every minute, on every turn and at a session start.
// It gets short answers here, so that it stays quiet until it ends. Remove this file in a later version.
const [operation, operand] = process.argv.slice(2);
if (operation === 'tick') process.stdout.write('{"steps":0,"busy":false}');
else if (operation === 'capture') {
  readFileSync(0);
  process.stdout.write('{"version":1,"committed":true,"transcript":null}');
} else if (operation === 'collect' && operand === '--quiet') {
  process.argv.splice(2, 2, 'scan', '--quiet');
  await import('./cli.mts');
} else {
  process.stderr.write('The pane and this script were removed in version 0.15.0. Ask Claude your question, or run "cc-insights help".\n');
  process.exitCode = 1;
}
