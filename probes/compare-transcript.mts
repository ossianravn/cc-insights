import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { databasePath } from '../helper/ledger.mts';

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

type Summary = {
  tools: Set<string>;
  hasExactReasoning: boolean;
  hasProviderRequestId: boolean;
};

const [sessionId, transcriptPath] = process.argv.slice(2);
if (!sessionId || !transcriptPath) {
  throw new Error('Usage: node probes/compare-transcript.mts <probe-session-id> <probe-transcript-path>');
}

// Inspect the explicitly selected synthetic probe only. No transcript content is output.
const transcript = new Map<string, Summary>();
const lines = createInterface({ input: createReadStream(transcriptPath, { encoding: 'utf8' }), crlfDelay: Infinity });
for await (const line of lines) {
  if (line.trim() === '') continue;
  const row: unknown = JSON.parse(line);
  if (!isRecord(row) || row.sessionId !== sessionId || row.type !== 'assistant' || !isRecord(row.message)) continue;
  const { id, usage, content } = row.message;
  if (typeof id !== 'string' || row.isApiErrorMessage === true) continue;

  const response = transcript.get(id) ?? { tools: new Set<string>(), hasExactReasoning: false, hasProviderRequestId: false };
  if (Array.isArray(content)) {
    for (const block of content) {
      if (isRecord(block) && block.type === 'tool_use' && typeof block.id === 'string') {
        response.tools.add(block.id);
      }
    }
  }
  if (isRecord(usage) && isRecord(usage.output_tokens_details)) {
    const count = usage.output_tokens_details.thinking_tokens;
    response.hasExactReasoning ||= typeof count === 'number' && Number.isSafeInteger(count) && count >= 0;
  }
  response.hasProviderRequestId ||= typeof row.requestId === 'string';
  transcript.set(id, response);
}

const db = new DatabaseSync(databasePath(), { readOnly: true });
try {
  const ledger = db.prepare(`
    SELECT proposed_tools FROM requests WHERE session_id = ? AND agent_id IS NULL
  `).all(sessionId);
  const multiStep = db.prepare(`
    SELECT MAX(step_count) AS step_count FROM (
      SELECT COUNT(*) AS step_count FROM requests WHERE session_id = ? AND agent_id IS NULL GROUP BY turn_id
    )
  `).get(sessionId)?.step_count;
  const responses = [...transcript.values()];
  const matchedByToolId = ledger.filter(({ proposed_tools }) => {
    const ids: unknown = typeof proposed_tools === 'string' ? JSON.parse(proposed_tools) : null;
    if (!Array.isArray(ids) || ids.length === 0) return false;
    return responses.filter(response => ids.every(id => response.tools.has(id))).length === 1;
  }).length;
  process.stdout.write(JSON.stringify({
    ledgerMainResponses: ledger.length,
    maxMainResponsesInOneTurn: multiStep,
    transcriptUniqueResponses: responses.length,
    matchesByUniqueToolIds: matchedByToolId,
    transcriptResponsesWithProviderRequestId: responses.filter(response => response.hasProviderRequestId).length,
    transcriptResponsesWithExactReasoning: responses.filter(response => response.hasExactReasoning).length,
  }, null, 2) + '\n');
} finally {
  db.close();
}
