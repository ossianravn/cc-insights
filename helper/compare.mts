import type { DatabaseSync } from 'node:sqlite';
import { instant } from './query.mts';

// Two periods set beside each other on a fixed set of measures, so that the common answer does not depend on
// anyone writing correct SQL. Every figure comes with the number of requests or conversations it rests on,
// and with a median beside the mean. The mix of work in the two periods is shown too, because a difference
// between periods is often a difference in what was being done.

// Under this many, a figure is marked: it rests on few requests.
export const few = 30;
// A share that moved by at least this much makes the mix "different".
const shift = 0.10;

export type Period = { label: string; from: string; to: string; days: number };
export type Filters = { model?: string; effort?: string; project?: string; scope?: string; experiment?: string };
export const filterNames = ['model', 'effort', 'project', 'scope', 'experiment'] as const;

const pad = (n: number) => String(n).padStart(2, '0');
const dayOf = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

// A period is a day or a first and a last day, both included, in this computer's time.
export function period(text: string): Period {
  const match = /^(\d{4}-\d{2}-\d{2})(?:\.\.(\d{4}-\d{2}-\d{2}))?$/.exec(text);
  if (!match) throw new Error(`A period is a day, or a first and a last day with two dots between them: 2026-12-01..2026-12-07. Got "${text}".`);
  const first = match[1]!, last = match[2] ?? first;
  const from = instant(first, 'A period'), to = instant(last, 'A period', true);
  if (to <= from) throw new Error(`The period ${text} ends before it starts.`);
  return { label: first === last ? first : `${first}..${last}`, from, to, days: Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) };
}

// The days before a date against the days from it on. The recent period stops at today.
export function around(date: string, days: number, today = new Date()): [Period, Period] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`--around takes a date such as 2026-12-01. Got "${date}".`);
  if (!Number.isSafeInteger(days) || days < 1) throw new Error('--days must be a whole number of days.');
  const move = (by: number) => { const at = new Date(`${date}T00:00:00`); at.setDate(at.getDate() + by); return dayOf(at); };
  if (date > dayOf(today)) throw new Error(`${date} has not come yet.`);
  const last = move(days - 1) > dayOf(today) ? dayOf(today) : move(days - 1);
  return [period(`${move(-days)}..${move(-1)}`), period(`${date}..${last}`)];
}

type Row = {
  id: string; conversation: string; scope: string; at: string; project: string | null; client_version: string | null;
  model: string | null; effort: string | null; query_source: string | null; stop_reason: string | null;
  input_tokens: number | null; cache_read_tokens: number | null; cache_write_tokens: number | null; context_tokens: number | null;
  output_tokens: number | null; reasoning_tokens: number | null; tool_calls: number | null; seconds: number | null;
  shape: string | null; request_id: string | null; experiment: string | null;
};

// A project is a folder and everything beneath it: a session that works from a subfolder is still in the project.
// It is named by its path, or by the name of the folder alone.
const sameProject = (project: string | null, wanted: string) => {
  if (project === null) return false;
  const folders = (path: string) => path.toLowerCase().split(/[\\/]+/).filter(Boolean);
  const a = folders(project), b = folders(wanted);
  return /[\\/]/.test(wanted) ? b.every((folder, index) => a[index] === folder) : b.length === 1 && a.includes(b[0]!);
};

export function select(db: DatabaseSync, span: Period, filters: Filters): Row[] {
  const where = ['at >= ?', 'at < ?'], values: string[] = [span.from, span.to];
  for (const column of ['model', 'effort', 'scope', 'experiment'] as const) {
    if (filters[column] !== undefined) { where.push(`${column} = ?`); values.push(filters[column]); }
  }
  const rows = db.prepare(`
    SELECT id, conversation, scope, at, project, client_version, model, effort, query_source, stop_reason, input_tokens,
           cache_read_tokens, cache_write_tokens, context_tokens, output_tokens, reasoning_tokens, tool_calls, seconds, shape, request_id, experiment
    FROM requests WHERE ${where.join(' AND ')}
  `).all(...values) as Row[];
  return filters.project === undefined ? rows : rows.filter(row => sameProject(row.project, filters.project!));
}

type Side = { n: number; mean: number | null; median: number | null };
type Kind = 'per request' | 'per conversation' | 'per compaction' | 'rate';
export type Measure = {
  group: string; measure: string; unit: string; kind: Kind; of: string;
  earlier: Side; recent: Side;
  change: { mean: number | null; meanPercent: number | null; median: number | null; medianPercent: number | null };
  few: boolean;
};

