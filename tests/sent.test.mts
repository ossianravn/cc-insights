import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { DatabaseSync } from 'node:sqlite';

const folder = join(import.meta.dirname, '..', 'helper');
const secret = 'WORDINGMARKER';

// A history in which the client is updated once. With the update: a tool definition grows, a tool is added
// and one is dropped, a section of the system prompt is reworded, and one beta flag replaces another.
const line = (record: object) => JSON.stringify(record) + '\n';
const stamp = (minute: number) => new Date(Date.UTC(2026, 10, 1, 9, 0) + minute * 60_000).toISOString();
const tool = (name: string, description: string) => ({ name, description, input_schema: { type: 'object', properties: {} } });
const system = (guidance: string) => [
  { type: 'text', text: 'You are a synthetic agent.' },
  { type: 'text', text: `Opening words ${secret}.\n\n# Harness\nLine one.\n${guidance}\nLine three.\n\n# Memory\nNotes for ${secret}.` },
];
const shapes = {
  aaaaaaaaaaaaaaaa: { system: system('Ask before you delete.'), tools: [
    tool('Bash', `Runs a command. ${secret}`), tool('Read', 'Reads a file.'), tool('OldTool', 'Goes away.'),
    tool('mcp__files__search', 'Searches files.')] },
  bbbbbbbbbbbbbbbb: { system: system('Ask before you delete or overwrite.'), tools: [
    tool('Bash', `Runs a command. ${secret}\nNever run it twice.`), tool('Read', 'Reads a file.'), tool('NewTool', 'Arrives.'),
    tool('mcp__files__search', 'Searches files.')] },
};

function history(requests = 240) {
  let text = '';
  const session = 'conversation-one';
  text += line({ type: 'attachment', sessionId: session, timestamp: stamp(0), attachment: { type: 'instructions', files: [
    { path: 'C:/project/CLAUDE.md', type: 'Project', content: `Rules. ${secret}` }] } });
  text += line({ type: 'attachment', sessionId: session, timestamp: stamp(0), attachment: { type: 'skill_listing', isInitial: true, skillCount: 2,
    content: `- one: ${secret}\n- two: second`, names: ['one', 'two'], digests: ['d1', 'd2'] } });
  text += line({ type: 'attachment', sessionId: session, timestamp: stamp(0), attachment: { type: 'mcp_instructions_delta',
    addedNames: ['files'], addedBlocks: [`How to search. ${secret}`], removedNames: [] } });
  for (let index = 0; index < requests; index += 1) {
    const later = index >= 100, hash = later ? 'bbbbbbbbbbbbbbbb' : 'aaaaaaaaaaaaaaaa';
    const version = later ? '2.2.0' : '2.1.0', at = stamp(index + 1);
    if (index === 0 || index === 100) {
      text += line({ type: 'api-request-shape', sessionId: session, shapeHash: hash, timestamp: at, version, shape: shapes[hash] });
    }
    if (index === 100) {
      text += line({ type: 'attachment', sessionId: session, timestamp: at, attachment: { type: 'instructions', files: [
        { path: 'C:/project/CLAUDE.md', type: 'Project', content: `Rules, and one more. ${secret}` }] } });
    }
    text += line({ type: 'api-request', id: `request-${index}`, sessionId: session, timestamp: at, version, querySource: 'sdk', shapeHash: hash,
      params: { model: 'claude-sonnet-5-5', betas: ['always-on', later ? 'threads-new' : 'threads-old'], max_tokens: 64000,
        thinking: { type: 'adaptive' }, context_management: { edits: [] }, output_config: { effort: 'high' } },
      cacheControl: [{ path: ['system', 1], value: { type: 'ephemeral', ttl: '1h', scope: 'global' } }, { path: ['messages', 3], value: { type: 'ephemeral', ttl: '1h' } }],
      thread: { type: index ? 'continue' : 'create' }, keep: index });
    text += line({ type: 'assistant', sessionId: session, requestRef: `request-${index}`, requestId: `provider-${index}`, uuid: `row-${index}`,
      isSidechain: false, effort: 'high', version, entrypoint: 'sdk-cli', cwd: 'fixture-project', timestamp: at, promptCacheRequested: '1h',
      message: { id: `message-${index}`, model: 'claude-sonnet-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: `answer ${secret}` }],
        usage: { input_tokens: 20, cache_read_input_tokens: 100, cache_creation_input_tokens: 5, output_tokens: 10, service_tier: 'standard',
          speed: 'standard', cache_creation: { ephemeral_1h_input_tokens: 5, ephemeral_5m_input_tokens: 0 } } } });
  }
  text += line({ type: 'system', subtype: 'compact_boundary', sessionId: session, uuid: 'compaction-one', timestamp: stamp(requests + 1),
    compactMetadata: { trigger: 'auto', preTokens: 150000, postTokens: 9000, durationMs: 4200 } });
  text += line({ type: 'atis-latch', atis: '', sessionId: session }) + line({ type: 'atis-latch', atis: '0123456789abcdef', sessionId: session });
  text += line({ type: 'cost-state', sessionId: session, totalCostUSD: 1.25, totalAPIDuration: 9000, totalLinesAdded: 4, totalLinesRemoved: 1 });
  return text;
}

