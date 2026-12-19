import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { archiveFolder, rebuildLedger, setArchive } from './archive.mts';
import { collect, waitingLogs } from './collect.mts';
import { around, compare, compareText, filterNames, period, type Filters } from './compare.mts';
import { backupLedger, databasePath, openLedger } from './ledger.mts';
import { openPage, pageData, pageHtml, writePage } from './page.mts';
import {
  changes, changesSummary, changesSummaryText, changesText, describeViews, request, requestText, select, shapeDiff,
  shapeDiffText, tableText, withViews,
} from './query.mts';
import { reportHtml, reportText } from './render.mts';
import { readReport, reportFiles, reportGuide, unbacked, writeText } from './report.mts';
import { leaks, leaksText, shared } from './share.mts';
import { pluginVersion, status, statusText } from './status.mts';

// The `cc-insights` command. The launchers in bin/ start this script; it holds every question that is asked
// of the ledger. Every verb prints JSON, and lines to read with --text.

const usage = `cc-insights: what Claude Code sent and got back, from its own logs. Every verb prints JSON; add --text for lines to read.

  status                                    what the answers rest on: period, logs read, archive, last pass, problems
  scan [--all]                              read the logs now (--all: until nothing is left)
  changes [--since <date>] [--until <date>] [--kind <kind>]... [--summary]
                                            what changed, in order; --summary counts per day
                                            kinds: "client version", model, "request setting", "beta flag",
                                            "system prompt", tool, "instruction file", "mcp server", skill
  compare <earlier> <recent> [--model <m>] [--effort <e>] [--project <p>] [--scope main|subagent] [--experiment <id>|none]
  compare --around <date> [--days 7] [the same filters]
                                            two periods on a fixed set of measures, with medians and counts;
                                            a period is a day or first..last: 2026-12-01..2026-12-07;
                                            a project is a folder, by path or name, with everything beneath it;
                                            an experiment is the identifier Claude Code gave the session, if any
  shape-diff <hash> <hash> [--no-wording]   two request shapes: added, removed, resized, and the changed lines
  request <id>                              one request: settings, shape, tool calls, why a call failed (read from the
                                            log), the requests around it
  sql "<select>" [--limit <rows>]           one read-only query against the views
  sql --file <path> | sql -                 the same, read from a file or from standard input: use one of these in
                                            PowerShell when the query holds % or double quotes, which cmd changes
  views                                     the views and their columns
  page [--open] [--out <file>]              build the overview page, one private HTML file in the data folder;
                                            --open shows it in the browser
  report <file.json> [--share [--allow <word>]...] [--open]
                                            save the answer to one question as a page: the file holds the words and
                                            names the queries, and the figures come from running them; --share also
                                            writes a page and Markdown without the names of projects and setup
  report --help                             how to write that file
  archive on|off|images keep|images leave-out
                                            whether copies of the logs are kept, with or without embedded files
  backup <new file>                         copy the database to a new file
  rebuild <new file>                        build a new database from the archive, beside the one in use

Dates are days in this computer's time (2026-12-01). The logs are read first when the last pass is more than
ten minutes old; --no-scan skips that.`;

const valued = ['--since', '--until', '--kind', '--limit', '--file', '--model', '--effort', '--project', '--scope', '--experiment', '--around', '--days', '--out', '--allow'];
const verbs = ['status', 'scan', 'changes', 'compare', 'shape-diff', 'request', 'sql', 'views', 'page', 'report', 'archive', 'backup', 'rebuild'];

function parse(args: readonly string[]) {
  const words: string[] = [], flags = new Set<string>(), values = new Map<string, string[]>();
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    if (valued.includes(arg)) {
      const value = args[index += 1];
      if (value === undefined) throw new Error(`${arg} needs a value.`);
      values.set(arg, [...(values.get(arg) ?? []), value]);
    } else if (arg.startsWith('--')) flags.add(arg);
    else words.push(arg);
  }
  return { words, flags, values };
}

// How old the last pass may be before a question has the logs read first.
const fresh = 600_000;

// `scan --quiet` is what the hook at a session start runs. What a hook prints is added to the conversation, so it
// prints nothing.
const quiet = process.argv[2] === 'scan' && process.argv.includes('--quiet');

