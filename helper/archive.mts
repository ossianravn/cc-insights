import { createHash, randomUUID } from 'node:crypto';
import {
  createReadStream, createWriteStream, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync,
  renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { DatabaseSync } from 'node:sqlite';
import zlib from 'node:zlib';
import { importFile } from './history-import.mts';
import { reconcileImportedTranscripts } from './history-lifecycle.mts';
import { historyWriter } from './history-writer.mts';
import { openLedger, transaction } from './ledger.mts';

// The fast level with a 128 MB window: about a fifth of the original at 250 MB/s. Stronger levels gain
// almost nothing on these logs, and half of their bytes are embedded images that do not compress at all.
const windowLog = 27;
const packing = {
  [zlib.constants.ZSTD_c_compressionLevel]: 3,
  [zlib.constants.ZSTD_c_enableLongDistanceMatching]: 1,
  [zlib.constants.ZSTD_c_windowLog]: windowLog,
};
const unpacking = { [zlib.constants.ZSTD_d_windowLogMax]: windowLog };
const incoming = '.incoming-';

export const archiveFolder = (dataFolder: string) => join(dataFolder, 'archive');

type Settings = { archive?: boolean };
const settingsFile = (dataFolder: string) => join(dataFolder, 'settings.json');

function settings(dataFolder: string): Settings {
  try {
    const value: unknown = JSON.parse(readFileSync(settingsFile(dataFolder), 'utf8'));
    return value !== null && typeof value === 'object' ? value : {};
  } catch {
    return {};
  }
}

export function archiveEnabled(dataFolder: string) {
  return process.env.CC_INSIGHTS_ARCHIVE !== 'off' && settings(dataFolder).archive !== false;
}

export function setArchive(dataFolder: string, enabled: boolean) {
  mkdirSync(dataFolder, { recursive: true });
  writeFileSync(settingsFile(dataFolder), JSON.stringify({ ...settings(dataFolder), archive: enabled }, null, 2) + '\n');
  return { archive: enabled };
}

// Each source folder gets its own folder in the archive, with a note saying where its logs came from.
// That note and the mirrored file names are all a rebuild needs: the archive describes itself.
function rootFolder(folder: string, root: string) {
  const key = createHash('sha256').update(process.platform === 'win32' ? root.toLowerCase() : root).digest('hex').slice(0, 12);
  const note = join(folder, key, 'ROOT.json');
  if (!existsSync(note)) {
    mkdirSync(dirname(note), { recursive: true });
    writeFileSync(note, JSON.stringify({ version: 1, root }) + '\n');
  }
  return key;
}

function storedName(key: string, root: string, path: string, generation: number) {
  return [key, ...relative(root, path).split(sep)].join('/') + (generation > 1 ? `.g${generation}` : '') + '.zst';
}

type Stored = { generation: number; stored: string; raw_bytes: number; raw_sha256: string; modified_ns: string };

function latest(db: DatabaseSync, path: string) {
  return db.prepare(`SELECT generation, stored, raw_bytes, raw_sha256, modified_ns FROM archive_files
    WHERE path = ? ORDER BY generation DESC LIMIT 1`).get(path) as Stored | undefined;
}

type Outcome = { status: 'unchanged' | 'new' | 'grown' | 'rewritten' | 'changed'; raw: number; stored: number };

export async function archiveFile(db: DatabaseSync, folder: string, root: string, path: string): Promise<Outcome> {
  const stat = lstatSync(path, { bigint: true });
  const size = Number(stat.size), modified = String(stat.mtimeNs);
  const before = latest(db, path);
  if (before && before.raw_bytes === size && before.modified_ns === modified && existsSync(join(folder, before.stored))) {
    return { status: 'unchanged', raw: 0, stored: 0 };
  }
  const key = rootFolder(folder, root);
  const temporary = join(folder, key, incoming + randomUUID());
  // The copy is the first `size` bytes as they are now. While they pass, hash them twice: all of them, and the
  // part the earlier copy held. Only when that part is unchanged is the new copy a longer version of the same log.
  const all = createHash('sha256'), prefix = createHash('sha256');
  const earlier = before ? before.raw_bytes : 0;
  let seen = 0;
  const tap = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      all.update(chunk);
      if (seen < earlier) prefix.update(chunk.subarray(0, Math.min(chunk.length, earlier - seen)));
      seen += chunk.length;
      done(null, chunk);
    },
  });
  try {
    if (size === 0) writeFileSync(temporary, zlib.zstdCompressSync(Buffer.alloc(0), { params: packing }));
    else {
      await pipeline(createReadStream(path, { start: 0, end: size - 1 }), tap,
        zlib.createZstdCompress({ params: packing }), createWriteStream(temporary));
    }
    if (seen !== size) return { status: 'changed', raw: 0, stored: 0 };
    const sameLog = before !== undefined && size >= earlier && prefix.digest('hex') === before.raw_sha256;
    const generation = before ? before.generation + (sameLog ? 0 : 1) : 1;
    const stored = storedName(key, root, path, generation);
    const target = join(folder, stored);
    mkdirSync(dirname(target), { recursive: true });
    renameSync(temporary, target);
    const storedBytes = statSync(target).size, now = Date.now();
    transaction(db, () => db.prepare(`
      INSERT INTO archive_files (path, generation, stored, raw_bytes, raw_sha256, stored_bytes, modified_ns, first_at, last_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (path, generation) DO UPDATE SET raw_bytes = excluded.raw_bytes, raw_sha256 = excluded.raw_sha256,
        stored_bytes = excluded.stored_bytes, modified_ns = excluded.modified_ns, last_at = excluded.last_at
    `).run(path, generation, stored, size, all.digest('hex'), storedBytes, modified, now, now));
    return { status: !before ? 'new' : sameLog ? 'grown' : 'rewritten', raw: size, stored: storedBytes };
  } finally {
    rmSync(temporary, { force: true });
  }
}

