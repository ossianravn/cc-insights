import type { AppendBatch } from './observations.ts';

export type TranscriptTarget = { sessionId: string; path: string | null };
export type QueuedBatch = { id: string; batch: AppendBatch; transcript: TranscriptTarget | null };
export type CaptureGap = { id: string; sessionId: string; at: number; dropped: number };
export type DeliveryState = { pending: QueuedBatch[]; gaps: CaptureGap[] };
export type CaptureJob = { batches: AppendBatch[]; gaps: CaptureGap[]; transcript: TranscriptTarget | null };
export type CaptureReply = { version: 1; committed: true; transcript: 'pending' | 'caught_up' | 'unavailable' | null };

type VersionedStore = {
  get(key: string, options: { isVersioned: true }): Promise<{ value: unknown; version: number }>;
  set(key: string, value: unknown, options: { ifVersion: number }): Promise<{ isSet: boolean }>;
  delete(key: string, options: { ifVersion: number }): Promise<{ isDeleted: boolean }>;
};

const empty = (): DeliveryState => ({ pending: [], gaps: [] });
const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;
const maximumPendingBytes = 512_000;
const maximumDeliveryBytes = 128_000;

function state(value: unknown): DeliveryState {
  if (value === undefined) return empty();
  const row = value as Partial<DeliveryState> | null;
  if (!row || !Array.isArray(row.pending) || !Array.isArray(row.gaps)) throw new Error('Stored write queue is invalid.');
  return { pending: row.pending, gaps: row.gaps };
}

export function withBatch(current: DeliveryState, batch: QueuedBatch, now: number): DeliveryState {
  if (current.pending.some(item => item.id === batch.id)) return current;
  const pending = [...current.pending, batch];
  if (current.pending.length < 64 && bytes(batch) <= maximumDeliveryBytes && bytes(pending) <= maximumPendingBytes) {
    return { ...current, pending };
  }
  const sessionId = batch.batch.sessionId;
  const existing = current.gaps.find(gap => gap.sessionId === sessionId);
  const gap = { id: existing?.id ?? batch.id, sessionId, at: existing?.at ?? now,
    dropped: (existing?.dropped ?? 0) + batch.batch.observations.length };
  return { ...current, gaps: [...current.gaps.filter(item => item.sessionId !== sessionId), gap] };
}

export function deliveryJob(current: DeliveryState, fallback: TranscriptTarget | null) {
  const picked: QueuedBatch[] = [];
  const session = current.pending[0]?.batch.sessionId;
  const target = current.pending.find(batch => batch.batch.sessionId === session && batch.transcript !== null)?.transcript;
  let length = 0;
  for (const batch of current.pending) {
    if (batch.batch.sessionId !== session) continue;
    length += bytes(batch.batch);
    if (length > maximumDeliveryBytes || picked.length === 16) break;
    picked.push(batch);
  }
  const gaps = current.gaps.slice(0, 64);
  const job: CaptureJob = { batches: picked.map(entry => entry.batch), gaps, transcript: target ?? fallback };
  return { picked, job };
}

export function acknowledged(current: DeliveryState, picked: QueuedBatch[], gaps: CaptureGap[]): DeliveryState {
  const ids = new Set(picked.map(batch => batch.id));
  const deliveredGaps = new Map(gaps.map(gap => [gap.id, gap.dropped]));
  return { pending: current.pending.filter(batch => !ids.has(batch.id)),
    gaps: current.gaps.filter(gap => deliveredGaps.get(gap.id) !== gap.dropped) };
}

export function deliveryQueue(store: VersionedStore, database: string | null) {
  const key = `insights.delivery.v1.${encodeURIComponent(database ?? 'default')}`;
  async function change(update: (value: DeliveryState) => DeliveryState) {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const read = await store.get(key, { isVersioned: true });
      const next = update(state(read.value));
      if (!next.pending.length && !next.gaps.length) {
        if (read.value === undefined || (await store.delete(key, { ifVersion: read.version })).isDeleted) return next;
        continue;
      }
      if ((await store.set(key, next, { ifVersion: read.version })).isSet) return next;
    }
    throw new Error('The Insights write queue is busy.');
  }
  return {
    read: async () => state((await store.get(key, { isVersioned: true })).value),
    enqueue: (batch: QueuedBatch, now: number) => change(current => withBatch(current, batch, now)),
    acknowledge: (picked: QueuedBatch[], gaps: CaptureGap[]) => change(current => acknowledged(current, picked, gaps)),
  };
}
