import { closeSync, lstatSync, openSync, readdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { checkpoint, fileUnchanged, openedSnapshot, readBatch } from './history-file.mts';
import { transcriptParserVersion } from './history-parser.mts';
import { historyWriter } from './history-writer.mts';
import { reconcileImportedTranscripts } from './history-lifecycle.mts';
import { transaction } from './ledger.mts';

type Status = 'complete' | 'partial' | 'pending' | 'missing' | 'changed';
type Snapshot = ReturnType<typeof openedSnapshot>;
type Cursor = {
  identity: string;
  generation: number;
  offset: number;
  size: number;
  modifiedNs: string;
  checkpoint: string;
  parserVersion: number;
  status: Status;
};

function isStatus(value: unknown): value is Status {
  return value === 'complete' || value === 'partial' || value === 'pending' ||
    value === 'missing' || value === 'changed';
}

function cursorFor(db: DatabaseSync, path: string): Cursor | null {
  const row = db.prepare('SELECT * FROM ingestion_cursors WHERE path = ?').get(path);
  if (!row) return null;
  if (typeof row.file_identity !== 'string' || typeof row.generation !== 'number' ||
      typeof row.committed_bytes !== 'number' || typeof row.observed_size !== 'number' ||
      typeof row.modified_ns !== 'string' || typeof row.checkpoint !== 'string' ||
      typeof row.parser_version !== 'number' || !isStatus(row.status)) {
    throw new Error('Stored transcript cursor is invalid.');
  }
  return { identity: row.file_identity, generation: row.generation, offset: row.committed_bytes,
    size: row.observed_size, modifiedNs: row.modified_ns, checkpoint: row.checkpoint,
    parserVersion: row.parser_version, status: row.status };
}

function sameCursor(a: Cursor | null, b: Cursor): boolean {
  return a !== null && a.identity === b.identity && a.generation === b.generation &&
    a.offset === b.offset && a.size === b.size && a.modifiedNs === b.modifiedNs &&
    a.checkpoint === b.checkpoint && a.parserVersion === b.parserVersion && a.status === b.status;
}

function beginFile(db: DatabaseSync, path: string, fd: number, snapshot: Snapshot, source: string): Cursor | null {
  return transaction(db, () => {
    if (!fileUnchanged(source, snapshot)) return null;
    const stored = cursorFor(db, path);
    if (stored?.identity === snapshot.identity && stored.size > snapshot.size &&
        openedSnapshot(fd).size >= stored.size) return stored;
    if (stored && stored.identity === snapshot.identity && stored.parserVersion === transcriptParserVersion &&
        stored.size <= snapshot.size && (stored.size < snapshot.size || stored.modifiedNs === snapshot.modifiedNs) &&
        checkpoint(fd, stored.offset) === stored.checkpoint) return stored;

    const fresh: Cursor = {
      ...snapshot, generation: (stored?.generation ?? 0) + 1, offset: 0,
      checkpoint: checkpoint(fd, 0), parserVersion: transcriptParserVersion, status: 'pending',
    };
    db.prepare(`
      INSERT INTO ingestion_cursors (
        path, file_identity, generation, committed_bytes, observed_size, modified_ns, checkpoint, parser_version, status
      ) VALUES (?, ?, ?, 0, ?, ?, ?, ?, 'pending')
      ON CONFLICT (path) DO UPDATE SET file_identity = excluded.file_identity, generation = excluded.generation,
        committed_bytes = 0, observed_size = excluded.observed_size, modified_ns = excluded.modified_ns,
        checkpoint = excluded.checkpoint, parser_version = excluded.parser_version, invalid_rows = 0, status = 'pending'
    `).run(path, fresh.identity, fresh.generation, fresh.size, fresh.modifiedNs, fresh.checkpoint, fresh.parserVersion);
    return fresh;
  });
}

function markChanged(db: DatabaseSync, path: string, cursor: Cursor) {
  transaction(db, () => {
    if (sameCursor(cursorFor(db, path), cursor)) {
      db.prepare("UPDATE ingestion_cursors SET status = 'changed' WHERE path = ?").run(path);
    }
  });
}

// `source` is the file to read when it is not the log itself: a copy unpacked from the archive,
// recorded under `path`, the place the log had.
export function importFile(db: DatabaseSync, path: string, write: ReturnType<typeof historyWriter>, deadline = Infinity,
    source = path) {
  const fd = openSync(source, 'r');
  try {
    const snapshot = openedSnapshot(fd);
    let cursor = beginFile(db, path, fd, snapshot, source);
    let advanced = 0;
    let finalized = 0;
    let invalid = 0;
    while (cursor !== null) {
      if (cursor.size > snapshot.size ||
          ((cursor.status === 'complete' || cursor.status === 'partial') &&
           cursor.size === snapshot.size && cursor.modifiedNs === snapshot.modifiedNs)) {
        return { advanced, finalized, invalid, status: cursor.status };
      }

      const batch = readBatch(fd, cursor.offset, snapshot.size);
      const boundary = checkpoint(fd, batch.offset);
      if (!fileUnchanged(source, snapshot) || checkpoint(fd, cursor.offset) !== cursor.checkpoint) {
        markChanged(db, path, cursor);
        return { advanced, finalized, invalid, status: 'changed' };
      }
      const status: Status = batch.offset === snapshot.size ? 'complete'
        : batch.offset === cursor.offset ? 'partial' : 'pending';
      const expected = cursor;
      const committed = transaction(db, () => {
        if (!sameCursor(cursorFor(db, path), expected)) return null;
        let responses = 0;
        for (const record of batch.records) responses += write(record, path);
        db.prepare(`
          UPDATE ingestion_cursors SET committed_bytes = ?, observed_size = ?, modified_ns = ?,
            checkpoint = ?, invalid_rows = invalid_rows + ?, status = ? WHERE path = ?
        `).run(batch.offset, snapshot.size, snapshot.modifiedNs, boundary, batch.invalid, status, path);
        return responses;
      });
      if (committed === null) {
        cursor = beginFile(db, path, fd, snapshot, source);
        continue;
      }
      advanced += batch.offset - cursor.offset;
      finalized += committed;
      invalid += batch.invalid;
      if (status !== 'pending') return { advanced, finalized, invalid, status };
      if (Date.now() >= deadline) return { advanced, finalized, invalid, status };
      cursor = { ...cursor, offset: batch.offset, size: snapshot.size, modifiedNs: snapshot.modifiedNs,
        checkpoint: boundary, status };
    }
    return { advanced, finalized, invalid, status: 'changed' };
  } finally {
    closeSync(fd);
  }
}

export function claudeProjectsPath(): string {
  const override = process.env.CLAUDE_CONFIG_DIR;
  if (override && !isAbsolute(override)) throw new Error('CLAUDE_CONFIG_DIR must be an absolute path.');
  return join(override || join(homedir(), '.claude'), 'projects');
}

export function requireLocalSource(path:string,platform=process.platform) {
  const normalized=path.replaceAll('\\','/').replace(/^\/\/\?\/([a-z]:\/)/i,'$1');
  if ((platform==='win32' && normalized.startsWith('//')) ||
      (platform==='linux' && /^\/mnt\/[a-z](\/|$)/i.test(normalized))) {
    throw Error('Choose a Claude transcript folder on this operating system. Keep Windows and WSL histories separate.');
  }
}

function transcriptFile(path: string): boolean {
  return extname(path).toLowerCase() === '.jsonl';
}

function discover(inputs: readonly string[], known: Set<string>) {
  const files = new Set<string>();
  const directories = new Set<string>();
  const missing = new Set<string>();
  for (const input of inputs) {
    const path = resolve(input);
    requireLocalSource(path);
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat) {
      if (!known.has(path)) throw new Error(`Transcript source does not exist: ${path}`);
      missing.add(path);
      continue;
    }
    if (stat.isSymbolicLink()) throw new Error(`Select the transcript's real path: ${path}`);
    const root = realpathSync(path);
    requireLocalSource(root);
    if (stat.isFile() && transcriptFile(root)) {
      files.add(root);
      continue;
    }
    if (!stat.isDirectory()) throw new Error(`Expected a JSONL file or transcript directory: ${root}`);
    directories.add(root);
    const pending = [root];
    for (const directory of pending) {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        if (entry.isSymbolicLink()) continue;
        const child = join(directory, entry.name);
        if (entry.isDirectory()) pending.push(child);
        else if (entry.isFile() && transcriptFile(child)) files.add(child);
      }
    }
  }
  for (const path of known) {
    if (files.has(path)) continue;
    const selected = [...directories].some(directory => {
      const difference = relative(directory, path);
      return difference !== '..' && !difference.startsWith('..' + sep) && !isAbsolute(difference);
    });
    if (selected) missing.add(path);
  }
  return { paths: [...files].sort(), missing };
}

