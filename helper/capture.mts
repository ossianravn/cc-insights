import { lstatSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import type { CaptureGap, CaptureReply, TranscriptTarget } from '../core/delivery.ts';
import { evidenceCount, evidenceObject, evidenceText } from '../core/evidence.ts';
import { importHistory } from './history-import.mts';
import { markTranscriptUnavailable, reconcileActiveTranscript } from './history-lifecycle.mts';
import { appendBatch, transaction } from './ledger.mts';
import { parseBatch } from './protocol.mts';
import { activeSessionTranscripts } from './reasoning.mts';

function requiredText(value: unknown) {
  const text = evidenceText(value);
  if (text === null) throw new Error('Invalid capture identity.');
  return text;
}

function captureGap(value: unknown): CaptureGap {
  const row = evidenceObject(value);
  const at = evidenceCount(row?.at);
  const dropped = evidenceCount(row?.dropped);
  if (at === null || dropped === null || dropped === 0) throw new Error('Invalid capture gap.');
  return { id: requiredText(row?.id), sessionId: requiredText(row?.sessionId), at, dropped };
}

function transcriptTarget(value: unknown): TranscriptTarget | null {
  if (value === null) return null;
  const row = evidenceObject(value);
  return { sessionId: requiredText(row?.sessionId), path: row?.path === null ? null : requiredText(row?.path) };
}

function syncTranscript(db: DatabaseSync, transcript: TranscriptTarget | null): CaptureReply['transcript'] {
  if (transcript === null) return null;
  try {
    if (transcript.path && lstatSync(transcript.path, { throwIfNoEntry: false })?.isFile()) {
      importHistory(db, activeSessionTranscripts(transcript.path), false,Date.now()+400);
      return reconcileActiveTranscript(db, transcript.sessionId);
    }
  } catch {
    // Delivery and transcript availability are independent; retain the committed native facts.
  }
  markTranscriptUnavailable(db, transcript.sessionId);
  return 'unavailable';
}

export function capture(db: DatabaseSync, input: unknown): CaptureReply {
  const row = evidenceObject(input);
  if (!row || !Array.isArray(row.batches) || row.batches.length > 16 ||
      !Array.isArray(row.gaps) || row.gaps.length > 64) throw new Error('Invalid capture batch.');
  const batches = row.batches.map(batch => parseBatch(JSON.stringify(batch)));
  const gaps = row.gaps.map(captureGap);
  const transcript = transcriptTarget(row.transcript);
  for (const batch of batches) appendBatch(db, batch, true);
  if (gaps.length > 0) transaction(db, () => {
    const ensure = db.prepare('INSERT INTO sessions (session_id) VALUES (?) ON CONFLICT DO NOTHING');
    const record = db.prepare(`
      INSERT INTO capture_gaps (id, session_id, observed_at, dropped, reason)
      VALUES (?, ?, ?, ?, 'delivery_queue_full')
      ON CONFLICT (id) DO UPDATE SET dropped = MAX(dropped, excluded.dropped)
    `);
    for (const gap of gaps) {
      ensure.run(gap.sessionId);
      record.run(gap.id, gap.sessionId, gap.at, gap.dropped);
    }
  });
  return { version: 1, committed: true, transcript: syncTranscript(db, transcript) };
}

export function captureStatus(db: DatabaseSync, sessionId: string) {
  return db.prepare(`
    SELECT state.transcript_status, state.missing_native, state.last_write_at,
      (SELECT COALESCE(SUM(gap.dropped), 0) FROM capture_gaps AS gap WHERE gap.session_id = ?) AS dropped,
      (SELECT COUNT(*) FROM ingestion_cursors WHERE status IN ('partial', 'pending', 'changed')) AS pending_files,
      (SELECT COUNT(*) FROM ingestion_cursors WHERE status = 'complete') AS imported_files,
      (SELECT source FROM session_accounting WHERE session_id = target.session_id) AS accounting
    FROM (SELECT ? AS session_id) AS target LEFT JOIN capture_state AS state USING (session_id)
  `).get(sessionId, sessionId);
}
