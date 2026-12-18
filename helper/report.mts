import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { measures as titled } from '../page/figures.mjs';
import { around, byDay, compare, definitions, few, gather, period, versionsSeen, type Definition, type Filters, type Period } from './compare.mts';
import { entries, type Entry } from './page.mts';
import { changes, select, type Change } from './query.mts';

// A report is the saved answer to one question. The agent gives the words and names the queries; the command runs
// them, so no figure in a report is one that somebody typed. What the queries returned is saved with the words:
// a report drawn again later, for sharing, says what it said the first time.

type Side = { n: number; mean: number | null; median: number | null };
type By = { by: number; percent: number | null };
export type Span = { from: string; to: string };
export type Compared = {
  earlier: Span & { requests: number; conversations: number }; recent: Span & { requests: number; conversations: number };
  filters: Filters;
  rows: { measure: string; unit: string; of: string; rate: boolean; earlier: Side; recent: Side; mean: By | null; median: By | null }[];
  // Where the kind of work differed too, with the value that moved most.
  differs: { dimension: string; value: string | null; earlier: number; recent: number }[];
};
export type Chart = Span & {
  measure: string; unit: string; of: string;
  // One dot for each conversation or compaction, or one value a day.
  each: boolean;
  points: { day: string; part: number; value: number; n: number }[];
  earlier: Span & { level: number | null }; recent: Span & { level: number | null };
  versions: { version: string; day: string }[];
};
export type Changed = { day: string; kind: string; name: string | null; change: string; before: number | null; after: number | null; count: number; own: boolean };
export type Finding = {
  number: number; claim: string; basis: 'recorded' | 'inferred'; text: string | null; private: boolean; command: string;
  compare?: Compared; chart?: Chart; changes?: { rows: Changed[]; more: number }; table?: { columns: string[]; rows: (string | number | null)[][] };
};
export type Report = {
  report: 1; built: string; cli: string; platform: string; question: string; answer: string; findings: Finding[]; notShown: string[];
  covers: Span & { requests: number; versions: string[] };
};

const longest = { question: 160, answer: 700, claim: 140, text: 900 };
const changesShown = 14, tableRows = 20, tableColumns = 6;
// How to write one. The command prints it, because a session may run the command where it may not read the plugin's files.
export const reportGuide = () => readFileSync(join(import.meta.dirname, '..', 'page', 'report.md'), 'utf8');
const guided = '"cc-insights report --help" prints the form.';

