import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import type { TokenUsage } from '../core/observations.ts';
import { verifiedTranscriptEffort, type HistoryRecord, type HistoryResponse } from './history-parser.mts';
import { parseTokenUsage } from './protocol.mts';
import { sentWriter } from './sent.mts';
import { metadataText } from './transcript-schema.mts';

type StoredResponse = Record<string, SQLOutputValue>;
const fields: readonly (keyof TokenUsage)[] = ['input', 'cacheRead', 'cacheWrite', 'output', 'reasoning'];

function ownership(existing: StoredResponse | undefined, row: HistoryResponse) {
  const previous = metadataText(existing?.owner_session_id);
  const strong = existing?.explicit_owner === 1;
  const conflicted = existing?.ownership_conflict === 1;
  if (!previous || (row.explicitOwner && !strong)) {
    return { sessionId: row.ownerSessionId, explicit: row.explicitOwner, conflicted: false };
  }
  if (previous === row.ownerSessionId || (strong && !row.explicitOwner)) {
    return { sessionId: previous, explicit: strong, conflicted };
  }
  return { sessionId: previous < row.ownerSessionId ? previous : row.ownerSessionId, explicit: strong, conflicted: true };
}

function mergedUsage(existing: StoredResponse | undefined, row: HistoryResponse) {
  if (!existing || existing.stop_reason === null) {
    const conflicts = row.stopReason && row.invalidReasoning ? ['reasoning'] : [];
    return { usage: row.usage, conflicts };
  }
  if (typeof existing.usage !== 'string' || typeof existing.conflicts !== 'string') {
    throw new Error('Stored transcript evidence is invalid.');
  }
  const stored = parseTokenUsage(JSON.parse(existing.usage));
  const rawConflicts: unknown = JSON.parse(existing.conflicts);
  if (!Array.isArray(rawConflicts) || !rawConflicts.every(value => typeof value === 'string')) {
    throw new Error('Stored transcript conflicts are invalid.');
  }
  if (row.stopReason === null) return { usage: stored, conflicts: rawConflicts };

  const conflicts = new Set<string>(rawConflicts);
  if (row.invalidReasoning) conflicts.add('reasoning');
  if (existing.reported_model !== row.reportedModel || existing.stop_reason !== row.stopReason ||
      (existing.provider_request_id !== null && row.providerRequestId !== null &&
       existing.provider_request_id !== row.providerRequestId)) {
    for (const field of fields) conflicts.add(field);
  }
  const usage = { ...stored };
  for (const field of fields) {
    const first = stored[field];
    const next = row.usage[field];
    if (first !== null && next !== null && first !== next) conflicts.add(field);
    usage[field] = conflicts.has(field) ? null : first ?? next;
  }
  if (usage.reasoning !== null && usage.output !== null && usage.reasoning > usage.output) {
    conflicts.add('reasoning');
    usage.reasoning = null;
  }
  return { usage, conflicts: [...conflicts].sort() };
}

