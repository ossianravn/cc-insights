// The figures of the overview page, worked out from the rows inside it. No drawing here, so that the same code runs
// in the page and in the tests, where it is held against what `cc-insights compare` says for the same periods.

export const few = 30;

// A period is a first and a last day, both included, counted from the first day of the data.
// A folder stands for itself and everything beneath it.
export function within(data, folder) {
  const under = `${folder.toLowerCase().replace(/[\\/]+$/, '')}`;
  return new Set(data.projects.flatMap((project, index) => {
    const path = project?.toLowerCase();
    return path === under || path?.startsWith(`${under}\\`) || path?.startsWith(`${under}/`) ? [index] : [];
  }));
}

// The rows that pass the filters, by day, so that a day or a period is a slice of them.
export function filtered(data, { model = null, project = null } = {}) {
  const wanted = model === null ? null : data.models.indexOf(model);
  const projects = project === null ? null : within(data, project);
  const passes = row => (wanted === null || row.model === wanted) && (projects === null || projects.has(row.project));
  const days = Array.from({ length: data.days }, () => ({ rows: [], starts: [], compactions: [] }));
  const r = data.requests;
  for (let index = 0; index < r.day.length; index += 1) {
    if ((wanted === null || r.model[index] === wanted) && (projects === null || projects.has(r.project[index]))) days[r.day[index]]?.rows.push(index);
  }
  for (const start of data.starts) if (passes(start)) days[start.day]?.starts.push(start);
  for (const compaction of data.compactions) days[compaction.day]?.compactions.push(compaction);
  return days;
}

export function gather(data, days, from, to) {
  const span = days.slice(Math.max(0, from), to + 1), r = data.requests;
  const rows = span.flatMap(day => day.rows), main = rows.filter(index => r.main[index]);
  const conversations = new Set(main.map(index => r.conversation[index]));
  return { data, rows, main, starts: span.flatMap(day => day.starts), days: span.length,
    compactions: span.flatMap(day => day.compactions).filter(item => conversations.has(item.conversation)) };
}

export function spread(values) {
  const known = values.filter(value => value !== null && value !== undefined);
  if (!known.length) return { n: 0, mean: null, median: null };
  const sorted = Float64Array.from(known).sort(), at = (sorted.length - 1) / 2;
  return { n: sorted.length, mean: sorted.reduce((sum, value) => sum + value, 0) / sorted.length, median: (sorted[Math.floor(at)] + sorted[Math.ceil(at)]) / 2 };
}

const rate = (n, value) => ({ n, mean: n ? value : null, median: null });
const sum = (rows, column) => rows.reduce((total, index) => total + (column[index] ?? 0), 0);
const each = name => s => spread(s.rows.map(index => s.data.requests[name][index]));
const start = name => s => spread(s.starts.map(item => item[name]));
const context = (r, index) => (r.input[index] === null || r.read[index] === null || r.write[index] === null ? null : r.input[index] + r.read[index] + r.write[index]);