// A short conversation of ten requests: before the update (numbers below 20) or after it.
function short(number: number) {
  const updated = number >= 20, session = `conversation-${number}`;
  const hash = updated ? 'bbbbbbbbbbbbbbbb' : 'aaaaaaaaaaaaaaaa', version = updated ? '2.2.0' : '2.1.0';
  const start = updated ? 250 + (number - 20) * 12 : -600 + number * 20;
  let text = line({ type: 'api-request-shape', sessionId: session, shapeHash: hash, timestamp: stamp(start), version, shape: shapes[hash] });
  if (number === 10) text += line({ type: 'atis-latch', atis: '', sessionId: session });
  for (let index = 0; index < 10; index += 1) {
    const at = stamp(start + index), id = `${number}-${index}`;
    text += line({ type: 'api-request', id: `request-${id}`, sessionId: session, timestamp: at, version, querySource: 'sdk', shapeHash: hash,
      params: { model: 'claude-sonnet-5-5', betas: ['always-on', updated ? 'threads-new' : 'threads-old'], max_tokens: 64000, thinking: { type: 'adaptive' },
        context_management: { edits: [] }, output_config: { effort: 'high' } } });
    text += line({ type: 'assistant', sessionId: session, requestRef: `request-${id}`, requestId: `provider-${id}`, uuid: `row-${id}`,
      isSidechain: false, effort: 'high', version, entrypoint: 'sdk-cli', cwd: 'fixture-project', timestamp: at,
      message: { id: `message-${id}`, model: 'claude-sonnet-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: 'answer' }],
        usage: { input_tokens: 20, cache_read_input_tokens: 100, cache_creation_input_tokens: 5, output_tokens: 10 } } });
  }
  return text;
}

// Ten short conversations before the update, one long one across it, and twelve short ones after it:
// 460 requests in 23 conversations. The first request of all is at minute -400, the update at minute 101.
function workspace(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'cc-insights-sent-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const data = join(root, 'data'), project = join(root, 'claude', 'projects', 'fixture-project');
  const log = join(project, 'conversation-one.jsonl');
  mkdirSync(project, { recursive: true });
  writeFileSync(log, history());
  for (const number of [10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31]) {
    writeFileSync(join(project, `conversation-${number}.jsonl`), short(number));
  }
  const run = (script: string, args: string[], env: Record<string, string> = {}) => {
    const result = spawnSync(process.execPath, [join(folder, script), ...args], { encoding: 'utf8', env: { ...process.env, CC_INSIGHTS_DATA_DIR: data,
      CLAUDE_CONFIG_DIR: join(root, 'claude'), CC_INSIGHTS_ROOTS: '', CC_INSIGHTS_ARCHIVE: '', CC_INSIGHTS_ARCHIVE_IMAGES: '', TZ: 'UTC', ...env } });
    if (result.error) throw result.error;
    return result;
  };
  // The replies are checked field by field below, so they stay untyped here.
  function json(script: string, args: string[], env: Record<string, string> = {}): any {
    const result = run(script, args, env);
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  }
  const rows = (sql: string, env: Record<string, string> = {}): any[] => json('cli.mts', ['sql', sql], env).rows;
  return { root, data, log, run, json, rows };
}

