import type { DatabaseSync } from 'node:sqlite';
import type { ConfigurationSample } from '../core/evidence.ts';
import type { StepObservation } from '../core/observations.ts';
import { environmentKey, fingerprint, type CachedAssignment } from './assignment.mts';

function rowId(value: unknown): number {
  if (typeof value !== 'number') throw new Error('Could not store Insights request evidence.');
  return value;
}

export function writeConfiguration(db: DatabaseSync, sessionId: string, sample: ConfigurationSample, entrypoint: string | null) {
  const environment = environmentKey();
  const tools = sample.registeredTools === null ? null : [...new Set(sample.registeredTools)].sort();
  const toolFingerprint = tools === null ? null : fingerprint(JSON.stringify(tools));
  const settings = JSON.stringify(sample.settings);
  const digest = fingerprint(JSON.stringify([environment, sample.clientVersion, sample.builtAt,
    sample.projectPath, entrypoint, settings, toolFingerprint]));
  db.prepare(`
    INSERT INTO config_snapshots (
      fingerprint, environment, client_version, built_at, project_path, entrypoint, settings, tool_count, tool_fingerprint
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING
  `).run(digest, environment, sample.clientVersion, sample.builtAt, sample.projectPath, entrypoint, settings,
    tools?.length ?? null, toolFingerprint);
  const snapshot = rowId(db.prepare('SELECT id FROM config_snapshots WHERE fingerprint = ?').get(digest)?.id);
  db.prepare(`
    INSERT INTO config_observations (session_id, snapshot_id, observed_at) VALUES (?, ?, ?)
    ON CONFLICT DO NOTHING
  `).run(sessionId, snapshot, sample.observedAt);
  return rowId(db.prepare(`
    SELECT id FROM config_observations WHERE session_id = ? AND snapshot_id = ? AND observed_at = ?
  `).get(sessionId, snapshot, sample.observedAt)?.id);
}

export function writeDiagnostics(db: DatabaseSync, sessionId: string, event: StepObservation,
  assignment: CachedAssignment, entrypoint: string | null) {
  if (!event.diagnostics) return;
  const step = rowId(db.prepare(`
    SELECT id FROM model_steps WHERE session_id = ? AND turn_id = ? AND agent_key = ? AND step_index = ?
  `).get(sessionId, event.turnId, event.agentId ?? '', event.index)?.id);
  if (db.prepare('SELECT 1 FROM request_diagnostics WHERE native_id = ?').get(step)) {
    if (event.stopReason !== null && event.diagnostics.serverToolCount !== null) {
      db.prepare(`UPDATE request_diagnostics SET server_tool_count = ?
        WHERE native_id = ? AND server_tool_count IS NULL`).run(event.diagnostics.serverToolCount, step);
    }
    return;
  }
  const evidence = event.diagnostics;
  const configuration = evidence.configuration ? writeConfiguration(db, sessionId, evidence.configuration, entrypoint) : null;
  const cached = rowId(db.prepare(`
    INSERT INTO assignment_observations (
      session_id, environment, model, entrypoint, organization, observed_at, cache_at, state, match, marker
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id
  `).get(sessionId, assignment.environment, assignment.model, assignment.entrypoint, assignment.organization,
    assignment.observedAt, assignment.cacheAt, assignment.state, assignment.match, assignment.marker)?.id);
  db.prepare(`
    INSERT INTO request_diagnostics (native_id, config_observation_id, assignment_observation_id,
      message_count, prior_context_tokens, server_tool_count)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(step, configuration, cached, evidence.messageCount, evidence.priorContextTokens, evidence.serverToolCount);
}
