import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { gunzipSync } from 'node:zlib';

const plugin = join(import.meta.dirname, '..');
const line = (record: object) => JSON.stringify(record) + '\n';
const at = (day: number, hour: number, minute = 0, second = 0) => new Date(Date.UTC(2026, 10, day, hour, minute, second)).toISOString();
const tool = (name: string, description: string) => ({ name, description, input_schema: { type: 'object', properties: {} } });
const shapes = {
  aaaaaaaaaaaaaaaa: { system: [{ type: 'text', text: 'You are a synthetic agent.' }], tools: [tool('Bash', 'Runs a command.'), tool('Read', 'Reads a file.')] },
  bbbbbbbbbbbbbbbb: { system: [{ type: 'text', text: 'You are a synthetic agent.' }],
    tools: [tool('Bash', 'Runs a command, and says more about it.'), tool('Read', 'Reads a file.'), tool('mcp__files__search', 'Searches files.')] },
  // Three more wordings of one tool, for the conversations that only the test of variants adds.
  cccccccccccccccc: { system: [{ type: 'text', text: 'You are a synthetic agent.' }], tools: [tool('Bash', 'Runs a command in a sandbox.'), tool('Read', 'Reads a file.')] },
  dddddddddddddddd: { system: [{ type: 'text', text: 'You are a synthetic agent.' }], tools: [tool('Bash', 'Runs a command, as the newer client words it.'), tool('Read', 'Reads a file.')] },
  eeeeeeeeeeeeeeee: { system: [{ type: 'text', text: 'You are a synthetic agent.' }], tools: [tool('Bash', 'Runs a command, in the older client.'), tool('Read', 'Reads a file.')] },
};

type Request = { context: [number, number, number]; output: number; seconds: number; calls?: { id: string; failed: boolean }[]; ends?: boolean; agent?: string; model?: string;
  // Claude Code cut the context down after this request: its own counts of tokens before and after.
  compacted?: [before: number, after: number] };
type Conversation = { id: string; day: number; hour: number; project: string; shape: keyof typeof shapes; requests: Request[]; version?: string; experiment?: string;
  files?: Record<string, string>; skills?: string[]; servers?: Record<string, string> };

// One conversation as Claude Code logs it: what it was set up with, then for each request the record of what was
// sent, the response some seconds later, and the results of its tool calls.
function log(c: Conversation) {
  const start = at(c.day, c.hour), version = c.version ?? '2.1.0';
  let text = line({ type: 'api-request-shape', sessionId: c.id, shapeHash: c.shape, timestamp: start, version, shape: shapes[c.shape] });
  if (c.experiment !== undefined) text += line({ type: 'atis-latch', atis: c.experiment, sessionId: c.id });
  if (c.files) text += line({ type: 'attachment', sessionId: c.id, timestamp: start, attachment: { type: 'instructions',
    files: Object.entries(c.files).map(([path, content]) => ({ path, type: 'Project', content })) } });
  if (c.skills) text += line({ type: 'attachment', sessionId: c.id, timestamp: start, attachment: { type: 'skill_listing', isInitial: true,
    skillCount: c.skills.length, content: c.skills.map(name => `- ${name}`).join('\n'), names: c.skills, digests: c.skills.map(name => `digest-${name}`) } });
  if (c.servers) text += line({ type: 'attachment', sessionId: c.id, timestamp: start, attachment: { type: 'mcp_instructions_delta',
    addedNames: Object.keys(c.servers), addedBlocks: Object.values(c.servers), removedNames: [] } });
  c.requests.forEach((request, index) => {
    const id = `${c.id}-${index}`, model = request.model ?? 'claude-sonnet-5-5';
    const [input, read, write] = request.context;
    text += line({ type: 'api-request', id: `request-${id}`, sessionId: c.id, agentId: request.agent, timestamp: at(c.day, c.hour, index + 1), version,
      querySource: request.agent ? 'agent:builtin:general-purpose' : 'sdk', shapeHash: c.shape,
      params: { model, betas: ['always-on'], max_tokens: 64000, thinking: { type: 'adaptive' }, output_config: { effort: 'high' } } });
    text += line({ type: 'assistant', sessionId: c.id, requestRef: `request-${id}`, requestId: `provider-${id}`, uuid: `row-${id}`,
      isSidechain: Boolean(request.agent), agentId: request.agent, effort: 'high', version, entrypoint: 'sdk-cli', cwd: c.project,
      timestamp: at(c.day, c.hour, index + 1, request.seconds),
      message: { id: `message-${id}`, model, stop_reason: request.ends ? 'end_turn' : 'tool_use',
        content: (request.calls ?? []).map(call => ({ type: 'tool_use', id: call.id, name: 'Read', input: {} })),
        usage: { input_tokens: input, cache_read_input_tokens: read, cache_creation_input_tokens: write, output_tokens: request.output } } });
    if (request.calls?.length) text += line({ type: 'user', sessionId: c.id, agentId: request.agent, isSidechain: Boolean(request.agent),
      timestamp: at(c.day, c.hour, index + 1, request.seconds + 1),
      message: { content: request.calls.map(call => ({ type: 'tool_result', tool_use_id: call.id, is_error: call.failed })) } });
    if (request.compacted) text += line({ type: 'system', subtype: 'compact_boundary', uuid: `compaction-${id}`, sessionId: c.id,
      timestamp: at(c.day, c.hour, index + 1, 40),
      compactMetadata: { trigger: 'auto', preTokens: request.compacted[0], postTokens: request.compacted[1], durationMs: 30000 } });
  });
  return text;
}

// Two days. On the 2nd: two conversations in project alpha. On the 3rd: one in project beta with a larger
// request shape, one more instruction file, and a subagent on another model.
const conversations: Conversation[] = [
  { id: 'alpha-one', day: 2, hour: 9, project: 'C:/work/alpha', shape: 'aaaaaaaaaaaaaaaa',
    files: { 'C:/work/alpha/CLAUDE.md': 'Rules one.' }, skills: ['one', 'two'], servers: { files: 'How to search.' },
    requests: [
      { context: [10, 1000, 90], output: 100, seconds: 2, calls: [{ id: 'call-1', failed: false }, { id: 'call-2', failed: true }] },
      { context: [10, 2000, 90], output: 200, seconds: 4, calls: [{ id: 'call-3', failed: false }], compacted: [3000, 300] },
      { context: [10, 3000, 90], output: 300, seconds: 6, ends: true }] },
  { id: 'alpha-two', day: 2, hour: 12, project: 'C:/work/alpha', shape: 'aaaaaaaaaaaaaaaa', skills: ['one'],
    requests: [{ context: [10, 400, 90], output: 50, seconds: 1, ends: true }] },
  { id: 'beta-one', day: 3, hour: 9, project: 'C:/work/beta', shape: 'bbbbbbbbbbbbbbbb',
    files: { 'C:/work/beta/CLAUDE.md': 'Rules one.', 'C:/work/beta/more.md': 'And more rules.' }, skills: ['one', 'two', 'three'],
    requests: [
      { context: [10, 2100, 90], output: 200, seconds: 4, calls: [{ id: 'call-4', failed: false }], compacted: [2000, 200] },
      { context: [10, 3100, 90], output: 400, seconds: 8, calls: [{ id: 'call-5', failed: false }], compacted: [4000, 400] },
      { context: [10, 600, 90], output: 80, seconds: 2, ends: true, agent: 'child', model: 'claude-haiku-5-5' },
      { context: [10, 4100, 90], output: 600, seconds: 12, ends: true }] },
];

