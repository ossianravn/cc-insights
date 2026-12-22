// The history behind the pictures in the README. Everything in it is invented: the projects, the client versions, the
// figures and the marker. It is written as Claude Code writes its logs and read by the real command, so that the
// pictures show what the plugin makes of it.
//   node probes/readme-history.mts <new folder>
// Writes the logs, a ledger, the overview page (page.html) and the report of readme-report.json (report.html).
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

process.env.TZ = 'UTC';
const root = resolve(process.argv[2] ?? '');
if (!process.argv[2] || existsSync(root)) throw new Error('Name a folder that does not exist yet.');

// The same numbers every time: a small generator with a fixed seed. With this one the page, which counts sessions, and
// the report, which counts requests, give nearly the same figures for reasoning.
let seed = 20261276;
const random = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const between = (from: number, to: number) => from + (to - from) * random();
const whole = (from: number, to: number) => Math.floor(between(from, to + 1));
const spread = (middle: number, sigma: number) => middle * Math.exp(sigma * Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random()));
const weighted = <T,>(choices: readonly (readonly [T, number])[]): T => {
  let left = random() * choices.reduce((sum, [, weight]) => sum + weight, 0);
  for (const [value, weight] of choices) { left -= weight; if (left < 0) return value; }
  return choices.at(-1)![0];
};
// Filler of a length. The ledger keeps sizes and hashes, so what it says does not matter, only that it differs.
const filler = (name: string, size: number) => `${name} (invented). `.padEnd(size, 'An invented sentence that only fills the room. ').slice(0, size);

const day = 86_400_000, first = Date.UTC(2026, 9, 20), days = 60;
const dayAt = (month: number, date: number) => Math.round((Date.UTC(2026, month - 1, date) - first) / day);

// Claude Code's side: what each invented version sends.
const versions = [
  { name: '9.0.0', from: 0, bash: 9200, read: 4100, tasks: 7400, tone: 3900, betas: ['context-a'] },
  { name: '9.1.0', from: dayAt(10, 29), bash: 10400, read: 4100, tasks: 7400, tone: 3900, betas: ['context-a'] },
  { name: '9.2.0', from: dayAt(11, 9), bash: 10400, read: 4100, tasks: 7400, tone: 3100, betas: ['context-a', 'thinking-b'] },
  { name: '9.3.0', from: dayAt(11, 23), bash: 10400, read: 4600, tasks: 7900, tone: 3100, betas: ['context-a', 'thinking-b'] },
  { name: '9.4.0', from: dayAt(12, 4), bash: 9800, read: 4600, tasks: 9600, tone: 3100, betas: ['context-a', 'thinking-b'] },
];
// The owner's side: an MCP server from one day, a longer instruction file from another, a plugin's skills from a third.
const tickets = dayAt(11, 12), rules = dayAt(11, 18), plugin = dayAt(11, 27);
// Claude Code's side again: an experiment ID that a third of the sessions have while 9.3.0 is in use. All its days have
// the same version, so that the sessions with and without it on those days differ in the ID and not in the update.
const marker = { id: '5be1c07a92d4f3e8', from: dayAt(11, 23), to: dayAt(12, 3) };
const projects = [['web-shop', 5], ['mobile-app', 4], ['billing-api', 3], ['design-system', 2], ['docs-site', 1]] as const;
const instructions: Record<string, number> = { 'web-shop': 9400, 'mobile-app': 7200, 'billing-api': 8100, 'design-system': 5600, 'docs-site': 3900 };
const skills = ['commit', 'release', 'changelog', 'review', 'deploy', 'screenshots', 'translate', 'fixtures', 'migrations'];

const tool = (name: string, size: number) => ({ name, description: filler(name, size), input_schema: { type: 'object', properties: {} } });
const browser = ['open', 'click', 'type', 'screenshot', 'read_page', 'console', 'resize', 'close'];
const ticket = ['search', 'read', 'create', 'update', 'close', 'reopen', 'assign', 'comment', 'list_comments', 'label', 'list_labels', 'link', 'list_links', 'attach',
  'list_attachments', 'move', 'list_boards', 'read_board', 'list_sprints', 'read_sprint', 'list_people', 'watch', 'history', 'report'];
