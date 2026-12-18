import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { delimiter } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { archiveEnabled, archiveFolder, archivePass, imagesKept, logsUnder, type Log } from './archive.mts';
import { claudeProjectsPath, importHistory, requireLocalSource } from './history-import.mts';
import { transcriptParserVersion } from './history-parser.mts';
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

// The logs whose size or time differs from what the ledger last read. One query and one look at each file,
// so a pass with nothing new costs a fraction of a second.
function unread(db: DatabaseSync, logs: readonly Log[]) {
  const cursors = new Map<string, { modified_ns: unknown; observed_size: unknown; parser_version: unknown; status: unknown }>();
  for (const row of db.prepare('SELECT path, modified_ns, observed_size, parser_version, status FROM ingestion_cursors').iterate()) {
    cursors.set(String(row.path), row as never);
  }
  return logs.filter(log => {
    const cursor = cursors.get(log.path);
    return !cursor || cursor.modified_ns !== String(log.modified) || cursor.observed_size !== log.size ||
      cursor.parser_version !== transcriptParserVersion || (cursor.status !== 'complete' && cursor.status !== 'partial');
  }).map(log => log.path);
}

// One pass: index what the logs gained, then copy what changed into the archive. A plugin hook starts it at
// session start; it also runs by hand. A second collector finds the lease taken and returns at once.
export async function collect(db: DatabaseSync, dataFolder: string, budget = 60_000) {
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
    const changed = unread(db, sources.flatMap(source => source.logs));
    // Indexing gets at most half of the time, so that a long first index cannot keep the archive waiting.
    // A failed index (the ledger was busy, a log could not be read) must not cost the copies: the logs can be
    // indexed on any later pass, but only while they still exist.
    let requests = 0, problem: string | undefined;
    try {
      if (changed.length) requests = importHistory(db, changed, true, started + budget / 2).finalizedResponses;
    } catch (error) {
      problem = String(error).slice(0, 200);
    }
    const index = { logs: changed.length, requests, ms: Date.now() - started, ...(problem ? { problem } : {}) };
    renew();
    const archiving = Date.now();
    const archive = archiveEnabled(dataFolder)
      ? { ...await archivePass(db, archiveFolder(dataFolder), sources, { deadline: started + budget, renew, images: imagesKept(dataFolder) }),
        ms: Date.now() - archiving }
      : null;
    result = { index, archive };
  } catch (error) {
    result = { error: String(error).slice(0, 400) };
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
