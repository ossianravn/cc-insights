import type { EngineInterface } from 'claude-code';
import { acknowledged, deliveryJob, deliveryQueue, withBatch,
  type CaptureReply, type DeliveryState, type QueuedBatch, type TranscriptTarget } from '../core/delivery';
import type { Observation } from '../core/observations';
import type { PaneState } from './pane-state';
import { refreshVisible } from './view-runtime';

const retryDelays = [100, 400, 1_200, 2_500] as const;

export function captureError(error: unknown) {
  return error instanceof Error ? error.message.slice(0, 180) : 'Insights helper unavailable';
}

export function collectorHost($: EngineInterface, insights: PaneState) {
  return {
    sessionId: () => $.session.id(),
    store: {
      get: (key: string) => $.store.get(key, { isVersioned: true }),
      set: (key: string, value: unknown, condition: { ifVersion: number }) => $.store.set(key, value, condition),
      delete: (key: string, condition: { ifVersion: number }) => $.store.delete(key, condition),
    },
    runCapture: (node: string, stdin: string) =>
      $.process.run([node, `${$.plugin.root}/helper/main.mts`, 'capture'], { stdin, timeoutMs: 2_500 }),
    after: (delay: number, callback: () => Promise<void>) => $.clock.after(delay, callback),
    sleep: (delay: number) => $.clock.sleep(delay),
    refresh: () => refreshVisible($, insights),
  };
}

type CaptureHost = ReturnType<typeof collectorHost>;

export function newCollector() {
  const status = {
    entrypoint: null as string | null, node: 'node', database: null as string | null, failedWrites: 0,
    committedObservations: 0, lastWriteError: null as string | null, pending: 0, pendingGaps: 0,
    lastWriteAt: null as number | null, transcript: null as CaptureReply['transcript'],
  };
  let volatile: DeliveryState = { pending: [], gaps: [] };
  let target: TranscriptTarget | null = null;
  let pendingSync: TranscriptTarget | null = null;
  let inFlight: Promise<boolean> | null = null;
  let timer: { cancel: () => void } | null = null;
  let retries = 0;

  function failure(error: unknown) {
    status.failedWrites += 1;
    status.lastWriteError = captureError(error);
  }

  async function snapshot(host: CaptureHost) {
    try {
      const disk = await deliveryQueue(host.store, status.database).read();
      const ids = new Set(disk.pending.map(item => item.id));
      const queued = { pending: [...disk.pending, ...volatile.pending.filter(item => !ids.has(item.id))],
        gaps: [...disk.gaps, ...volatile.gaps] };
      return { queued, diskAvailable: true };
    } catch (error) {
      failure(error);
      return { queued: volatile, diskAvailable: false };
    }
  }

  async function deliver(host: CaptureHost): Promise<boolean> {
    const { queued, diskAvailable } = await snapshot(host);
    status.pending = queued.pending.length;
    status.pendingGaps = queued.gaps.reduce((sum, gap) => sum + gap.dropped, 0);
    const { picked, job } = deliveryJob(queued, pendingSync);
    if (!picked.length && !job.gaps.length && !job.transcript) return false;
    // Other sessions can be queued after a reload. Recover their native writes and their own transcript.
    const sync = pendingSync?.sessionId === job.transcript?.sessionId || job.transcript?.sessionId !== target?.sessionId
      ? job.transcript : null;
    const requested = { ...job, transcript: sync };
    try {
      const result = await host.runCapture(status.node, JSON.stringify(requested));
      if (result.exitCode !== 0) throw new Error(result.stderr.trim() || 'SQLite helper failed');
      const reply = JSON.parse(result.stdout) as Partial<CaptureReply>;
      if (reply.version !== 1 || reply.committed !== true ||
          (reply.transcript !== null && reply.transcript !== 'caught_up' &&
           reply.transcript !== 'pending' && reply.transcript !== 'unavailable')) {
        throw new Error('SQLite helper did not acknowledge a durable write');
      }
      if (diskAvailable) await deliveryQueue(host.store, status.database).acknowledge(picked, job.gaps);
      volatile = acknowledged(volatile, picked, job.gaps);
      status.committedObservations += picked.reduce((sum, batch) => sum + batch.batch.observations.length, 0);
      if (picked.length) status.lastWriteAt = Date.now();
      if (sync?.sessionId === target?.sessionId) status.transcript = reply.transcript;
      if (sync && pendingSync?.sessionId === sync.sessionId) {
        pendingSync = sync.path && (reply.transcript === 'pending' || reply.transcript === 'unavailable') ? sync : null;
      }
      const after = await snapshot(host);
      status.pending = after.queued.pending.length;
      status.pendingGaps = after.queued.gaps.reduce((sum, gap) => sum + gap.dropped, 0);
      status.lastWriteError = null;
      await host.refresh().catch(() => undefined);
      return status.pending > 0 || status.pendingGaps > 0 || pendingSync !== null;
    } catch (error) {
      failure(error);
      return true;
    }
  }

  async function drain(host: CaptureHost) {
    if (inFlight) return inFlight;
    const flight = deliver(host);
    inFlight = flight;
    try {
      return await flight;
    } finally {
      if (inFlight === flight) inFlight = null;
    }
  }

  function schedule(host: CaptureHost, delay: number) {
    if (timer !== null) return;
    try {
      timer = host.after(delay, async () => {
        timer = null;
        if (await drain(host)) {
          const next = retryDelays[retries++];
          if (next !== undefined) schedule(host, next);
        } else retries = 0;
      });
    } catch (error) {
      failure(error);
    }
  }

  return {
    status,
    setTarget(value: TranscriptTarget | null) { target = value; },
    async save(host: CaptureHost, observation: Observation, knownSession?: string) {
      try {
        const sessionId = knownSession ?? await host.sessionId();
        const entry: QueuedBatch = { id: crypto.randomUUID(), transcript: target?.sessionId === sessionId ? target : null,
          batch: { version: 1, sessionId, entrypoint: status.entrypoint, observations: [observation] } };
        try {
          const saved = await deliveryQueue(host.store, status.database).enqueue(entry, Date.now());
          status.pending = saved.pending.length;
          status.pendingGaps = saved.gaps.reduce((sum, gap) => sum + gap.dropped, 0);
        } catch (error) {
          failure(error);
          volatile = withBatch(volatile, entry, Date.now());
        }
        retries = 0;
        schedule(host, 0);
      } catch (error) {
        failure(error);
      }
    },
    async boundary(host: CaptureHost, transcript = target) {
      try {
        timer?.cancel();
        timer = null;
        pendingSync = transcript;
        retries = 0;
        if (await drain(host)) {
          // Give an already-finished turn's transcript writer a chance to publish its last receipt.
          if (transcript?.path) await host.sleep(100);
          if (await drain(host)) schedule(host, retryDelays[0]);
        }
      } catch (error) {
        failure(error);
      }
    },
  };
}
