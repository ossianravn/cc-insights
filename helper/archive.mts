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
import { historyWriter } from './history-writer.mts';
import { openLedger, transaction } from './ledger.mts';

// The fast level with a 128 MB window: about a fifth of the original at 250 MB/s. Stronger levels gain
// almost nothing on these logs.
const windowLog = 27;
const packing = {
  [zlib.constants.ZSTD_c_compressionLevel]: 3,
  [zlib.constants.ZSTD_c_enableLongDistanceMatching]: 1,
  [zlib.constants.ZSTD_c_windowLog]: windowLog,
};
export const unpacking = { [zlib.constants.ZSTD_d_windowLogMax]: windowLog };
const incoming = '.incoming-';

export const archiveFolder = (dataFolder: string) => join(dataFolder, 'archive');

type Settings = { archive?: boolean; images?: 'keep' | 'leave-out' };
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

// Embedded images and other files are left out unless the user asked to keep them.
export function imagesKept(dataFolder: string) {
  return (process.env.CC_INSIGHTS_ARCHIVE_IMAGES || settings(dataFolder).images) === 'keep';
}

export function setArchive(dataFolder: string, change: Settings) {
  mkdirSync(dataFolder, { recursive: true });
  writeFileSync(settingsFile(dataFolder), JSON.stringify({ ...settings(dataFolder), ...change }, null, 2) + '\n');
  return { archive: archiveEnabled(dataFolder), images: imagesKept(dataFolder) ? 'keep' : 'leave-out' };
}

// Claude Code writes an image or PDF that was pasted, read or returned by a tool into the log as base64 text:
// the whole value of a `data` or a `base64` key. Those values are half of the bytes of the logs and do not
// compress. Each is replaced by a marker that keeps its length and its hash, so the record stays valid JSON and
// still shows that a file was there, how large it was and whether the same file came again.
// Quotes inside a JSON string are escaped, so the pattern can only match a real key and its whole value.
const embedded = /"(data|base64)":"([A-Za-z0-9+/]{1000,}={0,2})"/g;
const embeddedKeys = [Buffer.from('"data":"'), Buffer.from('"base64":"')];
export const leftOutMarker = /^cc-insights:left-out:base64:(\d+):sha256:([0-9a-f]{64})$/;

function withoutEmbedded(line: Buffer, count: (bytes: number) => void) {
  if (line.length < 1000 || !embeddedKeys.some(key => line.includes(key))) return line;
  let left = 0;
  // One character per byte, so everything that is not replaced comes back byte for byte.
  const text = line.toString('latin1').replace(embedded, (_match, key: string, run: string) => {
    left += run.length;
    return `"${key}":"cc-insights:left-out:base64:${run.length}:sha256:${createHash('sha256').update(run, 'latin1').digest('hex')}"`;
  });
  if (!left) return line;
  count(left);
  return Buffer.from(text, 'latin1');
}

function leaveOutEmbedded(count: (bytes: number) => void) {
  let open: Buffer[] = [];
  return new Transform({
    transform(chunk: Buffer, _encoding, done) {
      let from = 0;
      for (let end = chunk.indexOf(10); end >= 0; end = chunk.indexOf(10, from)) {
        const rest = chunk.subarray(from, end + 1);
        this.push(withoutEmbedded(open.length ? Buffer.concat([...open, rest]) : rest, count));
        open = [];
        from = end + 1;
      }
      if (from < chunk.length) open.push(chunk.subarray(from));
      done();
    },
    flush(done) {
      if (open.length) this.push(withoutEmbedded(Buffer.concat(open), count));
      done();
    },
  });
}

// Compresses what `head` delivers into `temporary`. While the bytes pass, hashes them twice: all of them, and the
// first `earlier` of them, which is what an earlier copy held. The hashes are of the log as it was written,
// whether or not the copy leaves the embedded files out.
async function pack(head: (NodeJS.ReadableStream | NodeJS.ReadWriteStream)[], temporary: string, earlier: number, images: boolean) {
  const all = createHash('sha256'), prefix = createHash('sha256');
  let seen = 0, leftOut = 0;
  const tap = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      all.update(chunk);
      if (seen < earlier) prefix.update(chunk.subarray(0, Math.min(chunk.length, earlier - seen)));
      seen += chunk.length;
      done(null, chunk);
    },
  });
  await pipeline([
    ...head, tap, ...(images ? [] : [leaveOutEmbedded(bytes => { leftOut += bytes; })]),
    zlib.createZstdCompress({ params: packing }), createWriteStream(temporary),
  ]);
  return { seen, sha256: all.digest('hex'), prefix: prefix.digest('hex'), leftOut: images ? null : leftOut };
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

type Stored = {
  generation: number; stored: string; raw_bytes: number; raw_sha256: string; modified_ns: string; left_out_bytes: number | null;
};