function spread(values: readonly number[]): Side {
  if (!values.length) return { n: 0, mean: null, median: null };
  const sorted = [...values].sort((a, b) => a - b);
  const at = (sorted.length - 1) / 2;
  return { n: sorted.length, mean: sorted.reduce((sum, value) => sum + value, 0) / sorted.length,
    median: (sorted[Math.floor(at)]! + sorted[Math.ceil(at)]!) / 2 };
}

const difference = (a: number | null, b: number | null) => (a === null || b === null ? null : b - a);
const percent = (a: number | null, b: number | null) => (a === null || b === null || a === 0 ? null : 100 * (b - a) / a);

function measure(group: string, name: string, unit: string, kind: Kind, of: string, earlier: Side, recent: Side): Measure {
  return { group, measure: name, unit, kind, of, earlier, recent,
    change: { mean: difference(earlier.mean, recent.mean), meanPercent: percent(earlier.mean, recent.mean),
      median: difference(earlier.median, recent.median), medianPercent: percent(earlier.median, recent.median) },
    few: earlier.n < few || recent.n < few };
}

// A rate: one figure for the whole period (a sum over a sum), with what it was counted over.
const rate = (over: number, value: number | null): Side => ({ n: over, mean: over ? value : null, median: null });
const total = (rows: readonly Row[], pick: (row: Row) => number | null) => rows.reduce((sum, row) => sum + (pick(row) ?? 0), 0);

// What each conversation that began in the period started with.
export function starts(db: DatabaseSync, span: Period, rows: readonly Row[]) {
  const from = Date.parse(span.from), to = Date.parse(span.to);
  const first = new Map<string, Row>();
  for (const row of rows) {
    if (row.scope !== 'main') continue;
    const held = first.get(row.conversation);
    if (!held || row.at < held.at) first.set(row.conversation, row);
  }
  const conversation = db.prepare(`
    SELECT min(CASE WHEN scope = 'main' THEN observed_at END) AS first, count(*) AS requests
    FROM main.transcript_responses WHERE owner_session_id = ? AND stop_reason IS NOT NULL
  `);
  const shape = db.prepare('SELECT system_size, tools_size, tool_count FROM main.sent_shapes WHERE hash = ?');
  const setup = db.prepare(`
    SELECT kind, count(DISTINCT name) AS names, COALESCE(sum(size), 0) AS size, COALESCE(sum(item_count), 0) AS items
    FROM main.setup_items WHERE session_id = ? AND agent_id = '' AND observed_at <= ? GROUP BY kind
  `);
  const found: { row: Row; context: number | null; requests: number; shape: { system: number; tools: number; count: number } | null;
    setup: Map<string, { names: number; size: number; items: number }> | null }[] = [];
  for (const [id, row] of first) {
    const whole = conversation.get(id)!;
    // Only conversations that began in the period, and whose first request passed the filters.
    if (typeof whole.first !== 'number' || whole.first < from || whole.first >= to) continue;
    if (Date.parse(row.at) !== Math.floor(whole.first / 1000) * 1000) continue;
    const sent = row.shape === null ? undefined : shape.get(row.shape);
    const items = setup.all(id, whole.first);
    found.push({
      row, context: row.context_tokens, requests: Number(whole.requests),
      shape: sent ? { system: Number(sent.system_size), tools: Number(sent.tools_size), count: Number(sent.tool_count) } : null,
      setup: items.length ? new Map(items.map(item => [String(item.kind), { names: Number(item.names), size: Number(item.size), items: Number(item.items) }])) : null,
    });
  }
  return found;
}

// How the tool calls of each request ended.
function callResults(db: DatabaseSync, span: Period, ids: ReadonlySet<string>) {
  const found = new Map<string, { resolved: number; failed: number }>();
  for (const call of db.prepare('SELECT request, outcome FROM tool_calls WHERE at >= ? AND at < ? AND outcome IS NOT NULL').iterate(span.from, span.to)) {
    const id = String(call.request);
    if (!ids.has(id) || (call.outcome !== 'succeeded' && call.outcome !== 'reported_error')) continue;
    const held = found.get(id) ?? { resolved: 0, failed: 0 };
    held.resolved += 1;
    if (call.outcome === 'reported_error') held.failed += 1;
    found.set(id, held);
  }
  return found;
}