// The findings file, checked so that a slip is named where it is.
type Given = Record<string, unknown>;
const isGiven = (value: unknown): value is Given => typeof value === 'object' && value !== null && !Array.isArray(value);
function only(value: unknown, place: string, known: readonly string[]): Given {
  if (!isGiven(value)) throw new Error(`${place} must be an object with ${known.join(', ')}.`);
  const other = Object.keys(value).find(key => !known.includes(key));
  if (other !== undefined) throw new Error(`${place} has "${other}", which a report does not know. It knows ${known.join(', ')}. ${guided}`);
  return value;
}
function words(value: unknown, place: string, most = Infinity): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${place} must be a text.`);
  if (value.trim().length > most) throw new Error(`${place} has ${value.trim().length} characters; ${most} is the most that reads well there. Shorten it, or move detail into a finding.`);
  return value.trim();
}
const list = (value: unknown, place: string) => {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || !value.length || value.some(item => typeof item !== 'string')) throw new Error(`${place} must be a list of texts.`);
  return value as string[];
};

// A measure goes by the name `compare` prints, or by the name the overview page and the report show.
const titles = new Map<string, string>(titled.map((item: { compare: string; name: string }) => [item.compare, item.name]));
const titleOf = (item: Definition) => titles.get(item.measure) ?? item.measure.replace(/^./, letter => letter.toUpperCase()).replace(/^Mcp/, 'MCP');
function named(name: string, place: string): Definition {
  const found = definitions.find(item => [item.measure, titleOf(item)].some(known => known.toLowerCase() === name.trim().toLowerCase()));
  if (!found) throw new Error(`${place}: "${name}" is not a measure. The measures are: ${definitions.map(item => item.measure).join('; ')}.`);
  return found;
}

const spanOf = (span: Period): Span => ({ from: span.label.split('..')[0]!, to: span.label.split('..').at(-1)! });
const by = (amount: number | null, percent: number | null): By | null => (amount === null ? null : { by: amount, percent });
const quoted = (value: string) => (/[\s"']/.test(value) ? JSON.stringify(value) : value);

type Comparison = ReturnType<typeof compare>;
function compared(db: DatabaseSync, value: unknown, place: string, made: Map<string, Comparison>): Pick<Finding, 'compare' | 'chart' | 'command'> {
  const given = only(value, place, ['earlier', 'recent', 'around', 'days', 'model', 'effort', 'project', 'scope', 'measures', 'chart']);
  const asked = list(given.measures, `${place}.measures`);
  if (!asked) throw new Error(`${place}.measures must name the measures to show.`);
  if ((given.around === undefined) === (given.earlier === undefined || given.recent === undefined)) throw new Error(`${place} takes "earlier" and "recent", or "around" with "days".`);
  const [earlier, recent] = given.around === undefined ? [period(words(given.earlier, `${place}.earlier`)), period(words(given.recent, `${place}.recent`))]
    : around(words(given.around, `${place}.around`), Number(given.days ?? 7));
  if (earlier.from >= recent.from) throw new Error(`${place}: the earlier period must begin before the recent one.`);
  const filters: Filters = {};
  for (const name of ['model', 'effort', 'project', 'scope'] as const) if (given[name] !== undefined) filters[name] = words(given[name], `${place}.${name}`);
  const command = ['cc-insights compare', earlier.label, recent.label, ...Object.entries(filters).map(([name, held]) => `--${name} ${quoted(held)}`)].join(' ');
  // Several findings often rest on one comparison, and it is the slow part.
  const result = made.get(command) ?? compare(db, earlier, recent, filters);
  made.set(command, result);
  const side = (found: typeof result.earlier, span: Period) => ({ ...spanOf(span), requests: found.requests, conversations: found.conversations });
  const rows = asked.map(name => {
    const definition = named(name, `${place}.measures`), row = result.measures.find(item => item.measure === definition.measure);
    if (!row) throw new Error(`${place}: "${definition.measure}" belongs to the main agent, and this comparison is of subagents.`);
    if (!row.earlier.n && !row.recent.n) throw new Error(`${place}: neither period has anything recorded for "${definition.measure}".`);
    return { measure: titleOf(definition), unit: row.unit, of: row.of, rate: row.kind === 'rate', earlier: row.earlier, recent: row.recent,
      mean: by(row.change.mean, row.change.meanPercent), median: by(row.change.median, row.change.medianPercent) };
  });
  const differs = result.mix.filter(item => result.mixDiffers.includes(item.dimension)).map(item => {
    const most = [...item.values].sort((a, b) => Math.abs(b.recent - b.earlier) - Math.abs(a.recent - a.earlier))[0]!;
    return { dimension: item.dimension, value: most.value, earlier: most.earlier, recent: most.recent };
  });
  return { compare: { earlier: side(result.earlier, earlier), recent: side(result.recent, recent), filters, rows, differs }, command,
    ...(given.chart === undefined ? {} : { chart: charted(db, named(words(given.chart, `${place}.chart`), `${place}.chart`), result, earlier, recent, place) }) };
}

// One measure through both periods and the days between them.
function charted(db: DatabaseSync, definition: Definition, result: Comparison, earlier: Period, recent: Period, place: string): Chart {
  const first = spanOf(earlier), last = spanOf(recent), { filters } = result;
  const whole = gather(db, period(`${first.from}..${last.to}`), filters), days = byDay(whole);
  const points: Chart['points'] = [];
  for (const [day, s] of days) {
    if (definition.points) {
      for (const point of definition.points(s)) {
        const time = new Date(point.at);
        points.push({ day, part: Math.round(100 * (time.getHours() + time.getMinutes() / 60) / 24) / 100, value: point.value, n: 1 });
      }
    } else {
      const side = definition.value(s), value = side.median ?? side.mean;
      if (value !== null) points.push({ day, part: 0.5, value, n: side.n });
    }
  }
  const row = result.measures.find(item => item.measure === definition.measure);
  if (!points.length || !row) throw new Error(`${place}: there is nothing to draw for "${definition.measure}" in these periods.`);
  return { from: first.from, to: last.to, measure: titleOf(definition), unit: definition.unit, of: definition.of, each: definition.points !== undefined,
    points: points.sort((a, b) => (a.day === b.day ? a.part - b.part : a.day < b.day ? -1 : 1)),
    earlier: { ...first, level: row.earlier.median ?? row.earlier.mean }, recent: { ...last, level: row.recent.median ?? row.recent.mean },
    versions: versionsSeen(db).filter(item => item.day > first.from && item.day <= last.to).map(({ version, day }) => ({ version, day })) };
}

// The prompt of a subagent that the user or a plugin made is named after it.
const ownAgent = (row: Change) => row.kind === 'system prompt' && Boolean(row.query_source?.startsWith('agent:')) && !row.query_source!.startsWith('agent:builtin:');

function changed(db: DatabaseSync, value: unknown, place: string): Pick<Finding, 'changes' | 'command'> {
  const given = only(value, place, ['since', 'until', 'kinds', 'only']);
  const since = words(given.since, `${place}.since`), until = given.until === undefined ? since : words(given.until, `${place}.until`);
  const kinds = list(given.kinds, `${place}.kinds`), wanted = list(given.only, `${place}.only`)?.map(text => text.toLowerCase());
  const found = changes(db, { since, until, kinds }).changes;
  const day = (entry: Entry) => new Date(entry.day * 86_400_000).toISOString().slice(0, 10);
  const rows = ([[false, found.filter(row => !ownAgent(row))], [true, found.filter(ownAgent)]] as const).flatMap(([agent, part]) => entries(part, 0).map(entry => ({
    day: day(entry), kind: entry.kind, name: entry.name, change: entry.variant ? 'new variant' : entry.change, before: entry.variant ? null : entry.before,
    after: entry.after, count: entry.count, own: agent || entry.side === 'setup' })))
    .filter(row => !wanted || wanted.some(text => row.name.toLowerCase().includes(text)))
    .sort((a, b) => (a.day !== b.day ? (a.day < b.day ? -1 : 1) : Number(b.kind === 'client version') - Number(a.kind === 'client version')));
  if (!rows.length) throw new Error(`${place}: no recorded change matches. "cc-insights changes --since ${since} --until ${until} --text" lists what there is.`);
  return { changes: { rows: rows.slice(0, changesShown), more: Math.max(0, rows.length - changesShown) },
    command: ['cc-insights changes', `--since ${since}`, `--until ${until}`, ...(kinds ?? []).map(kind => `--kind ${quoted(kind)}`)].join(' ') };
}

function queried(db: DatabaseSync, value: unknown, place: string): Pick<Finding, 'table' | 'command'> {
  const statement = words(value, place);
  const { rows, more } = select(db, statement, tableRows) as { rows: Record<string, unknown>[]; more?: boolean };
  if (!rows.length) throw new Error(`${place} returned no rows.`);
  const columns = Object.keys(rows[0]!);
  if (more || columns.length > tableColumns) throw new Error(`${place} returned ${more ? `more than ${tableRows} rows` : `${columns.length} columns`}. A table in a report has at most ${tableRows} rows and ${tableColumns} columns: sum it up, or select less.`);
  return { table: { columns, rows: rows.map(row => columns.map(column => (typeof row[column] === 'number' || row[column] === null ? row[column] as number | null : String(row[column])))) }, command: statement };
}

// The words and the queries become a report: every query is run, and its answer stands beside the claim.
export function makeReport(db: DatabaseSync, value: unknown, cli: string, now = new Date()): Report {
  const given = only(value, 'The findings file', ['question', 'answer', 'findings', 'notShown']);
  const question = words(given.question, 'question', longest.question), answer = words(given.answer, 'answer', longest.answer);
  if (!Array.isArray(given.findings) || !given.findings.length || given.findings.length > 8) throw new Error('"findings" must be a list of one to eight findings.');
  const made = new Map<string, Comparison>();
  const findings = given.findings.map((item, index): Finding => {
    const place = `finding ${index + 1}`, found = only(item, place, ['claim', 'basis', 'text', 'private', 'compare', 'changes', 'sql']);
    if (found.basis !== 'recorded' && found.basis !== 'inferred') throw new Error(`${place}.basis must be "recorded" (what was sent or counted) or "inferred" (what the figures suggest).`);
    const sources = (['compare', 'changes', 'sql'] as const).filter(name => found[name] !== undefined);
    if (sources.length !== 1) throw new Error(`${place} needs one of compare, changes and sql: the query its claim rests on.`);
    const source = sources[0]!, at = `${place}.${source}`;
    const answered = () => {
      try { return source === 'compare' ? compared(db, found.compare, at, made) : source === 'changes' ? changed(db, found.changes, at) : queried(db, found.sql, at); }
      catch (error) { const said = error instanceof Error ? error.message : String(error); throw new Error(said.startsWith(at) ? said : `${at}: ${said}`); }
    };
    return { number: index + 1, claim: words(found.claim, `${place}.claim`, longest.claim), basis: found.basis,
      text: found.text === undefined ? null : words(found.text, `${place}.text`, longest.text), private: found.private === true, ...answered() };
  });
  return { report: 1, built: now.toISOString(), cli, platform: ({ win32: 'Windows', darwin: 'macOS', linux: 'Linux' } as Record<string, string>)[process.platform] ?? process.platform,
    question, answer, findings, notShown: list(given.notShown, 'notShown') ?? [], covers: covered(db, findings) };
}

// The days the findings reach over, with the requests and the client versions in them.
function covered(db: DatabaseSync, findings: readonly Finding[]): Report['covers'] {
  const days = findings.flatMap(item => (item.compare ? [item.compare.earlier.from, item.compare.recent.to] : [])).sort();
  const bounds = db.prepare('SELECT min(day) AS first, max(day) AS last FROM requests').get() as { first: string; last: string };
  const from = days[0] ?? bounds.first, to = days.at(-1) ?? bounds.last;
  const rows = db.prepare('SELECT client_version AS version, count(*) AS n FROM requests WHERE day >= ? AND day <= ? GROUP BY client_version').all(from, to) as { version: string | null; n: number }[];
  const order = versionsSeen(db).map(item => item.version);
  return { from, to, requests: rows.reduce((sum, row) => sum + row.n, 0),
    versions: rows.flatMap(row => row.version ?? []).sort((a, b) => order.indexOf(a) - order.indexOf(b)) };
}

const isReport = (value: unknown): value is Report => isGiven(value) && value.report === 1 && Array.isArray(value.findings);

// Reads a findings file, or a report saved earlier, which keeps the figures it was saved with.
export function readReport(db: DatabaseSync, file: string | undefined, cli: string): Report {
  if (file === undefined) throw new Error(`report takes a findings file, or a report saved earlier (the .json beside it). ${guided}`);
  let value: unknown;
  try { value = JSON.parse(readFileSync(file, 'utf8')); } catch (error) { throw new Error(`${file} could not be read as JSON: ${error instanceof Error ? error.message : error}`); }
  return isReport(value) ? value : makeReport(db, value, cli);
}

// The numbers in the words that no figure of the report shows. Dates, versions, model names and small counts are
// left alone, and a rounded number counts as shown when a figure rounds to it.
const months = '(?:jan|feb|mar|apr|maj|may|jun|jul|aug|sep|okt|oct|nov|dec)[a-z]*';
const noise = [/`[^`]*`/g, /\bv?\d+\.\d+\.\d+[\w.-]*/g, /\b\d{4}-\d{2}-\d{2}\b/g, /\b\d{1,2}:\d{2}\b/g, /\b(?:opus|sonnet|haiku|fable)\s+\d+(?:\.\d+)?/gi,
  new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th|\\.)?(?:\\s*[–-]\\s*\\d{1,2}\\.?)?\\s+${months}`, 'gi'), new RegExp(`${months}\\s+\\d{1,2}\\b`, 'gi'), /\b(?:19|20)\d{2}\b/g];
export function unbacked(report: Report): string[] {
  // A share is held against shares, and a number against numbers; a table's column does not say which it is.
  const numbers: number[] = [report.covers.requests, report.covers.versions.length], shares: number[] = [];
  const add = (to: number[], ...values: (number | null | undefined)[]) => { for (const value of values) if (typeof value === 'number') to.push(Math.abs(value)); };
  for (const finding of report.findings) {
    for (const side of finding.compare ? [finding.compare.earlier, finding.compare.recent] : []) add(numbers, side.requests, side.conversations, (Date.parse(side.to) - Date.parse(side.from)) / 86_400_000 + 1);
    for (const row of finding.compare?.rows ?? []) {
      add(numbers, row.earlier.n, row.recent.n);
      add(row.unit === 'percent' ? shares : numbers, row.earlier.mean, row.earlier.median, row.recent.mean, row.recent.median, row.mean?.by, row.median?.by);
      add(shares, row.mean?.percent, row.median?.percent);
    }
    for (const item of finding.compare?.differs ?? []) add(shares, 100 * item.earlier, 100 * item.recent);
    for (const point of finding.chart?.points ?? []) add(finding.chart!.unit === 'percent' ? shares : numbers, point.value);
    for (const row of finding.changes?.rows ?? []) add(numbers, row.before, row.after, row.count, row.before !== null && row.after !== null ? row.after - row.before : null);
    for (const cell of finding.table?.rows.flat() ?? []) if (typeof cell === 'number') { add(numbers, cell); add(shares, cell); }
  }
  const places: [string, string | null][] = [['answer', report.answer], ...report.findings.flatMap((item): [string, string | null][] => [[`finding ${item.number}, claim`, item.claim], [`finding ${item.number}, text`, item.text]])];
  return places.flatMap(([place, text]) => {
    const plain = noise.reduce((left, pattern) => left.replace(pattern, ' '), text ?? '');
    return [...plain.matchAll(/(?<![\w.,])(\d{1,3}(?:[.,\u00a0\u202f]\d{3})+|\d+)(?:[.,](\d{1,2}))?(?!\d)\s*(%|percent|procent|million|thousand|[KkM]\b)?/g)].flatMap(match => {
      const whole = match[1]!.replace(/\D/g, ''), decimals = match[2] ?? '', scale = /^(million|M)$/.test(match[3] ?? '') ? 1e6 : /^(thousand|K|k)$/.test(match[3] ?? '') ? 1000 : 1;
      const value = Number(`${whole}.${decimals || 0}`) * scale;
      if (value < 10 && !decimals && !match[3]) return [];
      const step = scale * (decimals ? 10 ** -decimals.length : 10 ** (/0*$/.exec(whole)![0].length)), near = Math.max(Math.min(step, value * 0.05), scale * 10 ** -decimals.length);
      const shown = /^(%|percent|procent)$/.test(match[3] ?? '') ? shares : numbers;
      return shown.some(figure => Math.abs(figure - value) <= near) ? [] : [`${match[0].trim()} (${place})`];
    });
  });
}

const slug = (text: string) => text.toLowerCase().replaceAll('æ', 'ae').replaceAll('ø', 'oe').replaceAll('å', 'aa').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60).replace(/-[^-]*$/, part => (text.length > 60 ? '' : part)) || 'report';

// Where a report's files go: beside the ledger, named by the day and the question.
export function reportFiles(report: Report, dataFolder: string) {
  const day = new Date(report.built), pad = (n: number) => String(n).padStart(2, '0');
  const base = join(dataFolder, 'reports', `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}-${slug(report.question)}`);
  return { page: `${base}.html`, saved: `${base}.json`, sharedPage: `${base}-share.html`, sharedText: `${base}-share.md` };
}
export function writeText(file: string, text: string) {
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(`${file}.new`, text);
  renameSync(`${file}.new`, file);
}

// Whether a figure rests on so few that it is marked.
export const thin = (row: { earlier: Side; recent: Side }) => Math.min(row.earlier.n, row.recent.n) < few;