test('a pass records what was sent with each request, and none of its wording', t => {
  const work = workspace(t);
  const pass = work.json('main.mts', ['collect']);
  assert.equal(pass.index.requests, 460);

  const [request] = work.rows("SELECT * FROM requests WHERE id = 'message-150'");
  assert.deepEqual(
    [request.request_id, request.shape, request.client_version, request.query_source, request.max_tokens, request.effort, request.thinking,
      request.betas, request.cache, request.thread, request.kept_messages, request.speed, request.service_tier, request.cache_write_1h_tokens],
    ['request-150', 'bbbbbbbbbbbbbbbb', '2.2.0', 'sdk', 64000, 'high', '{"type":"adaptive"}',
      '["always-on","threads-new"]', 'system:1h:global messages:1h', 'continue', 150, 'standard', 'standard', 5]);

  assert.deepEqual(work.rows('SELECT hash, system_blocks, tool_count, requests FROM shapes ORDER BY hash'), [
    { hash: 'aaaaaaaaaaaaaaaa', system_blocks: 2, tool_count: 4, requests: 200 },
    { hash: 'bbbbbbbbbbbbbbbb', system_blocks: 2, tool_count: 4, requests: 260 }]);
  assert.deepEqual(work.rows("SELECT kind, name, origin, server FROM shape_parts WHERE shape = 'aaaaaaaaaaaaaaaa' ORDER BY kind, position"), [
    { kind: 'system', name: '1/2 · (start)', origin: null, server: null },
    { kind: 'system', name: '2/2 · (start)', origin: null, server: null },
    { kind: 'system', name: '2/2 · # Harness', origin: null, server: null },
    { kind: 'system', name: '2/2 · # Memory', origin: null, server: null },
    { kind: 'tool', name: 'Bash', origin: 'built in', server: null },
    { kind: 'tool', name: 'Read', origin: 'built in', server: null },
    { kind: 'tool', name: 'OldTool', origin: 'built in', server: null },
    { kind: 'tool', name: 'mcp__files__search', origin: 'mcp', server: 'files' }]);
  // Sizes are those of the text itself.
  assert.equal(work.rows("SELECT size FROM shape_parts WHERE shape = 'aaaaaaaaaaaaaaaa' AND name = '2/2 · # Memory'")[0].size, `# Memory\nNotes for ${secret}.`.length);

  assert.deepEqual(work.rows('SELECT kind, name, size, items FROM setups ORDER BY kind, name, size'), [
    { kind: 'instruction file', name: 'C:/project/CLAUDE.md', size: `Rules. ${secret}`.length, items: null },
    { kind: 'instruction file', name: 'C:/project/CLAUDE.md', size: `Rules, and one more. ${secret}`.length, items: null },
    { kind: 'mcp server', name: 'files', size: `How to search. ${secret}`.length, items: null },
    { kind: 'skills', name: 'listed at the start', size: `- one: ${secret}\n- two: second`.length, items: 2 }]);
  assert.deepEqual(work.rows("SELECT id, requests, compactions, cost_usd, client_versions FROM conversations WHERE id = 'conversation-one'"),
    [{ id: 'conversation-one', requests: 240, compactions: 1, cost_usd: 1.25, client_versions: '2.1.0,2.2.0' }]);
  assert.deepEqual(work.rows('SELECT requests, conversations, shapes FROM days'), [{ requests: 460, conversations: 23, shapes: 2 }]);

  // The identifier Claude Code gave a session, the word that it gave none, and nothing where no record says.
  assert.deepEqual(work.rows('SELECT experiment, count(*) AS conversations, sum(requests) AS requests FROM conversations GROUP BY 1 ORDER BY 1'), [
    { experiment: null, conversations: 21, requests: 210 }, { experiment: '0123456789abcdef', conversations: 1, requests: 240 }, { experiment: 'none', conversations: 1, requests: 10 }]);
  assert.deepEqual(work.rows("SELECT count(*) AS n FROM requests WHERE experiment = 'none'"), [{ n: 10 }]);

  // The ledger holds names, sizes and hashes. The words stay in the log and its copy.
  for (const name of readdirSync(work.data)) {
    if (name.startsWith('insights.sqlite')) assert.equal(readFileSync(join(work.data, name)).includes(secret), false, name);
  }
  // A question cannot write.
  assert.match(work.run('cli.mts', ['sql', 'DELETE FROM main.sent_requests']).stderr, /one SELECT statement/);
  assert.notEqual(work.run('cli.mts', ['sql', "WITH gone AS (SELECT 1) DELETE FROM main.sent_requests"]).status, 0);
  assert.equal(work.rows('SELECT count(*) AS n FROM main.sent_requests')[0].n, 460);
});

