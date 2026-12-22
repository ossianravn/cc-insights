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

// Every measure of a session, in the groups a complaint falls into. `compare` is the command's name for it, `about` says
// what the value of a session is, and `axis` is written along a scale where the name alone does not give the unit.
export const measures = [
  { key: 'output', group: 'Work', compare: 'output tokens', unit: 'tokens', about: 'Median number of tokens Claude generated per request in each session, including reasoning', value: each('output') },
  { key: 'reasoning', group: 'Work', compare: 'reasoning tokens', unit: 'tokens', about: 'Median number of tokens Claude used for thinking per request in each session', value: each('reasoning') },
  { key: 'calls', group: 'Work', compare: 'tool calls', unit: 'calls', mean: true, about: 'Average number of tool calls per request in each session', value: ({ rows, r }) => sum(rows.map(index => r.calls[index])) / rows.length },
  { key: 'seconds', group: 'Speed', compare: 'response seconds', unit: 'seconds', axis: 'Response time in seconds', about: 'Median time from a request to the end of its response in each session', value: each('seconds') },
  { key: 'speed', group: 'Speed', compare: 'output tokens per second', unit: 'tokens', about: 'All output tokens divided by the total response time in each session', value: ({ rows, r }) => {
    const timed = rows.filter(index => r.seconds[index] > 0 && r.output[index] !== null), seconds = sum(timed.map(index => r.seconds[index]));
    return seconds ? sum(timed.map(index => r.output[index])) / seconds : null;
  } },
  { key: 'context', group: 'Context', compare: 'context tokens', unit: 'tokens', about: 'Median number of tokens sent per request in each session: system prompt, tools, files and the conversation so far', value: ({ rows, r }) => middle(rows.map(index => context(r, index))) },
  { key: 'first', group: 'Context', compare: 'context tokens of the first request', unit: 'tokens', about: 'Number of tokens sent with the first request of each session', value: begun('context') },
  { key: 'compacted', group: 'Context', compare: 'context tokens before an automatic compaction', unit: 'tokens', about: 'Median size of the context in each session when Claude Code automatically replaced the conversation with a summary', value: ({ compactions }) => middle(compactions.map(item => item.before)) },
  { key: 'cached', group: 'Cache and errors', compare: 'context read from cache', unit: 'percent', axis: 'Context read from cache, in %', about: 'Share of the context in each session that came from the cache', value: ({ rows, r }) => {
    const whole = rows.filter(index => context(r, index) !== null), all = sum(whole.map(index => context(r, index)));
    return all ? 100 * sum(whole.map(index => r.read[index])) / all : null;
  } },
  { key: 'failed', group: 'Cache and errors', compare: 'failed tool calls', unit: 'percent', axis: 'Failed tool calls, in % of all tool calls', about: 'Share of the tool calls in each session that returned an error', value: ({ rows, r }) => {
    const resolved = sum(rows.map(index => r.resolved[index]));
    return resolved ? 100 * sum(rows.map(index => r.failed[index])) / resolved : null;
  } },
  ...[['system', 'system prompt characters', 'the system prompt'], ['tools', 'tool definition characters', 'the tool definitions'],
    ['instructions', 'instruction file characters', 'CLAUDE.md and the other instruction files'], ['skills', 'skill list characters', 'the list of skills'],
    ['servers', 'mcp server instruction characters', 'the instructions from MCP servers'], ['deferred', 'deferred tool list characters', 'the list of tools that Claude Code loads when Claude needs them']]
    .map(([key, compare, what]) => ({ key, group: 'Sent at the start of a session', compare, unit: 'characters', start: true, axis: `${titles[compare]}, in characters`, about: `Length of ${what} at the start of each session`, value: begun(key) })),
].map(item => ({ ...item, name: titles[item.compare], axis: item.axis ?? titles[item.compare] }));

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