function latest(db: DatabaseSync, path: string) {
  return db.prepare(`SELECT generation, stored, raw_bytes, raw_sha256, modified_ns, left_out_bytes FROM archive_files
    WHERE path = ? ORDER BY generation DESC LIMIT 1`).get(path) as Stored | undefined;
}

// `recopied`: the log did not change, but its copy was missing or was not in the form asked for.
type Outcome = { status: 'unchanged' | 'new' | 'grown' | 'rewritten' | 'changed' | 'recopied'; raw: number; stored: number };

export async function archiveFile(db: DatabaseSync, folder: string, root: string, path: string, images = false): Promise<Outcome> {
  const stat = lstatSync(path, { bigint: true });
  const size = Number(stat.size), modified = String(stat.mtimeNs);
  const before = latest(db, path);
  if (before && before.raw_bytes === size && before.modified_ns === modified && (before.left_out_bytes === null) === images &&
      existsSync(join(folder, before.stored))) {
    return { status: 'unchanged', raw: 0, stored: 0 };
  }
  const key = rootFolder(folder, root);
  const temporary = join(folder, key, incoming + randomUUID());
  try {
    // The copy is the first `size` bytes as they are now. Only when the part the earlier copy held is unchanged
    // is the new copy a longer version of the same log.
    const earlier = before ? before.raw_bytes : 0;
    const nothing = createHash('sha256').digest('hex');
    const packed = size === 0
      ? { seen: 0, sha256: nothing, prefix: nothing, leftOut: images ? null : 0 }
      : await pack([createReadStream(path, { start: 0, end: size - 1 })], temporary, earlier, images);
    if (size === 0) writeFileSync(temporary, zlib.zstdCompressSync(Buffer.alloc(0), { params: packing }));
    if (packed.seen !== size) return { status: 'changed', raw: 0, stored: 0 };
    const sameLog = before !== undefined && size >= earlier && packed.prefix === before.raw_sha256;
    const generation = before ? before.generation + (sameLog ? 0 : 1) : 1;
    const stored = storedName(key, root, path, generation);
    const target = join(folder, stored);
    mkdirSync(dirname(target), { recursive: true });
    renameSync(temporary, target);
    const storedBytes = statSync(target).size, now = Date.now();
    transaction(db, () => db.prepare(`
      INSERT INTO archive_files (path, generation, stored, raw_bytes, raw_sha256, stored_bytes, modified_ns, first_at, last_at, left_out_bytes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (path, generation) DO UPDATE SET raw_bytes = excluded.raw_bytes, raw_sha256 = excluded.raw_sha256,
        stored_bytes = excluded.stored_bytes, modified_ns = excluded.modified_ns, last_at = excluded.last_at,
        left_out_bytes = excluded.left_out_bytes
    `).run(path, generation, stored, size, packed.sha256, storedBytes, modified, now, now, packed.leftOut));
    const status = !before ? 'new' : !sameLog ? 'rewritten' : size === earlier ? 'recopied' : 'grown';
    return { status, raw: size, stored: storedBytes };
  } finally {
    rmSync(temporary, { force: true });
  }
}

type Copy = { path: string; generation: number; stored: string; raw_bytes: number; raw_sha256: string; stored_bytes: number };