test('changes lists what an update brought, in order, and what stopped being sent', t => {
  const work = workspace(t);
  work.json('main.mts', ['collect']);
  const all = work.json('cli.mts', ['changes']);
  assert.deepEqual([all.recordsFrom, all.requestsWithRecords], [stamp(-400).replace('.000Z', 'Z'), 460]);

  // From just before the update: nothing of the first hundred requests is news any more.
  const justBefore = stamp(100.5);
  const since = work.json('cli.mts', ['changes', '--since', justBefore]);
  const seen = since.changes.map((row: any) => [row.kind, row.subject, row.change, row.size_before, row.size_after]);
  const guidance = (text: string) => `# Harness\nLine one.\n${text}\nLine three.\n\n`.length;
  const bash = (text: string) => JSON.stringify(tool('Bash', text)).length;
  assert.deepEqual(seen, [
    ['beta flag', 'threads-new', 'first sent', null, null],
    ['client version', '2.2.0', 'first seen', null, null],
    ['instruction file', 'C:/project/CLAUDE.md', 'changed', `Rules. ${secret}`.length, `Rules, and one more. ${secret}`.length],
    ['system prompt', '2/2 · # Harness', 'changed', guidance('Ask before you delete.'), guidance('Ask before you delete or overwrite.')],
    ['tool', 'Bash', 'changed', bash(`Runs a command. ${secret}`), bash(`Runs a command. ${secret}\nNever run it twice.`)],
    ['tool', 'NewTool', 'added', null, JSON.stringify(tool('NewTool', 'Arrives.')).length],
  ]);
  const changed = since.changes.find((row: any) => row.subject === 'Bash');
  assert.deepEqual([changed.shape_before, changed.shape, changed.client_version, changed.origin], ['aaaaaaaaaaaaaaaa', 'bbbbbbbbbbbbbbbb', '2.2.0', 'built in']);
  assert.equal(since.changes.find((row: any) => row.kind === 'client version').before, '2.1.0');

  // What the update dropped is dated by when it was last sent, with the number of requests that have gone without it.
  const gone = all.changes.filter((row: any) => row.change === 'no longer sent').map((row: any) => [row.kind, row.subject, row.at, row.requests_since, row.conversations_since]);
  assert.deepEqual(gone, [
    ['beta flag', 'threads-old', stamp(100).replace('.000Z', 'Z'), 260, 13],
    ['tool', 'OldTool', stamp(100).replace('.000Z', 'Z'), 260, 13]]);

  assert.deepEqual(work.json('cli.mts', ['changes', '--kind', 'tool', '--kind', 'skill']).counts, { skill: 2, tool: 7 });
  // A date is a whole day in this computer's time, also as the end of a period.
  const update = new Date(since.changes.find((row: any) => row.subject === '2.2.0').at);
  const day = `${update.getFullYear()}-${String(update.getMonth() + 1).padStart(2, '0')}-${String(update.getDate()).padStart(2, '0')}`;
  const thatDay = work.json('cli.mts', ['changes', '--since', day, '--until', day, '--kind', 'client version']);
  assert.ok(thatDay.changes.some((row: any) => row.subject === '2.2.0'));
  const text = work.run('cli.mts', ['changes', '--since', justBefore, '--text']).stdout;
  assert.match(text, /tool\s+Bash {2}changed {2}\d+ → \d+ characters \(\+21\) {2}\[with 2\.2\.0, shape-diff aaaaaaaaaa bbbbbbbbbb\]/);
});