function workspace(t: TestContext, more: Conversation[] = []) {
  const root = mkdtempSync(join(tmpdir(), 'cc-insights-command-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const project = join(root, 'claude', 'projects', 'fixture');
  mkdirSync(project, { recursive: true });
  for (const conversation of [...conversations, ...more]) writeFileSync(join(project, `${conversation.id}.jsonl`), log(conversation));
  const env = { ...process.env, CC_INSIGHTS_DATA_DIR: join(root, 'data'), CLAUDE_CONFIG_DIR: join(root, 'claude'), CC_INSIGHTS_ROOTS: '',
    CC_INSIGHTS_ARCHIVE: '', CC_INSIGHTS_ARCHIVE_IMAGES: '', TZ: 'UTC' };
  const run = (args: string[], input?: string, script = 'cli.mts') => {
    const result = spawnSync(process.execPath, [join(plugin, 'helper', script), ...args], { encoding: 'utf8', env, input });
    if (result.error) throw result.error;
    return result;
  };
  // The replies are checked field by field below, so they stay untyped here.
  function json(args: string[], input?: string, script = 'cli.mts'): any {
    const result = run(args, input, script);
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  }
  return { root, env, run, json };
}

test('compare sets two periods beside each other, with a median and a count for every figure', t => {
  const work = workspace(t);
  const result = work.json(['compare', '2026-11-02', '2026-11-03']);
  assert.deepEqual([result.earlier.requests, result.earlier.conversations, result.earlier.conversationsBegun, result.recent.requests, result.recent.days], [4, 2, 2, 4, 1]);
  const of = (name: string, from = result) => from.measures.find((item: any) => item.measure === name);
  const sides = (name: string, from = result) => { const item = of(name, from); return [item.earlier, item.recent]; };

  assert.deepEqual(sides('context tokens'), [{ n: 4, mean: 1700, median: 1600 }, { n: 4, mean: 2575, median: 2700 }]);
  assert.deepEqual(of('context tokens').change, { mean: 875, meanPercent: 100 * 875 / 1700, median: 1100, medianPercent: 68.75 });
  assert.deepEqual(sides('output tokens'), [{ n: 4, mean: 162.5, median: 150 }, { n: 4, mean: 320, median: 300 }]);
  assert.deepEqual(sides('response seconds'), [{ n: 4, mean: 3.25, median: 3 }, { n: 4, mean: 6.5, median: 6 }]);
  assert.deepEqual(sides('tool calls'), [{ n: 4, mean: 0.75, median: 0.5 }, { n: 4, mean: 0.5, median: 0.5 }]);
  // Rates are one figure for the period, with what they were counted over.
  assert.deepEqual(sides('failed tool calls'), [{ n: 3, mean: 100 / 3, median: null }, { n: 2, mean: 0, median: null }]);
  assert.deepEqual(sides('requests per finished turn'), [{ n: 2, mean: 2, median: null }, { n: 2, mean: 2, median: null }]);
  assert.deepEqual(sides('output tokens per second'), [{ n: 4, mean: 50, median: null }, { n: 4, mean: 1280 / 26, median: null }]);
  assert.equal(of('context read from cache').earlier.mean, 100 * 6400 / 6800);
  assert.equal(of('context tokens').few, true);

  // How far a context gets and where Claude Code cuts it down, which no setting sent with a request says.
  assert.deepEqual(sides('largest context of a conversation'), [{ n: 2, mean: 1800, median: 1800 }, { n: 1, mean: 4200, median: 4200 }]);
  assert.deepEqual(sides('context tokens before an automatic compaction'), [{ n: 1, mean: 3000, median: 3000 }, { n: 2, mean: 3000, median: 3000 }]);
  assert.deepEqual(sides('context tokens after it'), [{ n: 1, mean: 300, median: 300 }, { n: 2, mean: 300, median: 300 }]);
  assert.deepEqual(sides('automatic compactions per 1,000 requests'), [{ n: 4, mean: 250, median: null }, { n: 3, mean: 2000 / 3, median: null }]);
  assert.deepEqual(work.json(['sql', "SELECT conversation, day, trigger, context_before, context_after, seconds FROM compactions WHERE day = '2026-11-02'", '--no-scan']).rows,
    [{ conversation: 'alpha-one', day: '2026-11-02', trigger: 'auto', context_before: 3000, context_after: 300, seconds: 30 }]);

  // What a conversation starts with, for the conversations that began in the period.
  assert.deepEqual(sides('context tokens of the first request'), [{ n: 2, mean: 800, median: 800 }, { n: 1, mean: 2200, median: 2200 }]);
  const sizes = Object.fromEntries(work.json(['sql', 'SELECT hash, tools_size, tool_count FROM shapes', '--no-scan']).rows.map((row: any) => [row.hash, row]));
  assert.deepEqual([of('tool definition characters').earlier.mean, of('tool definition characters').recent.mean],
    [sizes.aaaaaaaaaaaaaaaa.tools_size, sizes.bbbbbbbbbbbbbbbb.tools_size]);
  assert.deepEqual([of('tools defined').earlier.median, of('tools defined').recent.median], [2, 3]);
  // A conversation with no instruction file counts as none, not as unknown.
  assert.deepEqual(sides('instruction file characters'), [{ n: 2, mean: 5, median: 5 }, { n: 1, mean: 25, median: 25 }]);
  assert.deepEqual([of('instruction files').recent.mean, of('skills listed').earlier.mean, of('skills listed').recent.mean, of('mcp servers').earlier.mean], [2, 1.5, 3, 0.5]);
  assert.deepEqual(sides('requests in the conversation'), [{ n: 2, mean: 2, median: 2 }, { n: 1, mean: 4, median: 4 }]);

  // The mix says where the periods differ in what was being done.
  assert.deepEqual(result.mixDiffers, ['model', 'main agent or subagent', 'project']);
  assert.deepEqual(result.mix.find((item: any) => item.dimension === 'model').values, [
    { value: 'claude-sonnet-5-5', earlier: 1, recent: 0.75 }, { value: 'claude-haiku-5-5', earlier: 0, recent: 0.25 }]);

  // Holding the scope still leaves the subagent out, and its difference with it.
  const main = work.json(['compare', '2026-11-02', '2026-11-03', '--scope', 'main', '--no-scan']);
  assert.deepEqual(sides('context tokens', main)[1], { n: 3, mean: 3200, median: 3200 });
  assert.deepEqual(main.mixDiffers, ['project']);
  const beta = work.json(['compare', '2026-11-02', '2026-11-03', '--project', 'beta', '--model', 'claude-haiku-5-5', '--no-scan']);
  assert.deepEqual([beta.earlier.requests, beta.recent.requests, of('context tokens', beta).recent.mean], [0, 1, 700]);
  // A first and a last day, and the days around a date, are the same periods.
  const around = work.json(['compare', '--around', '2026-11-03', '--days', '1', '--no-scan']);
  assert.deepEqual([around.earlier.label, around.recent.label, around.measures.length], ['2026-11-02', '2026-11-03', result.measures.length]);
  assert.equal(work.json(['compare', '2026-11-01..2026-11-02', '2026-11-03..2026-11-04', '--no-scan']).earlier.days, 2);

  const misspelt = work.run(['compare', '2026-11-02', '2026-11-03', '--model', 'sonnet', '--no-scan']);
  assert.equal(misspelt.status, 1);
  assert.match(misspelt.stderr, /No request in either period matches[\s\S]*model: .*claude-sonnet-5-5/);
  const text = work.run(['compare', '2026-11-02', '2026-11-03', '--text', '--no-scan']).stdout;
  assert.match(text, /context tokens +1,700 +1,600 +4\* +2,575 +2,700 +4\* +\+875 \(\+51%\) +\+1,100 \(\+69%\) +requests/);
  assert.match(text, /The periods differ in model, main agent or subagent, project\. Compare again with --model or --scope or --project/);
});

test('a question has the logs read first, and status says what the ledger covers', t => {
  const work = workspace(t);
  // Nothing has been read yet: the first question starts a pass by itself.
  const first = work.json(['status']);
  assert.deepEqual([first.requests.count, first.requests.conversations, first.requests.from, first.whatWasSent.requests, first.whatWasSent.shapes],
    [8, 3, at(2, 9, 1, 2).replace('.000Z', 'Z'), 8, 2]);
  assert.deepEqual([first.logs.read, first.logs.waiting, first.logs.toReadAgain, first.lastPass.startedBy, first.lastPass.requestsAdded, first.lastPassByTheHook],
    [3, 0, 0, 'command', 8, null]);
  assert.deepEqual([first.archive.on, first.archive.logs, first.problems], [true, 3, []]);

  // The pass a session start runs is told apart, so that a hook that never runs can be seen.
  const hook = JSON.parse(readFileSync(join(plugin, 'hooks', 'hooks.json'), 'utf8')).hooks.SessionStart[0].hooks[0];
  const atStart = spawnSync(process.execPath, hook.args.map((arg: string) => arg.replace('${CLAUDE_PLUGIN_ROOT}', plugin)), { encoding: 'utf8', env: work.env });
  assert.deepEqual([atStart.status, atStart.stdout, atStart.stderr], [0, '', '']);
  const second = work.json(['status']);
  assert.equal(second.lastPass.startedBy, 'hook');
  assert.equal(second.lastPassByTheHook, second.lastPass.at);
  assert.match(work.run(['status', '--text']).stdout, /Requests +8 in 3 conversations[\s\S]*Hook +last pass at a session start[\s\S]*Nothing needs attention\./);

  // With the archive off, status names it, and the command turns it back on.
  assert.deepEqual(work.json(['archive', 'off']), { archive: false, images: 'leave-out' });
  assert.match(work.json(['status']).problems[0], /The archive is off/);
  assert.deepEqual(work.json(['archive', 'on']), { archive: true, images: 'leave-out' });
  assert.match(work.run(['scan', '--text']).stdout, /^Read the logs in [\d.]+ s\. Logs indexed: 0\. Requests added: 0\. Logs copied into the archive: 0\./);
});

test('request, the summary of changes, and a query from a file', t => {
  const work = workspace(t);
  const one = work.json(['request', 'message-alpha-one-1']);
  assert.deepEqual([one.request.context_tokens, one.request.seconds, one.request.shape, one.position, one.shapeDiffersFromTheRequestBefore],
    [2100, 4, 'aaaaaaaaaaaaaaaa', { number: 2, of: 3, in: 'the main agent of its conversation' }, false]);
  assert.deepEqual(one.toolCalls, [{ id: 'call-3', name: 'Read', origin: 'built in', input_size: 0, result_size: 0, outcome: 'succeeded' }]);
  assert.equal(one.errors, 'no failed calls');
  assert.deepEqual([one.before.map((item: any) => item.id), one.after.map((item: any) => item.id)], [['message-alpha-one-0'], ['message-alpha-one-2']]);
  // The id of the request record and the start of an id find the same request; a subagent's requests are a thread of their own.
  assert.equal(work.json(['request', 'request-alpha-one-1', '--no-scan']).request.id, 'message-alpha-one-1');
  assert.deepEqual(work.json(['request', 'message-beta-one-2', '--no-scan']).position, { number: 1, of: 1, in: 'its subagent' });
  assert.match(work.run(['request', 'message-alpha', '--no-scan']).stderr, /More than one request starts with message-alpha/);
  assert.match(work.run(['request', 'message-alpha-one-0', '--text', '--no-scan']).stdout,
    /Request message-alpha-one-0 .*number 1 of 3[\s\S]*tokens +context 1,100 \(uncached 10, cache read 1,000, cache write 90\), output 100[\s\S]*Read \(built in\).*reported_error/);

  const summary = work.json(['changes', '--summary', '--no-scan']);
  assert.deepEqual(summary.days.map((entry: any) => [entry.day, entry.clientVersions, entry.counts['built-in tool'], entry.counts['mcp or plugin tool']]), [
    ['2026-11-02', ['2.1.0'], { added: 2 }, undefined], ['2026-11-03', [], { changed: 1 }, { added: 1 }]]);
  assert.match(work.run(['changes', '--summary', '--text', '--no-scan']).stdout, /2026-11-03 .*built-in tool: 1 changed · .*mcp or plugin tool: 1 added/);

  // A query can come from a file or from standard input, for the shells that change what is in quotes.
  const query = join(work.root, 'query.sql');
  writeFileSync(query, "SELECT count(*) AS n FROM tool_calls WHERE name LIKE '%Read%'");
  assert.deepEqual(work.json(['sql', '--file', query, '--no-scan']).rows, [{ n: 5 }]);
  assert.deepEqual(work.json(['sql', '-', '--no-scan'], 'SELECT count(*) AS n FROM requests WHERE seconds > 3').rows, [{ n: 5 }]);
  assert.equal(work.run(['sql', 'DELETE FROM requests', '--no-scan']).status, 1);
  assert.match(work.run(['frobnicate']).stderr, /"frobnicate" is not a verb of cc-insights/);
  assert.match(work.run(['help']).stdout, /compare <earlier> <recent>/);
});

test('request says why a call failed, from the log or its copy, and that text is never stored', t => {
  const work = workspace(t);
  const path = join(work.root, 'claude', 'projects', 'fixture', 'failing.jsonl'), data = join(work.root, 'data');
  const stamp = { sessionId: 'failing', timestamp: at(4, 9), version: '2.1.0', cwd: 'C:/work/alpha' };
  const long = 'Exit code 1\n\u001b[31mquoted-from-the-log\u001b[0m\r\n' + 'frame\n'.repeat(40) + 'the last line says why';
  writeFileSync(path, line({ ...stamp, type: 'assistant', requestId: 'provider-failing', uuid: 'row-failing', message: { id: 'message-failing', model: 'claude-sonnet-5-5',
    stop_reason: 'tool_use', content: ['a', 'b', 'c'].map(id => ({ type: 'tool_use', id: `failing-${id}`, name: id === 'c' ? 'Read' : 'Bash', input: {} })), usage: { output_tokens: 10 } } }) +
    // The id of a call also stands in rows that hold no result.
    line({ ...stamp, type: 'progress', note: { tool_use_id: 'failing-a' } }) +
    line({ ...stamp, type: 'user', message: { content: [
      { type: 'tool_result', tool_use_id: 'failing-a', is_error: true, content: long },
      { type: 'tool_result', tool_use_id: 'failing-b', is_error: true, content: [{ type: 'text', text: '<tool_use_error>No such file.</tool_use_error>' }] },
      { type: 'tool_result', tool_use_id: 'failing-c', content: 'fine' }] } }));
  const errors = () => { const answer = work.json(['request', 'message-failing']); return [answer.errors, ...answer.toolCalls.map((call: any) => call.error)]; };
  const expected = ['yes', `Exit code 1\nquoted-from-the-log\n…\n${'frame\n'.repeat(7)}the last line says why`, 'No such file.', undefined];
  assert.deepEqual(errors(), expected);
  assert.match(work.run(['request', 'message-failing', '--text']).stdout,
    /Bash \(built in\).*reported_error\n {6}\| Exit code 1\n {6}\| quoted-from-the-log\n[\s\S]*\| No such file\.\n {4}Read[\s\S]*log +.*failing\.jsonl/);
  for (const entry of readdirSync(data, { withFileTypes: true })) {
    if (entry.isFile()) assert.ok(!readFileSync(join(data, entry.name)).includes('quoted-from-the-log'), entry.name);
  }

  rmSync(path);
  assert.deepEqual(errors(), expected);
  // A copy that cannot be read counts as no copy.
  const db = new DatabaseSync(join(data, 'insights.sqlite'), { readOnly: true });
  const copy = join(data, 'archive', String(db.prepare('SELECT stored FROM archive_files WHERE path = ?').get(path)!.stored));
  db.close();
  writeFileSync(copy, 'not a copy');
  const gone = ['The log is gone and the archive has no copy of it, so why the calls failed is not known.', undefined, undefined, undefined];
  assert.deepEqual(errors(), gone);
  rmSync(copy);
  assert.deepEqual(errors(), gone);
});

test('a session that still has the pane of an earlier version loaded gets quiet answers', t => {
  const work = workspace(t);
  // What that pane expects of a background pass and of a batch it hands over.
  assert.deepEqual(work.json(['tick', 'due', ''], undefined, 'main.mts'), { steps: 0, busy: false });
  assert.deepEqual(work.json(['capture'], '{"batches":[],"gaps":[],"transcript":null}', 'main.mts'), { version: 1, committed: true, transcript: null });
  assert.equal(existsSync(join(work.root, 'data')), false);
  // Its hook still reads the logs at a session start.
  const pass = work.run(['collect', '--quiet'], undefined, 'main.mts');
  assert.deepEqual([pass.status, pass.stdout, pass.stderr], [0, '', '']);
  assert.deepEqual([work.json(['status', '--no-scan']).requests.count, work.json(['status', '--no-scan']).lastPass.startedBy], [8, 'hook']);
  const opened = work.run(['explore', '-'], '{}', 'main.mts');
  assert.equal(opened.status, 1);
  assert.match(opened.stderr, /^The pane and this script were removed in version 0\.15\.0\./);
});

test('a new content that did not replace the one before it is a variant, not a growth', t => {
  const one = (id: string, day: number, hour: number, shape: keyof typeof shapes, version?: string): Conversation =>
    ({ id, day, hour, project: 'C:/work/alpha', shape, version, requests: [{ context: [10, 400, 90], output: 50, seconds: 1, ends: true }] });
  const work = workspace(t, [
    // The same client goes on sending the wording of the 3rd after a new one appears on the 4th.
    one('gamma', 4, 9, 'cccccccccccccccc'), one('delta', 4, 12, 'bbbbbbbbbbbbbbbb'),
    // A newer client words the tool anew on the 5th; then the older client, still running beside it, sends another wording.
    one('epsilon', 5, 9, 'dddddddddddddddd', '2.2.0'), one('zeta', 5, 12, 'eeeeeeeeeeeeeeee'),
  ]);
  const rows = work.json(['changes', '--kind', 'tool']).changes.filter((row: any) => row.subject === 'Bash');
  assert.deepEqual(rows.map((row: any) => [row.at.slice(0, 13), row.change, row.variant, row.also_sent, row.before_client_version, row.client_version]), [
    ['2026-11-02T09', 'added', null, null, null, '2.1.0'],
    ['2026-11-03T09', 'changed', 0, 0, '2.1.0', '2.1.0'],
    ['2026-11-04T09', 'changed', 1, 1, '2.1.0', '2.1.0'],
    ['2026-11-05T09', 'changed', 0, 0, '2.1.0', '2.2.0'],
    ['2026-11-05T12', 'changed', 1, 0, '2.2.0', '2.1.0'],
  ]);
  assert.deepEqual([rows[2].also_sent_smallest, rows[2].also_sent_largest], [rows[1].size_after, rows[1].size_after]);
  const text = work.run(['changes', '--kind', 'tool', '--text', '--no-scan']).stdout;
  assert.match(text, /09:00 +tool +Bash  changed  \d+ → \d+ characters \(\+\d+\)  \[with 2\.1\.0, shape-diff aaaaaaaaaa bbbbbbbbbb\]/);
  assert.match(text, /09:00 +tool +Bash  new variant  \d+ characters  \(2\.1\.0 went on sending 1 earlier content of it: \d+ characters\)  \[with 2\.1\.0\]/);
  assert.match(text, /09:00 +tool +Bash  changed  \d+ → \d+ characters \(\+\d+\)  \[with 2\.2\.0, shape-diff/);
  assert.match(text, /12:00 +tool +Bash  new variant  \d+ characters  \(beside 2\.2\.0, which first sent the content before it\)  \[with 2\.1\.0\]/);
  const summary = work.json(['changes', '--summary', '--no-scan']).days.map((entry: any) => [entry.day, entry.clientVersions, entry.counts['built-in tool']]);
  assert.deepEqual(summary.slice(2), [['2026-11-04', [], { 'new variant': 1 }], ['2026-11-05', ['2.2.0'], { changed: 1, 'new variant': 1 }]]);

  // The summary's two names for tools narrow the list too, and a kind that does not exist is said to be none.
  const kinds = (kind: string) => [...new Set(work.json(['changes', '--kind', kind, '--no-scan']).changes.map((row: any) => row.subject))].sort();
  assert.deepEqual([kinds('built-in tool'), kinds('mcp or plugin tool')], [['Bash', 'Read'], ['mcp__files__search']]);
  assert.match(work.run(['changes', '--kind', 'tools', '--no-scan']).stderr, /"tools" is not a kind of change\. The kinds: client version, .*built-in tool, mcp or plugin tool\./);

  // A period that spans an update is said to: the split belongs at the update.
  const spanning = work.json(['compare', '2026-11-02..2026-11-03', '2026-11-04..2026-11-05', '--no-scan']);
  assert.deepEqual(spanning.updatesInside, { earlier: [], recent: [{ version: '2.2.0', day: '2026-11-05' }] });
  assert.match(spanning.notes.join('\n'), /The recent period spans an update of Claude Code: 2\.2\.0 was first seen on 2026-11-05\. .*To see what came with it, split at its day: compare --around 2026-11-05\./);
});

test('the overview page carries numbers without ids or wording, and its figures are those of compare', async t => {
  // A session that works from a folder inside alpha is still in alpha.
  const work = workspace(t, [{ id: 'alpha-web', day: 3, hour: 12, project: 'C:/work/alpha/apps/web', shape: 'bbbbbbbbbbbbbbbb', experiment: '0123456789abcdef',
    requests: [{ context: [10, 900, 90], output: 70, seconds: 3, calls: [{ id: 'call-6', failed: true }], ends: true }] }]);
  const page = work.json(['page']);
  assert.equal(page.path, join(work.root, 'data', 'pages', 'overview.html'));
  const html = readFileSync(page.path, 'utf8');
  const packed = /<script type="text\/plain" id="data">([^<]+)<\/script>/.exec(html)![1]!;
  const json = gunzipSync(Buffer.from(packed, 'base64')).toString(), data = JSON.parse(json);

  assert.deepEqual([data.firstDay, data.models, data.projects], ['2026-11-02', ['claude-sonnet-5-5', 'claude-haiku-5-5'], ['C:/work/alpha', 'C:/work/beta', 'C:/work/alpha/apps/web']]);
  const { day, model, project, conversation, main, ended, input, read, write, output, calls, seconds, resolved, failed } = data.requests;
  assert.deepEqual({ day, model, project, conversation, main, ended, input, read, write, output, calls, seconds, resolved, failed }, {
    day: [0, 0, 0, 0, 1, 1, 1, 1, 1], model: [0, 0, 0, 0, 0, 0, 1, 0, 0], project: [0, 0, 0, 0, 1, 1, 1, 1, 2], conversation: [0, 0, 0, 1, 2, 2, 2, 2, 3],
    main: [1, 1, 1, 1, 1, 1, 0, 1, 1], ended: [0, 0, 1, 1, 0, 0, 1, 1, 1], input: Array(9).fill(10), read: [1000, 2000, 3000, 400, 2100, 3100, 600, 4100, 900],
    write: Array(9).fill(90), output: [100, 200, 300, 50, 200, 400, 80, 600, 70], calls: [2, 1, 0, 0, 1, 1, 0, 0, 1], seconds: [2, 4, 6, 1, 4, 8, 2, 12, 3],
    resolved: [2, 1, 0, 0, 1, 1, 0, 0, 1], failed: [1, 0, 0, 0, 0, 0, 0, 0, 1] });
  assert.deepEqual(data.compactions, [{ day: 0, conversation: 0, before: 3000, after: 300 }, { day: 1, conversation: 2, before: 2000, after: 200 }, { day: 1, conversation: 2, before: 4000, after: 400 }]);
  assert.deepEqual(data.versions, [{ version: '2.1.0', day: 0 }]);
  assert.deepEqual([data.conversations.experiment.map((place: number) => data.experiments[place]), data.conversations.client.map((place: number) => data.clients[place])],
    [[null, null, null, '0123456789abcdef'], Array(4).fill('2.1.0')]);
  // Whose change each one is, and a name as a person would say it.
  assert.deepEqual(data.changes.filter((entry: any) => entry.day === 1).map((entry: any) => `${entry.side}: ${entry.kind} ${entry.name} ${entry.change}`).sort(), [
    'choice: model claude-haiku-5-5 first seen',
    'choice: request setting effort, claude-haiku-5-5: high first sent',
    'claude: built-in tool Bash changed',
    'claude: request setting max_tokens, claude-haiku-5-5: 64000 first sent',
    'claude: request setting thinking, claude-haiku-5-5: adaptive first sent',
    'claude: system prompt Opening (general-purpose subagent) added',
    'setup: MCP tool search (files) added',
    'setup: instruction file work/beta/CLAUDE.md added',
    'setup: instruction file work/beta/more.md added',
    'setup: skill three added']);
  // A text that changed says which way its length went, for each text behind the entry.
  for (const entry of data.changes) assert.ok(entry.longer + entry.shorter <= entry.count && (entry.change === 'changed' || entry.longer + entry.shorter === 0), `${entry.name} ${entry.change}`);
  const bash = data.changes.find((entry: any) => entry.name === 'Bash' && entry.change === 'changed');
  assert.deepEqual([bash.count, bash.longer, bash.shorter], [1, Number(bash.after > bash.before), Number(bash.after < bash.before)]);
  for (const kept of ['alpha-one', 'beta-one', 'message-', 'request-', 'call-', 'synthetic agent', 'Runs a command', 'Rules one', 'more rules', 'How to search']) assert.ok(!json.includes(kept), `the page holds "${kept}"`);

  // The script inside is one module that fetches nothing.
  const script = join(work.root, 'page.mjs');
  writeFileSync(script, /<script type="module">([\s\S]+)<\/script>/.exec(html)![1]!);
  const parsed = spawnSync(process.execPath, ['--check', script], { encoding: 'utf8' });
  assert.equal(parsed.status, 0, parsed.stderr);
  assert.match(html, /default-src 'none'/);

  // Every value of a session, worked out by the page's own code, is the one the command gives for that session alone.
  const { measures, sessionsOf } = await import('../page/figures.mjs');
  const alone = { 'C:/work/beta': 'beta', 'C:/work/alpha/apps/web': 'web' };
  for (const [project, name] of Object.entries(alone)) {
    const command = work.json(['compare', '2026-11-02', '2026-11-03', '--project', name, '--model', 'claude-sonnet-5-5', '--effort', 'high', '--scope', 'main', '--no-scan']);
    const { sessions } = sessionsOf(data, { project, model: 'claude-sonnet-5-5', level: 'high' }, 1);
    assert.deepEqual(sessions.map(session => [session.day, session.requests, session.experiment]), [[1, command.recent.requests, name === 'web' ? '0123456789abcdef' : null]]);
    for (const item of measures) {
      const wanted = command.measures.find((measure: any) => measure.measure === item.compare).recent;
      assert.equal(sessions[0]!.values[item.key], item.mean ? wanted.mean : wanted.median ?? wanted.mean, `${item.compare} in ${name}`);
    }
  }
  // A folder holds the sessions beneath it, a session shorter than asked for is set aside, and one that used two models counts with each.
  const counted = (filters: object, least?: number) => { const { sessions, short } = sessionsOf(data, filters, least); return [sessions.length, short.length]; };
  assert.deepEqual([counted({ project: 'C:/work/alpha' }, 1), counted({}, 3), counted({}), counted({ model: 'claude-haiku-5-5' }, 1), counted({ levels: true }, 1)], [[3, 0], [2, 2], [0, 4], [0, 0], [4, 0]]);
  assert.deepEqual(work.json(['compare', '2026-11-02', '2026-11-03', '--experiment', '0123456789abcdef', '--no-scan']).recent.requests, 1);
  // A folder is named by its path, with either slash, or by its name, and holds what is beneath it.
  const inProject = (name: string) => { const { earlier, recent } = work.json(['compare', '2026-11-02', '2026-11-03', '--project', name, '--no-scan']); return [earlier.requests, recent.requests]; };
  assert.deepEqual(['C:\\work\\alpha', 'alpha', 'web', 'C:/work'].map(inProject), [[4, 1], [4, 1], [0, 1], [4, 5]]);
  assert.equal(work.run(['compare', '2026-11-02', '2026-11-03', '--project', 'C:/work/alp', '--no-scan']).status, 1);
});

test('the page sets an experiment ID beside the sessions without one on its own days, and names a difference only when the sessions lie apart', async () => {
  const { byExperiment, byLevel, byPeriod, difference, measures, startsApart, strongest, taggedApart, updatesApart } = await import('../page/figures.mjs');
  const { turned } = await import('../page/words.mjs');
  const output = measures.find(item => item.key === 'output')!;
  const session = (day: number, value: number | null, experiment: string | null = 'none', level = 'high') =>
    ({ day, requests: 20, level, experiment, project: null, version: null, values: { output: value } });
  const many = (days: number[], value: number, experiment?: string) => days.map((day, index) => session(day, value + index, experiment));
  // No ID from day 0 to 9; a on 10 to 12, b on 13 and 14, with sessions without one between them; then no ID; then c alone on 20.
  const sessions = [...many([0, 2, 4, 6, 8, 9], 100), ...many([10, 10, 11, 12, 12], 200, 'a'), ...many([13, 13, 14, 14, 14], 100, 'b'), ...many([10, 11, 12, 13, 14], 101),
    ...many([15, 16, 17], 100), ...many([20, 20, 20, 20, 20], 50, 'c'), session(12, 900, null)];
  const groups = byExperiment(sessions, 0, 21);
  assert.deepEqual(groups.map(group => [group.name, group.sessions.length, group.where, group.against && groups.indexOf(group.against)]),
    [['none', 6, undefined, undefined], ['a', 5, 'same', 3], ['b', 5, 'same', 3], ['none', 5, undefined, undefined], ['none', 3, undefined, undefined], ['c', 5, undefined, undefined]]);
  // Every session with a record is in one group, and one without is in none.
  assert.equal(groups.reduce((total, group) => total + group.sessions.length, 0), sessions.length - 1);

  // a lies wholly above its days, b among them; a pair of small groups is never clear.
  assert.deepEqual([difference(output, groups[3]!, groups[1]!)!.clear, difference(output, groups[3]!, groups[2]!)!.clear], [true, false]);
  assert.equal(strongest(output, groups)!.after.name, 'a');
  const [before, since] = byPeriod(many([1, 1, 2, 2, 3, 3], 100).concat(many([3, 4, 4, 5], 300)), 3);
  assert.deepEqual([before!.sessions.length, since!.sessions.length, difference(output, before!, since!)!.enough, difference(output, before!, since!)!.clear], [4, 6, false, false]);
  // Levels stand in their own order, and the pair that lies furthest apart is named.
  const levels = byLevel([...many([1, 2, 3, 4, 5], 300).map(item => ({ ...item, level: 'max' })), ...many([1, 2, 3, 4, 5], 100).map(item => ({ ...item, level: 'low' })), ...many([1, 2, 3, 4, 5], 101)]);
  assert.deepEqual([levels.map(level => level.name), strongest(output, levels)!.after.name, strongest(output, levels)!.clear], [['low', 'high', 'max'], 'max', true]);
  // Groups that began with other amounts of context are named, also when a few sessions of one kind sit among the other.
  const begun = (contexts: (number | null)[], level = 'high', day = 1) => contexts.map(first => ({ ...session(day, 100, 'none', level), values: { output: 100, first } }));
  const alike = byPeriod([...begun([90, 91, 92, 93, 94]), ...begun([80, 100, 101, 102, 103], 'high', 5)], 4), mixed = byPeriod([...begun([90, 91, 92, 93, 30]), ...begun([30, 31, 32, 90, 91], 'high', 5)], 4);
  assert.deepEqual([startsApart(alike), startsApart(mixed).map(found => [found.before.name, found.after.name, found.from, found.to]), difference(measures.find(item => item.key === 'first')!, mixed[0]!, mixed[1]!)!.clear],
    [[], [['before', 'since', 91, 32]], false]);
  // Not of a small group, nor where most sessions have no record of their start.
  assert.deepEqual([startsApart(byPeriod([...begun([90, 91, 92, 93]), ...begun([30, 30, 30, 30, 30], 'high', 5)], 4)), startsApart(byPeriod([...begun([90, 91, null, null, null]), ...begun([30, 30, 30, 30, 30], 'high', 5)], 4))], [[], []]);
  // A level is read against the one with most sessions, and is named once.
  const three = byLevel([...begun([30, 30, 30, 30, 30], 'low'), ...begun([90, 90, 90, 90, 90], 'high'), ...begun([90, 90, 90, 90, 90, 90], 'max')]);
  assert.deepEqual([startsApart(three), startsApart(three, { before: three[0]!, after: three[1]! })].map(found => found.map(({ before, after }) => [before.name, after.name])), [[['max', 'low']], [['low', 'high']]]);
  // Periods in which IDs are not equally common are named, with the sessions that have a record as the whole.
  const tagged = (ids: (string | null)[], day: number) => ids.map(id => session(day, 100, id)), some = ['a', 'a', 'none', 'none', 'none', null];
  const shares = (one: (string | null)[], other: (string | null)[]) => { const [earlier, later] = byPeriod([...tagged(one, 1), ...tagged(other, 5)], 4), found = taggedApart(earlier!, later!); return found && [found.from, found.to]; };
  assert.deepEqual([shares(Array(5).fill('none'), some), shares(some, some), shares(Array(4).fill('none'), some)], [[{ tagged: 0, of: 5 }, { tagged: 2, of: 5 }], null, null]);
  // An update inside the days of an experiment is named when it parts the sessions with the ID from those without, and
  // versions are read as numbers. One version on all days, or an even spread, parts nothing.
  const on = (versions: (string | null)[], experiment: string) => versions.map((version, at) => ({ ...session(at % 5, 100, experiment), version }));
  const parted = (withId: (string | null)[], without: (string | null)[]) => updatesApart(byExperiment([...on(withId, 'a'), ...on(without, 'none')], 0, 5)).map(found => [found.version, found.newest, found.to, found.from]);
  const [old, next, later] = ['9.9.0', '9.10.0', '9.11.0'] as const;
  assert.deepEqual(parted([old, old, old, old, next, null], [old, next, next, next, next]), [['9.10.0', true, { since: 1, of: 5 }, { since: 4, of: 5 }]]);
  assert.deepEqual(parted([next, next, next, later, later], [old, old, old, old, old, old]), [['9.10.0', false, { since: 5, of: 5 }, { since: 0, of: 6 }]]);
  assert.deepEqual([parted(Array(5).fill(old), Array(6).fill(old)), parted([old, old, old, next, next], [old, old, next, next, next]), parted([next, next, next, next, null], Array(5).fill(old))], [[], [], []]);
  // Every ID is held against its own days, the one the answer is about first.
  const two = byExperiment([...on(Array(5).fill(next), 'a'), ...on(Array(5).fill(later), 'b'), ...on(Array(5).fill(old), 'none')], 0, 5), b = two.find(group => group.name === 'b')!;
  assert.deepEqual(updatesApart(two, { before: b.against!, after: b }).map(found => found.after.name), ['b', 'a']);
  // A change has a direction and a figure without a sign, and one too small to show has none.
  assert.deepEqual([turned({ by: 50, percent: 50 }, 'tokens'), turned({ by: -2.6, percent: -40 }, 'percent'), turned({ by: 0.01, percent: 1 }, 'percent'), turned({ by: 0, percent: 0 }, 'tokens'), turned(null, 'tokens')],
    [{ way: 1, text: '50%' }, { way: -1, text: '2.6 pts' }, { way: 0, text: 'same' }, { way: 0, text: 'same' }, null]);
  // Nothing to compare is no difference at all.
  assert.equal(difference(output, { name: 'empty', sessions: [] }, levels[0]!), null);
});

// A client's project, with a plugin and a server named after it.
const client: Conversation[] = [{ id: 'client-one', day: 3, hour: 14, project: 'C:/clients/Nordlys/web-shop', shape: 'bbbbbbbbbbbbbbbb',
  files: { 'C:/clients/Nordlys/AGENTS.md': 'Rules for the shop.' }, skills: ['nordlys-kit:check'], servers: { 'plugin:nordlys-kit:orders': 'How to look up orders.' },
  requests: [{ context: [10, 700, 90], output: 60, seconds: 3, compacted: [5000, 500] }, { context: [10, 800, 90], output: 60, seconds: 3, ends: true }] }];
const findings = () => ({
  question: 'Does the context fill up <sooner>?', answer: 'Yes. Compactions happen at about 4,000 tokens, where it was 3,000.',
  findings: [
    { claim: 'Compactions come later', basis: 'inferred', text: 'Counted with `compare`.', compare: { earlier: '2026-11-02', recent: '2026-11-03', scope: 'main',
      measures: ['Context tokens when compacted', 'context tokens', 'failed tool calls'], chart: 'context tokens before an automatic compaction' } },
    { claim: 'The setup grew', basis: 'recorded', changes: { since: '2026-11-03' } },
    { claim: 'Requests by day', basis: 'recorded', sql: 'SELECT day AS "Day", count(*) AS "Requests" FROM requests GROUP BY 1' },
  ] as Record<string, any>[],
  notShown: ['Whether the answers got better.'],
});

test('a report takes its figures from the queries it names, and keeps them when it is drawn again', t => {
  const work = workspace(t, client), file = join(work.root, 'findings.json');
  const report = (value: object, ...args: string[]) => { writeFileSync(file, JSON.stringify(value)); return work.run(['report', file, ...args]); };
  const first = report(findings());
  assert.equal(first.status, 0, first.stderr);
  const made = JSON.parse(first.stdout), saved = JSON.parse(readFileSync(made.saved, 'utf8')), html = readFileSync(made.page, 'utf8');
  assert.match(made.page, /[\\/]data[\\/]reports[\\/]\d{4}-\d{2}-\d{2}-does-the-context-fill-up-sooner\.html$/);
  assert.deepEqual(made.notes, []);

  // The figures are those of compare, the level of each period and every compaction among them.
  const command = work.json(['compare', '2026-11-02', '2026-11-03', '--scope', 'main', '--no-scan']), [compared, changed, table] = saved.findings;
  for (const [index, name] of ['context tokens before an automatic compaction', 'context tokens', 'failed tool calls'].entries()) {
    const row = command.measures.find((item: any) => item.measure === name), shown = compared.compare.rows[index];
    assert.deepEqual([shown.earlier, shown.recent], [row.earlier, row.recent], name);
  }
  assert.deepEqual(compared.chart.points.map((point: any) => [point.day, point.value]), [['2026-11-02', 3000], ['2026-11-03', 2000], ['2026-11-03', 4000], ['2026-11-03', 5000]]);
  assert.deepEqual([compared.chart.earlier.level, compared.chart.recent.level], [3000, 4000]);
  assert.equal(compared.command, 'cc-insights compare 2026-11-02 2026-11-03 --scope main');
  assert.ok(changed.changes.rows.some((row: any) => row.name === 'Bash' && !row.own) && changed.changes.rows.some((row: any) => row.name === 'nordlys-kit (plugin)' || row.kind === 'MCP server'));
  assert.deepEqual(table.table, { columns: ['Day', 'Requests'], rows: [['2026-11-02', 4], ['2026-11-03', 6]] });

  // The page is drawn without scripts, and what an agent or a log wrote reaches it as text.
  assert.ok(!/<script/i.test(html) && html.includes('fill up &lt;sooner&gt;?') && html.includes('<code>compare</code>'));
  assert.match(html, /default-src 'none'/);

  // A number in the words that no figure shows is pointed out; dates, versions and rounded figures are not.
  const wrong = { ...findings(), answer: 'On 3 November 2026 version 2.1.0 compacted at 7,500 tokens, not 3,000, and 25% of 6 requests failed.' };
  assert.match(JSON.parse(report(wrong).stdout).notes[0], /^No figure in the report shows these numbers: 7,500 \(answer\); 25% \(answer\)\. /);

  // Drawn again from the saved file after the ledger grew, it says what it said.
  writeFileSync(join(work.root, 'claude', 'projects', 'fixture', 'later.jsonl'), log({ id: 'later', day: 3, hour: 20, project: 'C:/work/alpha', shape: 'aaaaaaaaaaaaaaaa',
    requests: [{ context: [10, 9000, 90], output: 100, seconds: 2, ends: true, compacted: [9000, 900] }] }));
  assert.equal(work.json(['scan', '--all']).index.requests, 1);
  writeFileSync(join(work.root, 'kept.json'), JSON.stringify(saved));
  const again = work.json(['report', join(work.root, 'kept.json')]);
  assert.deepEqual(JSON.parse(readFileSync(again.saved, 'utf8')), saved);
  assert.equal(readFileSync(again.page, 'utf8'), html);

  // How to write one is printed by the command, and the example in it is in the form the command takes: only its
  // dates lie outside this ledger.
  const guide = work.run(['report', '--help']).stdout, example = JSON.parse(/```json\r?\n([\s\S]+?)```/.exec(guide)![1]!);
  assert.match(report(example).stderr, /^finding 1\.compare: No request in either period matches/);

  // A slip is named where it is.
  const broken = (change: (value: ReturnType<typeof findings>) => void) => { const value = findings(); change(value); const result = report(value); assert.equal(result.status, 1); return result.stderr; };
  assert.match(broken(value => { value.findings[0]!.compare.measures = ['context']; }), /finding 1\.compare\.measures: "context" is not a measure\. The measures are: context tokens; /);
  assert.match(broken(value => { value.findings[1]!.sql = 'SELECT 1'; }), /finding 2 needs one of compare, changes and sql/);
  assert.match(broken(value => { value.findings[2]!.basis = 'sure'; }), /finding 3\.basis must be "recorded"/);
  assert.match(broken(value => { value.findings[2]!.note = 'x'; }), /finding 3 has "note", which a report does not know/);
  assert.match(broken(value => { value.findings[1]!.changes.only = ['nothing']; }), /finding 2\.changes: no recorded change matches/);
});

test('a report to share holds no name of a project, its plugins or its paths, or is not written', t => {
  const work = workspace(t, client), file = join(work.root, 'findings.json');
  const share = (value: object, ...args: string[]) => { writeFileSync(file, JSON.stringify(value)); return work.run(['report', file, '--share', ...args]); };
  const written = () => readdirSync(join(work.root, 'data', 'reports')).filter(name => name.includes('-share.'));

  // What the agent wrote and what a query returned are searched, in every spelling, and each place is named.
  const telling = findings();
  telling.answer = 'Nordlys fills up at C:\\clients\\shop, says someone@example.com.';
  telling.findings[1]!.text = 'The web shop and the nordlys kit were added.';
  telling.findings[2]!.sql = 'SELECT DISTINCT project AS "Project" FROM requests';
  const refused = share(telling);
  assert.equal(refused.status, 1);
  for (const place of ['answer: "Nordlys" is a folder of yours', 'answer: "C:\\clients\\shop," is a path', 'answer: "someone@example.com" is an address',
    'finding 2, text: "nordlys kit" is a', 'finding 3, table: "C:/clients/Nordlys/web-shop" is a path']) assert.ok(refused.stderr.includes(place), `${place}\n${refused.stderr}`);
  assert.deepEqual(written(), []);

  // The command's own part is made without names: one project, and the setup as counts.
  const value = findings();
  value.findings[0]!.compare = { earlier: '2026-11-02', recent: '2026-11-03', project: 'C:/clients', measures: ['context tokens'] };
  value.findings.push({ claim: 'In Nordlys alone', basis: 'recorded', private: true, sql: 'SELECT project FROM requests LIMIT 1' });
  const result = share(value);
  assert.equal(result.status, 0, result.stderr);
  const { page, shared } = JSON.parse(result.stdout), files = [shared.page, shared.markdown].map((path: string) => readFileSync(path, 'utf8'));
  for (const text of files) {
    assert.ok(!/nordlys|web.shop|clients|C:[\\/]|orders/i.test(text), /.{0,60}(nordlys|web.shop|clients|C:[\\/]|orders).{0,60}/i.exec(text)?.[0]);
    assert.ok(/one project/i.test(text) && /1 MCP server\b/.test(text) && text.includes('Bash'));
  }
  assert.ok(files[1]!.includes('| Day | Requests |') && files[1]!.includes('fill up &lt;sooner&gt;?'));
  assert.ok(readFileSync(page, 'utf8').includes('In Nordlys alone'));

  // A word goes through when it is let through by name.
  value.answer = 'The nordlys-kit plugin was added.';
  assert.match(share(value).stderr, /answer: "nordlys-kit" is a plugin of yours|answer: "nordlys-kit" is an MCP server of yours/);
  assert.equal(share(value, '--allow', 'nordlys-kit').status, 0);
});

test('the launchers start the command, and say so when Node.js is missing', { skip: process.platform !== 'win32' && 'the launchers are tried on Windows' }, t => {
  const work = workspace(t);
  const system = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');
  const cmd = (args: string[], path = process.env.PATH) => spawnSync(join(system, 'cmd.exe'), ['/d', '/c', join(plugin, 'bin', 'cc-insights.cmd'), ...args],
    { encoding: 'utf8', env: { ...work.env, PATH: path } });
  assert.equal(JSON.parse(cmd(['status']).stdout).requests.count, 8);
  assert.equal(cmd(['frobnicate']).status, 1);
  const without = cmd(['status'], system);
  assert.equal(without.status, 127);
  assert.match(without.stderr, /cc-insights needs Node\.js 24 or later on the path, and found no node/);

  // Git Bash, where Claude Code runs the agent's Bash tool on Windows. Skipped where there is no sh.
  const sh = spawnSync('sh', ['-c', 'command -v sh'], { encoding: 'utf8' });
  if (sh.status !== 0) return;
  const launcher = join(plugin, 'bin', 'cc-insights').replace(/\\/g, '/');
  const bash = (args: string[]) => spawnSync('sh', [launcher, ...args], { encoding: 'utf8', env: work.env });
  assert.equal(JSON.parse(bash(['status', '--no-scan']).stdout).requests.count, 8);
  // What is in quotes arrives as written.
  assert.deepEqual(JSON.parse(bash(['sql', `SELECT '%OS%' AS a, 'say "hi"' AS b`, '--no-scan']).stdout).rows, [{ a: '%OS%', b: 'say "hi"' }]);
});