// Rewrites a complete copy without its embedded files. It works from the copy itself, so it also serves the
// logs that are gone. The copy is replaced only when what was unpacked is exactly what the ledger says it holds.
async function leaveOutOfCopy(db: DatabaseSync, folder: string, copy: Copy) {
  const target = join(folder, copy.stored);
  const temporary = join(folder, copy.stored.split('/')[0]!, incoming + randomUUID());
  try {
    const packed = await pack([createReadStream(target), zlib.createZstdDecompress({ params: unpacking })], temporary, 0, false);
    if (packed.seen !== copy.raw_bytes || packed.sha256 !== copy.raw_sha256) throw new Error(`The copy ${copy.stored} is not what was stored.`);
    const storedBytes = statSync(temporary).size;
    const record = db.prepare('UPDATE archive_files SET stored_bytes = ?, left_out_bytes = ? WHERE path = ? AND generation = ?');
    // The ledger first: if the rename then fails, the ledger is put back. A copy the ledger calls smaller than it is does no harm.
    record.run(storedBytes, packed.leftOut, copy.path, copy.generation);
    try {
      renameSync(temporary, target);
    } catch (error) {
      record.run(copy.stored_bytes, null, copy.path, copy.generation);
      throw error;
    }
    return copy.stored_bytes - storedBytes;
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
    { deadline = Infinity, renew = () => {}, images = false }: { deadline?: number; renew?: () => void; images?: boolean } = {}) {
  const result = { logs: 0, unchanged: 0, new: 0, grown: 0, rewritten: 0, changed: 0, recopied: 0, converted: 0, failed: 0,
    rawBytes: 0, storedBytes: 0, freedBytes: 0, pending: false, problems: [] as string[] };
  const failed = (error: unknown) => {
    result.failed += 1;
    if (result.problems.length < 5) result.problems.push(String(error).slice(0, 200));
  };
  mkdirSync(folder, { recursive: true });
  // Only the collector that holds the lease writes here, so a half-written copy is left from one that was stopped.
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    for (const name of readdirSync(join(folder, entry.name))) {
      if (name.startsWith(incoming)) rmSync(join(folder, entry.name, name), { force: true });
    }
  }
  // What the newest copy of each log holds, read once: most logs have not changed since the last pass.
  const held = new Map<string, { size: unknown; modified: unknown; stored: string; complete: boolean }>();
  for (const row of db.prepare(`SELECT path, raw_bytes, modified_ns, stored, left_out_bytes, max(generation) FROM archive_files GROUP BY path`).iterate()) {
    held.set(String(row.path), { size: row.raw_bytes, modified: row.modified_ns, stored: String(row.stored), complete: row.left_out_bytes === null });
  }
  for (const source of sources) {
    // The oldest logs are the next ones Claude Code deletes, so they go first.
    const logs = [...source.logs].sort((a, b) => (a.modified < b.modified ? -1 : a.modified > b.modified ? 1 : 0));
    for (const { path, size, modified } of logs) {
      result.logs += 1;
      const copy = held.get(path);
      if (copy && copy.size === size && copy.modified === String(modified) && copy.complete === images && existsSync(join(folder, copy.stored))) {
        result.unchanged += 1;
        continue;
      }
      if (Date.now() >= deadline) { result.pending = true; return result; }
      renew();
      try {
        const outcome = await archiveFile(db, folder, source.root, path, images);
        result[outcome.status] += 1;
        result.rawBytes += outcome.raw;
        result.storedBytes += outcome.stored;
      } catch (error) {
        failed(error);
      }
    }
  }
  if (images) return result;
  // Complete copies that the pass above did not replace: of logs that are gone, and earlier versions of rewritten logs.
  const complete = db.prepare(`SELECT path, generation, stored, raw_bytes, raw_sha256, stored_bytes FROM archive_files
    WHERE left_out_bytes IS NULL ORDER BY first_at`).all() as Copy[];
  for (const copy of complete) {
    if (!existsSync(join(folder, copy.stored))) continue;
    if (Date.now() >= deadline) { result.pending = true; return result; }
    renew();
    try {
      result.freedBytes += await leaveOutOfCopy(db, folder, copy);
      result.converted += 1;
    } catch (error) {
      failed(error);
    }
  }
  return result;
}

export function archiveStatus(db: DatabaseSync, dataFolder: string) {
  const totals = db.prepare(`SELECT count(*) AS copies, count(DISTINCT path) AS logs, COALESCE(sum(raw_bytes), 0) AS rawBytes,
    COALESCE(sum(stored_bytes), 0) AS storedBytes, COALESCE(sum(left_out_bytes), 0) AS leftOutBytes,
    COALESCE(sum(left_out_bytes IS NULL), 0) AS completeCopies, min(first_at) AS firstAt, max(last_at) AS lastAt FROM archive_files`).get()!;
  let originalsGone = 0;
  for (const row of db.prepare('SELECT DISTINCT path FROM archive_files').iterate()) {
    if (!existsSync(String(row.path))) originalsGone += 1;
  }
  const run = db.prepare('SELECT started_at, ended_at, result FROM collector_runs ORDER BY id DESC LIMIT 1').get();
  return {
    enabled: archiveEnabled(dataFolder), images: imagesKept(dataFolder) ? 'keep' : 'leave-out', folder: archiveFolder(dataFolder),
    ...totals, originalsGone,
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
  if (existsSync(target)) throw new Error(`${target} exists. Name a new file for the rebuilt database.`);
  if (!existsSync(folder)) throw new Error(`There is no archive at ${folder} to build from.`);
  const logs = archivedLogs(folder);
  const staging = mkdtempSync(join(dirname(target), 'rebuild-'));
  const db = openLedger(target);
  try {
    const write = historyWriter(db);
    const addRoot = db.prepare('INSERT OR IGNORE INTO history_sources (root) VALUES (?)');
    const unreadable: string[] = [];
    let index = 0;
    for (const log of logs) {
      const unpacked = join(staging, `${index++}.jsonl`);
      // One damaged copy must not keep the rest from being read.
      try { await unpack(log.stored, unpacked); } catch { unreadable.push(log.stored); continue; }
      // Read the unpacked copy, record it under the path the log had.
      importFile(db, log.path, write, Infinity, unpacked);
      rmSync(unpacked, { force: true });
      addRoot.run(log.root);
    }
    // Counted as the view `requests` counts them.
    const requests = Number(db.prepare('SELECT count(*) AS n FROM transcript_responses WHERE stop_reason IS NOT NULL').get()!.n);
    const read = logs.filter(log => !unreadable.includes(log.stored));
    return { path: target, copies: read.length, logs: new Set(read.map(log => log.path)).size, requests, unreadable };
  } finally {
    db.close();
    rmSync(staging, { recursive: true, force: true });
  }
}