function shapeOn(at: number) {
  const version = versions.findLast(item => item.from <= at)!, served = at >= tickets;
  const system = [['You are a synthetic agent.', 2600], ['# Doing tasks', version.tasks], ['# Tone and style', version.tone], ['# Using tools', 6200], ['# Environment', 1500]] as const;
  return {
    version, hash: `${versions.indexOf(version)}${Number(served)}`.padEnd(16, 'c'),
    shape: {
      system: [{ type: 'text', text: system.map(([heading, size]) => `${heading}\n${filler('Text', size)}`).join('\n') }],
      tools: [tool('Bash', version.bash), tool('Read', version.read), ...['Edit', 'Write', 'Grep', 'Glob'].map(name => tool(name, 3200)), tool('Agent', 8800), tool('WebSearch', 2900), tool('WebFetch', 2700),
        ...browser.map(name => tool(`mcp__browser__${name}`, 1700)), ...(served ? ticket.map(name => tool(`mcp__tickets__${name}`, 2350)) : [])],
    },
  };
}

// How a session goes: the reasoning in a typical response, by thinking level, and what the newest version and the marker
// do to it. The rest of a response is about as long in every session.
const typical = { medium: 130, high: 230, xhigh: 360 } as const, rest = 340;
type Level = keyof typeof typical;

const line = (record: object) => `${JSON.stringify(record)}\n`;
function session(at: number, index: number) {
  const id = `demo-${String(at).padStart(2, '0')}-${index}`, project = weighted(projects), model = weighted([['claude-opus-5-5', 9], ['claude-sonnet-5-5', 1]] as const);
  const level: Level = weighted([['xhigh', 11], ['high', 7], ['medium', 2.4]] as const), marked = at >= marker.from && at <= marker.to && random() < 0.35;
  const { version, hash, shape } = shapeOn(at), cwd = `C:/work/${project}`;
  let clock = first + at * day + Math.round(between(7.5, 17.5) * 3_600_000);
  const now = () => new Date(clock).toISOString();
  const base = { sessionId: id, version: version.name }, rulesSize = instructions[project]! * (project === 'web-shop' && at >= rules ? 1.35 : 1);
  const listed = [...skills, ...(at >= plugin ? ['audits:contrast', 'audits:links', 'audits:speed'] : [])];
  let text = line({ type: 'api-request-shape', ...base, shapeHash: hash, timestamp: now(), shape });
  text += line({ type: 'atis-latch', atis: marked ? marker.id : '', sessionId: id });
  text += line({ type: 'attachment', ...base, timestamp: now(), attachment: { type: 'instructions', files: [{ path: `${cwd}/CLAUDE.md`, type: 'Project', content: filler(project, rulesSize) }] } });
  text += line({ type: 'attachment', ...base, timestamp: now(), attachment: { type: 'skill_listing', isInitial: true, skillCount: listed.length, names: listed,
    digests: listed.map(name => `digest-${name}`), content: listed.map(name => `- ${name}: ${filler(name, 420)}`).join('\n') } });
  text += line({ type: 'attachment', ...base, timestamp: now(), attachment: { type: 'mcp_instructions_delta', addedNames: ['browser', ...(at >= tickets ? ['tickets'] : [])],
    addedBlocks: [filler('browser', 1900), ...(at >= tickets ? [filler('tickets', 2600)] : [])], removedNames: [] } });

  // About four characters to a token, which is close enough for an invented history.
  const start = (JSON.stringify(shape).length + rulesSize + listed.length * 430 + (at >= tickets ? 4500 : 1900)) / 4 + between(300, 2400);
  const rise = (version.name === '9.4.0' ? 1.4 : 1) * (marked ? 0.62 : 1);
  const thought = spread(typical[level] * rise * (model === 'claude-sonnet-5-5' ? 0.8 : 1), 0.17), answer = spread(rest, 0.12), perRequest = spread(1.3, 0.14), pace = spread(74, 0.1);
  const requests = random() < 0.12 ? whole(6, 18) : Math.round(Math.min(150, Math.max(22, spread(48, 0.45))));
  let held = 0, context = start;
  for (let number = 0; number < requests; number += 1) {
    const ref = `${id}-${number}`, ends = number === requests - 1 || random() < 0.11, reasoning = Math.round(spread(thought, 0.7)), output = reasoning + Math.max(24, Math.round(spread(answer, 0.75)));
    const names = ends ? [] : Array.from({ length: Math.max(1, Math.round(spread(perRequest, 0.5))) }, () => weighted([['Read', 8], ['Bash', 7], ['Edit', 6], ['Grep', 3], ['Write', 1],
      ['mcp__browser__screenshot', project === 'design-system' || project === 'web-shop' ? 1 : 0], ['mcp__tickets__read', at >= tickets && project === 'mobile-app' ? 0.8 : 0]] as const));
    // A long pause now and then, after which the cache has run out.
    const pause = number > 0 && random() < 0.015;
    clock += pause ? 5_400_000 : Math.round(between(2, 45) * 1000);
    const read = pause ? 0 : Math.round(held), input = whole(3, 12), write = Math.round(context) - read;
    text += line({ type: 'api-request', id: `request-${ref}`, ...base, timestamp: now(), querySource: 'repl_main_thread', shapeHash: hash,
      params: { model, betas: version.betas, max_tokens: 64000, thinking: { type: 'adaptive' }, output_config: { effort: level } } });
    clock += Math.round((1.3 + output / spread(pace, 0.12)) * 1000);
    text += line({ type: 'assistant', ...base, requestRef: `request-${ref}`, requestId: `provider-${ref}`, uuid: `row-${ref}`, isSidechain: false, effort: level, entrypoint: 'cli', cwd, timestamp: now(),
      message: { id: `message-${ref}`, model, stop_reason: ends ? 'end_turn' : 'tool_use', content: names.map((name, call) => ({ type: 'tool_use', id: `call-${ref}-${call}`, name, input: {} })),
        usage: { input_tokens: input, cache_read_input_tokens: read, cache_creation_input_tokens: write, output_tokens: output, output_tokens_details: { thinking_tokens: reasoning } } } });
    if (names.length) {
      clock += Math.round(between(0.3, 6) * 1000);
      text += line({ type: 'user', sessionId: id, isSidechain: false, timestamp: now(), message: { content: names.map((_, call) => ({ type: 'tool_result', tool_use_id: `call-${ref}-${call}`, is_error: random() < 0.021 })) } });
    }
    held = context;
    context += output + names.length * spread(900, 0.6) + (ends ? between(60, 900) : 0);
    if (context > 180_000) {
      const after = start + between(9000, 16_000);
      text += line({ type: 'system', subtype: 'compact_boundary', uuid: `compaction-${ref}`, sessionId: id, timestamp: now(),
        compactMetadata: { trigger: 'auto', preTokens: Math.round(context), postTokens: Math.round(after), durationMs: 31_000 } });
      context = after; held = 0;
    }
  }
  return { id, project, text };
}

