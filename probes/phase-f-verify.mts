import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { ComparisonDefinition } from '../core/comparisons.ts';

const [packageDir, ledgerDir, sessionId] = process.argv.slice(2);
if (!packageDir || !ledgerDir || !sessionId) {
  throw new Error('Usage: node probes/phase-f-verify.mts <unpacked-plugin> <probe-ledger-dir> <probe-session-id>');
}
const helper = resolve(packageDir, 'helper', 'main.mts');
const data = resolve(ledgerDir);
const db = new DatabaseSync(join(data, 'insights.sqlite'), { readOnly: true });

function command(operation: string, args: string[], input?: string, database = data) {
  const result = spawnSync(process.execPath, [helper, operation, ...args], {
    env: { ...process.env, CC_INSIGHTS_DATA_DIR: database }, input, encoding: 'utf8', timeout: 15_000,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr.trim() || `${operation} failed.`);
  return result.stdout.trim();
}

function period(start: number, end: number) {
  return { start: new Date(start).toISOString(), end: new Date(end).toISOString() };
}

try {
  const main = db.prepare(`
    SELECT effort, ended_at, output_tokens FROM ledger_requests WHERE session_id = ? AND scope = 'main'
    ORDER BY ended_at, id
  `).all(sessionId);
  const low = main.filter(row => row.effort === 'low');
  const high = main.filter(row => row.effort === 'high');
  const first = low[0]?.ended_at, boundary = high[0]?.ended_at, last = high.at(-1)?.ended_at;
  assert.ok(typeof first === 'number' && typeof boundary === 'number' && typeof last === 'number',
    'the probe recorded verified low and high main requests');
  assert.ok(low.every(row => typeof row.ended_at === 'number' && row.ended_at < boundary));
  assert.ok(db.prepare("SELECT 1 FROM ledger_requests WHERE session_id = ? AND scope = 'subagent'").get(sessionId));
  assert.ok(db.prepare("SELECT 1 FROM tool_calls WHERE session_id = ? AND name = 'Read' AND outcome = 'execution_error'").get(sessionId));

  const reopened = JSON.parse(command('report', [sessionId]));
  const requests = command('export', [sessionId]);
  const rows = requests.split('\n').map(line => JSON.parse(line));
  assert.equal(rows.length, reopened.totals.requests);
  assert.equal(new Set(rows.map(row => row.id)).size, rows.length);
  assert.equal(rows.reduce((sum, row) => sum + (row.output_tokens ?? 0), 0), reopened.totals.output_tokens);

  const definition: ComparisonDefinition = {
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', sessionId,
    baseline: period(first - 1, boundary), current: period(boundary, last + 1),
    comparable: { model: 'claude-sonnet-5-5', scope: 'main', effortEvidence: 'verified' }, metric: 'output',
  };
  const evidenceDir = mkdtempSync(join(data, 'phase-f-exports-'));
  const name = `Phase F ${new Date().toISOString()}`;
  command('save-comparison', [name, '-'], JSON.stringify(definition));
  const comparisonPath = join(evidenceDir, 'comparison.json');
  command('export-comparison', [name, comparisonPath]);
  const unusedLedger = join(evidenceDir, 'unused-ledger');
  const replay = JSON.parse(command('replay-comparison', [comparisonPath], undefined, unusedLedger));
  assert.equal(existsSync(unusedLedger), false, 'comparison replay used only its exported records');
  const current = replay.summary.comparable.current, baseline = replay.summary.comparable.baseline;
  const output = (group: typeof main) => group.reduce((sum, row) => sum + Number(row.output_tokens ?? 0), 0);
  assert.equal(replay.matchesExport, true);
  assert.deepEqual([baseline.requests, baseline.output_tokens, current.requests, current.output_tokens],
    [low.length, output(low), high.length, output(high)]);
  const requestPath = join(evidenceDir, 'requests.jsonl');
  writeFileSync(requestPath, requests + '\n', { encoding: 'utf8', flag: 'wx' });
  console.log(JSON.stringify({ requests: rows.length, output: reopened.totals.output_tokens,
    processed: reopened.totals.processed_tokens, exactReasoning: reopened.totals.exact_reasoning,
    low: low.length, high: high.length, replayed: replay.matchesExport, comparisonPath, requestPath }, null, 2));
} finally { db.close(); }
