import { mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { URL } from 'node:url';
import type { AppendBatch, Observation } from '../core/observations.ts';
import { effortReport } from './effort-report.mts';
import { allRequests } from './request-filter.mts';

const baseMigration = new URL('../db/migrations/001-ledger.sql', import.meta.url);
const reasoningMigration = new URL('../db/migrations/002-request-reasoning.sql', import.meta.url);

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

function hasReasoningMigration(db: DatabaseSync): boolean {
  const registry = db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'ledger_migrations'").get();
  return Boolean(registry && db.prepare('SELECT 1 FROM ledger_migrations WHERE version = 2').get());
}

export function openLedger(path: string): DatabaseSync {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path, { timeout: 1_500 });
  try {
    db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
    const baseVersion = () => db.prepare('PRAGMA user_version').get()?.user_version;
    const version = baseVersion();
    if (version !== 0 && version !== 1) throw new Error('Unsupported SQLite schema version.');
    if (version === 0 || !hasReasoningMigration(db)) {
      transaction(db, () => {
        if (baseVersion() === 0) {
          db.exec(readFileSync(baseMigration, 'utf8'));
          db.exec('PRAGMA user_version = 1');
        }
        // Keep the base version readable and writable by already-running 0.1.0 helpers.
        if (!hasReasoningMigration(db)) db.exec(readFileSync(reasoningMigration, 'utf8'));
      });
    }
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

function insertObservation(db: DatabaseSync, sessionId: string, event: Observation): void {
  switch (event.kind) {
    case 'step': {
      const { usage } = event;
      db.prepare(`
        INSERT INTO model_steps (
          session_id, turn_id, agent_key, step_index, requested_model, reported_model, effort,
          started_at, ended_at, stop_reason, input_tokens, cache_read_tokens, cache_write_tokens,
          output_tokens, reasoning_tokens, proposed_tools
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (session_id, turn_id, agent_key, step_index) DO UPDATE SET
          requested_model = excluded.requested_model,
          reported_model = excluded.reported_model,
          effort = excluded.effort,
          ended_at = excluded.ended_at,
          stop_reason = excluded.stop_reason,
          input_tokens = excluded.input_tokens,
          cache_read_tokens = excluded.cache_read_tokens,
          cache_write_tokens = excluded.cache_write_tokens,
          output_tokens = excluded.output_tokens,
          reasoning_tokens = excluded.reasoning_tokens,
          proposed_tools = excluded.proposed_tools
        WHERE model_steps.stop_reason IS NULL AND excluded.stop_reason IS NOT NULL
      `).run(
        sessionId, event.turnId, event.agentId ?? '', event.index, event.requestedModel,
        event.reportedModel, event.effort === null ? null : JSON.stringify(event.effort),
        event.startedAt, event.endedAt, event.stopReason, usage?.input ?? null,
        usage?.cacheRead ?? null, usage?.cacheWrite ?? null, usage?.output ?? null,
        usage?.reasoning ?? null, JSON.stringify(event.proposedTools),
      );
      return;
    }
    case 'turn':
      db.prepare(`
        INSERT INTO turns (session_id, turn_id, agent_key, ended_at, duration_ms, reason)
        VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (session_id, turn_id, agent_key) DO NOTHING
      `).run(sessionId, event.turnId, event.agentId ?? '', event.endedAt, event.durationMs, event.reason);
      return;
    case 'tool':
      db.prepare(`
        INSERT INTO tool_calls (session_id, tool_use_id, turn_id, agent_id, name, outcome, started_at, ended_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (session_id, tool_use_id) DO NOTHING
      `).run(
        sessionId, event.toolUseId, event.turnId, event.agentId, event.name,
        event.outcome, event.startedAt, event.endedAt,
      );
  }
}

export function appendBatch(db: DatabaseSync, batch: AppendBatch): void {
  transaction(db, () => {
    db.prepare(`
      INSERT INTO sessions (session_id, entrypoint) VALUES (?, ?)
      ON CONFLICT (session_id) DO UPDATE SET entrypoint = COALESCE(sessions.entrypoint, excluded.entrypoint)
    `).run(batch.sessionId, batch.entrypoint);
    for (const event of batch.observations) insertObservation(db, batch.sessionId, event);
  });
}

export function report(db: DatabaseSync, sessionId: string | null) {
  const filter = 'WHERE (? IS NULL OR session_id = ?)';
  return transaction(db, () => ({
    version: 1,
    sessionId,
    ...effortReport(db, { ...allRequests, sessionId }),
    turns: db.prepare(`
      SELECT reason, COUNT(*) AS count FROM turns ${filter} GROUP BY reason ORDER BY reason
    `).all(sessionId, sessionId),
    tools: db.prepare(`
      SELECT name, outcome, COUNT(*) AS count FROM tool_calls ${filter}
      GROUP BY name, outcome ORDER BY name, outcome
    `).all(sessionId, sessionId),
    unfinishedSteps: db.prepare(`
      SELECT COUNT(*) AS count FROM model_steps ${filter} AND stop_reason IS NULL
    `).get(sessionId, sessionId)?.count,
  }), 'read');
}
