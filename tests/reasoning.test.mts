import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { URL } from 'node:url';
import type { StepObservation } from '../core/observations.ts';
import { appendBatch, openLedger, report } from '../helper/ledger.mts';
import { enrichReasoning } from '../helper/reasoning.mts';

const sessionId = 'recorded-session';

function step(index: number, proposedTools: string[], agentId: string | null = null): StepObservation {
  return {
    kind: 'step', turnId: 'live-turn', index, agentId, proposedTools,
    requestedModel: 'test-model', reportedModel: 'test-model', effort: agentId ? 'low' : 'high',
    startedAt: 1, endedAt: 2, stopReason: proposedTools.length ? 'tool_use' : 'end_turn',
    usage: { input: 2, cacheRead: 10, cacheWrite: 5, output: 100, reasoning: null },
  };
}

function receipt(id: string, tools: string[], reasoning: number, agentId: string | null = null, output = 100) {
  return {
    type: 'assistant', sessionId, agentId, isSidechain: agentId !== null, requestId: `provider-${id}`,
    message: {
      id, model: 'test-model', stop_reason: 'tool_use',
      content: tools.map(tool => ({ type: 'tool_use', id: tool })),
      usage: { input_tokens: 2, cache_read_input_tokens: 10, cache_creation_input_tokens: 5,
        output_tokens: output, output_tokens_details: { thinking_tokens: reasoning } },
    },
  };
}

function scratch(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), 'cc-insights-reasoning-'));
  const files: string[] = [];
  t.after(() => {
    for (const file of files) rmSync(file, { force: true });
    rmdirSync(directory);
  });
  return (name: string) => {
    const file = join(directory, name);
    files.push(file);
    return file;
  };
}

function saveTranscript(path: string, records: unknown[]) {
  writeFileSync(path, records.map(record => JSON.stringify(record)).join('\n') + '\n', 'utf8');
}

test('upgrading a v1 ledger enriches only completed responses with a one-to-one tool join', async t => {
  const file = scratch(t);
  const ledger = file('fixture.sqlite');
  const transcript = file('fixture.jsonl');
  const legacyDb = new DatabaseSync(ledger);
  try {
    legacyDb.exec(readFileSync(new URL('../db/migrations/001-ledger.sql', import.meta.url), 'utf8'));
    legacyDb.exec('PRAGMA user_version = 1');
    appendBatch(legacyDb, { version: 1, sessionId, entrypoint: 'terminal', observations: [
      step(0, ['read', 'search']), step(1, ['child-read'], 'child'), step(2, []), step(3, ['mismatch']),
      step(4, ['ambiguous']), step(5, ['wrong-loop']),
    ] });
  } finally {
    legacyDb.close();
  }

  const toolLess = receipt('tool-less', [], 20);
  toolLess.message.stop_reason = 'end_turn';
  saveTranscript(transcript, [
    receipt('first', ['read'], 57), receipt('first', ['search'], 57),
    receipt('second', ['child-read'], 0, 'child'), toolLess,
    receipt('changed-output', ['mismatch'], 1, null, 101),
    receipt('one', ['ambiguous'], 1), receipt('two', ['ambiguous'], 2),
    receipt('another-loop', ['wrong-loop'], 1, 'other-child'),
  ]);
  const db = openLedger(ledger);
  try {
    assert.deepEqual(await enrichReasoning(db, sessionId, [transcript]), {
      transcriptResponses: 7, matched: 2, added: 2, unchanged: 0, conflicts: 0, remainingUnknown: 4,
    });
    assert.equal((await enrichReasoning(db, sessionId, [transcript, transcript])).unchanged, 2);
    const result = report(db, sessionId);
    assert.equal(result.totals.requests, 6);
    assert.equal(result.totals.processed_tokens, 702);
    assert.equal(result.totals.output_tokens, 600);
    assert.equal(result.totals.exact_reasoning, 2);
    assert.equal(result.totals.known_reasoning, 57);
    assert.equal(result.totals.reasoning_share, 57 / 200);
    assert.deepEqual(result.effort.map(group => [group.effort, group.scope, group.exact_reasoning, group.known_reasoning]),
      [[null, 'main', 1, 57], [null, 'subagent', 1, 0]]);
    const observed = db.prepare('SELECT observed_effort, effort_resolver_version FROM ledger_requests WHERE step_index = 0').get();
    assert.equal(observed?.observed_effort, 'high');
    assert.equal(observed?.effort_resolver_version, 1);
    assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, 1);
    assert.equal(db.prepare('SELECT version FROM ledger_migrations').get()?.version, 2);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM requests WHERE reasoning_source = 'transcript_tool_use_ids'").get()?.count, 2);
  } finally {
    db.close();
  }
});

