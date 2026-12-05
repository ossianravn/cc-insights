import { closeSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { parseComparisonDefinition } from '../core/comparisons.ts';
import { parseViewQuery } from '../core/views.ts';
import { changes } from './changes.mts';
import { comparison, exportComparison, replayComparison, saveComparison } from './comparison.mts';
import { claudeProjectsPath, importHistory, importStatus } from './history-import.mts';
import { appendBatch, databasePath, openLedger, report } from './ledger.mts';
import { parseBatch } from './protocol.mts';
import { activeSessionTranscripts, enrichReasoning } from './reasoning.mts';
import { exportRequestCsv, exportRequests, readView } from './views.mts';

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
  'append', 'report', 'enrich-reasoning', 'enrich-session', 'view', 'export', 'export-csv', 'import', 'import-status', 'changes', 'request',
  'compare', 'save-comparison', 'export-comparison', 'list-comparisons',
]);

async function main([operation, operand, ...args]: string[]) {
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
  if (!operation || !ledgerOperations.has(operation)) {
    throw new Error('Usage: node helper/main.mts ' + [...ledgerOperations, 'replay-comparison', 'backup'].join('|'));
  }
  const importPaths = operation === 'import' ? importInputs(operand, args) : [];
  const db = openLedger(path);
  try {
    if (operation === 'append') {
      appendBatch(db, parseBatch(readFileSync(0, 'utf8')));
      process.stdout.write(JSON.stringify({ version: 1, committed: true }));
    } else if (operation === 'report') {
      process.stdout.write(JSON.stringify({ path, ...report(db, operand ?? null) }, null, 2));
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
      writeJson(saveComparison(db, operand, parseComparisonDefinition(readJson(args[0]))));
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

try {
  await main(process.argv.slice(2));
} catch (error) {
  process.stderr.write(error instanceof Error ? error.message + '\n' : 'Insights helper failed.\n');
  process.exitCode = 1;
}