let sessions = 0;
for (let at = 0; at < days; at += 1) {
  const weekend = [0, 6].includes(new Date(first + at * day).getUTCDay());
  for (let index = 0, count = weekend ? whole(0, 1) : whole(4, 7); index < count; index += 1) {
    const { id, project, text } = session(at, index), folder = join(root, 'claude', 'projects', project);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, `${id}.jsonl`), text);
    sessions += 1;
  }
}

const data = join(root, 'data'), command = join(import.meta.dirname, '..', 'bin', 'cc-insights.mjs');
// For this process too: what the page rests on counts the logs in these folders, which must not be anyone's own.
Object.assign(process.env, { CC_INSIGHTS_DATA_DIR: data, CLAUDE_CONFIG_DIR: join(root, 'claude'), CC_INSIGHTS_ROOTS: '' });
function run(...args: string[]) {
  const result = spawnSync(process.execPath, [command, ...args], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`${args[0]}: ${result.stderr || result.stdout}`);
  return result.stdout;
}
run('scan', '--all');
console.log(run('report', join(import.meta.dirname, 'readme-report.json'), '--no-scan', '--text'));
const reports = join(data, 'reports');
copyFileSync(join(reports, readdirSync(reports).find(name => name.endsWith('.html'))!), join(root, 'report.html'));

// The page as it was on the evening of the last day, so that it does not count the days since.
const { openLedger } = await import('../helper/ledger.mts'), { withViews } = await import('../helper/query.mts'), { pageData, pageHtml } = await import('../helper/page.mts');
const path = join(data, 'insights.sqlite'), db = withViews(openLedger(path));
const page = pageData(db, path, data, new Date(first + (days - 1) * day + 18 * 3_600_000));
db.close();
writeFileSync(join(root, 'page.html'), pageHtml(page));
console.log(`${sessions} invented sessions. The page and the report are in ${root}`);