// The automatic compactions of the main agent in the period, in the conversations the requests come from.
export function compactions(db: DatabaseSync, span: Period, conversations: ReadonlySet<string>) {
  return (db.prepare(`SELECT conversation, at, context_before, context_after FROM compactions
    WHERE at >= ? AND at < ? AND agent IS NULL AND trigger = 'auto'`).all(span.from, span.to) as { conversation: string; at: string; context_before: number | null; context_after: number | null }[])
    .filter(row => conversations.has(row.conversation));
}

const mixOf = (rows: readonly Row[], pick: (row: Row) => string | null) => {
  const counts = new Map<string, number>();
  for (const row of rows) { const value = pick(row) ?? '(not recorded)'; counts.set(value, (counts.get(value) ?? 0) + 1); }
  return counts;
};

// What a period's figures are worked out from.
export function gather(db: DatabaseSync, span: Period, filters: Filters) {
  const rows = select(db, span, filters);
  const main = rows.filter(row => row.scope === 'main');
  return { span, rows, main, starts: filters.scope === 'subagent' ? [] : starts(db, span, rows),
    compactions: filters.scope === 'subagent' ? [] : compactions(db, span, new Set(main.map(row => row.conversation))),
    calls: callResults(db, span, new Set(rows.map(row => row.id))) };
}
export type Gathered = ReturnType<typeof gather>;

// The same, a day at a time, in this computer's time. A day without a request is left out.
export function byDay(s: Gathered): Map<string, Gathered> {
  const days = new Map<string, Gathered>();
  const on = (at: string) => {
    const day = dayOf(new Date(at)), held = days.get(day);
    if (held) return held;
    const made = { span: s.span, rows: [], main: [], starts: [], compactions: [], calls: s.calls } as Gathered;
    days.set(day, made);
    return made;
  };
  for (const row of s.rows) on(row.at).rows.push(row);
  for (const row of s.main) on(row.at).main.push(row);
  for (const item of s.starts) on(item.row.at).starts.push(item);
  for (const item of s.compactions) on(item.at).compactions.push(item);
  return new Map([...days].sort(([a], [b]) => (a < b ? -1 : 1)));
}

// A measure is worked out from a period. One that rests on a handful of values a day, such as one per
// conversation, also has those values as points with their time, because a day's median would hide them.
type Point = { at: string; value: number };
export type Definition = { group: string; measure: string; unit: string; kind: Kind; of: string; value: (s: Gathered) => Side; points?: (s: Gathered) => Point[] };
const valuesOf = (points: readonly Point[]) => spread(points.map(point => point.value));

const each = (name: string, unit: string, pick: (row: Row) => number | null): Definition => ({
  group: 'Per request', measure: name, unit, kind: 'per request', of: 'requests', value: s => spread(s.rows.flatMap(row => pick(row) ?? [])) });
const rates = (name: string, unit: string, of: string, value: (s: Gathered) => Side, group = 'Rates'): Definition => ({ group, measure: name, unit, kind: 'rate', of, value });

const limits = 'Context limit (main agent)', beginning = 'Start of a conversation';
const cut = (name: string, pick: (item: Gathered['compactions'][number]) => number | null): Definition => {
  const points = (s: Gathered) => s.compactions.flatMap(item => { const value = pick(item); return value === null ? [] : [{ at: item.at, value }]; });
  return { group: limits, measure: name, unit: 'tokens', kind: 'per compaction', of: 'automatic compactions', points, value: s => valuesOf(points(s)) };
};
const start = (name: string, unit: string, pick: (item: Gathered['starts'][number]) => number | null): Definition => {
  const points = (s: Gathered) => s.starts.flatMap(item => { const value = pick(item); return value === null ? [] : [{ at: item.row.at, value }]; });
  return { group: beginning, measure: name, unit, kind: 'per conversation', of: 'conversations', points, value: s => valuesOf(points(s)) };
};
const setup = (kind: string, field: 'names' | 'size' | 'items') => (item: Gathered['starts'][number]) =>
  (item.setup === null ? null : item.setup.get(kind)?.[field] ?? 0);
const largest = (s: Gathered): Point[] => {
  const most = new Map<string, Point>();
  for (const row of s.main) {
    if (row.context_tokens !== null && row.context_tokens > (most.get(row.conversation)?.value ?? -1)) most.set(row.conversation, { at: row.at, value: row.context_tokens });
  }
  return [...most.values()];
};

