import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { compactions, period, select, starts } from './compare.mts';
import { changes, type Change } from './query.mts';
import { status } from './status.mts';

// The overview page: one HTML file with its data inside. The page works out every figure itself, for any period
// and filter, so that nothing has to be built again and no server has to run. It carries a row of numbers per
// request and not a figure per session, because a filter decides which requests of a session count. The rows hold
// no text, no request id and no conversation id. The file names projects and setup: it is private.

const day = 86_400_000;
const pad = (n: number) => String(n).padStart(2, '0');
const dayOf = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
// Days are counted between dates, not between moments, so that a change of the clocks moves nothing.
const dayNumber = (text: string) => Math.round(Date.parse(`${text}T00:00:00Z`) / day);

// The distinct values of a column, and each row's place among them.
function listed() {
  const places = new Map<string | null, number>();
  return {
    place(value: string | null) {
      const held = places.get(value);
      if (held !== undefined) return held;
      places.set(value, places.size);
      return places.size - 1;
    },
    values: () => [...places.keys()],
  };
}

export type Entry = { day: number; side: 'claude' | 'setup' | 'choice'; kind: string; name: string; change: string;
  before: number | null; after: number | null; longer: number; shorter: number; count: number; variant: boolean };

// What a tool or a skill arrives with: a tool's MCP server, a skill's plugin (the part of its name before the colon).
const family = (row: Change) => (row.kind === 'tool' && row.origin !== 'built in' ? row.server
  : row.kind === 'skill' && row.subject.includes(':') ? row.subject.slice(0, row.subject.indexOf(':')) : null);

// Whose change a row is, by the rules of the investigate skill.
function sideOf(row: Change): Entry['side'] {
  if (row.kind === 'model' || (row.kind === 'request setting' && row.subject.startsWith('effort '))) return 'choice';
  if (['client version', 'beta flag', 'request setting', 'system prompt'].includes(row.kind)) return 'claude';
  return row.kind === 'tool' && row.origin === 'built in' ? 'claude' : 'setup';
}

const asker = (source: string | null) => (source === null ? '' : source === 'sdk' ? 'Desktop' : source === 'repl_main_thread' ? 'terminal'
  : source.startsWith('agent:') ? `${source.slice(source.lastIndexOf(':') + 1)} subagent` : source);

