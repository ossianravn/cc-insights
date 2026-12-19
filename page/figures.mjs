import { titles } from './words.mjs';

// The figures of the overview page, worked out from the rows inside it. No drawing here, so that the same code runs
// in the page and in the tests, where it is held against what `cc-insights compare` says for the same session.
//
// The unit is the session: every measure has one value per session, and a group of sessions is read by its middle
// one, so that a long session counts no more than a short one.

// A session needs this many requests by the main agent, or its values say little.
export const least = 20;
// Under this many sessions a group is marked, and is not set against another.
export const few = 5;

const known = values => values.filter(value => value !== null && value !== undefined);
export function middle(values) {
  const sorted = Float64Array.from(known(values)).sort(), at = (sorted.length - 1) / 2;
  return sorted.length ? (sorted[Math.floor(at)] + sorted[Math.ceil(at)]) / 2 : null;
}
const sum = values => values.reduce((total, value) => total + (value ?? 0), 0);
const commonest = values => [...Map.groupBy(values, value => value)].sort((a, b) => b[1].length - a[1].length)[0][0];
const context = (r, index) => (r.input[index] === null || r.read[index] === null || r.write[index] === null ? null : r.input[index] + r.read[index] + r.write[index]);

const each = name => ({ rows, r }) => middle(rows.map(index => r[name][index]));
const begun = name => ({ start }) => start?.[name] ?? null;

// Every measure of a session, in the groups a complaint falls into. `compare` is the command's name for it.
export const measures = [
  { key: 'output', group: 'Work', compare: 'output tokens', unit: 'tokens', value: each('output') },
  { key: 'reasoning', group: 'Work', compare: 'reasoning tokens', unit: 'tokens', value: each('reasoning') },
  { key: 'calls', group: 'Work', compare: 'tool calls', unit: 'calls', mean: true, value: ({ rows, r }) => sum(rows.map(index => r.calls[index])) / rows.length },
  { key: 'seconds', group: 'Speed', compare: 'response seconds', unit: 'seconds', value: each('seconds') },
  { key: 'speed', group: 'Speed', compare: 'output tokens per second', unit: 'tokens', value: ({ rows, r }) => {
    const timed = rows.filter(index => r.seconds[index] > 0 && r.output[index] !== null), seconds = sum(timed.map(index => r.seconds[index]));
    return seconds ? sum(timed.map(index => r.output[index])) / seconds : null;
  } },
  { key: 'context', group: 'Context', compare: 'context tokens', unit: 'tokens', value: ({ rows, r }) => middle(rows.map(index => context(r, index))) },
  { key: 'first', group: 'Context', compare: 'context tokens of the first request', unit: 'tokens', value: begun('context') },
  { key: 'compacted', group: 'Context', compare: 'context tokens before an automatic compaction', unit: 'tokens', value: ({ compactions }) => middle(compactions.map(item => item.before)) },
  { key: 'cached', group: 'Cache and errors', compare: 'context read from cache', unit: 'percent', value: ({ rows, r }) => {
    const whole = rows.filter(index => context(r, index) !== null), all = sum(whole.map(index => context(r, index)));
    return all ? 100 * sum(whole.map(index => r.read[index])) / all : null;
  } },
  { key: 'failed', group: 'Cache and errors', compare: 'failed tool calls', unit: 'percent', value: ({ rows, r }) => {
    const resolved = sum(rows.map(index => r.resolved[index]));
    return resolved ? 100 * sum(rows.map(index => r.failed[index])) / resolved : null;
  } },
  ...[['system', 'system prompt characters'], ['tools', 'tool definition characters'], ['instructions', 'instruction file characters'], ['skills', 'skill list characters'],
    ['servers', 'mcp server instruction characters'], ['deferred', 'deferred tool list characters']]
    .map(([key, compare]) => ({ key, group: 'Sent at the start of a session', compare, unit: 'characters', start: true, value: begun(key) })),
].map(item => ({ ...item, name: titles[item.compare] }));

