import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { archiveEnabled, archiveFolder, archivePass, imagesKept, logsUnder, unpack, type Log } from './archive.mts';
import { claudeProjectsPath, importFile, importHistory, requireLocalSource } from './history-import.mts';
import { transcriptParserVersion } from './history-parser.mts';
import { historyWriter } from './history-writer.mts';
import { transaction } from './ledger.mts';

const lease = 30_000;

// The folders to read: Claude Code's own, any named in CC_INSIGHTS_ROOTS, and those registered earlier.
function sourceRoots(db: DatabaseSync) {
  const roots = new Map<string, string>();
  const add = (input: string, resolve: boolean) => {
    let root = input;
    if (resolve) { try { root = realpathSync.native(input); } catch { return; } }
    try { requireLocalSource(root); } catch { return; }
    const key = process.platform === 'win32' ? root.toLowerCase() : root;
    if (!roots.has(key)) roots.set(key, root);
  };
  for (const row of db.prepare('SELECT root FROM history_sources ORDER BY root').iterate()) add(String(row.root), false);
  for (const root of [claudeProjectsPath(), ...(process.env.CC_INSIGHTS_ROOTS || '').split(delimiter).filter(Boolean)]) add(root, true);
  const register = db.prepare('INSERT OR IGNORE INTO history_sources (root) VALUES (?)');
  for (const root of roots.values()) register.run(root);
  return [...roots.values()];
}

// The logs whose size or time differs from what the ledger last read, and apart from them the logs that only
// an upgrade of the parser sends back for another reading. One query and one look at each file, so a pass
// with nothing new costs a fraction of a second.
function unread(db: DatabaseSync, logs: readonly Log[]) {
  const cursors = new Map<string, { modified_ns: unknown; observed_size: unknown; parser_version: unknown; status: unknown }>();
  for (const row of db.prepare('SELECT path, modified_ns, observed_size, parser_version, status FROM ingestion_cursors').iterate()) {
    cursors.set(String(row.path), row as never);
  }
  const changed: string[] = [], upgraded: string[] = [];
  for (const log of logs) {
    const cursor = cursors.get(log.path);
    if (!cursor || cursor.modified_ns !== String(log.modified) || cursor.observed_size !== log.size ||
        (cursor.status !== 'complete' && cursor.status !== 'partial')) changed.push(log.path);
    else if (cursor.parser_version !== transcriptParserVersion) upgraded.push(log.path);
  }
  return { changed, upgraded };
}

