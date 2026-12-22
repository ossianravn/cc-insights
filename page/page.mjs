import { byExperiment, byLevel, byPeriod, difference, few, inOrder, least, measures, middle, sessionsOf, startsApart, strongest, taggedApart, updatesApart } from './figures.mjs';
import { count, dayName, daysName, figure, modelName, plural, turned } from './words.mjs';

// Draws the overview page from the data inside it. Names come from logs: they reach the page as text, never as markup.

const $ = id => document.getElementById(id);
const el = (tag, className, ...children) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children.filter(child => child !== null && child !== undefined));
  return node;
};
const svg = (tag, attributes, text) => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  if (text !== undefined) node.textContent = text;
  return node;
};

// Light until the reader chooses otherwise, whatever the computer is set to. The choice is kept in this browser.
const themes = [...document.querySelectorAll('input[name="theme"]')];
for (const input of themes) {
  input.checked = input.value === document.documentElement.dataset.theme;
  input.onchange = () => {
    document.documentElement.dataset.theme = input.value;
    try { localStorage.setItem('cc-insights-theme', input.value); } catch { /* It then lasts until the page is closed. */ }
  };
}

async function unpack(text) {
  const bytes = Uint8Array.from(atob(text.trim()), character => character.charCodeAt(0));
  return JSON.parse(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text());
}

const data = await unpack($('data').textContent);
$('data').remove();

const dateOf = index => { const date = new Date(`${data.firstDay}T12:00:00Z`); date.setUTCDate(date.getUTCDate() + index); return date; };
const dated = (index, options) => dayName(dateOf(index), options);
const span = (from, to) => daysName(dateOf(from), dateOf(to));
const lastPart = path => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
const capital = text => String(text).replace(/^./, letter => letter.toUpperCase());
const last = data.days - 1;

