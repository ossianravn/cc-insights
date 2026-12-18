import type { TokenUsage } from '../core/observations.ts';
import { isObject } from './protocol.mts';
import { parseSentRecord, responseDetails, type ResponseDetails, type SentRecord } from './sent.mts';
import { contentSize, metadataText, reportedUsage, transcriptProposals } from './transcript-schema.mts';

// 5: the records of what was sent (request settings, request shapes, setup, compaction, cost).
// 6: the experiment marker of a session.
export const transcriptParserVersion = 6;
type Scope = 'main' | 'subagent' | 'unknown';

export type HistoryResponse = {
  kind: 'response';
  sessionId: string;
  ownerSessionId: string;
  explicitOwner: boolean;
  agentId: string | null;
  scope: Scope;
  entrypoint: string | null;
  messageId: string;
  providerRequestId: string | null;
  sourceRecordId: string | null;
  projectPath: string | null;
  clientVersion: string | null;
  requestedModel: string | null;
  reportedModel: string;
  effort: string | number | null;
  observedAt: number | null;
  stopReason: string | null;
  usage: TokenUsage;
  invalidReasoning: boolean;
  completeTools?: boolean;
  // Characters, never the text itself.
  textSize: number;
  proposals: { id: string; name: string | null; size: number }[];
  details: ResponseDetails | null;
};

export type HistoryTools = {
  kind: 'tools';
  sessionId: string;
  agentId: string | null;
  // An outcome is missing where the row only holds more of a result, such as the text of a skill.
  results: { id: string; outcome: 'succeeded' | 'reported_error' | null; size: number }[];
};

export type HistoryRecord = HistoryResponse | HistoryTools | SentRecord;

function recordedEffort(value: unknown): string | number | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return value;
  const label = metadataText(value);
  if (label === 'auto' || label === 'unset' || label === 'unknown') return null;
  return label;
}

export function verifiedTranscriptEffort(row: HistoryResponse): boolean {
  // The headless terminal probe compared this receipt field against the actual outbound effort.
  return row.clientVersion === '2.1.337' && row.entrypoint === 'sdk-cli' && row.scope === 'main' &&
    row.reportedModel === 'claude-sonnet-5-5' && row.effort !== null && row.stopReason !== null &&
    row.providerRequestId !== null;
}

function response(row: Record<string, unknown>, message: Record<string, unknown>, sessionId: string): HistoryResponse | null {
  const messageId = metadataText(message.id);
  const reportedModel = metadataText(message.model);
  if (!messageId || !reportedModel || reportedModel === '<synthetic>' || row.isApiErrorMessage === true) return null;
  const requestSessionId = metadataText(row.requestSessionId);
  const agentId = metadataText(row.agentId);
  const timestamp = typeof row.timestamp === 'string' ? Date.parse(row.timestamp) : Number.NaN;
  const scope = row.isSidechain === true || agentId !== null ? 'subagent' : row.isSidechain === false ? 'main' : 'unknown';
  const tools = transcriptProposals(message.content);
  const completeTools = Array.isArray(message.content) && !tools.invalidId &&
    message.content.every(b => isObject(b) && !!metadataText(b.type));
  return {
    kind: 'response', sessionId, ownerSessionId: requestSessionId ?? sessionId, explicitOwner: requestSessionId !== null,
    agentId, scope, entrypoint: metadataText(row.entrypoint), messageId, providerRequestId: metadataText(row.requestId),
    sourceRecordId: metadataText(row.uuid), projectPath: metadataText(row.cwd), clientVersion: metadataText(row.version),
    requestedModel: metadataText(row.requestedModel), reportedModel,
    effort: recordedEffort(row.effort), observedAt: Number.isSafeInteger(timestamp) && timestamp >= 0 ? timestamp : null,
    stopReason: metadataText(message.stop_reason), ...reportedUsage(message.usage),
    proposals: tools.proposals, textSize: tools.text, completeTools, details: responseDetails(row, message.usage),
  };
}

export function parseHistoryRecord(line: string): HistoryRecord | 'invalid' | null {
  let row: unknown;
  try {
    row = JSON.parse(line);
  } catch {
    return 'invalid';
  }
  if (!isObject(row)) return null;
  if (!isObject(row.message)) return parseSentRecord(row);
  const sessionId = metadataText(row.sessionId);
  if (!sessionId) return null;
  if (row.type === 'assistant') return response(row, row.message, sessionId);
  if (row.type !== 'user') return null;
  const results: HistoryTools['results'] = [];
  for (const block of Array.isArray(row.message.content) ? row.message.content : []) {
    if (!isObject(block) || block.type !== 'tool_result') continue;
    const id = metadataText(block.tool_use_id);
    if (id && (block.is_error === undefined || typeof block.is_error === 'boolean')) {
      results.push({ id, outcome: block.is_error === true ? 'reported_error' : 'succeeded', size: contentSize(block.content) });
    }
  }
  const source = row.isMeta === true ? metadataText(row.sourceToolUseID) : null;
  if (!results.length && source) results.push({ id: source, outcome: null, size: contentSize(row.message.content) });
  return results.length ? { kind: 'tools', sessionId, agentId: metadataText(row.agentId), results } : null;
}
