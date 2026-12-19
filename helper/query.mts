import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { callErrors, readLog, shortened } from './log-text.mts';
import { isObject } from './protocol.mts';
import { promptSections } from './sent.mts';

// The questions asked of the ledger go through the views in db/views.sql. This file makes them on a
// connection, and holds the two answers that must not depend on anyone writing correct SQL:
// what changed since a date, and how two request shapes differ.

// Makes the views on this connection and then lets it read only.
export function withViews(db: DatabaseSync): DatabaseSync {
  db.exec(readFileSync(join(import.meta.dirname, '..', 'db', 'views.sql'), 'utf8'));
  db.exec('PRAGMA query_only = ON');
  return db;
}

// The views this connection has, in the order of db/views.sql.
export function describeViews(db: DatabaseSync) {
  return db.prepare("SELECT name FROM temp.sqlite_schema WHERE type = 'view' ORDER BY rowid").all().map(({ name }) => ({
    view: String(name),
    columns: db.prepare(`SELECT name FROM pragma_table_info('${name}')`).all().map(column => String(column.name)),
  }));
}

// A read-only question in SQL. One statement, a row limit, and no way to write: the connection reads only.
export function select(db: DatabaseSync, sql: string, limit = 200) {
  if (!/^\s*(select|with)\b/i.test(sql)) throw new Error('Give one SELECT statement.');
  const rows: Record<string, unknown>[] = [];
  let more = false;
  for (const row of db.prepare(sql).iterate()) {
    if (rows.length === limit) { more = true; break; }
    rows.push({ ...row });
  }
  return { rows, ...(more ? { more: true, limit } : {}) };
}