// A folder stands for itself and everything beneath it.
export function within(data, folder) {
  const under = folder.toLowerCase().replace(/[\\/]+$/, '');
  return new Set(data.projects.flatMap((project, index) => {
    const path = project?.toLowerCase();
    return path === under || path?.startsWith(`${under}\\`) || path?.startsWith(`${under}/`) ? [index] : [];
  }));
}

// The sessions that pass the filters, each with its value of every measure. A session that changed its thinking level
// counts with the requests at the level asked for, or, with `levels`, once for each level it used.
export function sessionsOf(data, { model = null, level = null, project = null, levels = false } = {}, fewest = least) {
  const r = data.requests, models = model === null ? null : data.models.indexOf(model), efforts = level === null ? null : data.efforts.indexOf(level);
  const projects = project === null ? null : within(data, project);
  const passes = (item, index) => (models === null || item('model', index) === models) && (efforts === null || item('effort', index) === efforts) && (projects === null || projects.has(item('project', index)));
  const found = new Map(), ofRequest = (name, index) => r[name][index];
  for (let index = 0; index < r.day.length; index += 1) {
    if (!r.main[index] || r.output[index] === null || !passes(ofRequest, index)) continue;
    const key = levels ? `${r.conversation[index]}|${r.effort[index]}` : r.conversation[index], held = found.get(key);
    if (held) held.push(index); else found.set(key, [index]);
  }
  const starts = new Map(data.starts.map(item => [item.conversation, item])), compactions = Map.groupBy(data.compactions, item => item.conversation);
  const sessions = [], short = [];
  for (const rows of found.values()) {
    const first = rows[0], conversation = r.conversation[first], start = starts.get(conversation);
    const session = { day: r.day[first], requests: rows.length, level: level ?? (levels ? data.efforts[r.effort[first]] : null), experiment: data.experiments[data.conversations.experiment[conversation]] };
    if (rows.length < fewest) { short.push(session); continue; }
    // What a session started with belongs to the model and the level its first request went to.
    const own = start !== undefined && passes((name) => start[name]) && (!levels || start.effort === r.effort[first]) ? start : null;
    const from = { rows, r, start: own, compactions: compactions.get(conversation) ?? [] };
    sessions.push({ ...session, project: data.projects[commonest(rows.map(index => r.project[index]))], version: data.clients[data.conversations.client[conversation]],
      values: Object.fromEntries(measures.map(item => [item.key, item.value(from)])) });
  }
  return { sessions, short };
}

// What is set against what. Every session is in one group; `against` is the group another is read against.
export function byPeriod(sessions, split) {
  const before = { name: 'before', sessions: sessions.filter(item => item.day < split) };
  return [before, { name: 'since', sessions: sessions.filter(item => item.day >= split), against: before }];
}

const ladder = ['low', 'medium', 'high', 'xhigh', 'max'];
const rung = level => { const at = ladder.indexOf(level); return at < 0 ? ladder.length : at; };
export const inOrder = levels => [...levels].sort((a, b) => rung(a) - rung(b) || String(a).localeCompare(String(b)));
export function byLevel(sessions) {
  const found = Map.groupBy(sessions.filter(item => item.level !== null), item => item.level);
  return inOrder(found.keys()).map(name => ({ name, sessions: found.get(name) }));
}