// Experiment IDs come and go with the days, and so does everything else. The sessions without one are therefore split
// where the stretches with one begin and end, so that an ID stands beside the sessions without one on its own days.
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

// The pairs of groups that differ in something else than what sets them apart, as `differs` finds it. Levels are read
// against the one with most sessions. `named` is the pair the answer is about, and comes first.
function apart(groups, named, differs) {
  const most = groups.toSorted((a, b) => b.sessions.length - a.sessions.length)[0];
  const pairs = groups.some(group => group.against) ? groups.filter(group => group.against).map(group => [group.against, group])
    : groups.some(group => group.marker) ? [] : groups.filter(group => group !== most).map(group => [most, group]);
  const found = [];
  for (const [before, after] of [...(named ? [[named.before, named.after]] : []), ...pairs]) {
    if (found.some(pair => pair.after === after || pair.before === after)) continue;
    const difference = differs(before, after);
    if (difference) found.push({ before, after, ...difference });
  }
  return found;
}

// Groups whose typical sessions started differently, by the context of their first request: what was loaded before the
// work began. A difference between them can then come from the setup. This is looser than a clear difference on
// purpose: in a small group that mixes two kinds of session the middle one moves before the sessions lie apart.
export const startsApart = (groups, named) => apart(groups, named, (before, after) => {
  const [a, b] = [before, after].map(group => known(group.sessions.map(session => session.values.first)));
  if ([[before, a], [after, b]].some(([group, values]) => group.sessions.length < few || 2 * values.length < group.sessions.length)) return null;
  const from = middle(a), to = middle(b);
  return Math.max(from, to) >= 1.25 * Math.min(from, to) ? { from, to } : null;
});

// Groups spread unevenly over the versions of Claude Code: the version that parts them most, and how many sessions of each
// began with it or a later one. A difference between them can then come from an update. The version is the one with the
// largest gap of all, and small groups lie some way apart at one version or another by chance alone, so the gap has to be
// wider than for experiment IDs.
const older = (a, b) => a.localeCompare(b, 'en', { numeric: true });
export const updatesApart = (groups, named) => apart(groups, named, (before, after) => {
  const [a, b] = [before, after].map(group => known(group.sessions.map(session => session.version)));
  if (a.length < few || b.length < few) return null;
  const versions = [...new Set([...a, ...b])].sort(older), since = (all, version) => ({ since: all.filter(one => older(one, version) >= 0).length, of: all.length });
  const gap = ({ from, to }) => Math.abs(from.since / from.of - to.since / to.of);
  const widest = versions.map(version => ({ version, newest: version === versions.at(-1), from: since(a, version), to: since(b, version) })).sort((x, y) => gap(y) - gap(x))[0];
  return gap(widest) >= 0.4 ? widest : null;
});

// Two groups in which experiment IDs are not equally common: how many sessions of each have one. A difference between
// the groups can then come from the experiment.
export function taggedApart(before, after) {
  const [from, to] = [before, after].map(group => { const recorded = group.sessions.filter(session => session.experiment !== null); return { tagged: recorded.filter(session => session.experiment !== 'none').length, of: recorded.length }; });
  return from.of >= few && to.of >= few && Math.abs(from.tagged / from.of - to.tagged / to.of) >= 0.25 ? { before, after, from, to } : null;
}

// The difference to name first: of the groups with an experiment ID against theirs, of the periods, or of two levels.
export function strongest(item, groups) {
  const pairs = groups.some(group => group.against) ? groups.filter(group => group.against).map(group => [group.against, group])
    : groups.some(group => group.marker) ? [] : groups.flatMap((group, at) => groups.slice(at + 1).map(other => [group, other]));
  return pairs.map(([before, after]) => ({ before, after, ...difference(item, before, after) })).filter(pair => pair.by !== undefined)
    .sort((x, y) => Number(y.clear) - Number(x.clear) || Number(y.enough) - Number(x.enough) || Math.abs(y.apart) - Math.abs(x.apart))[0] ?? null;
}