// An experiment ID keeps its colour and its shape on every tab, given out in the order the IDs first appeared. After
// eight colours the shapes move on by one, so that no two of the first 32 look the same.
const shapes = ['M0-5.4 5.4 0 0 5.4-5.4 0Z', 'M-4-4H4V4H-4Z', 'M0-5.2 5.1 3.9H-5.1Z', 'M0 5.2 5.1-3.9H-5.1Z'], round = r => `M${-r} 0a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;
const worked = new Map();
const picked = filters => { const key = JSON.stringify(filters); if (!worked.has(key)) worked.set(key, sessionsOf(data, filters)); return worked.get(key); };
const shownIds = new Set(picked({}).sessions.map(session => session.experiment)), ids = data.experiments.filter(id => id !== null && id !== 'none' && shownIds.has(id));
const shortId = id => id.slice(0, 6);
function lookOf(id) {
  const at = ids.indexOf(id);
  if (at < 0) return { shape: round(3.75), tone: 'none', className: id === null ? 'dot unknown' : 'dot' };
  return { shape: shapes[(at + Math.floor(at / 8)) % shapes.length], tone: `id-${at % 8}`, className: 'dot' };
}
function drawn(id, x = 0, y = 0) {
  const look = lookOf(id), node = svg('path', { class: look.className, d: look.shape, transform: `translate(${x} ${y})` });
  node.style.setProperty('--tone', `var(--${look.tone})`);
  return node;
}
const markOf = id => { const node = svg('svg', { class: 'mark', viewBox: '-7 -7 14 14', 'aria-hidden': 'true' }); node.append(drawn(id)); return node; };

// The choices
const choice = (value, text) => { const option = el('option', '', text); option.value = value; return option; };
const group = (label, options) => { const node = el('optgroup', '', ...options); node.label = label; return node; };

// The newest version of a day stands for it. A history too short for a week against the week before is halved instead.
const updates = [...new Map(data.versions.filter(item => item.day > 0).map(item => [item.day, item])).values()].reverse();
const lengths = last >= 13 ? [7, 14, 30].filter(days => 2 * days <= data.days) : [Math.max(1, Math.floor(data.days / 2))];
$('split').append(...(updates.length ? [group('Before and since an update', updates.slice(0, 12).map(item => choice(`since-${item.day}`, `Since ${item.version} (${dated(item.day)})`)))] : []),
  group('The last days and the days before', lengths.map(days => choice(`days-${days}`, days === 1 ? 'Last day' : `Last ${days} days`))));
$('range').append(...[30, 60].filter(days => days < data.days).map(days => choice(String(days), `Last ${days} days`)), choice('all', 'Whole history'));

const perModel = data.models.map(id => ({ id, n: id === null ? 0 : picked({ model: id }).sessions.length }));
const offered = perModel.some(item => item.n) ? perModel.filter(item => item.n) : perModel.filter(item => item.id !== null);
$('model').append(...offered.sort((a, b) => b.n - a.n).map(item => choice(item.id, modelName(item.id))));
$('level').append(choice('', 'All levels'), ...inOrder(data.efforts.filter(level => level !== null)).map(level => choice(level, capital(level))));

// The folders most requests came from. Two with the same name are told apart by the folder above.
const perProject = new Map();
for (const index of data.requests.project) perProject.set(index, (perProject.get(index) ?? 0) + 1);
const folders = data.projects.map((path, index) => ({ path, n: perProject.get(index) ?? 0 })).filter(item => item.path !== null).sort((a, b) => b.n - a.n).slice(0, 40);
const namesakes = Map.groupBy(folders, ({ path }) => lastPart(path).toLowerCase());
const folderName = path => (namesakes.get(lastPart(path).toLowerCase())?.length > 1 ? path.split(/[\\/]/).filter(Boolean).slice(-2).join('/') : lastPart(path));
$('project').append(choice('', 'All projects'), ...folders.map(({ path }) => choice(path, folderName(path))));
$('measure').append(...[...Map.groupBy(measures, item => item.group)].map(([name, items]) => group(name, items.map(item => choice(item.key, item.name)))));

const by = () => document.querySelector('input[name="by"]:checked').value;
const chosen = () => measures.find(item => item.key === $('measure').value);
const typical = (item, sessions) => middle(sessions.map(session => session.values[item.key]));
const having = (item, sessions) => sessions.filter(session => session.values[item.key] !== null);
const say = (item, value) => figure(value, item.unit, true);

// The choices stay in the address, so that a reload or a bookmark brings them back.
const kept = ['split', 'range', 'model', 'level', 'project', 'measure'], held = new URLSearchParams(location.hash.slice(1));
const restore = name => { const value = held.get(name), found = value !== null && [...$(name).options].some(option => option.value === value); if (found) $(name).value = value; return found; };
const mode = document.querySelector(`input[name="by"][value="${CSS.escape(held.get('by') ?? '')}"]`);
if (mode) mode.checked = true;
restore('model'); restore('project'); restore('range');
// The level most sessions of the model ran at, the newest update with sessions enough on both sides of it, and the
// measure that stands out there: the page opens on something to see.
if (!restore('level')) {
  const used = byLevel(picked({ model: $('model').value, levels: true }).sessions).sort((a, b) => b.sessions.length - a.sessions.length)[0];
  if (used) $('level').value = used.name;
}
if (!restore('split')) {
  const good = [...$('split').options].find(option => { $('split').value = option.value; return work().groups.every(item => item.sessions.length >= few); });
  $('split').value = (good ?? $('split').options[0]).value;
}
if (!restore('measure')) {
  const { groups } = work();
  const found = measures.filter(item => !item.start).map(item => ({ item, pair: strongest(item, groups) })).filter(({ pair }) => pair?.clear).sort((a, b) => Math.abs(b.pair.apart) - Math.abs(a.pair.apart))[0];
  $('measure').value = found?.item.key ?? 'output';
}

// What is set against what, with the name and the days of each group. `phrase` says where its sessions are, in a sentence.
function work() {
  const kind = by(), level = kind === 'levels' ? null : $('level').value || null;
  const all = picked({ model: $('model').value, level, project: $('project').value || null, levels: kind === 'levels' });
  let from = $('range').value === 'all' ? 0 : Math.max(0, last - Number($('range').value) + 1), split = null, groups;
  const inside = list => list.filter(item => item.day >= from), dates = item => (item.sessions.length ? span(Math.min(...item.sessions.map(one => one.day)), Math.max(...item.sessions.map(one => one.day))) : '');
  if (kind === 'periods') {
    const [how, value] = $('split').value.split('-'), update = how === 'since' ? updates.find(item => item.day === Number(value)) : null, name = $('split').selectedOptions[0].text;
    split = update ? update.day : last - Number(value) + 1;
    from = Math.max(0, split - (last - split + 1));
    groups = byPeriod(inside(all.sessions), split);
    Object.assign(groups[0], { title: update ? `Before ${update.version}` : 'Before', note: split > from ? span(from, split - 1) : '', phrase: update ? `before ${update.version}` : 'before' });
    Object.assign(groups[1], { title: update ? `Since ${update.version}` : name, note: span(split, last), phrase: update ? `since ${update.version}` : how === 'days' && value === '1' ? 'on the last day' : `in the ${name.toLowerCase()}` });
  } else if (kind === 'levels') {
    groups = byLevel(inside(all.sessions));
    const base = groups.find(item => item.sessions.length >= few);
    for (const item of groups) Object.assign(item, { title: capital(item.name), note: dates(item), phrase: `at ${capital(item.name)}`, beside: item === base || !base ? null : base, besideText: base && `vs ${capital(base.name)}` });
  } else {
    groups = byExperiment(inside(all.sessions), from, last);
    for (const item of groups) Object.assign(item, { title: item.marker ? shortId(item.name) : 'No experiment ID', note: dates(item), phrase: item.marker ? `with ${shortId(item.name)}` : 'without an experiment ID',
      besideText: item.against && `vs no ID, ${{ same: 'same days', before: 'days before', after: 'days after' }[item.where]}` });
  }
  for (const item of groups) item.beside ??= item.against ?? null;
  return { kind, from, split, groups, sessions: inside(all.sessions), short: inside(all.short) };
}

// The answer in a few words, beside the measure it is about.
const higher = (item, pair) => {
  const up = pair.by > 0 ? 'higher' : 'lower';
  if (item.unit === 'percent') return `${Math.abs(pair.by).toFixed(1)} points ${up}`;
  return pair.percent === null ? up : `${Math.round(Math.abs(pair.percent))}% ${up}`;
};
const besideDays = { same: 'on the same days', before: 'on the days before', after: 'on the days after' };
function verdict(item) {
  const { kind, groups } = state, pair = strongest(item, groups);
  if (!groups.some(one => one.sessions.length)) return state.sessions.length ? 'no record of experiments for these sessions' : 'no sessions match these filters';
  if (kind === 'experiments' && !groups.some(one => one.marker)) return 'no session has an experiment ID';
  if (kind === 'levels' && groups.length < 2) return 'only one thinking level in use';
  if (!pair?.enough) return 'too few sessions to compare';
  if (kind === 'periods') return `${pair.clear ? higher(item, pair) : 'no clear difference'} ${pair.after.phrase}`;
  if (!pair.clear) return kind === 'levels' ? 'no clear difference between levels' : 'no clear difference with an experiment ID';
  return kind === 'levels' ? `${higher(item, pair)} at ${pair.after.title} than at ${pair.before.title}` : `${higher(item, pair)} with experiment ${pair.after.title} than without one ${besideDays[pair.after.where]}`;
}

// How else the groups differ, in whole sentences: the version of Claude Code and the context their sessions began
// with, and how many of them have an experiment ID. Periods follow each other, so their versions always differ: the
// chart by date names them. The context is left out for the measures that are the start itself.
function alsoDiffers(item) {
  const { kind, groups } = state, pair = strongest(item, groups);
  if (!pair?.enough) return [];
  const place = (one, found) => (kind === 'experiments' && one === found.before ? `without an experiment ID ${besideDays[found.after.where]}` : one.phrase);
  const starts = item.start || item.key === 'first' ? [] : startsApart(groups, pair).map(found => `Sessions started with ${figure(found.to, 'tokens', true)} tokens of context ${place(found.after, found)}, and ${figure(found.from, 'tokens', true)} ${place(found.before, found)}.`);
  const tagged = kind === 'experiments' ? null : taggedApart(pair.before, pair.after), updates = kind === 'periods' ? [] : updatesApart(groups, pair);
  const shares = (found, part, what) => `${count(found.to[part])} of ${count(found.to.of)} sessions ${place(found.after, found)} ${what}, and ${count(found.from[part])} of ${count(found.from.of)} ${place(found.before, found)}.`;
  return [...updates.map(found => shares(found, 'since', `started in Claude Code ${found.version}${found.newest ? '' : ' or later'}`)), ...starts, ...(tagged ? [shares(tagged, 'tagged', 'have an experiment ID')] : [])];
}

// A round number at or above the largest value, and the steps of a scale up to it.
function top(value) {
  if (!(value > 0)) return 1;
  const size = 10 ** Math.floor(Math.log10(value));
  return [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map(step => step * size).find(step => step >= value * 0.999);
}
function ticksOf(most) {
  const size = 10 ** Math.floor(Math.log10(most)), step = [0.1, 0.2, 0.25, 0.5, 1, 2, 2.5].map(part => part * size).find(part => most / part <= 5.01);
  return Array.from({ length: Math.round(most / step) + 1 }, (_, index) => index * step);
}
const tickText = (item, value) => say(item, value).replace(/\.(\d*?)0+(?=%| s|$)/, (_, rest) => (rest ? `.${rest}` : ''));

// Marks that would cover each other move up or down, never sideways: sideways is the value.
function swarm(points, room, r) {
  const placed = [], apart = 2 * r - 0.5;
  for (const point of [...points].sort((a, b) => a.x - b.x)) {
    const near = placed.filter(other => point.x - other.x < apart), free = y => near.every(other => (point.x - other.x) ** 2 + (y - other.y) ** 2 >= apart ** 2);
    let y = 0;
    for (let step = 0; step <= room; step += 2) { if (free(step)) { y = step; break; } if (free(-step)) { y = -step; break; } }
    placed.push({ ...point, y });
  }
  return placed;
}

// What stands out while the rest steps back: a group, by its row, or the sessions of one experiment ID, by the legend.
let state = null, pinned = null, targets = [];
const radius = 4.5;
function emphasise(what) {
  const isIn = target => what === null || (what.group === undefined ? target.session.experiment === what.id : target.group === what.group);
  for (const target of targets) target.dot.classList.toggle('away', !isIn(target));
  for (const one of state.groups) for (const node of one.lines ?? []) node.classList.toggle('away', what?.group !== undefined && one !== what.group);
}
function stands(node, what) {
  const same = () => pinned !== null && pinned.group === what.group && pinned.id === what.id;
  node.type = 'button';
  node.setAttribute('aria-pressed', 'false');
  node.onclick = () => { pinned = same() ? null : what; for (const other of document.querySelectorAll('.row, .chip')) other.setAttribute('aria-pressed', String(other === node && pinned !== null)); emphasise(pinned); };
  node.onpointerenter = () => emphasise(what);
  node.onpointerleave = () => emphasise(pinned);
  node.onfocus = () => emphasise(what);
  node.onblur = () => emphasise(pinned);
  return node;
}

// The experiment IDs among the sessions shown, with how many sessions each has.
function drawLegend(item) {
  const { kind, sessions } = state, found = Map.groupBy(having(item, sessions), session => session.experiment), seen = ids.filter(id => found.has(id));
  $('legend').hidden = kind === 'experiments' || !found.size;
  const chip = (id, name) => { const node = stands(el('button', 'chip', markOf(id), name, el('span', '', count(found.get(id).length))), { id }); node.setAttribute('aria-label', `${name}: ${plural(found.get(id).length, 'session')}`); return node; };
  $('legend').replaceChildren(el('span', '', 'Experiment ID'), !seen.length ? el('div', 'chips', el('span', 'chip no-ids', markOf('none'), 'None of these sessions has one'))
    : el('div', 'chips', ...(found.has('none') ? [chip('none', 'None')] : []), ...seen.map(id => chip(id, shortId(id))), ...(found.has(null) ? [chip(null, 'Not recorded')] : [])));
}

// How different: a row for each group, with one mark for each session.
function drawRows() {
  const item = chosen(), { groups, kind } = state, others = alsoDiffers(item);
  $('verdict').textContent = verdict(item);
  $('about').textContent = item.about;
  const sign = svg('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true' });
  sign.append(svg('path', { d: 'M8 2.5 14.5 13.5H1.5ZM8 6.5v3.5M8 11.9v.1' }));
  $('caution').hidden = !others.length;
  $('caution').replaceChildren(...(others.length ? [sign, el('strong', '', 'The groups also differ in other ways, which can affect the result'), el('ul', '', ...others.map(text => el('li', '', text)))] : []));
  drawLegend(item);
  $('of').textContent = { periods: 'Period', levels: 'Thinking level', experiments: 'Experiment ID' }[kind];
  const values = groups.flatMap(one => having(item, one.sessions).map(session => session.values[item.key]));
  for (const id of ['when-section', 'table-section', 'scale', 'compare-head']) $(id).hidden = !values.length;
  if (!values.length) { $('rows').replaceChildren(el('p', 'empty', state.sessions.length ? 'This measure is not recorded for these sessions.' : 'No sessions match these filters.')); return; }
  const most = top(Math.max(...values)), ticks = ticksOf(most);
  const nodes = groups.map(one => {
    const sessions = having(item, one.sessions), plot = el('div', 'row-plot'), thin = sessions.length < few;
    const node = stands(el('button', `row${thin ? ' few' : ''}`, el('span', 'row-name', kind === 'experiments' ? markOf(one.name) : null, el('strong', '', one.title), el('span', '', one.note)), plot,
      el('span', 'row-value', say(item, typical(item, sessions))), el('span', `row-sessions${sessions.length === 1 ? ' one' : ''}`, count(sessions.length), thin ? el('small', '', 'too few') : null)), { group: one });
    // The sessions of a row from the lowest to the highest, with the arrow keys. What a finger or a pointer opened in
    // the meantime is not the row's to close.
    let at = null;
    node.onblur = () => { emphasise(pinned); if (at !== null) hold(null); at = null; };
    node.onkeydown = event => {
      const line = targets.filter(target => target.plot === plot), to = { ArrowRight: (at ?? -1) + 1, ArrowLeft: (at ?? line.length) - 1, Home: 0, End: line.length - 1 }[event.key];
      if (event.key === 'Escape') hold(null);
      if (to === undefined || !line.length) return;
      event.preventDefault();
      at = Math.max(0, Math.min(line.length - 1, to));
      hold(line[at]);
    };
    Object.assign(one, { plot, shown: sessions });
    return node;
  });
  $('rows').replaceChildren(...nodes);
  const plot = el('div', 'scale-plot');
  $('scale').replaceChildren(el('div'), plot);
  const width = plot.clientWidth, x = value => value / most * width;
  for (const one of groups) {
    const points = swarm(one.shown.map(session => ({ x: x(session.values[item.key]), session })), 60, radius);
    const height = Math.max(56, 2 * (Math.max(0, ...points.map(point => Math.abs(point.y))) + radius + 6)), node = svg('svg', { width, height, viewBox: `0 0 ${width} ${height}`, 'aria-hidden': 'true' });
    for (const tick of ticks) node.append(svg('line', { class: tick === 0 ? 'base' : 'grid', x1: x(tick), x2: x(tick), y1: 0, y2: height }));
    const middling = typical(item, one.shown);
    if (middling !== null) node.append(svg('line', { class: 'typical', x1: x(middling), x2: x(middling), y1: 5, y2: height - 5 }));
    for (const point of points) {
      const dot = drawn(point.session.experiment, point.x, height / 2 + point.y);
      node.append(dot);
      targets.push({ dot, session: point.session, group: one, plot: one.plot });
    }
    one.plot.append(node);
  }
  const axis = svg('svg', { width, height: 40, viewBox: `0 0 ${width} 40`, 'aria-hidden': 'true' }), narrow = matchMedia('(width < 48rem)').matches;
  ticks.forEach((tick, index) => axis.append(svg('text', { x: x(tick), y: 16, 'text-anchor': !narrow || (index > 0 && index < ticks.length - 1) ? 'middle' : index ? 'end' : 'start' }, tickText(item, tick))));
  axis.append(svg('text', { class: 'title', x: width / 2, y: 36, 'text-anchor': 'middle' }, item.axis));
  plot.append(axis);
  drawWhen(item, most, ticks);
}

// When: the same sessions over their days, under the versions of Claude Code. Thinking levels run at the same time, so
// each has a strip of its own; periods and experiments follow each other and share one. A day is as wide as its step,
// and what begins on a day, a version or a period, is drawn where the day begins.
function drawWhen(item, most, ticks) {
  const { groups, from, kind, split } = state, when = $('when'), side = $('when-side');
  when.replaceChildren(); side.replaceChildren();
  $('when-key').textContent = kind === 'levels' ? 'Horizontal lines: the median of each week with three or more sessions' : `Horizontal lines: the median of each ${kind === 'periods' ? 'period' : 'group'}`;
  const width = when.clientWidth, narrow = matchMedia('(width < 48rem)').matches, head = 40, foot = 26, days = last - from + 1, step = width / days;
  const strips = kind === 'levels' ? groups.filter(one => one.shown.length).map(one => [one]) : [groups], tall = kind === 'levels' ? 88 : 176, gap = kind === 'levels' ? (narrow ? 30 : 20) : 0;
  const above = narrow && kind === 'levels' ? 18 : 0, height = head + above + strips.length * tall + (strips.length - 1) * gap + foot;
  const x = day => (day - from + 0.5) * step, start = day => (day - from) * step, node = svg('svg', { width, height, viewBox: `0 0 ${width} ${height}`, 'aria-hidden': 'true' });
  when.append(node);
  const beside = (y, className, ...children) => { const part = el('div', className, ...children); part.style.top = `${y}px`; side.append(part); };
  beside(1, 'lane', 'Claude Code version');
  if (kind === 'periods') node.append(svg('rect', { class: 'band', x: start(split), y: head, width: width - start(split), height: height - foot - head }));

  // A version is named where there is room, the one the periods split at first, then from the newest back. One without
  // room keeps a short mark.
  const taken = [];
  for (const { day, version } of updates.filter(one => one.day >= from).sort((a, b) => Number(b.day === split) - Number(a.day === split) || b.day - a.day)) {
    const text = svg('text', { ...(day === split ? { class: 'ink' } : {}), y: 12 }, version);
    node.append(text);
    const long = text.getComputedTextLength(), at = Math.min(width - long, start(day)), room = !taken.some(([a, b]) => at < b + 10 && at + long > a - 10);
    if (room) { text.setAttribute('x', at); taken.push([at, at + long]); } else text.remove();
    node.append(svg('line', { class: day === split ? 'split' : room ? 'grid' : 'notch', x1: start(day), x2: start(day), y1: 18, y2: room ? height - foot : 24 }));
  }

  strips.forEach((strip, place) => {
    const ceiling = head + above + place * (tall + gap), y = value => ceiling + (1 - value / most) * tall;
    beside(ceiling - 6, 'axis', kind === 'levels' ? el('strong', '', strip[0].title) : null, item.axis);
    if (narrow && place) side.lastChild.remove();
    for (const tick of kind === 'levels' ? [0, most] : ticks) {
      node.append(svg('line', { class: tick === 0 ? 'base' : 'grid', x1: 0, x2: width, y1: y(tick), y2: y(tick) }));
      node.append(svg('text', narrow ? { class: 'rimmed', x: kind === 'levels' ? width : 0, y: y(tick) - 4, 'text-anchor': kind === 'levels' ? 'end' : 'start' } : { x: -10, y: y(tick) + 4, 'text-anchor': 'end' }, tickText(item, tick)));
    }
    const level = (one, sessions, a, b) => {
      const line = svg('line', { class: 'level', x1: a, x2: b, y1: y(typical(item, sessions)), y2: y(typical(item, sessions)) });
      line.style.setProperty('--tone', kind !== 'experiments' ? 'var(--foreground)' : `var(--${lookOf(one.name).tone})`);
      node.append(line);
      one.lines.push(line);
    };
    // The sessions of one day stand beside each other, also when they belong to different groups.
    const days = Map.groupBy(strip.flatMap(one => one.shown), session => session.day);
    for (const one of strip) {
      one.lines = []; one.points = [];
      if (kind === 'levels') {
        // The middle session of each week with three or more.
        for (let to = last; to >= from; to -= 7) {
          const week = one.shown.filter(session => session.day > to - 7 && session.day <= to);
          if (week.length >= 3) level(one, week, Math.max(0, start(to - 6) + 2), start(to + 1) - 2);
        }
      } else if (one.shown.length) {
        const on = one.shown.map(session => session.day);
        one.reach = kind === 'periods' ? (one === groups[0] ? [0, start(split) - 3] : [start(split) + 3, width]) : [start(Math.min(...on)), start(Math.max(...on) + 1)];
        level(one, one.shown, ...one.reach);
      }
      for (const session of one.shown) {
        const list = days.get(session.day), index = list.indexOf(session), aside = list.length === 1 ? 0 : (index / (list.length - 1) - 0.5) * Math.min(step * 0.7, 9 * (list.length - 1));
        const point = { x: x(session.day) + aside, y: y(session.values[item.key]) }, dot = drawn(session.experiment, point.x, point.y);
        one.points.push(point);
        node.append(dot);
        targets.push({ dot, session, group: one, plot: when });
      }
    }
    if (kind === 'levels') {
      if (narrow) node.append(svg('text', { class: 'ink', x: 0, y: ceiling - 6 }, strip[0].title));
      return;
    }
    const points = strip.flatMap(one => one.points), named = [], floor = ceiling + tall;
    for (const one of [...strip].sort((a, b) => b.shown.length - a.shown.length)) {
      if (!one.shown.length || (kind === 'experiments' && !one.marker)) continue;
      // The name goes as near the middle of its line as it can without covering a mark or another name, or is left out.
      const text = svg('text', { class: 'ink', 'text-anchor': 'middle' }, one.title), [a, b] = one.reach, at = y(typical(item, one.shown));
      node.append(text);
      const half = text.getComputedTextLength() / 2, room = Math.max(0, (b - a) / 2 - half), middling = Math.min(width - half, Math.max(half, (a + b) / 2));
      const spots = Array.from({ length: 9 }, (_, index) => middling + (index / 4 - 1) * room).flatMap(left => {
        const near = points.filter(point => Math.abs(point.x - left) < half + radius + 2).map(point => point.y);
        return [at - 8, at + 17, Math.min(at, ...near) - 10, Math.max(at, ...near) + 19].filter(base => base > ceiling + 4 && base < floor - 2 && Math.abs(base - at) < 56)
          .filter(base => !near.some(dot => dot > base - 12 - radius && dot < base + 4 + radius) && !named.some(other => Math.abs(other.x - left) < other.half + half + 6 && Math.abs(other.y - base) < 14))
          .map(base => ({ x: left, y: base, half, far: Math.abs(left - middling) / 4 + Math.abs(base - at) }));
      }).sort((p, q) => p.far - q.far);
      if (!spots.length) { text.remove(); continue; }
      text.setAttribute('x', spots[0].x); text.setAttribute('y', spots[0].y);
      named.push(spots[0]); one.lines.push(text);
    }
  });
  const apart = [1, 2, 7, 14, 28].find(size => size * step >= 64) ?? 28;
  for (let day = last; day >= from; day -= apart) {
    const at = x(day), edge = at > width - 18;
    if (at > 18) node.append(svg('text', { x: edge ? width : at, y: height - 6, 'text-anchor': edge ? 'end' : 'middle' }, dated(day)));
  }
}

// A change as an arrow and a figure. Bold when the sessions lie clearly apart, quiet when chance could explain it.
const wayName = { '1': 'higher', '-1': 'lower', 0: 'same' };
function turnOf(pair, item) {
  const found = turned(pair, item.unit);
  if (!found) return el('span', 'was', '–');
  if (!found.way) return el('span', 'was', 'same');
  const arrow = el('i', '', found.way > 0 ? '↑' : '↓');
  arrow.setAttribute('role', 'img');
  arrow.setAttribute('aria-label', wayName[found.way]);
  return el('span', `turn ${wayName[found.way]}${pair.clear ? ' clear' : ''}`, arrow, found.text);
}

// Every measure of every group. Two periods have their change beside them, drawn on one scale; more groups have it
// beside each value. A measure's name shows it in the charts above.
function drawTable() {
  const { groups, kind } = state, shown = groups.filter(one => one.sessions.length), now = chosen(), row = (className, ...cells) => el('tr', className, ...cells);
  const compared = kind === 'periods' && shown.length === 2, columns = shown.length + 1 + (compared ? 2 : 0), turns = !compared && shown.some(one => one.beside);
  $('table-key').replaceChildren(...(compared || turns ? [el('span', 'turn clear', 'Bold'), 'Clear difference', el('span', 'turn', 'Grey'), 'Can be chance'] : []));
  const listed = [...Map.groupBy(measures, item => item.group)].map(([name, items]) => ({ name, items: items.filter(item => shown.some(one => having(item, one.sessions).length)) })).filter(part => part.items.length);
  const pairs = new Map(compared ? listed.flatMap(part => part.items.map(item => [item, difference(item, shown[0], shown[1])])) : []);
  // The scale is in percent, so a measure that is a share itself, and changes by points, has no bar.
  const widest = Math.max(0, ...[...pairs].map(([item, pair]) => (item.unit === 'percent' ? 0 : Math.abs(pair?.percent ?? 0)))), limit = [25, 50, 100, 200].find(size => widest <= size) ?? 200;
  const bar = pair => {
    const node = el('div', 'bar'), long = Math.min(1, Math.abs(pair?.percent ?? 0) / limit);
    if (long) { const part = el('i', `${pair.by > 0 ? 'higher' : 'lower'}${pair.clear ? ' clear' : ''}`); part.style.width = `calc(${50 * long}% - 1px)`; node.append(part); }
    return node;
  };
  const headed = (...children) => Object.assign(el('th', '', ...children), { scope: 'col' });
  const scale = headed(el('div', 'bar-scale', el('span', '', `−${limit}%`), el('span', '', '0'), el('span', '', `+${limit}%`)));
  scale.className = 'bars';
  const head = row('', headed('Measure'), ...shown.map(one => headed(one.title === 'No experiment ID' ? 'No exp. ID' : one.title, el('span', '', one.note), turns ? el('span', '', one.beside ? one.besideText : '\u00a0') : null)), ...(compared ? [headed('Change'), scale] : []));
  const value = (one, item) => {
    const text = say(item, typical(item, one.sessions));
    if (!turns || !one.beside) return el('td', '', text);
    return el('td', '', el('div', 'with-turn', el('span', '', text), turnOf(difference(item, one.beside, one), item)));
  };
  const basis = [['Sessions', one => one.sessions.length], ['Requests', one => one.sessions.reduce((total, session) => total + session.requests, 0)], ['Projects', one => new Set(one.sessions.map(session => session.project)).size]]
    .map(([name, of]) => row('basis', Object.assign(el('th', '', name), { scope: 'row' }), ...shown.map(one => el('td', '', turns && one.beside ? el('div', 'with-turn', el('span', '', count(of(one))), '') : count(of(one)))), ...(compared ? [el('td'), el('td', 'bars')] : [])));
  const bodies = listed.map(({ name, items }) => el('tbody', '', row('part', Object.assign(el('th', '', items.every(item => item.start) ? `${name}, in characters` : name), { scope: 'rowgroup', colSpan: compared ? columns - 1 : columns }), compared ? el('td', 'bars') : null), ...items.map(item => {
    const pick = el('button', 'pick', item.name);
    pick.type = 'button';
    pick.title = item.about;
    pick.setAttribute('aria-pressed', String(item === now));
    pick.onclick = () => { $('measure').value = item.key; remember(); redraw(); $('measure').scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); };
    return row(item === now ? 'chosen' : '', Object.assign(el('th', '', pick), { scope: 'row' }), ...shown.map(one => value(one, item)), ...(compared ? [el('td', '', turnOf(pairs.get(item), item)), el('td', 'bars', item.unit === 'percent' ? null : bar(pairs.get(item)))] : []));
  })));
  const table = el('table', 'measures', el('colgroup', '', el('col', 'w-name'), ...shown.map(one => el('col', compared ? 'w-value' : turns && one.beside ? 'w-both' : 'w-only')), ...(compared ? [el('col', 'w-turn'), el('col', 'w-bars')] : [])), el('thead', '', head), el('tbody', '', ...basis), ...bodies);
  if (!compared) table.style.minWidth = `${10 + shown.reduce((total, one) => total + (turns && one.beside ? 8 : 6.25), 0)}rem`;
  $('table').replaceChildren(table);
}

// Reading a session: the nearest mark within reach, held in both charts.
let reading = [];
function hold(target, point) {
  for (const dot of reading) dot.classList.remove('held');
  reading = [];
  $('tip').hidden = !target;
  if (!target) return;
  const { session } = target, item = chosen(), line = (name, text) => el('div', '', el('span', '', name), el('span', '', text));
  reading = targets.filter(other => other.session === session).map(other => other.dot);
  for (const dot of reading) dot.classList.add('held');
  $('tip').replaceChildren(el('strong', '', session.project === null ? 'Project not recorded' : lastPart(session.project)), line(item.name, figure(session.values[item.key], item.unit)), line('Requests', count(session.requests)),
    line('Started', dated(session.day, { weekday: 'short' })), line('Claude Code', session.version ?? 'not recorded'), line('Experiment ID', session.experiment === null ? 'not recorded' : session.experiment));
  const at = target.dot.getBoundingClientRect(), near = point ?? { x: at.right, y: at.bottom }, box = $('tip').getBoundingClientRect();
  $('tip').style.left = `${near.x + 16 + box.width > innerWidth - 8 ? Math.max(8, near.x - 16 - box.width) : near.x + 16}px`;
  $('tip').style.top = `${Math.max(8, Math.min(innerHeight - box.height - 8, near.y + 14))}px`;
}
function read(event) {
  let best = null, nearest = event.pointerType === 'touch' ? 28 : 18;
  for (const target of targets) {
    const box = target.dot.getBoundingClientRect(), distance = Math.hypot(box.x + box.width / 2 - event.clientX, box.y + box.height / 2 - event.clientY);
    if (distance < nearest) { nearest = distance; best = target; }
  }
  hold(best, { x: event.clientX, y: event.clientY });
}
// A finger leaves when it lifts, which is when the session is read: what was tapped stays until a tap elsewhere or a scroll.
let touched = false;
for (const id of ['rows', 'when']) {
  $(id).addEventListener('pointermove', read);
  $(id).addEventListener('pointerdown', read);
  $(id).addEventListener('pointerleave', event => { touched = event.pointerType === 'touch'; if (!touched) hold(null); });
}
document.addEventListener('pointerdown', event => { if (!$('rows').contains(event.target) && !$('when').contains(event.target)) hold(null); });
addEventListener('scroll', () => { if (touched) hold(null); }, { passive: true });

// What changed in the days shown. A day says what changed and how many of those texts grew or shrank; opened, it lists
// each one with its size before and after, the largest change first.
const kinds = ['system prompt', 'built-in tool', 'beta flag', 'request setting', 'MCP server', 'MCP tool', 'skill', 'instruction file'];
const isSide = { claude: entry => entry.side === 'claude' && entry.kind !== 'client version' && !entry.variant, setup: entry => entry.side === 'setup' && !entry.variant };
const sideName = { claude: 'Claude Code', setup: 'Your setup' };
const isNew = entry => ['added', 'first sent', 'first seen'].includes(entry.change), isGone = entry => entry.change === 'no longer sent';
const sayCount = entries => kinds.flatMap(kind => {
  const n = entries.filter(entry => entry.kind === kind).reduce((total, entry) => total + entry.count, 0);
  return n ? [plural(n, kind === 'system prompt' ? 'prompt section' : kind)] : [];
}).join(', ');
const firstDays = 7;
const opened = new Map();
const arrowed = (way, text) => el('span', `turn clear ${way > 0 ? 'higher' : 'lower'}`, el('i', '', way > 0 ? '↑' : '↓'), text);
function tally(entries) {
  const total = pick => entries.reduce((sum, entry) => sum + pick(entry), 0);
  const longer = total(entry => (isNew(entry) || isGone(entry) ? 0 : entry.longer)), shorter = total(entry => (isNew(entry) || isGone(entry) ? 0 : entry.shorter)), fresh = total(entry => (isNew(entry) ? entry.count : 0)), gone = total(entry => (isGone(entry) ? entry.count : 0));
  const rest = total(entry => entry.count) - longer - shorter - fresh - gone;
  return el('div', 'tally', longer ? arrowed(1, `${count(longer)} longer`) : null, shorter ? arrowed(-1, `${count(shorter)} shorter`) : null, fresh ? el('span', 'turn', `${count(fresh)} new`) : null, gone ? el('span', 'turn', `${count(gone)} removed`) : null, rest ? el('span', 'turn', `${count(rest)} edited`) : null);
}
function detail(entries, sides) {
  const cell = (className, ...children) => el('td', className, ...children), weight = entry => (isNew(entry) || isGone(entry) ? -1 : Math.abs((entry.after ?? 0) - (entry.before ?? 0)));
  const bodies = sides.flatMap(side => {
    const own = entries.filter(isSide[side]), found = Map.groupBy(own, entry => entry.kind), varying = side === 'claude' ? [...new Set(entries.filter(entry => entry.variant && entry.side === 'claude').map(entry => entry.name))] : [];
    if (!own.length && !varying.length) return [];
    const rows = kinds.filter(kind => found.has(kind)).flatMap(kind => found.get(kind).toSorted((a, b) => weight(b) - weight(a)).map((entry, at) => {
      const { before, after } = entry, by = !isNew(entry) && !isGone(entry) && before !== null && after !== null ? after - before : null, percent = by && before ? Math.round(100 * Math.abs(by) / before) : null;
      return el('tr', at ? '' : 'first', cell('kind', at ? '' : kind === 'system prompt' ? 'System prompt' : `${capital(kind)}s`), cell('item', entry.name, entry.count > 1 ? el('span', '', ` ${plural(entry.count, kind === 'skill' ? 'skill' : 'tool')}`) : null),
        cell('size before', before === null || isNew(entry) ? '' : count(before)), cell('size', after === null ? '' : count(after)),
        cell('changed', isNew(entry) ? el('span', 'turn', 'New') : isGone(entry) ? el('span', 'turn', 'Removed') : by ? arrowed(by, count(Math.abs(by))) : el('span', 'turn', 'Edited')),
        cell('share', percent === null ? '' : el('span', 'turn', percent ? `${count(percent)}%` : '<1%')));
    }));
    const sized = own.some(entry => entry.before !== null || entry.after !== null);
    return [el('tbody', '', el('tr', 'whose', el('th', '', sideName[side]), el('th', '', sized ? 'Size in characters' : ''), ...(sized ? ['Before', 'After', 'Change', ''] : ['', '', '', '']).map(name => el('th', '', name))), ...rows,
      ...(varying.length ? [el('tr', 'first', cell('kind', 'Several versions in use'), Object.assign(cell('item', el('span', '', varying.join(', '))), { colSpan: 5 }))] : []))];
  });
  return el('table', 'change-detail', el('colgroup', '', el('col', 'w-name'), el('col'), el('col', 'w-size'), el('col', 'w-size'), el('col', 'w-size'), el('col', 'w-share')), ...bodies);
}
function drawChanges(all = false) {
  const from = state.split ?? state.from, root = $('changes'), rows = [], whose = document.querySelector('input[name="side"]:checked').value, sides = whose === 'all' ? ['claude', 'setup'] : [whose];
  const versionsOf = entries => (sides.includes('claude') ? entries.filter(entry => entry.kind === 'client version').map(entry => entry.name).reverse() : []);
  for (let index = last; index >= from; index -= 1) {
    const entries = data.changes.filter(entry => entry.day === index && sides.some(side => entry.side === side));
    if (entries.length) rows.push({ index, entries });
  }
  root.classList.toggle('one', sides.length === 1);
  if (!rows.length) { root.replaceChildren(el('p', 'empty', 'No changes recorded in this period.')); return; }
  const chevron = () => { const node = svg('svg', { class: 'chevron', viewBox: '0 0 16 16', 'aria-hidden': 'true' }); node.append(svg('path', { d: 'm4 6 4 4 4-4' })); return node; };
  const on = side => `changed on ${count(rows.filter(({ entries }) => entries.some(isSide[side]) || (side === 'claude' && versionsOf(entries).length)).length)} of ${plural(last - from + 1, 'day')}`;
  root.replaceChildren(el('div', 'change-head', el('span', '', 'Day'), ...sides.map(side => el('span', '', el('b', '', sideName[side]), on(side)))),
    ...(all ? rows : rows.slice(0, firstDays)).map(({ index, entries }, place) => {
      const cells = sides.map(side => {
        const own = entries.filter(isSide[side]), versions = side === 'claude' ? versionsOf(entries) : [], varying = side === 'claude' && entries.some(entry => entry.variant && entry.side === 'claude');
        const node = el('div', 'change-cell', versions.length ? el('span', 'change-version', `Updated to ${versions.join(', ')}`) : null, versions.length && own.length ? ': ' : null, sayCount(own),
          own.length ? tally(own) : versions.length ? null : el('span', 'nothing', varying ? 'Switched between versions in use' : 'No change'));
        node.dataset.side = sideName[side];
        return node;
      });
      const line = el('details', '', el('summary', 'change-day', el('span', 'change-date', dated(index, { weekday: 'short' })), ...cells, chevron()));
      // A day's table is made when it is first opened.
      line.ontoggle = () => { opened.set(index, line.open); if (line.open && line.children.length === 1) line.append(detail(entries, sides)); };
      if (opened.get(index) ?? place === 0) { line.append(detail(entries, sides)); line.open = true; }
      return line;
    }),
    ...(rows.length > firstDays && !all ? [Object.assign(el('button', 'text-button', `Show all ${rows.length} days`), { type: 'button', onclick: () => drawChanges(true) })] : []));
}

// The way on from what the page shows: the question it raises, in words to hand to Claude, and the answers kept so far.
function drawQuestion() {
  const { kind, groups, split } = state, item = chosen(), pair = strongest(item, groups);
  const of = `${modelName($('model').value)}${kind !== 'levels' && $('level').value ? ` at ${$('level').value}` : ''}${$('project').value ? `, in ${$('project').value}` : ''}`;
  const what = item.name.replace(/^[A-Z](?=[a-z])/, letter => letter.toLowerCase()), since = split === null ? '' : `, from ${dated(split)}`;
  const found = !pair?.clear ? null : kind === 'experiments' ? `${higher(item, pair)} with experiment ID ${pair.after.name} than without one ${besideDays[pair.after.where]}` : verdict(item);
  const sides = { periods: `before and ${groups.at(-1)?.phrase}`, levels: 'at each thinking level', experiments: 'with and without an experiment ID' }[kind];
  const others = alsoDiffers(item).map(text => ` ${text}`).join('');
  $('question').textContent = found ? `Use cc-insights. In my sessions with ${of}, the figure for ${what} is ${found}${since}.${others} What else differs between those sessions, and which changes to Claude Code or to my own setup were made on the same days?`
    : `Use cc-insights. Compare my sessions with ${of} ${sides}${since}.${others} What differs between them, and which changes to Claude Code or to my own setup were made on the same days?`;
}
$('copy').onclick = async () => {
  try { await navigator.clipboard.writeText($('question').textContent); $('copy').textContent = 'Copied'; setTimeout(() => { $('copy').textContent = 'Copy'; }, 1500); }
  catch { getSelection().selectAllChildren($('question')); }
};
$('reports-section').hidden = !data.reports.length;
$('reports').replaceChildren(...data.reports.map(report => el('li', '', Object.assign(el('a', '', report.question), { href: report.page }), el('span', '', new Date(report.built).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })))));

const at = (text, options = { hour: '2-digit', minute: '2-digit' }) => (text ? new Date(text).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', ...options }) : 'never');
const bytes = size => (size >= 1e9 ? `${(size / 1e9).toFixed(1)} GB` : `${Math.round(size / 1e6)} MB`);
$('built').textContent = `Updated ${at(data.built)}`;
$('problems').hidden = !data.coverage.problems.length;
$('problems').replaceChildren(...data.coverage.problems.map(problem => el('li', '', problem)));
function drawFacts() {
  const { sessions, short, kind } = state, c = data.coverage, unrecorded = sessions.filter(session => session.experiment === null).length;
  const terms = [
    ['Session', `One conversation in which the main agent made ${least} or more requests. ${plural(sessions.length, 'session')} shown, ${plural(short.length, 'shorter one')} left out.`],
    ['Request', 'One call to the model. A message from you usually starts several.'],
    ['Median', `The middle value: half of the sessions are higher and half are lower. A session counts once, with ${chosen().mean ? 'the average' : 'the median'} of its requests.`],
    ['Clear difference', 'Each group has five or more sessions, the medians are at least 10% (or 1 point) apart, and the sessions of the groups overlap little.'],
    ['Experiment ID', `An ID that Claude Code writes in the log of some sessions. The logs do not say what it turns on.${kind === 'experiments' && unrecorded ? ` ${plural(unrecorded, 'session')} without a record left out.` : ''}`],
  ];
  const sources = [
    ['History', `${count(c.requests.count)} requests in ${plural(c.requests.conversations, 'conversation')}, ${at(c.requests.from, {})} to ${at(c.requests.to, {})}`],
    ['Prompt and tools', c.whatWasSent.requests ? `Recorded for ${count(c.whatWasSent.requests)} requests, from ${at(c.whatWasSent.from, {})}` : 'No records yet'],
    ['Log files', `${count(c.logs.read)} read${c.logs.goneBeforeTheArchive ? `. ${count(c.logs.goneBeforeTheArchive)} were deleted before they were copied to the archive` : ''}`],
    ['Archive', c.archive.on ? `${plural(c.archive.logs, 'log')}, ${bytes(c.archive.bytes)}` : 'Off'],
    ['Last read', at(c.lastPass?.at)],
  ];
  $('facts').replaceChildren(...[terms, sources].map(rows => el('dl', 'coverage', ...rows.flatMap(([name, text]) => [el('dt', '', name), el('dd', '', text)]))));
}

function remember() {
  const now = new URLSearchParams([['by', by()], ...kept.filter(name => $(name).value).map(name => [name, $(name).value])]);
  history.replaceState(null, '', `#${now}`);
}
function redraw() { targets = []; pinned = null; hold(null); drawRows(); drawTable(); drawQuestion(); drawFacts(); }
function draw() {
  const kind = by();
  for (const [id, hidden] of [['split', kind !== 'periods'], ['range', kind === 'periods'], ['level', kind === 'levels']]) $(id).closest('.field').hidden = hidden;
  state = work();
  redraw(); drawChanges();
}
$('toolbar').addEventListener('change', () => { remember(); draw(); });
$('measure').addEventListener('change', () => { remember(); redraw(); });
$('side').addEventListener('change', () => drawChanges());
draw();
let wide = $('rows').clientWidth;
new ResizeObserver(() => { if ($('rows').clientWidth !== wide) { wide = $('rows').clientWidth; targets = []; pinned = null; hold(null); drawRows(); } }).observe($('rows'));
