import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { isObject } from './protocol.mts';
import { reportedUsage, transcriptProposals } from './transcript-schema.mts';

export type TranscriptResponse = {
  messageId: string;
  providerRequestId: string | null;
  agentId: string | null;
  tools: Set<string>;
  finalUsage: Set<string>;
  reasoning: number | null;
  reportedReasoning: Set<number>;
  conflicted: boolean;
};

function collectUsage(response: TranscriptResponse, message: Record<string, unknown>) {
  const { model, stop_reason: stopReason, usage } = message;
  if (typeof model !== 'string' || typeof stopReason !== 'string' || !isObject(usage)) return;
  const { usage: values, invalidReasoning } = reportedUsage(usage);
  const { input, cacheRead: read, cacheWrite: write, output, reasoning } = values;
  if (input === null || read === null || write === null || output === null) return;
  response.finalUsage.add(JSON.stringify([model, stopReason, input, read, write, output]));
  if (reasoning !== null) response.reportedReasoning.add(reasoning);

  if (invalidReasoning || (reasoning !== null && response.reasoning !== null && response.reasoning !== reasoning)) {
    response.conflicted = true;
    return;
  }
  if (reasoning !== null) response.reasoning = reasoning;
}

function collectResponse(responses: Map<string, TranscriptResponse>, row: Record<string, unknown>) {
  if (!isObject(row.message) || row.isApiErrorMessage === true) return;
  const { id, content } = row.message;
  if (typeof id !== 'string' || id.length === 0) return;

  const agentId = row.isSidechain === true && typeof row.agentId === 'string' ? row.agentId : null;
  const knownLoop = agentId
    ? row.isSidechain === true
    : row.isSidechain === false && (row.agentId === null || row.agentId === undefined);
  const response = responses.get(id) ?? {
    messageId: id, providerRequestId: null, agentId, tools: new Set<string>(),
    finalUsage: new Set<string>(), reasoning: null, reportedReasoning: new Set<number>(), conflicted: false,
  };
  if (!knownLoop || response.agentId !== agentId) response.conflicted = true;
  if (typeof row.requestId === 'string' && row.requestId.length > 0) {
    if (response.providerRequestId !== null && response.providerRequestId !== row.requestId) {
      response.conflicted = true;
    }
    response.providerRequestId = row.requestId;
  }
  const { proposals, invalidId } = transcriptProposals(content);
  for (const proposal of proposals) response.tools.add(proposal.id);
  response.conflicted ||= invalidId;
  collectUsage(response, row.message);
  responses.set(id, response);
}

export async function readTranscript(sessionId: string, paths: readonly string[]): Promise<TranscriptResponse[]> {
  const responses = new Map<string, TranscriptResponse>();
  for (const path of paths) {
    const lines = createInterface({ input: createReadStream(path, { encoding: 'utf8' }), crlfDelay: Infinity });
    let lineNumber = 0;
    for await (const line of lines) {
      lineNumber += 1;
      if (line.trim() === '') continue;
      let row: unknown;
      try {
        row = JSON.parse(line);
      } catch {
        throw new Error(`The selected transcript has invalid JSON at line ${lineNumber}.`);
      }
      if (isObject(row) && row.type === 'assistant' && row.sessionId === sessionId) {
        collectResponse(responses, row);
      }
    }
  }
  return [...responses.values()];
}