// After an upgrade of the parser, the logs that are gone from the disk are read again from their copies.
async function rereadGone(db: DatabaseSync, folder: string, present: ReadonlySet<string>, deadline: number, renew: () => void) {
  const copies = db.prepare(`
    SELECT copy.path, copy.stored FROM archive_files AS copy JOIN ingestion_cursors AS cursor USING (path)
    WHERE cursor.parser_version < ? ORDER BY copy.path, copy.generation
  `).all(transcriptParserVersion).filter(copy => !present.has(String(copy.path)) && !existsSync(String(copy.path)));
  if (!copies.length) return { logs: 0, pending: false };
  const staging = mkdtempSync(join(tmpdir(), 'cc-insights-reread-'));
  const write = historyWriter(db);
  const done = new Set<string>();
  let pending = false;
  try {
    for (const [index, copy] of copies.entries()) {
      if (Date.now() >= deadline) { pending = true; break; }
      const stored = join(folder, String(copy.stored));
      if (!existsSync(stored)) continue;
      const unpacked = join(staging, `${index}.jsonl`);
      await unpack(stored, unpacked);
      importFile(db, String(copy.path), write, Infinity, unpacked);
      rmSync(unpacked, { force: true });
      done.add(String(copy.path));
      renew();
    }
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
  return { logs: done.size, pending };
}

// How many logs a pass would read now: those that changed or are new, and those only a newer parser sends back.
export function waitingLogs(db: DatabaseSync) {
  const { changed, upgraded } = unread(db, sourceRoots(db).flatMap(root => logsUnder(root)));
  return { changed: changed.length, toReadAgain: upgraded.length };
}

// One pass: index what the logs gained, then copy what changed into the archive. A plugin hook starts it at
// session start; it also runs by hand. A second collector finds the lease taken and returns at once.
// `by` says who started it ('hook', 'command', 'by hand') and is kept with the result, so that `status` can
// tell whether the hook runs at all.
export async function collect(db: DatabaseSync, dataFolder: string, budget = 60_000, by = 'by hand') {
  const started = Date.now(), owner = randomUUID();
  const taken = transaction(db, () => db.prepare(`
    INSERT INTO collector_lock (id, owner, expires) VALUES (1, ?, ?)
    ON CONFLICT (id) DO UPDATE SET owner = excluded.owner, expires = excluded.expires WHERE expires <= ?
  `).run(owner, started + lease, started).changes);
  if (!taken) return { ran: false, reason: 'Another collector is running.' };
  let renewed = started;
  const renew = () => {
    if (Date.now() - renewed < 5_000) return;
    renewed = Date.now();
    db.prepare('UPDATE collector_lock SET expires = ? WHERE owner = ?').run(renewed + lease, owner);
  };
  let result: Record<string, unknown> = {};
  try {
    const sources = sourceRoots(db).map(root => ({ root, logs: logsUnder(root) }));
    const logs = sources.flatMap(source => source.logs);
    const { changed, upgraded } = unread(db, logs);
    // Indexing gets at most half of the time, so that a long first index cannot keep the archive waiting.
    // A failed index (the ledger was busy, a log could not be read) must not cost the copies: the logs can be
    // indexed on any later pass, but only while they still exist.
    const indexUntil = started + budget / 2;
    let requests = 0, problem: string | undefined, reread: { logs: number; pending: boolean } | undefined;
    try {
      if (changed.length) requests = importHistory(db, changed, true, indexUntil, renew).finalizedResponses;
      // A log read again only because the parser is newer holds nothing new about its session, so its
      // accounting is left as it is (as migrations 13, 14 and 17 require).
      if (upgraded.length) {
        renew();
        importHistory(db, upgraded, false, indexUntil, renew);
      }
      if (archiveEnabled(dataFolder)) {
        reread = await rereadGone(db, archiveFolder(dataFolder), new Set(logs.map(log => log.path)), indexUntil, renew);
      }
    } catch (error) {
      problem = String(error).slice(0, 200);
    }
    const index = { logs: changed.length, requests, ms: Date.now() - started,
      ...(upgraded.length ? { readAgain: upgraded.length } : {}),
      ...(reread?.logs || reread?.pending ? { readAgainFromCopies: reread.logs, ...(reread.pending ? { copiesPending: true } : {}) } : {}),
      ...(problem ? { problem } : {}) };
    renew();
    const archiving = Date.now();
    const archive = archiveEnabled(dataFolder)
      ? { ...await archivePass(db, archiveFolder(dataFolder), sources, { deadline: started + budget, renew, images: imagesKept(dataFolder) }),
        ms: Date.now() - archiving }
      : null;
    result = { by, index, archive };
  } catch (error) {
    result = { by, error: String(error).slice(0, 400) };
    throw error;
  } finally {
    const ended = Date.now();
    try {
      transaction(db, () => {
        db.prepare('DELETE FROM collector_lock WHERE owner = ?').run(owner);
        db.prepare('INSERT INTO collector_runs (started_at, ended_at, result) VALUES (?, ?, ?)').run(started, ended, JSON.stringify(result));
        db.prepare('DELETE FROM collector_runs WHERE id <= (SELECT max(id) FROM collector_runs) - 50').run();
      });
    } catch { /* The lease expires by itself. */ }
  }
  return { ran: true, elapsed: Date.now() - started, ...result };
}
