import { closeSync, openSync, readFileSync, unlinkSync } from 'node:fs';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { parseViewQuery } from '../core/views.ts';
import { claudeProjectsPath, importHistory, importStatus } from './history-import.mts';
import { appendBatch, databasePath, openLedger, report } from './ledger.mts';
import { parseBatch } from './protocol.mts';
import { enrichReasoning } from './reasoning.mts';
import { exportRequests, readView } from './views.mts';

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

async function main([operation, operand, ...args]: string[]) {
  const path = databasePath();
  if (operation === 'backup') {
    if (!operand || args.length) throw new Error('Usage: node helper/main.mts backup <new-sqlite-file>');
    process.stdout.write(JSON.stringify(await backupLedger(path, operand), null, 2) + '\n');
    return;
  }
  if (operation !== 'append' && operation !== 'report' && operation !== 'enrich-reasoning' &&
      operation !== 'view' && operation !== 'export' && operation !== 'import' && operation !== 'import-status') {
    throw new Error('Usage: node helper/main.mts append|report|enrich-reasoning|view|export|import|import-status|backup');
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
    } else if (operation === 'import') {
      process.stdout.write(JSON.stringify({ ...importHistory(db, importPaths), status: importStatus(db) }, null, 2) + '\n');
    } else if (operation === 'import-status') {
      process.stdout.write(JSON.stringify(importStatus(db), null, 2) + '\n');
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