export type Log = { path: string; size: number; modified: bigint };

export function logsUnder(root: string) {
  const found: Log[] = [];
  const pending = [root];
  for (const directory of pending) {
    let entries;
    try { entries = readdirSync(directory, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const path = join(directory, entry.name);
      if (entry.isDirectory()) pending.push(path);
      else if (entry.isFile() && /\.jsonl$/i.test(entry.name)) {
        try {
          const stat = lstatSync(path, { bigint: true });
          found.push({ path, size: Number(stat.size), modified: stat.mtimeNs });
        } catch { /* Gone since it was listed. */ }
      }
    }
  }
  return found;
}

export async function archivePass(db: DatabaseSync, folder: string, sources: readonly { root: string; logs: readonly Log[] }[],
    { deadline = Infinity, renew = () => {} }: { deadline?: number; renew?: () => void } = {}) {
  const result = { logs: 0, unchanged: 0, new: 0, grown: 0, rewritten: 0, changed: 0, failed: 0,
    rawBytes: 0, storedBytes: 0, pending: false, problems: [] as string[] };
  mkdirSync(folder, { recursive: true });
  // Only the collector that holds the lease writes here, so a half-written copy is left from one that was stopped.
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    for (const name of readdirSync(join(folder, entry.name))) {
      if (name.startsWith(incoming)) rmSync(join(folder, entry.name, name), { force: true });
    }
  }
  // What the newest copy of each log holds, read once: most logs have not changed since the last pass.
  const held = new Map<string, { size: unknown; modified: unknown; stored: string }>();
  for (const row of db.prepare(`SELECT path, raw_bytes, modified_ns, stored, max(generation) FROM archive_files GROUP BY path`).iterate()) {
    held.set(String(row.path), { size: row.raw_bytes, modified: row.modified_ns, stored: String(row.stored) });
  }
  for (const source of sources) {
    const root = source.root;
    // The oldest logs are the next ones Claude Code deletes, so they go first.
    const logs = [...source.logs].sort((a, b) => (a.modified < b.modified ? -1 : a.modified > b.modified ? 1 : 0));
    for (const { path, size, modified } of logs) {
      result.logs += 1;
      const copy = held.get(path);
      if (copy && copy.size === size && copy.modified === String(modified) && existsSync(join(folder, copy.stored))) {
        result.unchanged += 1;
        continue;
      }
      if (Date.now() >= deadline) { result.pending = true; return result; }
      renew();
      try {
        const outcome = await archiveFile(db, folder, root, path);
        result[outcome.status] += 1;
        result.rawBytes += outcome.raw;
        result.storedBytes += outcome.stored;
      } catch (error) {
        result.failed += 1;
        if (result.problems.length < 5) result.problems.push(String(error).slice(0, 200));
      }
    }
  }
  return result;
}

