import { mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { URL } from 'node:url';
import type { AppendBatch, Observation } from '../core/observations.ts';
import { readCachedAssignment } from './assignment.mts';
import { effortReport } from './effort-report.mts';
import { writeConfiguration, writeDiagnostics } from './request-evidence.mts';
import { allRequests } from './request-filter.mts';

const baseMigration = new URL('../db/migrations/001-ledger.sql', import.meta.url);
const migrations = [
  { version: 2, file: new URL('../db/migrations/002-request-reasoning.sql', import.meta.url) },
  { version: 3, file: new URL('../db/migrations/003-transcript-history.sql', import.meta.url) },
  { version: 4, file: new URL('../db/migrations/004-request-evidence.sql', import.meta.url) },
  { version: 5, file: new URL('../db/migrations/005-collection-evidence.sql', import.meta.url) },
  { version: 6, file: new URL('../db/migrations/006-collection-lifecycle.sql', import.meta.url) },
  { version: 7, file: new URL('../db/migrations/007-discovery.sql', import.meta.url) },
  { version: 8, file: new URL('../db/migrations/008-explore.sql', import.meta.url) },
  { version: 9, file: new URL('../db/migrations/009-cache.sql', import.meta.url) },
  { version: 10, file: new URL('../db/migrations/010-native-proposals.sql', import.meta.url) },
  { version: 11, file: new URL('../db/migrations/011-pages.sql', import.meta.url) },
  { version: 12, file: new URL('../db/migrations/012-execution.sql', import.meta.url) },
  { version: 13, file: new URL('../db/migrations/013-reenrichment.sql', import.meta.url) },
  { version: 14, file: new URL('../db/migrations/014-call-size.sql', import.meta.url) },
  { version: 15, file: new URL('../db/migrations/015-archive.sql', import.meta.url) },
  { version: 16, file: new URL('../db/migrations/016-archive-embedded.sql', import.meta.url) },
  { version: 17, file: new URL('../db/migrations/017-sent.sql', import.meta.url) },
  { version: 18, file: new URL('../db/migrations/018-experiments.sql', import.meta.url) },
];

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

function pendingMigrations(db: DatabaseSync) {
  const registry = db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'ledger_migrations'").get();
  if (!registry) return migrations;
  const completed = db.prepare('SELECT 1 FROM ledger_migrations WHERE version = ?');
  return migrations.filter(migration => !completed.get(migration.version));
}

export function openLedger(path: string): DatabaseSync {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path, { timeout: 1_500 });
  try {
    db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
    const baseVersion = () => db.prepare('PRAGMA user_version').get()?.user_version;
    const version = baseVersion();
    if (version !== 0 && version !== 1) throw new Error('Unsupported SQLite schema version.');
    if (version === 0 || pendingMigrations(db).length) {
      transaction(db, () => {
        if (baseVersion() === 0) {
          db.exec(readFileSync(baseMigration, 'utf8'));
          db.exec('PRAGMA user_version = 1');
        }
        // Keep the base schema compatible with writers from earlier plugin versions.
        for (const migration of pendingMigrations(db)) db.exec(readFileSync(migration.file, 'utf8'));
      });
    }
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

function insertObservation(db: DatabaseSync, sessionId: string, event: Observation, entrypoint: string | null): void {
  switch (event.kind) {
    case 'configuration':
      writeConfiguration(db, sessionId, event.sample, entrypoint);
      return;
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
      if(event.proposalNames&&event.stopReason!==null){
        db.prepare(`INSERT OR IGNORE INTO native_proposals SELECT id,?,? FROM model_steps
          WHERE session_id=? AND turn_id=? AND agent_key=? AND step_index=?`).run(
          JSON.stringify(event.proposalNames),Number(event.proposalsComplete===true&&event.proposalNames.length===event.proposedTools.length),
          sessionId,event.turnId,event.agentId??'',event.index)
      }
      if (event.observedEffort !== undefined || event.effortSource !== undefined) {
        db.prepare(`
          INSERT INTO native_effort_evidence (native_id, observed_effort, source)
          SELECT id, ?, ? FROM model_steps WHERE session_id = ? AND turn_id = ? AND agent_key = ? AND step_index = ?
          ON CONFLICT DO NOTHING
        `).run(event.observedEffort == null ? null : JSON.stringify(event.observedEffort),
          event.effortSource ?? 'hook_observed', sessionId, event.turnId, event.agentId ?? '', event.index);
      }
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
      if(event.ran!==undefined)db.prepare('INSERT OR IGNORE INTO execution_stage VALUES(?,?,?)')
        .run(sessionId,event.toolUseId,+event.ran);
  }
}

export function appendBatch(db: DatabaseSync, batch: AppendBatch, trackCapture = false): void {
  const observed = batch.observations.map(event => ({
    event,
    assignment: event.kind === 'step' && event.diagnostics
      ? readCachedAssignment(event.reportedModel ?? event.requestedModel, batch.entrypoint, Date.now()) : null,
  }));
  transaction(db, () => {
    db.prepare(`
      INSERT INTO sessions (session_id, entrypoint) VALUES (?, ?)
      ON CONFLICT (session_id) DO UPDATE SET entrypoint = COALESCE(sessions.entrypoint, excluded.entrypoint)
    `).run(batch.sessionId, batch.entrypoint);
    for (const { event, assignment } of observed) {
      insertObservation(db, batch.sessionId, event, batch.entrypoint);
      if (event.kind === 'step' && assignment) writeDiagnostics(db, batch.sessionId, event, assignment, batch.entrypoint);
    }
    if (trackCapture) {
      db.prepare(`
        INSERT INTO capture_state (session_id, last_write_at) VALUES (?, ?)
        ON CONFLICT (session_id) DO UPDATE SET last_write_at = excluded.last_write_at
      `).run(batch.sessionId, Date.now());
    }
  });
}

export function report(db: DatabaseSync, sessionId: string | null) {
  const filter = 'WHERE (? IS NULL OR session_id = ?)';
  return transaction(db, () => ({
    version: 1,
    sessionId,
    ...effortReport(db, { ...allRequests, sessionId }),
    turns: db.prepare(`
      SELECT reason, COUNT(*) AS count FROM turns LEFT JOIN session_accounting USING (session_id)
      ${filter} AND COALESCE(source, 'native') = 'native' GROUP BY reason ORDER BY reason
    `).all(sessionId, sessionId),
    tools: db.prepare(`
      SELECT name, outcome, COUNT(*) AS count FROM ledger_tool_outcomes ${filter}
      GROUP BY name, outcome ORDER BY name, outcome
    `).all(sessionId, sessionId),
    unfinishedSteps: db.prepare(`
      SELECT COUNT(*) AS count FROM model_steps ${filter} AND stop_reason IS NULL
    `).get(sessionId, sessionId)?.count,
  }), 'read');
}