export function historyWriter(db: DatabaseSync) {
  const ensureSession = db.prepare(`
    INSERT INTO sessions (session_id, entrypoint) VALUES (?, ?)
    ON CONFLICT (session_id) DO UPDATE SET entrypoint = COALESCE(sessions.entrypoint, excluded.entrypoint)
  `);
  const chooseTranscript = db.prepare(`
    INSERT INTO session_accounting (session_id, source) VALUES (?, 'transcript')
    ON CONFLICT (session_id) DO NOTHING
  `);
  const getResponse = db.prepare('SELECT * FROM transcript_responses WHERE message_id = ?');
  const putResponse = db.prepare(`
    INSERT INTO transcript_responses (
      message_id, provider_request_id, owner_session_id, explicit_owner, ownership_conflict, agent_id, scope,
      requested_model, reported_model, effort, observed_at, stop_reason, usage, conflicts,
      project_path, client_version, source_path, source_record_id
    ) VALUES (
      $messageId, $providerId, $ownerId, $explicit, $ownerConflict, $agentId, $scope,
      $requestedModel, $model, $effort, $observedAt, $stop, $usage, $conflicts,
      $projectPath, $clientVersion, $sourcePath, $sourceRecordId
    )
    ON CONFLICT (message_id) DO UPDATE SET
      provider_request_id = excluded.provider_request_id, owner_session_id = excluded.owner_session_id,
      explicit_owner = excluded.explicit_owner, ownership_conflict = excluded.ownership_conflict,
      agent_id = excluded.agent_id, scope = excluded.scope, requested_model = excluded.requested_model,
      reported_model = excluded.reported_model, effort = excluded.effort, observed_at = excluded.observed_at,
      stop_reason = excluded.stop_reason, usage = excluded.usage, conflicts = excluded.conflicts,
      project_path = excluded.project_path, client_version = excluded.client_version,
      source_path = excluded.source_path, source_record_id = excluded.source_record_id
    RETURNING id
  `);
  const addMembership = db.prepare(`
    INSERT INTO transcript_memberships (response_id, session_id) VALUES (?, ?) ON CONFLICT DO NOTHING
  `);
  const addOrigin = db.prepare(`
    INSERT INTO transcript_origins (transcript_id, session_id, path) VALUES (?, ?, ?) ON CONFLICT DO NOTHING
  `);
  const addEffort = db.prepare(`
    INSERT INTO transcript_effort_observations (transcript_id, observed_effort) VALUES (?, ?) ON CONFLICT DO NOTHING
  `);
  const verifyEffort = db.prepare(`
    INSERT INTO transcript_effort_evidence (transcript_id, resolver_version) VALUES (?, 2) ON CONFLICT DO NOTHING
  `);
  const addProposal = db.prepare(`
    INSERT INTO transcript_tool_proposals (response_id, tool_use_id, name, size) VALUES (?, ?, ?, ?)
    ON CONFLICT (response_id, tool_use_id) DO UPDATE SET name = COALESCE(transcript_tool_proposals.name, excluded.name),
      size = excluded.size
  `);
  const addResult = db.prepare(`
    INSERT INTO transcript_tool_results (session_id, agent_key, tool_use_id, outcome, size) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (session_id, agent_key, tool_use_id) DO UPDATE SET size = MAX(COALESCE(size, 0), excluded.size),
      outcome = CASE WHEN outcome = excluded.outcome THEN outcome ELSE 'conflict' END
    WHERE outcome <> excluded.outcome OR size IS NULL OR size < excluded.size
  `);
  // A skill's own result only says that it started, and its text follows in a row of its own. The larger of
  // the two is kept, so reading the file again changes nothing.
  const followResult = db.prepare(`
    UPDATE transcript_tool_results SET size = ?4
    WHERE session_id = ?1 AND agent_key = ?2 AND tool_use_id = ?3 AND COALESCE(size, 0) < ?4
  `);
  const addText = db.prepare(`INSERT INTO response_text VALUES(?,?,?)
    ON CONFLICT(response_id,record_key) DO UPDATE SET size=excluded.size WHERE size<>excluded.size`);

  const coverage = db.prepare(`INSERT INTO proposal_coverage VALUES(?,?,?)
    ON CONFLICT(response_id) DO UPDATE SET complete=min(complete,excluded.complete),
    entrypoint=coalesce(entrypoint,excluded.entrypoint)`);
  const disagreement = db.prepare('SELECT name FROM transcript_tool_proposals WHERE response_id=? AND tool_use_id=?');
  const fragment = db.prepare(`INSERT INTO proposal_fragments VALUES(?,?,?,0)
    ON CONFLICT(response_id,record_key) DO UPDATE SET conflict=max(conflict,signature<>excluded.signature)
    RETURNING conflict`);
  const sent = sentWriter(db);
  return (record: HistoryRecord, path: string) => {
    if (record.kind !== 'tools' && record.kind !== 'response') {
      sent.record(record, path);
      return 0;
    }
    if (record.kind === 'tools') {
      ensureSession.run(record.sessionId, null);
      for (const tool of record.results) {
        if (tool.outcome) addResult.run(record.sessionId, record.agentId ?? '', tool.id, tool.outcome, tool.size);
        else followResult.run(record.sessionId, record.agentId ?? '', tool.id, tool.size);
      }
      return 0;
    }

    const existing = getResponse.get(record.messageId);
    const owner = ownership(existing, record);
    const { usage, conflicts } = mergedUsage(existing, record);
    const existingStop = metadataText(existing?.stop_reason);
    const useIncoming = !existing || (existingStop === null && record.stopReason !== null);
    const stop = existingStop ?? record.stopReason;
    const newEffort = record.effort === null ? null : JSON.stringify(record.effort);
    const oldEffort = metadataText(existing?.effort);
    if (existingStop !== null && record.stopReason !== null && oldEffort !== null &&
        newEffort !== null && oldEffort !== newEffort) conflicts.push('effort');
    const effort = conflicts.includes('effort') ? null
      : useIncoming ? newEffort : oldEffort ?? (record.stopReason === null ? null : newEffort);
    ensureSession.run(record.sessionId, record.sessionId === record.ownerSessionId ? record.entrypoint : null);
    ensureSession.run(record.ownerSessionId, record.entrypoint);
    if (stop !== null) {
      chooseTranscript.run(owner.sessionId);
      if (owner.conflicted) chooseTranscript.run(record.ownerSessionId);
    }
    const saved = putResponse.get({
      $messageId: record.messageId,
      $providerId: metadataText(existing?.provider_request_id) ?? record.providerRequestId,
      $ownerId: owner.sessionId,
      $explicit: Number(owner.explicit),
      $ownerConflict: Number(owner.conflicted),
      $agentId: useIncoming ? record.agentId : existing?.agent_id ?? null,
      $scope: useIncoming ? record.scope : existing?.scope ?? 'unknown',
      $requestedModel: useIncoming ? record.requestedModel : existing?.requested_model ?? record.requestedModel,
      $model: useIncoming ? record.reportedModel : existing?.reported_model ?? record.reportedModel,
      $effort: effort,
      $observedAt: useIncoming ? record.observedAt : existing?.observed_at ?? record.observedAt,
      $stop: stop,
      $usage: JSON.stringify(usage),
      $conflicts: JSON.stringify(conflicts),
      $projectPath: useIncoming ? record.projectPath : existing?.project_path ?? record.projectPath,
      $clientVersion: useIncoming ? record.clientVersion : existing?.client_version ?? record.clientVersion,
      $sourcePath: useIncoming ? path : existing?.source_path ?? path,
      $sourceRecordId: useIncoming ? record.sourceRecordId : existing?.source_record_id ?? record.sourceRecordId,
    });
    if (typeof saved?.id !== 'number') throw new Error('Could not store transcript response identity.');
    addMembership.run(saved.id, record.sessionId);
    addMembership.run(saved.id, record.ownerSessionId);
    if (record.sessionId === record.ownerSessionId) addOrigin.run(saved.id, record.sessionId, path);
    if (newEffort !== null) addEffort.run(saved.id, newEffort);
    if (verifiedTranscriptEffort(record)) verifyEffort.run(saved.id);
    let complete = !!record.completeTools;
    if (record.sourceRecordId && fragment.get(saved.id,record.sourceRecordId,
      JSON.stringify(record.proposals.map(t=>[t.id,t.name]).sort()))?.conflict) complete=false;
    for (const tool of record.proposals) {
      const prior=disagreement.get(saved.id,tool.id);
      if (prior && prior.name!==tool.name) complete=false;
      addProposal.run(saved.id, tool.id, tool.name, tool.size);
    }
    if (record.textSize && record.sourceRecordId) addText.run(saved.id, record.sourceRecordId, record.textSize);
    coverage.run(saved.id,+complete,record.entrypoint);
    if (record.details) sent.details(record.messageId, record.details);
    return existingStop === null && stop !== null ? 1 : 0;
  };
}