async function main([verb, ...rest]: string[]) {
  if (!verb || verb === 'help' || verb === '--help' || verb === '-h') { process.stdout.write(usage + '\n'); return; }
  if (!verbs.includes(verb)) throw new Error(`"${verb}" is not a verb of cc-insights.\n\n${usage}`);
  const { words, flags, values } = parse(rest);
  const text = flags.has('--text');
  const one = (name: string) => values.get(name)?.[0];
  const print = (value: unknown, plain: () => string) => process.stdout.write((text ? plain() : JSON.stringify(value, null, 2)) + '\n');
  if (verb === 'report' && flags.has('--help')) { process.stdout.write(reportGuide()); return; }
  const path = databasePath(), folder = dirname(path);

  if (verb === 'archive') {
    const setting = words.join(' ');
    if (!['on', 'off', 'images keep', 'images leave-out'].includes(setting)) throw new Error('archive takes on, off, images keep or images leave-out. "cc-insights status" shows the archive.');
    const result = setArchive(folder, words[0] === 'images' ? { images: words[1] as 'keep' | 'leave-out' } : { archive: setting === 'on' });
    print(result, () => `The archive is ${result.archive ? 'on' : 'off'}; embedded files are ${result.images === 'keep' ? 'kept' : 'left out'}.`);
    return;
  }

  if (verb === 'backup' || verb === 'rebuild') {
    if (words.length !== 1) throw new Error(`${verb} takes one new file.\n  cc-insights ${verb} ${verb}.sqlite`);
    if (verb === 'backup') {
      const result = await backupLedger(path, words[0]!);
      print(result, () => `The copy of the database is at ${result.path}`);
    } else {
      const result = await rebuildLedger(archiveFolder(folder), resolve(words[0]!));
      print(result, () => [`The new database is at ${result.path}`,
        `It holds ${result.requests.toLocaleString('en-US')} requests from ${result.logs.toLocaleString('en-US')} logs.`,
        ...result.unreadable.map(copy => `This copy is damaged and was left out: ${copy}`)].join('\n'));
    }
    return;
  }

  // Reading the logs needs a connection that may write; the questions get one that may not.
  let waiting: ReturnType<typeof waitingLogs> | null = null;
  const writer = openLedger(path);
  try {
    if (verb === 'scan') {
      // `--all` works until nothing is left; otherwise a pass stops after a minute and the next one goes on.
      const result = await collect(writer, folder, flags.has('--all') ? Infinity : 60_000, quiet ? 'hook' : 'command');
      if (!quiet) print(result, () => {
        if (!result.ran) return 'Another pass is running; nothing was started.';
        const done = result as Record<string, any>;
        if (done.error) return `The pass failed: ${done.error}`;
        const copied = done.archive ? done.archive.new + done.archive.grown + done.archive.rewritten : null;
        return `Read the logs in ${(done.elapsed / 1000).toFixed(1)} s. Logs indexed: ${done.index.logs}. Requests added: ${done.index.requests}.` +
          (done.index.readAgain ? ` Logs read again: ${done.index.readAgain}.` : '') + (done.index.problem ? ` Problem: ${done.index.problem}.` : '') +
          (copied === null ? ' The archive is off.' : ` Logs copied into the archive: ${copied}.${done.archive.pending ? ' More to copy: run "cc-insights scan --all".' : ''}`);
      });
      return;
    }
    if (!flags.has('--no-scan')) {
      const last = writer.prepare('SELECT max(ended_at) AS at FROM collector_runs').get()?.at;
      if (typeof last !== 'number' || Date.now() - last > fresh) {
        try {
          const pass = await collect(writer, folder, 20_000, 'command') as Record<string, any>;
          if (pass.ran && pass.elapsed >= 19_000) process.stderr.write('Note: the logs are not read to the end yet. "cc-insights scan --all" reads the rest.\n');
        } catch (error) {
          process.stderr.write(`Note: the logs could not be read just now (${String(error instanceof Error ? error.message : error).slice(0, 120)}). The answer rests on the last pass.\n`);
        }
      }
    }
    if (verb === 'status') { try { waiting = waitingLogs(writer); } catch { /* shown as not known */ } }
  } finally {
    writer.close();
  }

  const db = withViews(openLedger(path));
  try {
    if (verb === 'status') {
      const result = status(db, path, folder, waiting);
      print(result, () => statusText(result));
    } else if (verb === 'changes') {
      const result = changes(db, { since: one('--since'), until: one('--until'), kinds: values.get('--kind') });
      if (flags.has('--summary')) { const summary = changesSummary(result); print(summary, () => changesSummaryText(summary)); }
      else print(result, () => changesText(result));
    } else if (verb === 'compare') {
      const date = one('--around');
      if (date ? words.length !== 0 : words.length !== 2) throw new Error('compare takes two periods, or --around <date>.\n  cc-insights compare 2026-12-01..2026-12-07 2026-12-08..2026-12-14\n  cc-insights compare --around 2026-12-08 --days 7');
      const [earlier, recent] = date ? around(date, Number(one('--days') ?? 7)) : [period(words[0]!), period(words[1]!)];
      const filters: Filters = {};
      for (const name of filterNames) { const value = one(`--${name}`); if (value !== undefined) filters[name] = value; }
      const result = compare(db, earlier, recent, filters);
      print(result, () => compareText(result));
    } else if (verb === 'shape-diff') {
      if (words.length !== 2) throw new Error('shape-diff takes two shape hashes, as "cc-insights changes --text" prints them.');
      const result = await shapeDiff(db, folder, words[0]!, words[1]!, { wording: !flags.has('--no-wording') });
      print(result, () => shapeDiffText(result));
    } else if (verb === 'request') {
      if (words.length !== 1) throw new Error('request takes one id: the id column of the requests view.');
      const result = await request(db, folder, words[0]!);
      print(result, () => requestText(result));
    } else if (verb === 'page') {
      const page = writePage(pageHtml(pageData(db, path, folder)), resolve(one('--out') ?? join(folder, 'pages', 'overview.html')));
      const result = flags.has('--open') ? { ...page, opened: await openPage(page.path) } : page;
      print(result, () => `The page is at ${page.path} (${(page.bytes / 1e6).toFixed(1)} MB).` +
        (!('opened' in result) ? '' : result.opened ? ' It was handed to the browser.' : ' Nothing here could open it: open the file in a browser by hand.'));
    } else if (verb === 'report') {
      const report = readReport(db, words[0], pluginVersion() ?? ''), files = reportFiles(report, folder), share = flags.has('--share');
      writeText(files.page, reportHtml(report));
      writeText(files.saved, JSON.stringify(report, null, 2) + '\n');
      const notes = [...(unbacked(report).length ? [`No figure in the report shows these numbers: ${unbacked(report).join('; ')}. Correct them, or add the figure they come from.`] : []),
        ...report.findings.flatMap(item => (item.changes?.more ? [`Finding ${item.number} shows the first ${item.changes.rows.length} changes and counts ${item.changes.more} more. "kinds" and "only" narrow it.`] : []))];
      if (share) {
        const public_ = shared(report), found = leaks(db, public_, values.get('--allow') ?? []);
        if (found.length) throw new Error([`The report is at ${files.page}`, ...notes, leaksText(found)].join('\n'));
        writeText(files.sharedPage, reportHtml(public_));
        writeText(files.sharedText, reportText(public_));
      }
      const opened = flags.has('--open') ? await openPage(share ? files.sharedPage : files.page) : null;
      const result = { page: files.page, saved: files.saved, ...(share ? { shared: { page: files.sharedPage, markdown: files.sharedText } } : {}), ...(opened === null ? {} : { opened }), notes };
      print(result, () => [`The report is at ${files.page}`, `It can be drawn again from ${files.saved}`,
        ...(share ? [`To share: ${files.sharedPage}`, `     and: ${files.sharedText}`] : []),
        ...(opened === null ? [] : [opened ? 'It was handed to the browser.' : 'Nothing here could open it: open the file in a browser by hand.']), ...notes].join('\n'));
    } else if (verb === 'sql') {
      // A statement can also come from a file or from standard input ("-"), because the Windows launcher for
      // PowerShell hands arguments through cmd, which fills in %NAME% and drops double quotes.
      const file = one('--file');
      if (file === undefined ? words.length !== 1 : words.length !== 0) {
        throw new Error('sql takes one SELECT statement in quotes, or --file <path>, or - to read it from standard input. "cc-insights views --text" lists what there is to select from.');
      }
      const statement = file !== undefined ? readFileSync(file, 'utf8') : words[0] === '-' ? readFileSync(0, 'utf8') : words[0]!;
      const limit = Number(one('--limit') ?? 200);
      if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('--limit must be a whole number of rows.');
      const result = select(db, statement, limit);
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
  // A pass that fails at a session start must not disturb the session. The next pass goes on from there.
  if (quiet) return;
  process.stderr.write((error instanceof Error ? error.message : String(error)) + '\n');
  process.exitCode = 1;
});