export const definitions: readonly Definition[] = [
  each('context tokens', 'tokens', row => row.context_tokens),
  each('uncached input tokens', 'tokens', row => row.input_tokens),
  each('cache read tokens', 'tokens', row => row.cache_read_tokens),
  each('cache write tokens', 'tokens', row => row.cache_write_tokens),
  each('output tokens', 'tokens', row => row.output_tokens),
  each('reasoning tokens', 'tokens', row => row.reasoning_tokens),
  each('tool calls', 'calls', row => row.tool_calls),
  each('response seconds', 'seconds', row => row.seconds),

  rates('context read from cache', 'percent', 'requests', s => {
    const known = s.rows.filter(row => row.context_tokens !== null && row.cache_read_tokens !== null);
    const context = total(known, row => row.context_tokens);
    return rate(known.length, context ? 100 * total(known, row => row.cache_read_tokens) / context : null);
  }),
  rates('output tokens per second', 'tokens per second', 'requests', s => {
    const timed = s.rows.filter(row => row.seconds !== null && row.seconds > 0 && row.output_tokens !== null);
    const seconds = total(timed, row => row.seconds);
    return rate(timed.length, seconds ? total(timed, row => row.output_tokens) / seconds : null);
  }),
  rates('failed tool calls', 'percent', 'tool calls with a result', s => {
    let resolved = 0, failed = 0;
    for (const row of s.rows) { const calls = s.calls.get(row.id); resolved += calls?.resolved ?? 0; failed += calls?.failed ?? 0; }
    return rate(resolved, resolved ? 100 * failed / resolved : null);
  }),
  rates('requests per finished turn', 'requests', 'finished turns', s => {
    const turns = s.rows.filter(row => row.stop_reason === 'end_turn').length;
    return rate(turns, turns ? s.rows.length / turns : null);
  }),

  // How far a conversation's context gets, and where Claude Code cuts it down. The context before an
  // automatic compaction is where the limit lay; no setting sent with a request says it.
  { group: limits, measure: 'largest context of a conversation', unit: 'tokens', kind: 'per conversation', of: 'conversations', points: largest, value: s => valuesOf(largest(s)) },
  cut('context tokens before an automatic compaction', item => item.context_before),
  cut('context tokens after it', item => item.context_after),
  rates('automatic compactions per 1,000 requests', 'compactions', 'requests', s => rate(s.main.length, s.main.length ? 1000 * s.compactions.length / s.main.length : null), limits),

  start('context tokens of the first request', 'tokens', item => item.context),
  start('system prompt characters', 'characters', item => item.shape?.system ?? null),
  start('tool definition characters', 'characters', item => item.shape?.tools ?? null),
  start('tools defined', 'tools', item => item.shape?.count ?? null),
  start('instruction file characters', 'characters', setup('instruction file', 'size')),
  start('instruction files', 'files', setup('instruction file', 'names')),
  start('skill list characters', 'characters', setup('skills', 'size')),
  start('skills listed', 'skills', setup('skills', 'items')),
  start('mcp server instruction characters', 'characters', setup('mcp server', 'size')),
  start('mcp servers', 'servers', setup('mcp server', 'names')),
  start('deferred tool list characters', 'characters', setup('deferred tools', 'size')),
  start('deferred tools', 'tools', setup('deferred tools', 'items')),
  start('requests in the conversation', 'requests', item => item.requests),
];

// The client versions with the day each was first seen, in order.
export const versionsSeen = (db: DatabaseSync) => (db.prepare(`SELECT client_version AS version, min(observed_at) AS first FROM main.transcript_responses
  WHERE client_version IS NOT NULL AND observed_at IS NOT NULL GROUP BY client_version ORDER BY first`).all() as { version: string; first: number }[])
  .map(item => ({ ...item, day: dayOf(new Date(item.first)) }));