// `beforeEach` runs before every log: the collector renews its lease there, since a long index would outlast it.
export function importHistory(db: DatabaseSync, paths: readonly string[], reconcileSources = true, deadline=Infinity,
    beforeEach?: () => void) {
  const known = new Set<string>();
  for (const row of db.prepare('SELECT path FROM ingestion_cursors').iterate()) {
    if (typeof row.path === 'string') known.add(row.path);
  }
  const sources = discover(paths, known);
  const write = historyWriter(db);
  const result = { files: sources.paths.length, changed: 0, pendingTail: 0,
    committedBytes: 0, finalizedResponses: 0, invalidRows: 0 };
  for (const path of sources.paths) {
    if (Date.now()>=deadline) break;
    beforeEach?.();
    let imported: ReturnType<typeof importFile>;
    try {
      imported = importFile(db, path, write,deadline);
    } catch (error) {
      if (typeof error !== 'object' || error === null || !('code' in error) || error.code !== 'ENOENT') throw error;
      sources.missing.add(path);
      continue;
    }
    result.committedBytes += imported.advanced;
    result.finalizedResponses += imported.finalized;
    result.invalidRows += imported.invalid;
    if (imported.status === 'changed') result.changed += 1;
    if (imported.status === 'partial') result.pendingTail += 1;
  }
  if (sources.missing.size) {
    transaction(db, () => {
      const mark = db.prepare("UPDATE ingestion_cursors SET status = 'missing' WHERE path = ?");
      for (const path of sources.missing) {
        if (!lstatSync(path, { throwIfNoEntry: false })) mark.run(path);
      }
    });
  }
  if (reconcileSources) reconcileImportedTranscripts(db, sources.paths);
  return { ...result, missing: sources.missing.size };
}

export function importStatus(db: DatabaseSync) {
  return transaction(db, () => ({
    parserVersion: transcriptParserVersion,
    files: db.prepare(`
      SELECT status, COUNT(*) AS files, SUM(committed_bytes) AS committed_bytes, SUM(invalid_rows) AS invalid_rows
      FROM ingestion_cursors GROUP BY status ORDER BY status
    `).all(),
    responses: db.prepare(`
      SELECT COUNT(stop_reason) AS finalized, COUNT(*) - COUNT(stop_reason) AS unfinished,
             COALESCE(SUM(ownership_conflict), 0) AS ownership_conflicts
      FROM transcript_responses
    `).get(),
    counted: db.prepare("SELECT COUNT(*) AS count FROM ledger_requests WHERE identity_source = 'transcript_response'").get()?.count,
    nativeSessionsWithImportedEvidence: db.prepare(`
      SELECT COUNT(DISTINCT log.owner_session_id) AS count FROM transcript_responses AS log
      JOIN session_accounting AS accounting ON accounting.session_id = log.owner_session_id
      WHERE log.stop_reason IS NOT NULL AND accounting.source = 'native'
    `).get()?.count,
  }), 'read');
}