// A date or a time as the user writes it, in this computer's time zone, as the views write times.
// A date is a day in this computer's time: as the start of a period its first moment, as the end the first
// moment of the next day, so that `--since 2026-12-01 --until 2026-12-01` is that one day.
export function instant(value: string, name: string, end = false): string {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const at = new Date(day ? `${value}T00:00:00` : value);
  if (Number.isNaN(at.getTime())) throw new Error(`${name} must be a date such as 2026-12-01.`);
  if (day && end) at.setDate(at.getDate() + 1);
  return at.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export type Change = {
  at: string; day: string; kind: string; subject: string; change: string; before: string | null; after: string | null;
  size_before: number | null; size_after: number | null; client_version: string | null; query_source: string | null;
  origin: string | null; server: string | null; shape: string | null; shape_before: string | null;
  requests_since: number | null; conversations_since: number | null;
  variant: number | null; also_sent: number | null; also_sent_smallest: number | null; also_sent_largest: number | null;
  before_client_version: string | null;
};

// A new content that did not replace the one before it (see the view): the sizes are not a growth.
const variant = (row: Change) => row.variant === 1;

export const changeKinds = ['client version', 'model', 'request setting', 'beta flag', 'system prompt', 'tool', 'instruction file', 'mcp server', 'skill'];
const toolKinds = { 'built-in tool': true, 'mcp or plugin tool': true };

// What changed, in order. `kinds` narrows it ("tool", "system prompt", ...).
export function changes(db: DatabaseSync, options: { since?: string; until?: string; kinds?: readonly string[] } = {}) {
  const records = db.prepare(`SELECT strftime('%Y-%m-%dT%H:%M:%SZ', min(observed_at) / 1000, 'unixepoch') AS first,
    strftime('%Y-%m-%dT%H:%M:%SZ', max(observed_at) / 1000, 'unixepoch') AS last, count(*) AS requests FROM main.sent_requests`).get()!;
  const since = options.since ? instant(options.since, '--since') : null;
  const until = options.until ? instant(options.until, '--until', true) : null;
  // The summary tells built-in tools from the tools of MCP servers and plugins, so both names narrow too.
  const asked = options.kinds?.length ? options.kinds : null;
  const unknown = asked?.find(kind => !changeKinds.includes(kind) && !(kind in toolKinds));
  if (unknown !== undefined) throw new Error(`"${unknown}" is not a kind of change. The kinds: ${[...changeKinds, ...Object.keys(toolKinds)].join(', ')}.`);
  const kinds = asked ? [...new Set(asked.map(kind => (kind in toolKinds ? 'tool' : kind)))] : null;
  const wanted = (row: Change) => !asked || row.kind !== 'tool' || asked.includes('tool')
    || asked.includes(row.origin === 'built in' ? 'built-in tool' : 'mcp or plugin tool');
  const rows = (db.prepare(`
    SELECT * FROM changes
    WHERE at IS NOT NULL AND (?1 IS NULL OR at >= ?1) AND (?2 IS NULL OR at < ?2)
      AND (?3 IS NULL OR kind IN (SELECT value FROM json_each(?3)))
    ORDER BY at, kind, subject, change
  `).all(since, until, kinds ? JSON.stringify(kinds) : null) as Change[]).filter(wanted);
  const counts: Record<string, number> = {};
  for (const row of rows) counts[row.kind] = (counts[row.kind] ?? 0) + 1;
  return {
    since, until,
    // What was sent is recorded from this time on: a change at the very start is the start of the records.
    recordsFrom: records.first ?? null, recordsTo: records.last ?? null, requestsWithRecords: Number(records.requests),
    counts, changes: rows,
  };
}

const sign = (n: number) => (n > 0 ? `+${n.toLocaleString('en-US')}` : n.toLocaleString('en-US'));
const chars = (n: number | null) => (n === null ? '' : n.toLocaleString('en-US'));

// The changes as lines to read, a day at a time, in this computer's time. Three things are folded so that the list
// stays readable: the tools of one MCP server that arrive together, the skills of one plugin that do, and a
// subject that changes several times in a day (a memory index does).
export function changesText(result: ReturnType<typeof changes>): string {
  const lines: string[] = [];
  lines.push(`What was sent is recorded from ${result.recordsFrom ?? 'no date'} to ${result.recordsTo ?? 'no date'} (${result.requestsWithRecords.toLocaleString('en-US')} requests).`);
  const clock = (at: string) => {
    const time = new Date(at);
    return `${String(time.getHours()).padStart(2, '0')}:${String(time.getMinutes()).padStart(2, '0')}`;
  };
  // What a row arrives with: a tool's MCP server, a skill's plugin (the part of its name before the colon).
  const family = (row: Change) => row.kind === 'tool' && row.origin !== 'built in' ? row.server
    : row.kind === 'skill' && row.subject.includes(':') ? row.subject.slice(0, row.subject.indexOf(':')) : null;
  const groups = new Map<string, Change[]>();
  for (const row of result.changes) {
    const key = family(row) !== null ? `${row.day} ${clock(row.at)}|${row.kind}|${family(row)}|${row.change}|${variant(row)}`
      : row.change === 'changed' ? `${row.day}|${row.kind}|${row.subject}|${row.query_source}|${variant(row)}`
      : `${row.at}|${row.kind}|${row.subject}|${row.query_source}|${row.change}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  let day = '';
  for (const rows of groups.values()) {
    const row = rows[0]!, last = rows.at(-1)!;
    if (row.day !== day) { day = row.day; lines.push('', day); }
    const before = row.size_before, after = last.size_after;
    const sizes = before !== null && after !== null ? `${chars(before)} → ${chars(after)} characters (${sign(after - before)})`
      : after !== null ? `${chars(after)} characters` : before !== null ? `was ${chars(before)} characters` : '';
    const subject = row.kind === 'system prompt' && row.query_source ? `${row.subject}  (${row.query_source})` : row.subject;
    let what: string;
    const span = (low: number, high: number) => (low === high ? chars(low) : `${chars(low)}–${chars(high)}`);
    if (variant(row)) {
      // Sizes side by side, with no arrow: the new content did not grow out of the one first sent before it.
      const news = rows.flatMap(item => item.size_after ?? []);
      const still = rows.filter(item => (item.also_sent ?? 0) > 0);
      const others = Math.max(0, ...still.map(item => item.also_sent!));
      const folded = rows.length > 1 && family(row) !== null;
      what = folded ? `${rows.length} tools of ${row.server}  new variants`
        : [subject, rows.length > 1 ? `${rows.length} new variants` : 'new variant', `${span(Math.min(...news), Math.max(...news))} characters`].join('  ');
      what += !still.length ? `  (beside ${row.before_client_version}, which first sent the content before it)`
        : `  (${row.client_version} went on sending ${others} earlier ${others === 1 ? 'content' : 'contents'} of ${folded ? 'them' : 'it'}` +
          `${folded ? '' : `: ${span(Math.min(...still.map(item => item.also_sent_smallest!)), Math.max(...still.map(item => item.also_sent_largest!)))} characters`})`;
    } else if (rows.length > 1 && row.kind === 'tool' && family(row) !== null) {
      const total = rows.reduce((sum, item) => sum + (item.size_after ?? 0) - (item.size_before ?? 0), 0);
      what = `${rows.length} tools of ${row.server}  ${row.change}  (${sign(total)} characters)`;
    } else if (rows.length > 1 && family(row) !== null) what = `${rows.length} skills of ${family(row)}  ${row.change}`;
    else if (rows.length > 1) what = [subject, `changed ${rows.length} times`, sizes].filter(Boolean).join('  ');
    else if (row.kind === 'client version') what = `${row.subject}  first seen${row.before ? ` (after ${row.before})` : ''}`;
    else if (row.kind === 'request setting') what = `${row.subject} = ${row.after}  ${row.change}`;
    else what = [subject, row.change, sizes].filter(Boolean).join('  ');
    if (row.requests_since !== null) {
      what += `  (absent from the ${row.requests_since.toLocaleString('en-US')} requests in ${row.conversations_since} conversations since)`;
    }
    const tail = [row.client_version && row.kind !== 'client version' ? `with ${row.client_version}` : '',
      rows.length === 1 && !variant(row) && row.shape_before && row.shape ? `shape-diff ${row.shape_before.slice(0, 10)} ${row.shape.slice(0, 10)}` : ''].filter(Boolean).join(', ');
    lines.push(`  ${clock(row.at)}  ${row.kind.padEnd(16)} ${what}${tail ? `  [${tail}]` : ''}`);
  }
  if (!result.changes.length) lines.push('', 'Nothing changed in this period.');
  return lines.join('\n');
}

type Part = { kind: 'system' | 'tool'; name: string; origin: string | null; server: string | null; size: number; part: string };

function shapeNamed(db: DatabaseSync, given: string) {
  if (!/^[0-9a-f]{6,}$/i.test(given)) throw new Error(`"${given}" is not a shape hash. Use at least its first six characters.`);
  const found = db.prepare('SELECT hash, observed_at, client_version, system_size, tools_size, tool_count, source_path FROM main.sent_shapes WHERE hash LIKE ? LIMIT 2')
    .all(`${given.toLowerCase()}%`);
  if (!found.length) throw new Error(`No request shape starts with ${given}.`);
  if (found.length > 1) throw new Error(`More than one request shape starts with ${given}. Give more of the hash.`);
  const shape = found[0]!;
  return {
    hash: String(shape.hash), at: typeof shape.observed_at === 'number' ? new Date(shape.observed_at).toISOString().replace(/\.\d{3}Z$/, 'Z') : null,
    clientVersion: shape.client_version as string | null, systemSize: Number(shape.system_size), toolsSize: Number(shape.tools_size),
    tools: Number(shape.tool_count), source: String(shape.source_path),
  };
}

// The shape's own record, from the log that holds it or from that log's copy in the archive.
async function shapeRecord(db: DatabaseSync, dataFolder: string, hash: string, source: string): Promise<Record<string, unknown> | null> {
  const needle = `"shapeHash":"${hash}"`;
  let shape: Record<string, unknown> | null = null;
  await readLog(db, dataFolder, source, line => {
    if (!line.startsWith('{"type":"api-request-shape"') || !line.includes(needle)) return false;
    try {
      const row: unknown = JSON.parse(line);
      if (isObject(row) && isObject(row.shape)) shape = row.shape;
    } catch { /* not this line */ }
    return shape !== null;
  });
  return shape;
}

// The text of each part of a shape, under the names the ledger gives them.
function wording(shape: Record<string, unknown>): Map<string, string> {
  const texts = new Map<string, string>();
  const system = Array.isArray(shape.system) ? shape.system : [];
  system.forEach((block, index) => {
    const text = isObject(block) && typeof block.text === 'string' ? block.text : JSON.stringify(block);
    for (const section of promptSections(text)) texts.set(`system\n${index + 1}/${system.length} · ${section.name}`, section.text);
  });
  for (const tool of Array.isArray(shape.tools) ? shape.tools : []) {
    if (!isObject(tool) || typeof tool.name !== 'string') continue;
    const { name, description, ...rest } = tool;
    texts.set(`tool\n${name}`, `${typeof description === 'string' ? description : ''}\n\n${JSON.stringify(rest, null, 2)}`);
  }
  return texts;
}

// The lines that differ, with one line of surroundings. Longest common subsequence over lines; a part of a
// request shape is a few hundred lines at most.
export function lineDiff(before: string, after: string, limit = 400): string[] {
  const a = before.split('\n'), b = after.split('\n');
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head += 1;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1;
  const x = a.slice(head, a.length - tail), y = b.slice(head, b.length - tail);
  const out: string[] = [];
  if (head) out.push(`  ${a[head - 1]}`);
  if (x.length * y.length > 4_000_000) {
    out.push(...x.map(line => `- ${line}`), ...y.map(line => `+ ${line}`));
  } else {
    const width = y.length + 1;
    const table = new Uint32Array((x.length + 1) * width);
    for (let i = x.length - 1; i >= 0; i -= 1) {
      for (let j = y.length - 1; j >= 0; j -= 1) {
        table[i * width + j] = x[i] === y[j] ? table[(i + 1) * width + j + 1]! + 1
          : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!);
      }
    }
    let i = 0, j = 0, same = 0;
    const keep = (line: string) => {
      // One line after a difference and one before the next; the lines between are counted, not shown.
      same += 1;
      if (same === 1) out.push(`  ${line}`);
    };
    const leave = () => {
      if (same > 2) out.push(`  … ${same - 2} lines the same`);
      if (same > 1) out.push(`  ${x[i - 1]}`);
      same = 0;
    };
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) { keep(x[i]!); i += 1; j += 1; continue; }
      leave();
      if (i < x.length && (j === y.length || table[(i + 1) * width + j]! >= table[i * width + j + 1]!)) { out.push(`- ${x[i]}`); i += 1; }
      else { out.push(`+ ${y[j]}`); j += 1; }
    }
    same = 0;
  }
  if (tail) out.push(`  ${a[a.length - tail]}`);
  return out.length > limit ? [...out.slice(0, limit), `  … ${out.length - limit} more lines`] : out;
}

// What was added, removed or resized between two request shapes, down to the tool and the prompt section,
// and the wording of what changed when the log or its copy is there to read it from.
export async function shapeDiff(db: DatabaseSync, dataFolder: string, first: string, second: string, options: { wording?: boolean } = {}) {
  const before = shapeNamed(db, first), after = shapeNamed(db, second);
  const parts = (hash: string) => new Map((db.prepare('SELECT kind, name, origin, server, size, part FROM shape_parts WHERE shape = ? ORDER BY kind, position')
    .all(hash) as Part[]).map(part => [`${part.kind}\n${part.name}`, part]));
  const from = parts(before.hash), to = parts(after.hash);
  const added: Part[] = [], removed: Part[] = [];
  const changed: { kind: string; name: string; origin: string | null; server: string | null; sizeBefore: number; sizeAfter: number; difference: number; wording?: string[] }[] = [];
  let unchanged = 0;
  for (const [key, part] of to) {
    const earlier = from.get(key);
    if (!earlier) added.push(part);
    else if (earlier.part === part.part) unchanged += 1;
    else changed.push({ kind: part.kind, name: part.name, origin: part.origin, server: part.server, sizeBefore: earlier.size, sizeAfter: part.size,
      difference: part.size - earlier.size });
  }
  for (const [key, part] of from) if (!to.has(key)) removed.push(part);

  let wordingRead: 'yes' | 'not asked for' | string = 'not asked for';
  if (options.wording !== false && changed.length) {
    const [a, b] = [await shapeRecord(db, dataFolder, before.hash, before.source), await shapeRecord(db, dataFolder, after.hash, after.source)];
    if (a && b) {
      const texts = [wording(a), wording(b)];
      for (const part of changed) {
        const key = `${part.kind}\n${part.name}`;
        if (texts[0]!.has(key) && texts[1]!.has(key)) part.wording = lineDiff(texts[0]!.get(key)!, texts[1]!.get(key)!);
      }
      wordingRead = 'yes';
    } else {
      wordingRead = 'The log that holds the shape is gone and the archive has no copy of it, so only names and sizes are shown.';
    }
  }
  const total = (shape: typeof before) => shape.systemSize + shape.toolsSize;
  const strip = ({ part: _part, ...rest }: Part) => rest;
  return {
    before: { hash: before.hash, at: before.at, clientVersion: before.clientVersion, systemSize: before.systemSize, toolsSize: before.toolsSize, tools: before.tools },
    after: { hash: after.hash, at: after.at, clientVersion: after.clientVersion, systemSize: after.systemSize, toolsSize: after.toolsSize, tools: after.tools },
    difference: total(after) - total(before), unchanged,
    added: added.map(strip), removed: removed.map(strip), changed, wording: wordingRead,
  };
}

export function shapeDiffText(diff: Awaited<ReturnType<typeof shapeDiff>>): string {
  const lines: string[] = [];
  const head = (label: string, shape: typeof diff.before) =>
    `${label} ${shape.hash.slice(0, 12)}  ${shape.at ?? ''}  ${shape.clientVersion ?? ''}  system ${chars(shape.systemSize)}  tools ${chars(shape.toolsSize)} (${shape.tools})`;
  lines.push(head('before', diff.before), head('after ', diff.after),
    `${sign(diff.difference)} characters in all; ${diff.unchanged} parts the same, ${diff.changed.length} changed, ${diff.added.length} added, ${diff.removed.length} removed`);
  const label = (part: { kind: string; name: string; origin: string | null }) =>
    `${part.kind === 'system' ? 'system prompt' : `tool (${part.origin})`}  ${part.name}`;
  for (const part of diff.added) lines.push(`+ ${label(part)}  ${chars(part.size)} characters`);
  for (const part of diff.removed) lines.push(`- ${label(part)}  ${chars(part.size)} characters`);
  for (const part of diff.changed) {
    lines.push(`~ ${label(part)}  ${chars(part.sizeBefore)} → ${chars(part.sizeAfter)} characters (${sign(part.difference)})`);
    for (const line of part.wording ?? []) lines.push(`    ${line}`);
  }
  if (diff.wording !== 'yes' && diff.wording !== 'not asked for') lines.push(diff.wording);
  return lines.join('\n');
}

// The changes counted per day, for a first look at a long period: which days brought a new client version and
// how much else moved. Tools are counted apart by where they come from, since a built-in tool changes with
// Claude Code and an MCP or plugin tool with the user's setup.
export function changesSummary(result: ReturnType<typeof changes>) {
  const days = new Map<string, { day: string; clientVersions: string[]; counts: Record<string, Record<string, number>> }>();
  for (const row of result.changes) {
    const entry = days.get(row.day) ?? { day: row.day, clientVersions: [], counts: {} };
    days.set(row.day, entry);
    if (row.kind === 'client version') { entry.clientVersions.push(row.subject); continue; }
    const kind = row.kind === 'tool' ? (row.origin === 'built in' ? 'built-in tool' : 'mcp or plugin tool') : row.kind;
    const change = row.change === 'first sent' || row.change === 'first seen' ? 'new' : variant(row) ? 'new variant' : row.change;
    (entry.counts[kind] ??= {})[change] = (entry.counts[kind]![change] ?? 0) + 1;
  }
  return { since: result.since, until: result.until, recordsFrom: result.recordsFrom, recordsTo: result.recordsTo,
    requestsWithRecords: result.requestsWithRecords, days: [...days.values()] };
}

export function changesSummaryText(summary: ReturnType<typeof changesSummary>): string {
  const lines = [`What was sent is recorded from ${summary.recordsFrom ?? 'no date'} to ${summary.recordsTo ?? 'no date'} (${summary.requestsWithRecords.toLocaleString('en-US')} requests).`, ''];
  const order = ['system prompt', 'built-in tool', 'beta flag', 'request setting', 'model', 'mcp or plugin tool', 'mcp server', 'skill', 'instruction file'];
  for (const entry of summary.days) {
    const parts = entry.clientVersions.length ? [`client version ${entry.clientVersions.join(', ')}`] : [];
    for (const kind of [...order, ...Object.keys(entry.counts).filter(kind => !order.includes(kind))]) {
      const counts = entry.counts[kind];
      if (counts) parts.push(`${kind}: ${Object.entries(counts).map(([change, n]) => `${n} ${change}`).join(', ')}`);
    }
    lines.push(`${entry.day}  ${parts.join(' · ')}`);
  }
  if (!summary.days.length) lines.push('Nothing changed in this period.');
  return lines.join('\n');
}

type ToolCall = { id: string; name: string; origin: string; input_size: number | null; result_size: number | null; outcome: string | null; error?: string };

// One request with what was sent to get it, its tool calls and why they failed, and the requests before and
// after it in the same conversation and agent. The id is the response's id or the request's, or the start of one.
export async function request(db: DatabaseSync, dataFolder: string, id: string) {
  const exact = db.prepare('SELECT * FROM requests WHERE id = ?').all(id);
  const byRequest = exact.length ? exact : db.prepare('SELECT * FROM requests WHERE request_id = ?').all(id);
  const found = byRequest.length || id.length < 8 ? byRequest
    : db.prepare('SELECT * FROM requests WHERE substr(id, 1, ?2) = ?1 OR substr(request_id, 1, ?2) = ?1 LIMIT 3').all(id, id.length);
  if (!found.length) throw new Error(`No request has the id ${id}.`);
  if (found.length > 1) throw new Error(`More than one request starts with ${id}: ${found.map(row => row.id).join(', ')}.`);
  const row = found[0]! as { id: string; conversation: string; agent: string | null; shape: string | null; request_id: string | null } & Record<string, string | number | null>;
  const shape = row.shape === null ? null
    : db.prepare('SELECT hash, at AS first_sent, client_version, system_blocks, system_size, tool_count, tools_size FROM shapes WHERE hash = ?').get(row.shape) ?? null;
  const toolCalls = (db.prepare('SELECT id, name, origin, input_size, result_size, outcome FROM tool_calls WHERE request = ?').all(row.id) as ToolCall[]);
  // Why a call failed is in the log alone, so it is read from there each time.
  const log = String(db.prepare('SELECT source_path FROM main.transcript_responses WHERE message_id = ?').get(row.id)!.source_path);
  const failed = toolCalls.filter(call => call.outcome === 'reported_error' || call.outcome === 'conflict');
  let errorsRead: 'yes' | 'no failed calls' | string = 'no failed calls';
  if (failed.length) {
    const { read, errors } = await callErrors(db, dataFolder, log, failed.map(call => call.id));
    for (const call of failed) if (errors.has(call.id)) call.error = shortened(errors.get(call.id)!);
    errorsRead = errors.size === failed.length ? 'yes' : read ? 'The log does not hold the result of every failed call.'
      : 'The log is gone and the archive has no copy of it, so why the calls failed is not known.';
  }
  const thread = db.prepare(`
    SELECT request.id, request.at, request.context_tokens, request.output_tokens, request.tool_calls, request.seconds, request.stop_reason, request.shape
    FROM requests AS request JOIN main.transcript_responses AS log ON log.message_id = request.id
    WHERE request.conversation = ? AND request.agent IS ? ORDER BY log.observed_at, log.id
  `).all(row.conversation, row.agent);
  const index = thread.findIndex(item => item.id === row.id);
  const previous = thread[index - 1];
  return {
    request: row, shape, toolCalls, errors: errorsRead, log,
    position: { number: index + 1, of: thread.length, in: row.agent === null ? 'the main agent of its conversation' : 'its subagent' },
    // A request whose shape differs from the one before it is where a change in what is sent shows.
    shapeDiffersFromTheRequestBefore: previous && previous.shape !== null && row.shape !== null ? previous.shape !== row.shape : null,
    before: thread.slice(Math.max(0, index - 2), index), after: thread.slice(index + 1, index + 3),
  };
}

export function requestText(result: Awaited<ReturnType<typeof request>>): string {
  const row = result.request;
  const n = (value: unknown) => (typeof value === 'number' ? value.toLocaleString('en-US') : 'not recorded');
  const lines = [
    `Request ${row.id}  ${row.at}  (number ${result.position.number} of ${result.position.of} in ${result.position.in})`,
    `  conversation  ${row.conversation}${row.agent === null ? '' : `  agent ${row.agent}`}`,
    `  project       ${row.project ?? 'not recorded'}`,
    `  client        ${row.client_version ?? 'not recorded'}${row.query_source === null ? '' : `, kind of request ${row.query_source}`}`,
    `  model         ${row.model}, effort ${row.effort ?? 'not recorded'}${row.max_tokens === null ? '' : `, at most ${n(row.max_tokens)} output tokens`}`,
    `  tokens        context ${n(row.context_tokens)} (uncached ${n(row.input_tokens)}, cache read ${n(row.cache_read_tokens)}, cache write ${n(row.cache_write_tokens)}), ` +
      `output ${n(row.output_tokens)} (reasoning ${n(row.reasoning_tokens)})`,
    `  response      ${row.seconds === null ? 'time not recorded' : `${row.seconds} s`}, ended with ${row.stop_reason}${row.speed === null ? '' : `, speed ${row.speed}`}${row.service_tier === null ? '' : `, tier ${row.service_tier}`}`,
  ];
  if (row.request_id === null) lines.push('  what was sent is not recorded for this request (Claude Code writes those records since October 2026)');
  else {
    for (const [label, key] of [['thinking', 'thinking'], ['context', 'context_management'], ['beta flags', 'betas'], ['cache marks', 'cache'], ['other', 'other_settings']] as const) {
      if (row[key] !== null) lines.push(`  ${label.padEnd(13)} ${String(row[key]).slice(0, 300)}`);
    }
  }
  if (result.shape) {
    const shape = result.shape;
    lines.push(`  shape         ${String(shape.hash).slice(0, 10)}: system prompt ${n(shape.system_size)} characters, ${n(shape.tool_count)} tools in ${n(shape.tools_size)} characters ` +
      `(first sent ${shape.first_sent} with ${shape.client_version})` +
      (result.shapeDiffersFromTheRequestBefore && result.before.length ? `; differs from the request before: shape-diff ${String(result.before.at(-1)!.shape).slice(0, 10)} ${String(shape.hash).slice(0, 10)}` : ''));
  }
  lines.push(`  tool calls    ${result.toolCalls.length || 'none'}`);
  for (const call of result.toolCalls) {
    lines.push(`    ${call.name} (${call.origin})  input ${n(call.input_size)} characters, result ${n(call.result_size)} characters, ${call.outcome ?? 'no result recorded'}`);
    if (call.error !== undefined) lines.push(...(call.error || 'The log gives no reason.').split('\n').map(line => `      | ${line}`));
  }
  if (result.errors !== 'yes' && result.errors !== 'no failed calls') lines.push(`    ${result.errors}`);
  const near = (item: Record<string, unknown>) => `    ${item.at}  ${item.id}  context ${n(item.context_tokens)}, output ${n(item.output_tokens)}, ` +
    `tool calls ${item.tool_calls}${item.seconds === null ? '' : `, ${item.seconds} s`}, ${item.stop_reason}`;
  if (result.before.length) lines.push('  before', ...result.before.map(near));
  if (result.after.length) lines.push('  after', ...result.after.map(near));
  lines.push(`  log           ${result.log}`);
  return lines.join('\n');
}

// Rows as a plain table.
export function tableText(rows: readonly Record<string, unknown>[]): string {
  if (!rows.length) return 'No rows.';
  const columns = Object.keys(rows[0]!);
  const cell = (value: unknown) => (value === null || value === undefined ? '' : String(value).replace(/\s+/g, ' ').slice(0, 80));
  const widths = columns.map(column => Math.max(column.length, ...rows.map(row => cell(row[column]).length)));
  const line = (values: string[]) => values.map((value, index) => value.padEnd(widths[index]!)).join('  ').trimEnd();
  return [line(columns), line(widths.map(width => '-'.repeat(width))), ...rows.map(row => line(columns.map(column => cell(row[column]))))].join('\n');
}
