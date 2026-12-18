import { dirname } from 'node:path';
import { databasePath, openLedger } from './ledger.mts';
import { changes, changesText, describeViews, select, shapeDiff, shapeDiffText, tableText, withViews } from './query.mts';

// The questions asked of the ledger. Every verb prints JSON, and a table or plain lines with --text.
// This is the script the `cc-insights` command will run; until that command exists it is run by path:
//   node helper/cli.mts changes --since 2026-12-01 [--until <date>] [--kind tool] [--text]
//   node helper/cli.mts shape-diff <hash> <hash> [--no-wording] [--text]
//   node helper/cli.mts sql "<select>" [--limit 200] [--text]
//   node helper/cli.mts views

const usage = `Usage:
  changes [--since <date>] [--until <date>] [--kind <kind>]... [--text]
  shape-diff <hash> <hash> [--no-wording] [--text]
  sql "<select>" [--limit <rows>] [--text]
  views [--text]`;

function parse(args: readonly string[]) {
  const words: string[] = [], flags = new Set<string>(), values = new Map<string, string[]>();
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    if (['--since', '--until', '--kind', '--limit'].includes(arg)) {
      const value = args[index += 1];
      if (value === undefined) throw new Error(`${arg} needs a value.\n${usage}`);
      values.set(arg, [...(values.get(arg) ?? []), value]);
    } else if (arg.startsWith('--')) flags.add(arg);
    else words.push(arg);
  }
  return { words, flags, values };
}

async function main([verb, ...rest]: string[]) {
  const { words, flags, values } = parse(rest);
  const text = flags.has('--text');
  const print = (value: unknown, plain: () => string) => process.stdout.write((text ? plain() : JSON.stringify(value, null, 2)) + '\n');
  if (!verb || !['changes', 'shape-diff', 'sql', 'views'].includes(verb)) throw new Error(usage);
  const path = databasePath();
  const db = withViews(openLedger(path));
  try {
    if (verb === 'changes') {
      const result = changes(db, { since: values.get('--since')?.[0], until: values.get('--until')?.[0], kinds: values.get('--kind') });
      print(result, () => changesText(result));
    } else if (verb === 'shape-diff') {
      if (words.length !== 2) throw new Error(usage);
      const result = await shapeDiff(db, dirname(path), words[0]!, words[1]!, { wording: !flags.has('--no-wording') });
      print(result, () => shapeDiffText(result));
    } else if (verb === 'sql') {
      if (words.length !== 1) throw new Error(usage);
      const limit = Number(values.get('--limit')?.[0] ?? 200);
      if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('--limit must be a whole number of rows.');
      const result = select(db, words[0]!, limit);
      print(result, () => tableText(result.rows) + (result.more ? `\nMore rows than the limit of ${limit}.` : ''));
    } else {
      const result = describeViews(db);
      print(result, () => result.map(view => `${view.view}: ${view.columns.join(', ')}`).join('\n'));
    }
  } finally {
    db.close();
  }
}

main(process.argv.slice(2)).catch(error => {
  process.stderr.write((error instanceof Error ? error.message : String(error)) + '\n');
  process.exitCode = 1;
});
