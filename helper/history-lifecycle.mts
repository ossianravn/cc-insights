import { parse } from 'node:path';
import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import { transaction } from './ledger.mts';

type UsageRow = Record<string, SQLOutputValue>;
type Receipt = { id: number; tools: string[]; signature: string; scope: SQLOutputValue; boundary: number | null };
export type CaptureStatus = 'pending' | 'caught_up' | 'unavailable';

function receipt(row: UsageRow): Receipt {
  const tools: unknown = typeof row.proposed_tools === 'string' ? JSON.parse(row.proposed_tools) : null;
  if (typeof row.id !== 'number' || !Array.isArray(tools) || !tools.every(id => typeof id === 'string')) {
    throw new Error('Stored request receipt has invalid identities.');
  }
  const proposed = [...new Set<string>(tools)].sort();
  return {
    id: row.id, tools: proposed, scope: row.scope ?? null,
    boundary: typeof row.boundary === 'number' ? row.boundary : null,
    signature: JSON.stringify([row.scope, row.agent_id, row.reported_model, row.stop_reason,
      row.input_tokens, row.cache_read_tokens, row.cache_write_tokens, row.output_tokens, proposed]),
  };
}

function toolOwners(receipts: readonly Receipt[]) {
  const index = new Map<string, Receipt | null>();
  for (const receipt of receipts) {
    for (const id of receipt.tools) index.set(id, index.has(id) ? null : receipt);
  }
  return index;
}

function linkRequests(db: DatabaseSync, native: Receipt[], archived: Receipt[]) {
  const fromNative = toolOwners(native);
  const fromArchive = toolOwners(archived);
  const link = db.prepare(`
    INSERT INTO transcript_native_links (transcript_id, native_id) VALUES (?, ?) ON CONFLICT DO NOTHING
  `);
  const nativeIds = new Set<number>();
  const archiveIds = new Set<number>();
  const findLink = db.prepare('SELECT transcript_id FROM transcript_native_links WHERE native_id = ?');
  for (const step of native) {
    const first = step.tools[0];
    if (!first) continue;
    const response = fromArchive.get(first);
    if (response?.signature === step.signature &&
        step.tools.every(id => fromNative.get(id) === step && fromArchive.get(id) === response)) {
      link.run(response.id, step.id);
      if (findLink.get(step.id)?.transcript_id === response.id) {
        nativeIds.add(step.id);
        archiveIds.add(response.id);
      }
    }
  }
  return { native: native.filter(step => !nativeIds.has(step.id)),
    archived: archived.filter(response => !archiveIds.has(response.id)) };
}

function countMissing(native: Receipt[], archived: Receipt[]) {
  const available = new Map<string, number[]>();
  for (const response of archived) {
    if (response.boundary === null) continue;
    const times = available.get(response.signature) ?? [];
    times.push(response.boundary);
    available.set(response.signature, times);
  }
  for (const times of available.values()) times.sort((a, b) => a - b);
  let missing = 0;
  for (const step of [...native].sort((a, b) => (b.boundary ?? 0) - (a.boundary ?? 0))) {
    const times = available.get(step.signature);
    const latest = times?.at(-1);
    // A snapshot predating a live request cannot cover that request. Times rule out an
    // incomplete source here; they never establish a response link.
    if (!times || latest === undefined || step.boundary === null || latest < step.boundary) missing += 1;
    else times.pop();
  }
  return missing;
}

function setStatus(db: DatabaseSync, sessionId: string, status: CaptureStatus, missing: number | null) {
  db.prepare('INSERT INTO sessions (session_id) VALUES (?) ON CONFLICT DO NOTHING').run(sessionId);
  db.prepare(`
    INSERT INTO capture_state (session_id, transcript_status, missing_native, checked_at) VALUES (?, ?, ?, ?)
    ON CONFLICT (session_id) DO UPDATE SET transcript_status = excluded.transcript_status,
      missing_native = excluded.missing_native, checked_at = excluded.checked_at
  `).run(sessionId, status, missing, Date.now());
}

export function markTranscriptUnavailable(db: DatabaseSync, sessionId: string) {
  transaction(db, () => setStatus(db, sessionId, 'unavailable', null));
}

function reconcile(db: DatabaseSync, sessionId: string) {
  const native = db.prepare(`
    SELECT *, started_at AS boundary, CASE WHEN agent_id IS NULL THEN 'main' ELSE 'subagent' END AS scope
    FROM requests WHERE session_id = ?
  `).all(sessionId).map(receipt);
  const archived = db.prepare(`
    SELECT log.*, log.observed_at AS boundary FROM transcript_request_facts AS log
    WHERE log.ownership_conflict = 0 AND log.owner_session_id = ? AND EXISTS (
      SELECT 1 FROM transcript_origins AS origin JOIN ingestion_cursors AS source USING (path)
      WHERE origin.transcript_id = log.id AND origin.session_id = log.owner_session_id
        AND source.status = 'complete' AND source.invalid_rows = 0
    )
  `).all(sessionId).map(receipt);
  const unlinked = linkRequests(db, native, archived);
  const missing = countMissing(unlinked.native, unlinked.archived);
  const status = missing === 0 && archived.some(entry => entry.scope === 'main') ? 'caught_up' : 'pending';
  if (status === 'caught_up') {
    // These are complete, direct transcript sources. Signature counts check coverage before replacing
    // the whole overlapping stream. Only unique tool identities link individual request records.
    db.prepare(`UPDATE session_accounting SET source = 'transcript' WHERE session_id = ?`).run(sessionId);
  }
  setStatus(db, sessionId, status, missing);
  return status;
}

export function reconcileActiveTranscript(db: DatabaseSync, sessionId: string) {
  return transaction(db, () => reconcile(db, sessionId));
}

export function reconcileImportedTranscripts(db: DatabaseSync, files: readonly string[]) {
  const mainFiles = files.map(path => [parse(path).name, path] as const);
  if (!mainFiles.length) return;
  transaction(db, () => {
    const complete = db.prepare(`
      SELECT 1 FROM transcript_origins AS origin
      JOIN ingestion_cursors AS source USING (path)
      JOIN transcript_request_facts AS log ON log.id = origin.transcript_id AND log.owner_session_id = origin.session_id
      JOIN session_accounting AS accounting USING (session_id)
      WHERE origin.session_id = ? AND origin.path = ? AND source.status = 'complete'
        AND source.invalid_rows = 0 AND log.ownership_conflict = 0 AND log.scope = 'main'
    `);
    const sessions = new Set(mainFiles.flatMap(([session, path]) => complete.get(session, path) ? [session] : []));
    for (const session of sessions) reconcile(db, session);
  });
}