export function compare(db: DatabaseSync, earlier: Period, recent: Period, filters: Filters = {}) {
  if (filters.scope !== undefined && filters.scope !== 'main' && filters.scope !== 'subagent') throw new Error('--scope is main or subagent.');
  const a = gather(db, earlier, filters), b = gather(db, recent, filters);

  // A filter that matches nothing is most often a misspelt value: say what there is to choose from.
  if (!a.rows.length && !b.rows.length && Object.keys(filters).length) {
    const present = (column: string) => db.prepare(`SELECT DISTINCT ${column} AS value FROM requests WHERE at >= ? AND at < ? AND ${column} IS NOT NULL`)
      .all(earlier.from < recent.from ? earlier.from : recent.from, earlier.to > recent.to ? earlier.to : recent.to).map(row => String(row.value));
    const choices = filterNames.filter(column => filters[column] !== undefined)
      .map(column => `${column}: ${present(column).join(', ') || 'none'}`);
    throw new Error(`No request in either period matches. Recorded in these periods:\n  ${choices.join('\n  ')}`);
  }

  // The context limit and the start of a conversation are the main agent's.
  const asked = definitions.filter(item => filters.scope !== 'subagent' || (item.group !== limits && item.group !== beginning));
  const measures = asked.map(item => measure(item.group, item.measure, item.unit, item.kind, item.of, item.value(a), item.value(b)));

  // The mix: what share of the requests each value has in each period.
  const dimensions: [string, keyof Filters | null, (row: Row) => string | null][] = [
    ['model', 'model', row => row.model], ['effort', 'effort', row => row.effort],
    ['main agent or subagent', 'scope', row => row.scope], ['project', 'project', row => row.project],
    ['kind of request', null, row => row.query_source], ['client version', null, row => row.client_version],
    ['experiment', 'experiment', row => row.experiment],
  ];
  const mix: { dimension: string; filter: string | null; differs: boolean; values: { value: string; earlier: number; recent: number }[] }[] = [];
  for (const [dimension, filter, pick] of dimensions) {
    const before = mixOf(a.rows, pick), after = mixOf(b.rows, pick);
    const values = [...new Set([...before.keys(), ...after.keys()])].map(value => ({ value,
      earlier: a.rows.length ? (before.get(value) ?? 0) / a.rows.length : 0, recent: b.rows.length ? (after.get(value) ?? 0) / b.rows.length : 0 }))
      .sort((x, y) => Math.max(y.earlier, y.recent) - Math.max(x.earlier, x.recent));
    mix.push({ dimension, filter: filter === null ? null : `--${filter}`,
      differs: a.rows.length > 0 && b.rows.length > 0 && values.some(value => Math.abs(value.earlier - value.recent) >= shift),
      values: values.filter(value => Math.max(value.earlier, value.recent) >= 0.02).slice(0, 8) });
  }

  const summary = (s: typeof a) => ({ ...s.span, requests: s.rows.length, conversations: new Set(s.rows.map(row => row.conversation)).size,
    conversationsBegun: s.starts.length, requestsWithRecordOfWhatWasSent: s.rows.filter(row => row.request_id !== null).length,
    tokens: { uncachedInput: total(s.rows, row => row.input_tokens), cacheRead: total(s.rows, row => row.cache_read_tokens),
      cacheWrite: total(s.rows, row => row.cache_write_tokens), output: total(s.rows, row => row.output_tokens) } });
  const notes: string[] = [];
  const recordsFrom = db.prepare("SELECT strftime('%Y-%m-%dT%H:%M:%SZ', min(observed_at) / 1000, 'unixepoch') AS at FROM main.sent_requests").get()?.at;
  for (const [name, s] of [['earlier', a], ['recent', b]] as const) {
    const without = s.rows.length - s.rows.filter(row => row.request_id !== null).length;
    if (s.rows.length && without / s.rows.length >= 0.05) {
      const why = typeof recordsFrom !== 'string' ? 'this ledger holds no such records yet'
        : s.span.from < recordsFrom ? `those records begin ${recordsFrom}` : 'some logs do not carry it';
      notes.push(`${without.toLocaleString('en-US')} of the ${s.rows.length.toLocaleString('en-US')} requests in the ${name} period have no record of what was sent (${why}). Response seconds and the sizes at the start of a conversation come from the others.`);
    }
  }
  // A period that spans an update mixes before and after, and two periods that both lie after it look alike.
  const seen = versionsSeen(db);
  const inside = (span: Period) => seen.filter(item => item.first >= Date.parse(span.from) + 86_400_000 && item.first < Date.parse(span.to))
    .map(({ version, day }) => ({ version, day }));
  const updatesInside = { earlier: inside(earlier), recent: inside(recent) };
  for (const [name, found] of Object.entries(updatesInside)) {
    if (found.length) notes.push(`The ${name} period spans ${found.length === 1 ? 'an update' : 'updates'} of Claude Code: ${found.map(item => `${item.version} was first seen on ${item.day}`).join(', ')}. ` +
      `It mixes requests from before and after. To see what came with ${found.length === 1 ? 'it' : 'one of them'}, split at its day: compare --around ${found.at(-1)!.day}.`);
  }
  if (measures.some(item => item.few)) notes.push(`A figure marked with * comes from fewer than ${few} in one of the periods.`);
  if (recent.to > new Date().toISOString()) notes.push('The recent period is still running.');
  notes.push('Conversations that are still going count as they stand, so "requests in the conversation" runs low for the recent period.');
  return { earlier: summary(a), recent: summary(b), filters, measures, mix, updatesInside,
    mixDiffers: mix.filter(item => item.differs && item.filter !== null && filters[item.filter.slice(2) as keyof Filters] === undefined).map(item => item.dimension),
    notes };
}

