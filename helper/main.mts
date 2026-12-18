import { randomUUID } from 'node:crypto';
import {explore,replay} from './explore.mts';
import { scan } from './discovery.mts';
import { history,replayHistory } from './history-view.mts';
import { initialHistory } from '../core/history.ts';
import { closeSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { dirname, join, resolve } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { parseComparisonDefinition } from '../core/comparisons.ts';
import { parseViewQuery } from '../core/views.ts';
import { archiveFolder, archiveStatus, rebuildLedger, setArchive } from './archive.mts';
import { capture, captureStatus } from './capture.mts';
import { collect } from './collect.mts';
import { changes } from './changes.mts';
import { comparison, exportComparison, replayComparison, saveComparison } from './comparison.mts';
import { claudeProjectsPath, importHistory, importStatus } from './history-import.mts';
import { appendBatch, databasePath, openLedger, report } from './ledger.mts';
import { parseBatch } from './protocol.mts';
import { activeSessionTranscripts, enrichReasoning } from './reasoning.mts';
import { exportRequestCsv, exportRequests, readView, selectedRequests } from './views.mts';

async function backupLedger(source: string, destination: string) {
  const db = new DatabaseSync(source, { readOnly: true });
  try {
    const target = resolve(destination);
    closeSync(openSync(target, 'wx'));
    try {
      await backup(db, target);
      const copy = new DatabaseSync(target);
      try {
        if (copy.prepare('PRAGMA journal_mode = DELETE').get()?.journal_mode !== 'delete') {
          throw new Error('Could not close the backup as a standalone SQLite file.');
        }
      } finally {
        copy.close();
      }
    } catch (error) {
      unlinkSync(target);
      throw error;
    }
    return { path: target };
  } finally {
    db.close();
  }
}

function importInputs(first: string | undefined, rest: readonly string[]) {
  if (first === '--projects' && rest.length === 0) return [claudeProjectsPath()];
  if (first) {
    const paths = [first, ...rest];
    if (paths.every(path => !path.startsWith('--'))) return paths;
  }
  throw new Error('Usage: node helper/main.mts import <transcript.jsonl-or-directory> [...] | import --projects');
}

function writeJson(value: unknown) {
  process.stdout.write(JSON.stringify(value, null, 2) + '\n');
}

function readJson(path?: string): unknown {
  return JSON.parse(readFileSync(path ?? 0, 'utf8').replace(/^\uFEFF/, ''));
}

const ledgerOperations = new Set([
  'explore',
  'append', 'report', 'enrich-reasoning', 'enrich-session', 'view', 'export', 'export-csv', 'import', 'import-status', 'changes', 'request',
  'compare', 'save-comparison', 'export-comparison', 'export-selection', 'list-comparisons',
  'capture', 'capture-status', 'scan', 'tick', 'history', 'export-history', 'collect', 'archive',
]);

async function main([operation, operand, ...args]: string[]) {
  if(operation==='replay-investigation'){writeJson(replay(readJson(operand) as Parameters<typeof replay>[0]));return}
  if (operation==='replay-history') {
    const result=replayHistory(readJson(operand) as ReturnType<typeof history>);
    writeJson(result);
    if (!result.matchesExport) process.exitCode=1;
    return;
  }
  if (operation === 'replay-comparison') {
    const result = replayComparison(readJson(operand));
    writeJson(result);
    if (!result.matchesExport) process.exitCode = 1;
    return;
  }
  const path = databasePath();
  if (operation === 'backup') {
    if (!operand || args.length) throw new Error('Usage: node helper/main.mts backup <new-sqlite-file>');
    process.stdout.write(JSON.stringify(await backupLedger(path, operand), null, 2) + '\n');
    return;
  }
  if (operation === 'rebuild') {
    if (!operand || args.length) throw new Error('Usage: node helper/main.mts rebuild <new-sqlite-file>');
    writeJson(await rebuildLedger(archiveFolder(dirname(path)), resolve(operand)));
    return;
  }
  if (operation === 'archive' && (operand === 'on' || operand === 'off')) {
    writeJson(setArchive(dirname(path), { archive: operand === 'on' }));
    return;
  }
  if (operation === 'archive' && operand === 'images') {
    if (args[0] !== 'keep' && args[0] !== 'leave-out') throw new Error('Usage: node helper/main.mts archive images keep|leave-out');
    writeJson(setArchive(dirname(path), { images: args[0] }));
    return;
  }
  if (!operation || !ledgerOperations.has(operation)) {
    throw new Error('Usage: node helper/main.mts ' + [...ledgerOperations, 'replay-comparison', 'backup', 'rebuild'].join('|'));
  }
  const importPaths = operation === 'import' ? importInputs(operand, args) : [];
  const db = openLedger(path);
  try {
    if(operation==='explore'){writeJson(explore(db,(operand?readJson(operand==='-'?undefined:operand):{}) as Record<string,string>));return}
    if (operation === 'history' || operation === 'export-history') {
      const query={...initialHistory(),...(operand==='-'?readJson():operand?readJson(operand):{}) as object};
      const result=history(db,query,operation==='export-history');
      if ('fingerprint' in query && query.fingerprint && query.fingerprint!==result.fingerprint)
        throw Error('History changed. Refresh the selection before exporting.');
      if (operation==='history') writeJson(result);
      else {
        const folder=join(dirname(path),'exports');
        mkdirSync(folder,{recursive:true});
        const destination=join(folder,'history-'+randomUUID()+'.json');
        writeFileSync(destination,JSON.stringify(result),{flag:'wx'});
        writeJson({path:destination,requests:result.selected});
      }
    } else if (operation === 'collect') {
      // `--all` works until nothing is left; otherwise a pass stops after a minute and the next one goes on.
      const flags = [operand, ...args];
      const result = await collect(db, dirname(path), flags.includes('--all') ? Infinity : 60_000, flags.includes('--quiet') ? 'hook' : 'by hand');
      // A session-start hook's output would be added to the conversation, so the hook asks for none.
      if (!flags.includes('--quiet')) writeJson(result);
    } else if (operation === 'archive') {
      if (operand && operand !== 'status') throw new Error('Usage: node helper/main.mts archive [status|on|off|images keep|images leave-out]');
      writeJson(archiveStatus(db, dirname(path)));
    } else if (operation === 'tick') {
      writeJson(scan(db,args.slice(1),operand==='now',430,args[0]));
    } else if (operation === 'scan') {
      let result=scan(db,operand?[operand,...args]:[],true);
      let peak=result.elapsed, slices=1;
      while(result.busy) {
        if (!result.steps) await new Promise(resolve=>setTimeout(resolve,200));
        result=scan(db);
        peak=Math.max(peak,result.elapsed);
        slices++;
      }
      writeJson({ ...result,peak,slices });
    } else if (operation === 'append') {
      appendBatch(db, parseBatch(readFileSync(0, 'utf8')));
      process.stdout.write(JSON.stringify({ version: 1, committed: true }));
    } else if (operation === 'capture') {
      writeJson(capture(db, readJson()));
    } else if (operation === 'capture-status') {
      if (!operand) throw new Error('Usage: node helper/main.mts capture-status <session-id>');
      writeJson(captureStatus(db, operand));
    } else if (operation === 'report') {
      const currentCapture = operand ? captureStatus(db, operand) : undefined;
      process.stdout.write(JSON.stringify({ path, ...report(db, operand ?? null), capture: currentCapture }, null, 2));
    } else if (operation === 'view') {
      const query = parseViewQuery(JSON.parse(readFileSync(0, 'utf8')));
      process.stdout.write(JSON.stringify({ version: 1, ...readView(db, query) }));
    } else if (operation === 'export') {
      for (const row of exportRequests(db, operand ?? null)) {
        if (!process.stdout.write(JSON.stringify(row) + '\n')) await once(process.stdout, 'drain');
      }
    } else if (operation === 'export-csv') {
      for (const line of exportRequestCsv(db, operand ?? null)) {
        if (!process.stdout.write(line + '\r\n')) await once(process.stdout, 'drain');
      }
    } else if (operation === 'export-selection') {
      const selection = parseViewQuery(readJson());
      if (selection.view !== 'requests') throw new Error('A request selection is required.');
      const rows = selectedRequests(db, selection);
      const folder = join(dirname(path), 'exports');
      mkdirSync(folder, { recursive: true });
      const destination = join(folder, `insights-requests-${randomUUID()}.json`);
      writeFileSync(destination, JSON.stringify({ version: 1, selection, rows }, null, 2) + '\n',
        { encoding: 'utf8', flag: 'wx' });
      writeJson({ path: destination, requests: rows.length });
    } else if (operation === 'import') {
      process.stdout.write(JSON.stringify({ ...importHistory(db, importPaths), status: importStatus(db) }, null, 2) + '\n');
    } else if (operation === 'import-status') {
      process.stdout.write(JSON.stringify(importStatus(db), null, 2) + '\n');
    } else if (operation === 'changes') {
      const page = Number(args[0] ?? 0);
      if (!Number.isSafeInteger(page) || page < 0 || page > 100_000) throw new Error('Invalid timeline page.');
      writeJson({ version: 1, ...changes(db, operand ?? null, page, 20) });
    } else if (operation === 'request') {
      const query = parseViewQuery({ view: 'detail', id: Number(operand) });
      writeJson({ version: 1, ...readView(db, query) });
    } else if (operation === 'compare') {
      writeJson(comparison(db, parseComparisonDefinition(readJson(operand))));
    } else if (operation === 'save-comparison') {
      if (!operand) throw new Error('Usage: node helper/main.mts save-comparison <name> <definition.json>');
      writeJson(saveComparison(db, operand, parseComparisonDefinition(readJson(args[0] === '-' ? undefined : args[0])), args[1]));
    } else if (operation === 'export-comparison') {
      if (!operand) throw new Error('Usage: node helper/main.mts export-comparison <name>');
      const payload = exportComparison(db, operand) + '\n';
      if (args[0]) {
        const destination = resolve(args[0]);
        writeFileSync(destination, payload, { encoding: 'utf8', flag: 'wx' });
        writeJson({ path: destination });
      } else {
        process.stdout.write(payload);
      }
    } else if (operation === 'list-comparisons') {
      writeJson(db.prepare('SELECT name, created_at FROM saved_comparisons ORDER BY created_at DESC, name').all());
    } else if (operation === 'enrich-session') {
      if (!operand || !args[0] || args.length !== 1) {
        throw new Error('Usage: node helper/main.mts enrich-session <session-id> <absolute-main-transcript.jsonl>');
      }
      writeJson(await enrichReasoning(db, operand, activeSessionTranscripts(args[0])));
    } else {
      if (!operand || !args.length) {
        throw new Error('Usage: node helper/main.mts enrich-reasoning <session-id> <transcript.jsonl> [more transcripts]');
      }
      process.stdout.write(JSON.stringify(await enrichReasoning(db, operand, args), null, 2) + '\n');
    }
  } finally {
    db.close();
  }
}

// SQLITE_BUSY: another helper held the ledger past the connection's busy timeout.
const locked = (error: unknown) => typeof error === 'object' && error !== null && 'errcode' in error &&
  typeof error.errcode === 'number' && (error.errcode & 0xff) === 5;

try {
  await main(process.argv.slice(2));
} catch (error) {
  // Every session ticks the shared ledger in the background. A tick that meets another
  // writer skips its slice; the next tick continues where the queue left off. `busy` keeps
  // sessions still running an older pane retrying soon instead of reporting a failure.
  if (process.argv[2] === 'tick' && locked(error)) writeJson({ steps: 0, busy: true, locked: true });
  // Started by a hook: a pass that fails must not disturb the session. The next pass goes on from here.
  else if (process.argv[2] === 'collect' && process.argv.includes('--quiet')) process.exitCode = 0;
  else {
    process.stderr.write(error instanceof Error ? error.message + '\n' : 'Insights helper failed.\n');
    process.exitCode = 1;
  }
}