test('shape-diff names what was added, removed and resized, and reads the wording from the log or its copy', t => {
  const work = workspace(t);
  work.json('main.mts', ['collect']);
  const diff = work.json('cli.mts', ['shape-diff', 'aaaaaa', 'bbbbbb']);
  assert.deepEqual(diff.added.map((part: any) => part.name), ['NewTool']);
  assert.deepEqual(diff.removed.map((part: any) => part.name), ['OldTool']);
  assert.deepEqual(diff.changed.map((part: any) => [part.name, part.difference]), [['2/2 · # Harness', 13], ['Bash', 21]]);
  assert.equal(diff.unchanged, 5);
  assert.equal(diff.difference, diff.after.systemSize + diff.after.toolsSize - diff.before.systemSize - diff.before.toolsSize);
  assert.deepEqual(diff.changed[0].wording, ['  Line one.', '- Ask before you delete.', '+ Ask before you delete or overwrite.', '  Line three.']);
  assert.deepEqual(diff.changed[1].wording, [`  Runs a command. ${secret}`, '+ Never run it twice.', '  ']);
  assert.match(work.run('cli.mts', ['shape-diff', 'aaaaaa', 'bbbbbb', '--text']).stdout, /~ tool \(built in\) {2}Bash {2}\d+ → \d+ characters \(\+21\)\n {4} {2}Runs a command/);

  // With the log gone, the copy in the archive is read.
  rmSync(work.log);
  assert.deepEqual(work.json('cli.mts', ['shape-diff', 'aaaaaa', 'bbbbbb']).changed[0].wording, diff.changed[0].wording);
  // With neither, the names and sizes are still there.
  rmSync(join(work.data, 'archive'), { recursive: true });
  const bare = work.json('cli.mts', ['shape-diff', 'aaaaaa', 'bbbbbb']);
  assert.deepEqual(bare.changed.map((part: any) => [part.name, part.difference, part.wording]), [['2/2 · # Harness', 13, undefined], ['Bash', 21, undefined]]);
  assert.match(bare.wording, /only names and sizes/);
  assert.match(work.run('cli.mts', ['shape-diff', 'aaaaaa', 'cccccc']).stderr, /No request shape starts with cccccc/);
});

test('after an upgrade of the parser, a log is read again, from its copy when the log itself is gone', t => {
  const work = workspace(t);
  work.json('main.mts', ['collect']);
  const before = work.rows('SELECT (SELECT count(*) FROM main.sent_requests) AS requests, (SELECT count(*) FROM main.sent_shape_parts) AS parts, (SELECT count(*) FROM main.setup_items) AS setup, (SELECT count(*) FROM requests) AS responses');
  const forget = (statements: string) => {
    const db = new DatabaseSync(join(work.data, 'insights.sqlite'));
    try { db.exec(statements); } finally { db.close(); }
  };
  // As an older parser left it: the log read, nothing of what was sent recorded.
  const older = `UPDATE ingestion_cursors SET parser_version = 4; DELETE FROM sent_requests; DELETE FROM sent_shape_parts; DELETE FROM sent_parts;
    DELETE FROM sent_shapes; DELETE FROM setup_items; DELETE FROM listed_skills; DELETE FROM response_details; DELETE FROM compactions; DELETE FROM session_costs; DELETE FROM session_experiments;`;
  forget(older);
  const again = work.json('main.mts', ['collect']);
  assert.deepEqual([again.index.logs, again.index.readAgain, again.index.requests], [0, 23, 0]);
  assert.deepEqual(work.rows('SELECT (SELECT count(*) FROM main.sent_requests) AS requests, (SELECT count(*) FROM main.sent_shape_parts) AS parts, (SELECT count(*) FROM main.setup_items) AS setup, (SELECT count(*) FROM requests) AS responses'), before);

  forget(older);
  rmSync(work.log);
  const fromCopy = work.json('main.mts', ['collect']);
  assert.equal(fromCopy.index.readAgainFromCopies, 1);
  assert.deepEqual(work.rows('SELECT (SELECT count(*) FROM main.sent_requests) AS requests, (SELECT count(*) FROM main.sent_shape_parts) AS parts, (SELECT count(*) FROM main.setup_items) AS setup, (SELECT count(*) FROM requests) AS responses'), before);
  assert.equal(work.rows("SELECT count(*) AS n FROM requests WHERE shape IS NOT NULL")[0].n, 460);
  assert.equal(work.rows('SELECT count(experiment) AS n FROM requests')[0].n, 250);
  // And once is enough.
  assert.equal(work.json('main.mts', ['collect']).index.readAgainFromCopies, undefined);
});