const figure = (value: number | null, unit: string) => {
  if (value === null) return '';
  if (unit === 'percent') return `${value.toFixed(1)}%`;
  const size = Math.abs(value);
  return size >= 100 ? Math.round(value).toLocaleString('en-US') : size >= 10 ? value.toFixed(1) : value.toFixed(2);
};
const moved = (by: number | null, share: number | null, unit: string) => {
  if (by === null) return '';
  const sign = by > 0 ? '+' : '';
  if (unit === 'percent') return `${sign}${by.toFixed(1)} points`;
  return `${sign}${figure(by, unit)}${share === null ? '' : ` (${share > 0 ? '+' : ''}${share.toFixed(0)}%)`}`;
};

// A table with its figures set to the right, so that they can be read down a column.
function grid(headers: readonly string[], rows: readonly string[][], right: readonly boolean[]): string[] {
  const widths = headers.map((header, index) => Math.max(header.length, ...rows.map(row => row[index]!.length)));
  const line = (cells: readonly string[]) => cells.map((cell, index) => (right[index] ? cell.padStart(widths[index]!) : cell.padEnd(widths[index]!))).join('  ').trimEnd();
  return [line(headers), line(widths.map(width => '-'.repeat(width))), ...rows.map(line)];
}

export function compareText(result: ReturnType<typeof compare>): string {
  const lines: string[] = [];
  const head = (name: string, s: typeof result.earlier) => `${name}  ${s.label}  ${s.days} ${s.days === 1 ? 'day' : 'days'}  ` +
    `${s.requests.toLocaleString('en-US')} requests in ${s.conversations.toLocaleString('en-US')} conversations, ${s.conversationsBegun.toLocaleString('en-US')} begun in the period`;
  lines.push(head('Earlier', result.earlier), head('Recent ', result.recent));
  const only = Object.entries(result.filters).filter(([, value]) => value !== undefined).map(([name, value]) => `${name} ${value}`);
  if (only.length) lines.push(`Only     ${only.join(', ')}`);
  const count = (side: Side) => `${side.n.toLocaleString('en-US')}${side.n < few ? '*' : ''}`;
  for (const group of [...new Set(result.measures.map(item => item.group))]) {
    const items = result.measures.filter(item => item.group === group);
    lines.push('', ...grid(
      [group, 'earlier mean', 'median', 'n', 'recent mean', 'median', 'n', 'change in mean', 'in median', 'n counts'],
      items.map(item => [item.measure,
        figure(item.earlier.mean, item.unit), item.kind === 'rate' ? '' : figure(item.earlier.median, item.unit), count(item.earlier),
        figure(item.recent.mean, item.unit), item.kind === 'rate' ? '' : figure(item.recent.median, item.unit), count(item.recent),
        moved(item.change.mean, item.change.meanPercent, item.unit), item.kind === 'rate' ? '' : moved(item.change.median, item.change.medianPercent, item.unit),
        item.of]),
      [false, true, true, true, true, true, true, true, true, false]));
  }
  const share = (value: number) => `${Math.round(100 * value)}%`;
  lines.push('', ...grid(['Mix of requests', 'value', 'earlier', 'recent', ''],
    result.mix.flatMap(item => item.values.map((value, index) => [index === 0 ? item.dimension : '', value.value, share(value.earlier), share(value.recent),
      index === 0 && item.differs ? 'differs' : ''])),
    [false, false, true, true, false]));
  if (result.mixDiffers.length) {
    lines.push('', `The periods differ in ${result.mixDiffers.join(', ')}. Compare again with ${result.mix.filter(item => result.mixDiffers.includes(item.dimension)).map(item => item.filter).join(' or ')} to hold that still.`);
  }
  if (result.notes.length) lines.push('', ...result.notes.map(note => `- ${note}`));
  return lines.join('\n');
}
