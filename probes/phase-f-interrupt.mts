import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';

const [packageDir, claude = 'claude'] = process.argv.slice(2);
if (!packageDir) throw new Error('Usage: node probes/phase-f-interrupt.mts <unpacked-plugin> <claude-executable>');
const sessionId = randomUUID();
const ledgerDir = mkdtempSync(join(tmpdir(), 'cc insights interrupt '));
const child = spawn(claude, [
  '--print', '--verbose', '--input-format', 'stream-json', '--output-format', 'stream-json', '--include-partial-messages',
  '--plugin-dir', resolve(packageDir), '--setting-sources', 'project', '--strict-mcp-config', '--no-session-persistence',
  '--session-id', sessionId, '--model', 'sonnet', '--effort', 'low', '--tools', '', '--max-budget-usd', '0.20',
], { timeout: 45_000, env: { ...process.env, CC_INSIGHTS_DATA_DIR: ledgerDir, CC_INSIGHTS_NODE: process.execPath } });
child.stderr.resume();
const lines = createInterface({ input: child.stdout });
const send = (packet: object) => child.stdin.write(JSON.stringify(packet) + '\n');
const control = (id: string, subtype: string) => send({
  type: 'control_request', request_id: id, request: { subtype, ...(subtype === 'initialize' ? { hooks: {} } : {}) },
});
let gotTheFirstToken = false;
let interrupted = false;
let finished = false;
await new Promise<void>((complete, fail) => {
  child.once('error', fail);
  child.once('close', (code, signal) => {
    if (signal || !finished || !interrupted) fail(new Error(`The interrupted turn did not complete (code ${code}, signal ${signal}).`));
    else complete();
  });
  lines.on('line', line => {
    const packet = JSON.parse(line);
    if (packet.type === 'control_response' && packet.response.request_id === 'init') {
      if (packet.response.subtype !== 'success') { fail(new Error('Claude failed to initialize.')); return; }
      send({
        type: 'user', parent_tool_use_id: null,
        message: { role: 'user', content: [{ type: 'text', text: 'Write the integers from 1 to 2000, one per line. Use no tools and do not abbreviate.' }] },
      });
    } else if (packet.type === 'stream_event' && packet.event?.type === 'content_block_delta' &&
        packet.event.delta?.type === 'text_delta' && !gotTheFirstToken) {
      gotTheFirstToken = true;
      control('interrupt', 'interrupt');
    } else if (packet.type === 'control_response' && packet.response.request_id === 'interrupt') {
      interrupted = packet.response.subtype === 'success';
    } else if (packet.type === 'result') {
      finished = true;
      child.stdin.end();
    }
  });
  control('init', 'initialize');
}).catch(error => {
  child.kill();
  throw error;
});

const db = new DatabaseSync(join(ledgerDir, 'insights.sqlite'), { readOnly: true });
try {
  const reason = db.prepare('SELECT reason FROM turns WHERE session_id = ? AND agent_key = ?').get(sessionId, '')?.reason;
  assert.ok(reason === 'interrupted' || reason === 'aborted', `expected a cancelled turn, found ${reason}`);
  const requests = db.prepare('SELECT COUNT(*) AS count FROM ledger_requests WHERE session_id = ?').get(sessionId)?.count;
  assert.equal(requests, 0, 'interrupted output stayed out of completed-request totals');
  console.log(JSON.stringify({ ledgerDir, reason, completedRequests: requests, interruptedAfterText: gotTheFirstToken }));
} finally { db.close(); }