// Every measure, under the name `cc-insights compare` gives it, so that the page and the command can be read together.
export const measures = [
  { key: 'context', name: 'Context per request', compare: 'context tokens', unit: 'tokens', of: 'requests', value: s => spread(s.rows.map(index => context(s.data.requests, index))) },
  { key: 'input', name: 'Uncached input per request', compare: 'uncached input tokens', unit: 'tokens', of: 'requests', value: each('input') },
  { key: 'read', name: 'Cache read per request', compare: 'cache read tokens', unit: 'tokens', of: 'requests', value: each('read') },
  { key: 'write', name: 'Cache written per request', compare: 'cache write tokens', unit: 'tokens', of: 'requests', value: each('write') },
  { key: 'output', name: 'Output per request', compare: 'output tokens', unit: 'tokens', of: 'requests', value: each('output') },
  { key: 'reasoning', name: 'Reasoning per request', compare: 'reasoning tokens', unit: 'tokens', of: 'requests', value: each('reasoning') },
  { key: 'calls', name: 'Tool calls per request', compare: 'tool calls', unit: 'calls', of: 'requests', value: each('calls') },
  { key: 'seconds', name: 'Response time', compare: 'response seconds', unit: 'seconds', of: 'requests', value: each('seconds') },
  { key: 'cached', name: 'Context read from cache', compare: 'context read from cache', unit: 'percent', of: 'requests', value: s => {
    const r = s.data.requests, known = s.rows.filter(index => context(r, index) !== null);
    const whole = known.reduce((total, index) => total + context(r, index), 0);
    return rate(known.length, whole ? 100 * sum(known, r.read) / whole : null);
  } },
  { key: 'speed', name: 'Output per second', compare: 'output tokens per second', unit: 'tokens', of: 'requests', value: s => {
    const r = s.data.requests, timed = s.rows.filter(index => r.seconds[index] > 0 && r.output[index] !== null);
    const seconds = sum(timed, r.seconds);
    return rate(timed.length, seconds ? sum(timed, r.output) / seconds : null);
  } },
  { key: 'failed', name: 'Failed tool calls', compare: 'failed tool calls', unit: 'percent', of: 'tool calls', value: s => {
    const resolved = sum(s.rows, s.data.requests.resolved);
    return rate(resolved, resolved ? 100 * sum(s.rows, s.data.requests.failed) / resolved : null);
  } },
  { key: 'turn', name: 'Requests per finished turn', compare: 'requests per finished turn', unit: 'requests', of: 'turns', value: s => {
    const turns = sum(s.rows, s.data.requests.ended);
    return rate(turns, turns ? s.rows.length / turns : null);
  } },
  { key: 'largest', name: 'Largest context of a conversation', compare: 'largest context of a conversation', unit: 'tokens', of: 'conversations', value: s => {
    const most = new Map(), r = s.data.requests;
    for (const index of s.main) { const value = context(r, index); if (value !== null) most.set(r.conversation[index], Math.max(most.get(r.conversation[index]) ?? 0, value)); }
    return spread([...most.values()]);
  } },
  { key: 'compacted', name: 'Context when compacted', compare: 'context tokens before an automatic compaction', unit: 'tokens', of: 'compactions', value: s => spread(s.compactions.map(item => item.before)) },
  { key: 'kept', name: 'Context left after compaction', compare: 'context tokens after it', unit: 'tokens', of: 'compactions', value: s => spread(s.compactions.map(item => item.after)) },
  { key: 'compactions', name: 'Compactions per 1,000 requests', compare: 'automatic compactions per 1,000 requests', unit: 'compactions', of: 'requests',
    value: s => rate(s.main.length, s.main.length ? 1000 * s.compactions.length / s.main.length : null) },
  { key: 'first', name: 'Context of the first request', compare: 'context tokens of the first request', unit: 'tokens', of: 'conversations', value: start('context') },
  { key: 'system', name: 'System prompt', compare: 'system prompt characters', unit: 'characters', of: 'conversations', start: true, value: start('system') },
  { key: 'tools', name: 'Tool definitions', compare: 'tool definition characters', unit: 'characters', of: 'conversations', start: true, value: start('tools') },
  { key: 'instructions', name: 'Instruction files', compare: 'instruction file characters', unit: 'characters', of: 'conversations', start: true, value: start('instructions') },
  { key: 'skills', name: 'Skill list', compare: 'skill list characters', unit: 'characters', of: 'conversations', start: true, value: start('skills') },
  { key: 'servers', name: 'MCP server instructions', compare: 'mcp server instruction characters', unit: 'characters', of: 'conversations', start: true, value: start('servers') },
  { key: 'deferred', name: 'Deferred tool list', compare: 'deferred tool list characters', unit: 'characters', of: 'conversations', start: true, value: start('deferred') },
];
export const measure = Object.fromEntries(measures.map(item => [item.key, item]));

// The figure a measure is read by: the median where it has one, the rate where it has not.
export const typical = side => side.median ?? side.mean;

export function shift(item, earlier, recent) {
  const a = item.value(earlier), b = item.value(recent);
  const by = (x, y) => (x === null || y === null ? null : { by: y - x, percent: x === 0 ? null : 100 * (y - x) / x });
  const before = typical(a), after = typical(b);
  // Halving and doubling are the same distance; a move from or to nothing is the largest there is.
  const distance = before === null || after === null ? -1 : before === after ? 0 : before === 0 || after === 0 ? Infinity : Math.abs(Math.log(after / before));
  return { item, earlier: a, recent: b, mean: by(a.mean, b.mean), median: by(a.median, b.median), typical: by(before, after), distance, few: a.n < few || b.n < few };
}

// Where the work itself differed: the value of each kind whose share of the requests moved most, from ten points up.
export function mix(data, earlier, recent) {
  const share = (s, column) => {
    const counts = new Map();
    for (const index of s.rows) counts.set(data.requests[column][index], (counts.get(data.requests[column][index]) ?? 0) + 1);
    return value => (s.rows.length ? (counts.get(value) ?? 0) / s.rows.length : 0);
  };
  return [['model', data.models], ['effort', data.efforts], ['project', data.projects]].flatMap(([column, names]) => {
    const before = share(earlier, column), after = share(recent, column);
    const moved = names.map((name, index) => ({ column, name, before: before(index), after: after(index) }))
      .sort((a, b) => Math.abs(b.after - b.before) - Math.abs(a.after - a.before))[0];
    return moved && earlier.rows.length && recent.rows.length && Math.abs(moved.after - moved.before) >= 0.1 ? [moved] : [];
  });
}
