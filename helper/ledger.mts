import { closeSync, existsSync, mkdirSync, openSync, readFileSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { URL } from 'node:url';

const baseMigration = new URL('../db/migrations/001-ledger.sql', import.meta.url);
const migrations = [
  { version: 2, file: new URL('../db/migrations/002-request-reasoning.sql', import.meta.url) },
  { version: 3, file: new URL('../db/migrations/003-transcript-history.sql', import.meta.url) },
  { version: 4, file: new URL('../db/migrations/004-request-evidence.sql', import.meta.url) },
  { version: 5, file: new URL('../db/migrations/005-collection-evidence.sql', import.meta.url) },
  { version: 6, file: new URL('../db/migrations/006-collection-lifecycle.sql', import.meta.url) },
  { version: 7, file: new URL('../db/migrations/007-discovery.sql', import.meta.url) },
  { version: 8, file: new URL('../db/migrations/008-explore.sql', import.meta.url) },
  { version: 9, file: new URL('../db/migrations/009-cache.sql', import.meta.url) },
  { version: 10, file: new URL('../db/migrations/010-native-proposals.sql', import.meta.url) },
  { version: 11, file: new URL('../db/migrations/011-pages.sql', import.meta.url) },
  { version: 12, file: new URL('../db/migrations/012-execution.sql', import.meta.url) },
  { version: 13, file: new URL('../db/migrations/013-reenrichment.sql', import.meta.url) },
  { version: 14, file: new URL('../db/migrations/014-call-size.sql', import.meta.url) },
  { version: 15, file: new URL('../db/migrations/015-archive.sql', import.meta.url) },
  { version: 16, file: new URL('../db/migrations/016-archive-embedded.sql', import.meta.url) },
  { version: 17, file: new URL('../db/migrations/017-sent.sql', import.meta.url) },
  { version: 18, file: new URL('../db/migrations/018-experiments.sql', import.meta.url) },
];

export function databasePath(): string {
  const override = process.env.CC_INSIGHTS_DATA_DIR;
  if (override && !isAbsolute(override)) {
    throw new Error('CC_INSIGHTS_DATA_DIR must be an absolute path.');
  }
  const platformData = {
    win32: process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'),
    darwin: join(homedir(), 'Library', 'Application Support'),
  };
  const dataRoot = process.platform === 'win32' || process.platform === 'darwin'
    ? platformData[process.platform]
    : process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share');
  return join(override || join(dataRoot, 'cc-insights'), 'insights.sqlite');
}

export function transaction<T>(db: DatabaseSync, run: () => T, mode: 'write' | 'read' = 'write'): T {
  db.exec(mode === 'write' ? 'BEGIN IMMEDIATE' : 'BEGIN');
  try {
    const result = run();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function pendingMigrations(db: DatabaseSync) {
  const registry = db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'ledger_migrations'").get();
  if (!registry) return migrations;
  const completed = db.prepare('SELECT 1 FROM ledger_migrations WHERE version = ?');
  return migrations.filter(migration => !completed.get(migration.version));
}

export function openLedger(path: string): DatabaseSync {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path, { timeout: 1_500 });
  try {
    db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
    const baseVersion = () => db.prepare('PRAGMA user_version').get()?.user_version;
    const version = baseVersion();
    if (version !== 0 && version !== 1) throw new Error('Unsupported SQLite schema version.');
    if (version === 0 || pendingMigrations(db).length) {
      transaction(db, () => {
        if (baseVersion() === 0) {
          db.exec(readFileSync(baseMigration, 'utf8'));
          db.exec('PRAGMA user_version = 1');
        }
        // Keep the base schema compatible with writers from earlier plugin versions.
        for (const migration of pendingMigrations(db)) db.exec(readFileSync(migration.file, 'utf8'));
      });
    }
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

// A copy of the ledger in one new file, taken while the ledger is in use.
export async function backupLedger(source: string, destination: string) {
  if (!existsSync(source)) throw new Error(`There is no database at ${source}.`);
  const target = resolve(destination);
  if (existsSync(target)) throw new Error(`${target} exists. Name a new file for the copy.`);
  const db = new DatabaseSync(source, { readOnly: true });
  try {
    closeSync(openSync(target, 'wx'));
    try {
      await backup(db, target);
      const copy = new DatabaseSync(target);
      try {
        if (copy.prepare('PRAGMA journal_mode = DELETE').get()?.journal_mode !== 'delete') {
          throw new Error('Could not close the copy as a single file.');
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