function nameOf(row: Change, group: string | null) {
  if (row.kind === 'system prompt') {
    const section = row.subject.replace(/^\d+\/\d+ · /, '').replace(/^#+ /, '');
    return `${section === '(start)' ? 'Opening' : section} (${asker(row.query_source)})`;
  }
  if (row.kind === 'instruction file') return row.subject.split(/[\\/]/).slice(-3).join('/');
  if (row.kind === 'request setting') return `${row.subject.replace(' · ', ', ')}: ${String(row.after).replace(/^\{"type":"([^"]+)"\}$/, '$1')}`;
  return plain(group ?? row.subject);
}

// A name as a person would say it: "mcp__Claude_Browser__navigate" is navigate, of Claude_Browser. A plugin's server
// carries the plugin's name twice, and a connector may have only an identifier, which its first part is enough of.
function plain(name: string) {
  const [server, ...tool] = name.replace(/^mcp__/, '').split('__');
  const short = server!.replace(/^plugin[_:](.+)[_:]\1$/, '$1 (plugin)').replace(/^([0-9a-f]{8})(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/, 'connector $1')
    .replace(/^claude[_.]ai[_ ](.+)$/, (_, connector: string) => `${connector.replaceAll('_', ' ')} (connector)`);
  return tool.length ? `${tool.join('__')} (${short.replace(/ \((plugin|connector)\)$/, ' $1')})` : short;
}

const kindOf = (row: Change) => (row.kind === 'tool' ? (row.origin === 'built in' ? 'built-in tool' : 'MCP tool') : row.kind === 'mcp server' ? 'MCP server' : row.kind);

// The changes as entries of a day. What arrives together is one entry: the tools of one server, the skills of one
// plugin, and a subject that changed several times in a day.
export function entries(rows: readonly Change[], first: number): Entry[] {
  const groups = new Map<string, { rows: Change[]; group: string | null }>();
  for (const row of rows) {
    const group = family(row);
    const key = [row.day, row.kind, row.change, row.variant, group === null ? `${row.subject}|${row.query_source}|${row.change === 'changed' ? '' : row.after}` : `*${group}`].join('|');
    const held = groups.get(key);
    if (held) held.rows.push(row); else groups.set(key, { rows: [row], group });
  }
  return [...groups.values()].map(({ rows: found, group }) => {
    // One subject can change several times in a day: it went from its first size to its last.
    const row = found[0]!, sizes = new Map<string, { before: number | null; after: number | null }>();
    for (const item of found) sizes.set(item.subject, { before: sizes.has(item.subject) ? sizes.get(item.subject)!.before : item.size_before, after: item.size_after });
    const subjects = [...sizes.values()], total = (side: 'before' | 'after') => (subjects.every(item => item[side] !== null) ? subjects.reduce((sum, item) => sum + item[side]!, 0) : null);
    const moved = (way: number) => subjects.filter(item => item.before !== null && item.after !== null && Math.sign(item.after - item.before) === way).length;
    return { day: dayNumber(row.day) - first, side: sideOf(row), kind: kindOf(row),
      name: nameOf(row, subjects.length > 1 ? group : null), change: row.change, variant: row.variant === 1, count: subjects.length,
      before: total('before'), after: total('after'), longer: moved(1), shorter: moved(-1) };
  });
}

// The reports saved so far, newest first. One that cannot be read is left out of the list, not a reason to fail.
function reports(dataFolder: string) {
  const folder = join(dataFolder, 'reports');
  if (!existsSync(folder)) return [];
  return readdirSync(folder).filter(name => name.endsWith('.json')).flatMap(name => {
    const page = join(folder, name.replace(/json$/, 'html'));
    try {
      const { question, built } = JSON.parse(readFileSync(join(folder, name), 'utf8'));
      return typeof question === 'string' && typeof built === 'string' && existsSync(page) ? [{ question, built, page: pathToFileURL(page).href }] : [];
    } catch { return []; }
  }).sort((a, b) => (a.built < b.built ? 1 : -1)).slice(0, 10);
}

export function pageData(db: DatabaseSync, path: string, dataFolder: string, now = new Date()) {
  const bounds = db.prepare('SELECT min(day) AS first, max(day) AS last FROM requests').get() as { first: string | null; last: string | null };
  if (bounds.first === null || bounds.last === null) throw new Error('The ledger holds no requests yet. Run "cc-insights scan --all" first.');
  const today = dayOf(now) > bounds.last ? dayOf(now) : bounds.last;
  const first = dayNumber(bounds.first), whole = period(`${bounds.first}..${today}`);
  const place = (at: string) => dayNumber(dayOf(new Date(at))) - first;

  const models = listed(), projects = listed(), efforts = listed(), conversations = listed(), experiments = listed(), clients = listed();
  const calls = new Map((db.prepare(`SELECT request, sum(outcome = 'succeeded') AS succeeded, sum(outcome = 'reported_error') AS failed
    FROM tool_calls WHERE outcome IS NOT NULL GROUP BY request`).all() as { request: string; succeeded: number; failed: number }[]).map(row => [row.request, row]));
  const rows = select(db, whole, {}).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  const column = <T,>(pick: (row: typeof rows[number]) => T) => rows.map(pick);
  const requests = {
    day: column(row => place(row.at)), model: column(row => models.place(row.model)), project: column(row => projects.place(row.project)),
    effort: column(row => efforts.place(row.effort)), conversation: column(row => conversations.place(row.conversation)),
    main: column(row => Number(row.scope === 'main')), ended: column(row => Number(row.stop_reason === 'end_turn')),
    input: column(row => row.input_tokens), read: column(row => row.cache_read_tokens), write: column(row => row.cache_write_tokens),
    output: column(row => row.output_tokens), reasoning: column(row => row.reasoning_tokens), calls: column(row => row.tool_calls),
    seconds: column(row => row.seconds), resolved: column(row => { const call = calls.get(row.id); return call ? call.succeeded + call.failed : 0; }),
    failed: column(row => calls.get(row.id)?.failed ?? 0),
  };
  // What holds for a whole conversation, by its place: the experiment ID it was given and the client it began with.
  const opening = new Map<string, typeof rows[number]>();
  for (const row of rows) if (!opening.has(row.conversation)) opening.set(row.conversation, row);
  const perConversation = { experiment: [...opening.values()].map(row => experiments.place(row.experiment)), client: [...opening.values()].map(row => clients.place(row.client_version)) };
  const size = (item: ReturnType<typeof starts>[number], kind: string) => (item.setup === null ? null : item.setup.get(kind)?.size ?? 0);
  const begun = starts(db, whole, rows).map(item => ({
    conversation: conversations.place(item.row.conversation), model: models.place(item.row.model), effort: efforts.place(item.row.effort), project: projects.place(item.row.project),
    context: item.context, system: item.shape?.system ?? null, tools: item.shape?.tools ?? null,
    instructions: size(item, 'instruction file'), skills: size(item, 'skills'), servers: size(item, 'mcp server'), deferred: size(item, 'deferred tools'),
  }));
  const main = new Set(rows.filter(row => row.scope === 'main').map(row => row.conversation));
  const compacted = compactions(db, whole, main).map(item => ({ day: place(item.at), conversation: conversations.place(item.conversation), before: item.context_before, after: item.context_after }));
  const versions = db.prepare(`SELECT subject AS version, day FROM changes WHERE kind = 'client version' ORDER BY at`).all() as { version: string; day: string }[];
  const { version, requests: covered, whatWasSent, logs, archive, lastPass, problems } = status(db, path, dataFolder, null);
  return {
    built: now.toISOString(), firstDay: bounds.first, days: dayNumber(today) - first + 1,
    models: models.values(), projects: projects.values(), efforts: efforts.values(), experiments: experiments.values(), clients: clients.values(),
    requests, conversations: perConversation, starts: begun, compactions: compacted,
    versions: versions.map(item => ({ version: item.version, day: dayNumber(item.day) - first })),
    changes: entries(changes(db).changes, first), reports: reports(dataFolder),
    coverage: { version, requests: covered, whatWasSent, logs, archive, lastPass, problems },
  };
}

export type PageData = ReturnType<typeof pageData>;

export const asset = (name: string) => readFileSync(join(import.meta.dirname, '..', 'page', name), 'utf8');

// Puts the page together. The scripts become one, so the file needs nothing beside it; its policy forbids it
// to fetch anything, so what it holds cannot leave through it.
export function pageHtml(data: PageData): string {
  const script = ['words.mjs', 'figures.mjs', 'page.mjs'].map(asset).join('\n').replace(/^import .*$/gm, '').replace(/^export /gm, '');
  const parts: Record<string, string> = { style: asset('base.css') + asset('page.css'), script, data: gzipSync(JSON.stringify(data), { level: 9 }).toString('base64') };
  return asset('page.html').replace(/<!--(style|script|data)-->/g, (_, name: string) => parts[name]!);
}

// Writes the page beside the ledger, never into the project someone happens to work in.
export function writePage(html: string, file: string) {
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(`${file}.new`, html);
  renameSync(`${file}.new`, file);
  return { path: file, bytes: Buffer.byteLength(html) };
}

// Hands the file to whatever opens web pages on this computer, without a shell that would read the path as code.
// Resolves to whether the opener started; what it does after that is not seen from here.
export function openPage(file: string): Promise<boolean> {
  const [command, args]: [string, string[]] = process.platform === 'win32' ? ['rundll32.exe', ['url.dll,FileProtocolHandler', file]]
    : [process.platform === 'darwin' ? 'open' : 'xdg-open', [file]];
  return new Promise(settle => {
    const child = spawn(command, args, { detached: true, stdio: 'ignore' });
    child.once('error', () => settle(false));
    child.once('spawn', () => { child.unref(); settle(true); });
  });
}