// Markers come and go with the days, and so does everything else. The sessions without one are therefore split where
// the marked stretches begin and end, so that a marker stands beside the unmarked sessions of its own days.
export function byExperiment(sessions, from, to) {
  const spans = [...Map.groupBy(sessions.filter(item => item.experiment !== null && item.experiment !== 'none'), item => item.experiment)]
    .map(([name, marked]) => ({ name, sessions: marked, from: Math.min(...marked.map(item => item.day)), to: Math.max(...marked.map(item => item.day)) }))
    .sort((a, b) => a.from - b.from || a.to - b.to);
  const stretches = [];
  for (const span of spans) {
    const open = stretches.at(-1);
    if (open && span.from <= open.to + 1) { open.to = Math.max(open.to, span.to); open.marked.push(span); }
    else stretches.push({ from: span.from, to: span.to, marked: [span] });
  }
  const none = (first, last) => ({ name: 'none', sessions: sessions.filter(item => item.experiment === 'none' && item.day >= first && item.day <= last) });
  const groups = [none(from, (stretches[0]?.from ?? to + 1) - 1)];
  stretches.forEach((stretch, at) => {
    const before = groups.at(-1), beside = none(stretch.from, stretch.to), after = none(stretch.to + 1, (stretches[at + 1]?.from ?? to + 1) - 1);
    const [against, where] = [[beside, 'same'], [before, 'before'], [after, 'after']].find(([group]) => group.sessions.length >= few) ?? [];
    groups.push(...stretch.marked.map(({ name, sessions: marked }) => ({ name, sessions: marked, marker: true, against, where })), beside, after);
  });
  return groups.filter(group => group.sessions.length);
}

// How one group of sessions lies against another. The middle sessions can differ while the groups overlap, so a
// difference is clear only when the sessions themselves lie apart: how often a session of one is above a session of
// the other, in units of what the numbers of sessions would scatter by themselves.
export function difference(item, before, after) {
  const a = known(before.sessions.map(session => session.values[item.key])), b = known(after.sessions.map(session => session.values[item.key]));
  if (!a.length || !b.length) return null;
  let above = 0;
  for (const value of b) for (const other of a) above += value > other ? 1 : value === other ? 0.5 : 0;
  const from = middle(a), to = middle(b), by = to - from, percent = from === 0 ? null : 100 * by / from;
  const apart = (above / (a.length * b.length) - 0.5) * Math.sqrt(12 * a.length * b.length / (a.length + b.length + 1));
  const enough = a.length >= few && b.length >= few, large = item.unit === 'percent' ? Math.abs(by) >= 1 : percent === null ? by !== 0 : Math.abs(percent) >= 10;
  return { by, percent, apart, enough, clear: enough && large && Math.abs(apart) >= 2.6 && Math.sign(apart) === Math.sign(by) };
}

// Groups whose typical sessions started differently, by the context of their first request: what was loaded before the
// work began. A difference between them can then come from the setup. This is looser than a clear difference on
// purpose: in a small group that mixes two kinds of session the middle one moves before the sessions lie apart.
// Levels are read against the one with most sessions. `named` is the pair the answer is about, and comes first.
export function startsApart(groups, named) {
  const most = groups.toSorted((a, b) => b.sessions.length - a.sessions.length)[0];
  const pairs = groups.some(group => group.against) ? groups.filter(group => group.against).map(group => [group.against, group])
    : groups.some(group => group.marker) ? [] : groups.filter(group => group !== most).map(group => [most, group]);
  const found = [];
  for (const [before, after] of [...(named ? [[named.before, named.after]] : []), ...pairs]) {
    if (found.some(pair => pair.after === after || pair.before === after)) continue;
    const [a, b] = [before, after].map(group => known(group.sessions.map(session => session.values.first)));
    if ([[before, a], [after, b]].some(([group, values]) => group.sessions.length < few || 2 * values.length < group.sessions.length)) continue;
    const from = middle(a), to = middle(b);
    if (Math.max(from, to) >= 1.25 * Math.min(from, to)) found.push({ before, after, from, to });
  }
  return found;
}

// The difference to name first: of the marked groups against theirs, of the periods, or of two levels.
export function strongest(item, groups) {
  const pairs = groups.some(group => group.against) ? groups.filter(group => group.against).map(group => [group.against, group])
    : groups.some(group => group.marker) ? [] : groups.flatMap((group, at) => groups.slice(at + 1).map(other => [group, other]));
  return pairs.map(([before, after]) => ({ before, after, ...difference(item, before, after) })).filter(pair => pair.by !== undefined)
    .sort((x, y) => Number(y.clear) - Number(x.clear) || Number(y.enough) - Number(x.enough) || Math.abs(y.apart) - Math.abs(x.apart))[0] ?? null;
}