export function archiveStatus(db: DatabaseSync, dataFolder: string) {
  const totals = db.prepare(`SELECT count(*) AS copies, count(DISTINCT path) AS logs, COALESCE(sum(raw_bytes), 0) AS rawBytes,
    COALESCE(sum(stored_bytes), 0) AS storedBytes, min(first_at) AS firstAt, max(last_at) AS lastAt FROM archive_files`).get()!;
  let originalsGone = 0;
  for (const row of db.prepare('SELECT DISTINCT path FROM archive_files').iterate()) {
    if (!existsSync(String(row.path))) originalsGone += 1;
  }
  const run = db.prepare('SELECT started_at, ended_at, result FROM collector_runs ORDER BY id DESC LIMIT 1').get();
  return {
    enabled: archiveEnabled(dataFolder), folder: archiveFolder(dataFolder), ...totals, originalsGone,
    lastRun: run ? { startedAt: run.started_at, endedAt: run.ended_at, ...JSON.parse(String(run.result)) } : null,
  };
}

// Reads the archive folder itself, not the ledger: what a rebuild has to work from.
export function archivedLogs(folder: string) {
  const logs: { root: string; path: string; generation: number; stored: string }[] = [];
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const base = join(folder, entry.name);
    let root: unknown;
    try { root = JSON.parse(readFileSync(join(base, 'ROOT.json'), 'utf8')).root; } catch { continue; }
    if (typeof root !== 'string') continue;
    const pending = [base];
    for (const directory of pending) {
      for (const child of readdirSync(directory, { withFileTypes: true })) {
        const stored = join(directory, child.name);
        if (child.isDirectory()) { pending.push(stored); continue; }
        const name = /^(.*\.jsonl)(?:\.g(\d+))?\.zst$/i.exec(relative(base, stored));
        if (name) logs.push({ root, path: join(root, name[1]!), generation: Number(name[2] ?? 1), stored });
      }
    }
  }
  return logs.sort((a, b) => a.path.localeCompare(b.path) || a.generation - b.generation);
}

export async function unpack(stored: string, destination: string) {
  await pipeline(createReadStream(stored), zlib.createZstdDecompress({ params: unpacking }), createWriteStream(destination));
}

// A new ledger from the archive alone. The live ledger is not opened.
export async function rebuildLedger(folder: string, target: string) {
  if (existsSync(target)) throw new Error('Choose a new file for the rebuilt ledger.');
  const logs = archivedLogs(folder);
  const staging = mkdtempSync(join(dirname(target), 'rebuild-'));
  const db = openLedger(target);
  try {
    const write = historyWriter(db);
    const addRoot = db.prepare('INSERT OR IGNORE INTO history_sources (root) VALUES (?)');
    let index = 0;
    for (const log of logs) {
      const unpacked = join(staging, `${index++}.jsonl`);
      await unpack(log.stored, unpacked);
      // Read the unpacked copy, record it under the path the log had.
      importFile(db, log.path, write, Infinity, unpacked);
      rmSync(unpacked, { force: true });
      addRoot.run(log.root);
    }
    reconcileImportedTranscripts(db, [...new Set(logs.map(log => log.path))]);
    const requests = db.prepare('SELECT count(*) AS n FROM ledger_requests').get()!.n;
    return { path: target, copies: logs.length, logs: new Set(logs.map(log => log.path)).size, requests };
  } finally {
    db.close();
    rmSync(staging, { recursive: true, force: true });
  }
}
