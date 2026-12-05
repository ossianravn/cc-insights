import assert from 'node:assert/strict';
import { DatabaseSync, type SQLOutputValue } from 'node:sqlite';
import { databasePath, report } from '../helper/ledger.mts';
import { readTranscript } from '../helper/transcript.mts';

const [baselinePath, sessionId, ...transcripts] = process.argv.slice(2);
if (!baselinePath || !sessionId || !transcripts.length) {
  throw new Error('Usage: node probes/verify-reasoning.mts <baseline.sqlite> <session-id> <probe-transcript.jsonl> [more transcripts]');
}

const receipts = await readTranscript(sessionId, transcripts);
assert.ok(receipts.length, 'The selected probe transcript must contain model responses.');
const byLoop = new Map<string | null, { requests: number; processed: number; output: number }>();
for (const receipt of receipts) {
  const [signature] = receipt.finalUsage;
  assert.ok(signature && receipt.finalUsage.size === 1, 'Expected one finalized usage tuple per probe response.');
  const values: unknown = JSON.parse(signature);
  assert.ok(Array.isArray(values));
  const [, , input, read, write, output] = values;
  assert.ok(typeof input === 'number' && typeof read === 'number' && typeof write === 'number' && typeof output === 'number');
  const loop = byLoop.get(receipt.agentId) ?? { requests: 0, processed: 0, output: 0 };
  loop.requests += 1;
  loop.processed += input + read + write + output;
  loop.output += output;
  byLoop.set(receipt.agentId, loop);
}

function stableTotals(row: Partial<Record<'model' | 'effort' | 'scope' | 'requests' | 'processed_tokens' | 'output_tokens', SQLOutputValue>>) {
  return {
    model: row.model, effort: row.effort, scope: row.scope,
    requests: row.requests, processed_tokens: row.processed_tokens, output_tokens: row.output_tokens,
  };
}

const before = new DatabaseSync(baselinePath, { readOnly: true });
const after = new DatabaseSync(databasePath(), { readOnly: true });
try {
  const nativeTotalsSql = `
    SELECT COALESCE(reported_model, requested_model) AS model,
           CASE WHEN agent_id IS NULL THEN 'main' ELSE 'subagent' END AS scope,
           COUNT(*) AS requests, SUM(processed_tokens) AS processed_tokens, SUM(output_tokens) AS output_tokens
    FROM requests WHERE session_id = ? GROUP BY model, scope ORDER BY model, scope
  `;
  const expected = before.prepare(nativeTotalsSql).all(sessionId);
  assert.ok(expected.length, 'The pre-migration ledger must contain the selected probe.');
  const result = report(after, sessionId);
  assert.deepEqual(after.prepare(nativeTotalsSql).all(sessionId), expected);

  const rows = after.prepare(`
    SELECT agent_id, COUNT(*) AS requests, SUM(processed_tokens) AS processed, SUM(output_tokens) AS output
    FROM requests WHERE session_id = ? GROUP BY agent_id
  `).all(sessionId);
  assert.equal(rows.length, byLoop.size);
  for (const { agent_id, requests, processed, output } of rows) {
    assert.ok(typeof agent_id === 'string' || agent_id === null);
    assert.deepEqual({ requests, processed, output }, byLoop.get(agent_id));
  }

  const evidence = after.prepare(`
    SELECT requests.agent_id, requests.proposed_tools, requests.reasoning_tokens, requests.reasoning_source,
           request_reasoning.transcript_message_id, request_reasoning.provider_request_id
    FROM requests LEFT JOIN request_reasoning ON request_reasoning.request_id = requests.id
    WHERE requests.session_id = ?
  `).all(sessionId);
  let exact = 0;
  for (const row of evidence) {
    assert.ok(typeof row.proposed_tools === 'string');
    const tools: unknown = JSON.parse(row.proposed_tools);
    assert.ok(Array.isArray(tools));
    if (!tools.length) {
      assert.equal(row.reasoning_tokens, null, 'A response without tool IDs must remain unknown.');
      continue;
    }
    const candidates = receipts.filter(item => item.agentId === row.agent_id &&
      item.tools.size === tools.length && tools.every(id => item.tools.has(id)));
    assert.equal(candidates.length, 1, 'Expected one transcript match for each tool-bearing probe response.');
    const [receipt] = candidates;
    assert.ok(receipt && receipt.reasoning !== null && !receipt.conflicted);
    assert.equal(row.transcript_message_id, receipt.messageId);
    assert.equal(row.provider_request_id, receipt.providerRequestId);
    assert.equal(row.reasoning_tokens, receipt.reasoning);
    assert.equal(row.reasoning_source, 'transcript_tool_use_ids');
    exact += 1;
  }
  assert.equal(result.totals.exact_reasoning, exact);
  process.stdout.write(JSON.stringify({
    verified: true,
    requests: result.totals.requests,
    exact,
    unknown: result.totals.requests - exact,
    effort: result.effort.map(group => ({ ...stableTotals(group), exact_reasoning: group.exact_reasoning,
      known_reasoning: group.known_reasoning, reasoning_share: group.reasoning_share })),
  }, null, 2) + '\n');
} finally {
  after.close();
  before.close();
}