test('contradictory final receipts cannot turn an unknown count into an exact one', async t => {
  const file = scratch(t);
  const transcript = file('one.jsonl');
  const corrected = file('two.jsonl');
  const db = openLedger(':memory:');
  try {
    appendBatch(db, { version: 1, sessionId, entrypoint: 'terminal', observations: [
      step(0, ['valid']), step(1, ['duplicate-final']),
    ] });
    saveTranscript(transcript, [
      receipt('first', ['valid'], 3), receipt('second', ['duplicate-final'], 4),
      receipt('second', ['duplicate-final'], 5),
    ]);
    assert.equal((await enrichReasoning(db, sessionId, [transcript])).added, 1);
    saveTranscript(corrected, [receipt('first', ['valid'], 2)]);
    assert.equal((await enrichReasoning(db, sessionId, [corrected])).conflicts, 1);
    assert.equal((await enrichReasoning(db, sessionId, [transcript])).remainingUnknown, 2);
    assert.equal(report(db, sessionId).totals.known_reasoning, null);
    assert.equal(db.prepare('SELECT reasoning_issue FROM requests WHERE step_index = 0').get()?.reasoning_issue, 'conflict');
  } finally {
    db.close();
  }
});

test('a later contradictory block invalidates an already exact count', async t => {
  const file = scratch(t);
  const transcript = file('changed.jsonl');
  const db = openLedger(':memory:');
  const first = receipt('initial', ['read'], 57);
  try {
    appendBatch(db, { version: 1, sessionId, entrypoint: 'terminal', observations: [step(0, ['read'])] });
    saveTranscript(transcript, [first]);
    assert.equal((await enrichReasoning(db, sessionId, [transcript])).added, 1);
    assert.equal(report(db, sessionId).totals.known_reasoning, 57);
    saveTranscript(transcript, [first, receipt('initial', ['read'], 58)]);
    assert.equal((await enrichReasoning(db, sessionId, [transcript])).conflicts, 1);
    assert.equal((await enrichReasoning(db, sessionId, [transcript])).remainingUnknown, 1);
    assert.equal(report(db, sessionId).totals.exact_reasoning, 0);
    const row = db.prepare('SELECT reasoning_tokens, reasoning_issue FROM requests').get();
    assert.equal(row?.reasoning_tokens, null);
    assert.equal(row?.reasoning_issue, 'conflict');
  } finally {
    db.close();
  }
});

test('a later response sharing a tool ID invalidates a previously unique match', async t => {
  const file = scratch(t);
  const transcript = file('ambiguous.jsonl');
  const db = openLedger(':memory:');
  const first = receipt('initial', ['read'], 57);
  try {
    appendBatch(db, { version: 1, sessionId, entrypoint: 'terminal', observations: [step(0, ['read'])] });
    saveTranscript(transcript, [first]);
    assert.equal((await enrichReasoning(db, sessionId, [transcript])).added, 1);
    saveTranscript(transcript, [first, receipt('other-request', ['read'], 57)]);
    assert.equal((await enrichReasoning(db, sessionId, [transcript])).conflicts, 1);
    assert.equal((await enrichReasoning(db, sessionId, [transcript])).conflicts, 0);
    assert.equal(report(db, sessionId).totals.exact_reasoning, 0);
  } finally { db.close(); }
});
