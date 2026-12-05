import { lstatSync, readdirSync } from 'node:fs';
import { isAbsolute, join, parse } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { transaction } from './ledger.mts';
import { readTranscript, type TranscriptResponse } from './transcript.mts';

function uniqueToolOwners<T extends { tools: Set<string> }>(responses: readonly T[]) {
  const owners = new Map<string, T | null>();
  for (const response of responses) {
    for (const id of response.tools) {
      owners.set(id, owners.has(id) ? null : response);
    }
  }
  return owners;
}

function readNativeSteps(db: DatabaseSync, sessionId: string) {
  return db.prepare(`
    SELECT id, NULLIF(agent_key, '') AS agent_id, reported_model, stop_reason,
           input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, reasoning_tokens, proposed_tools
    FROM model_steps WHERE session_id = ?
  `).all(sessionId).map(row => {
    const ids: unknown = typeof row.proposed_tools === 'string' ? JSON.parse(row.proposed_tools) : null;
    if (!Array.isArray(ids) || !ids.every(id => typeof id === 'string' && id.length > 0)) {
      throw new Error('Invalid tool proposal identities in a recorded model step.');
    }
    return { row, tools: new Set<string>(ids) };
  });
}

type NativeStep = ReturnType<typeof readNativeSteps>[number];

function finalUsage({ row }: NativeStep) {
  return JSON.stringify([row.reported_model, row.stop_reason, row.input_tokens,
    row.cache_read_tokens, row.cache_write_tokens, row.output_tokens]);
}

function matchedReceipts(responses: TranscriptResponse[], fromTranscript: ReturnType<typeof uniqueToolOwners<TranscriptResponse>>,
  fromNative: ReturnType<typeof uniqueToolOwners<NativeStep>>) {
  const matches = [];
  for (const response of responses) {
    if (response.conflicted || response.reasoning === null || !response.providerRequestId ||
        response.finalUsage.size !== 1) continue;
    const [firstTool] = response.tools;
    if (!firstTool) continue;
    const step = fromNative.get(firstTool);
    if (!step || step.tools.size !== response.tools.size) continue;
    const row = step.row;
    if (typeof row.id !== 'number' || row.agent_id !== response.agentId || row.reasoning_tokens !== null) continue;
    if (![...response.tools].every(id => fromTranscript.get(id) === response && fromNative.get(id) === step)) continue;
    if (!response.finalUsage.has(finalUsage(step))) continue;
    matches.push({
      requestId: row.id, messageId: response.messageId,
      providerRequestId: response.providerRequestId, tokens: response.reasoning,
    });
  }
  return matches;
}

export async function enrichReasoning(db: DatabaseSync, sessionId: string, paths: readonly string[]) {
  if (!db.prepare('SELECT 1 FROM sessions WHERE session_id = ?').get(sessionId)) {
    throw new Error('The transcript session has no live observations in this ledger.');
  }
  const responses = await readTranscript(sessionId, paths);
  return transaction(db, () => {
    const steps = readNativeSteps(db, sessionId);
    const fromTranscript = uniqueToolOwners(responses);
    const fromNative = uniqueToolOwners(steps);
    const matches = matchedReceipts(responses, fromTranscript, fromNative);
    const findEvidence = db.prepare('SELECT * FROM request_reasoning WHERE request_id = ?');
    const findOwner = db.prepare(`
      SELECT request_id FROM request_reasoning WHERE transcript_message_id = ? AND provider_request_id = ?
    `);
    const insert = db.prepare(`
      INSERT INTO request_reasoning (request_id, transcript_message_id, provider_request_id, tokens)
      VALUES (?, ?, ?, ?)
    `);
    const flag = db.prepare('UPDATE request_reasoning SET conflicted = 1 WHERE request_id = ? AND conflicted = 0');
    const recordConflict = db.prepare(`
      INSERT INTO reasoning_conflict_receipts (request_id, receipt) VALUES (?, ?) ON CONFLICT DO NOTHING
    `);
    let added = 0;
    let unchanged = 0;
    let conflicts = 0;
    const byMessage = new Map(responses.map(receipt => [receipt.messageId, receipt]));
    for (const step of steps) {
      if (typeof step.row.id !== 'number') continue;
      const current = findEvidence.get(step.row.id);
      if (!current || typeof current.transcript_message_id !== 'string') continue;
      const receipt = byMessage.get(current.transcript_message_id);
      const overlaps = [...step.tools].map(id => fromTranscript.get(id));
      const ambiguous = [...step.tools].some(id => fromNative.get(id) === null) ||
        overlaps.some(owner => owner === null || (owner !== undefined && owner.messageId !== current.transcript_message_id));
      const contradicts = receipt && (receipt.conflicted ||
        (receipt.providerRequestId !== null && receipt.providerRequestId !== current.provider_request_id) ||
        [...receipt.reportedReasoning].some(tokens => tokens !== current.tokens) ||
        (receipt.finalUsage.size > 0 && !receipt.finalUsage.has(finalUsage(step))));
      if (!ambiguous && !contradicts) continue;
      recordConflict.run(step.row.id, JSON.stringify({
        messageId: receipt?.messageId ?? current.transcript_message_id,
        providerRequestId: receipt?.providerRequestId ?? null,
        counts: [...(receipt?.reportedReasoning ?? [])].sort((a, b) => a - b),
        ambiguous,
      }));
      conflicts += Number(flag.run(step.row.id).changes);
    }
    for (const { requestId, messageId, providerRequestId, tokens } of matches) {
      const current = findEvidence.get(requestId);
      if (current) {
        if (current.conflicted === 0 && current.transcript_message_id === messageId &&
            current.provider_request_id === providerRequestId && current.tokens === tokens) {
          unchanged += 1;
        } else if (current.conflicted === 0) {
          recordConflict.run(requestId, JSON.stringify({ messageId, providerRequestId, counts: [tokens] }));
          conflicts += Number(flag.run(requestId).changes);
        }
      } else if (findOwner.get(messageId, providerRequestId)) {
        conflicts += 1;
      } else {
        insert.run(requestId, messageId, providerRequestId, tokens);
        added += 1;
      }
    }
    const remainingUnknown = db.prepare(`
      SELECT COUNT(*) AS count FROM requests WHERE session_id = ? AND reasoning_tokens IS NULL
    `).get(sessionId)?.count;
    return { transcriptResponses: responses.length, matched: matches.length, added, unchanged, conflicts, remainingUnknown };
  });
}

export function activeSessionTranscripts(path: string) {
  const { dir, name, ext } = parse(path);
  if (!isAbsolute(path) || ext.toLowerCase() !== '.jsonl') throw new Error('Expected the active session’s absolute JSONL path.');
  const children = join(dir, name, 'subagents');
  const stat = lstatSync(children, { throwIfNoEntry: false });
  if (!stat?.isDirectory()) return [path];
  return [path, ...readdirSync(children, { withFileTypes: true })
    .filter(entry => entry.isFile() && /^agent-[^/\\]+\.jsonl$/i.test(entry.name))
    .map(entry => join(children, entry.name))];
}
