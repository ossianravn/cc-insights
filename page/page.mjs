import { byExperiment, byLevel, byPeriod, difference, few, inOrder, least, measures, middle, sessionsOf, startsApart, strongest } from './figures.mjs';
import { count, dayName, daysName, figure, modelName, moved, plural } from './words.mjs';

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

// The choices
const choice = (value, text) => { const option = el('option', '', text); option.value = value; return option; };
const group = (label, options) => { const node = el('optgroup', '', ...options); node.label = label; return node; };

// The newest version of a day stands for it. A history too short for a week against the week before is halved instead.
const updates = [...new Map(data.versions.filter(item => item.day > 0).map(item => [item.day, item])).values()].reverse();
const lengths = last >= 13 ? [7, 14, 30].filter(days => 2 * days <= data.days) : [Math.max(1, Math.floor(data.days / 2))];
$('split').append(...(updates.length ? [group('Before and since an update', updates.slice(0, 12).map(item => choice(`since-${item.day}`, `Since ${item.version} (${dated(item.day)})`)))] : []),
  group('The latest days against those before', lengths.map(days => choice(`days-${days}`, days === 1 ? 'Last day' : `Last ${days} days`))));
$('range').append(...[30, 60].filter(days => days < data.days).map(days => choice(String(days), `Last ${days} days`)), choice('all', 'Whole history'));

const worked = new Map();
const picked = filters => { const key = JSON.stringify(filters); if (!worked.has(key)) worked.set(key, sessionsOf(data, filters)); return worked.get(key); };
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
const restore = name => { const value = held.get(name), known = value !== null && [...$(name).options].some(option => option.value === value); if (known) $(name).value = value; return known; };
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

// What is set against what, with the name, the days and the colour each group is drawn with.
function work() {
  const kind = by(), level = kind === 'levels' ? null : $('level').value || null;
  const all = picked({ model: $('model').value, level, project: $('project').value || null, levels: kind === 'levels' });
  let from = $('range').value === 'all' ? 0 : Math.max(0, last - Number($('range').value) + 1), split = null, groups;
  const inside = list => list.filter(item => item.day >= from), dates = item => (item.sessions.length ? span(Math.min(...item.sessions.map(one => one.day)), Math.max(...item.sessions.map(one => one.day))) : '');
  if (kind === 'periods') {
    const [how, value] = $('split').value.split('-'), update = how === 'since' ? updates.find(item => item.day === Number(value)) : null;
    split = update ? update.day : last - Number(value) + 1;
    from = Math.max(0, split - (last - split + 1));
    groups = byPeriod(inside(all.sessions), split);
    Object.assign(groups[0], { title: update ? `Before ${update.version}` : 'Before', note: span(from, Math.max(from, split - 1)), tone: 'earlier' });
    Object.assign(groups[1], { title: update ? `Since ${update.version}` : $('split').selectedOptions[0].text, note: span(split, last), tone: 'recent', since: update ? `since ${update.version}` : how === 'days' && value === '1' ? 'on the last day' : `in the ${$('split').selectedOptions[0].text.toLowerCase()}` });
  } else if (kind === 'levels') {
    groups = byLevel(inside(all.sessions));
    for (const item of groups) Object.assign(item, { title: capital(item.name), note: dates(item), tone: `level-${['low', 'medium', 'high', 'xhigh', 'max'].includes(item.name) ? item.name : 'medium'}` });
  } else {
    groups = byExperiment(inside(all.sessions), from, last);
    for (const item of groups) Object.assign(item, { title: item.marker ? item.name.slice(0, 6) : 'No marker', note: dates(item), tone: item.marker ? 'recent' : 'earlier' });
  }
  return { kind, from, split, groups, sessions: inside(all.sessions), short: inside(all.short) };
}

// The answer in a few words, beside the measure it is about.
const higher = (item, pair) => {
  const up = pair.by > 0 ? 'higher' : 'lower';
  if (item.unit === 'percent') return `${Math.abs(pair.by).toFixed(1)} points ${up}`;
  return pair.percent === null ? up : `${Math.round(Math.abs(pair.percent))}% ${up}`;
};
const beside = { same: 'than without a marker on the same days', before: 'than without a marker before it', after: 'than without a marker after it' };
function verdict(item) {
  const { kind, groups } = state, pair = strongest(item, groups);
  if (!groups.some(one => one.sessions.length)) return state.sessions.length ? 'no marker recorded' : 'no sessions with these choices';
  if (kind === 'experiments' && !groups.some(one => one.marker)) return 'no session with a marker';
  if (kind === 'levels' && groups.length < 2) return 'one level only';
  if (!pair?.enough) return 'too few sessions to tell';
  if (kind === 'periods') return `${pair.clear ? higher(item, pair) : 'no clear difference'} ${pair.after.since}`;
  if (!pair.clear) return kind === 'levels' ? 'no clear difference between levels' : 'no clear difference with a marker';
  return kind === 'levels' ? `${higher(item, pair)} at ${pair.after.title} than at ${pair.before.title}` : `${higher(item, pair)} with ${pair.after.title} ${beside[pair.after.where]}`;
}

// Whether the sessions began alike, in the words of the comparison. Not said of the measures that are the start itself.
function started(item) {
  const { kind, groups } = state, pair = strongest(item, groups);
  if (item.start || item.key === 'first' || !pair?.enough) return null;
  const where = { periods: (one, pair) => (one === pair.after ? one.since : 'before'), levels: one => `at ${one.title}`,
    experiments: (one, pair) => (one === pair.after ? `with ${one.title}` : `without a marker ${{ same: 'on the same days', before: 'before it', after: 'after it' }[pair.after.where]}`) }[kind];
  return startsApart(groups, pair).map((found, index) => `${figure(found.to, 'tokens', true)}${index ? '' : ' tokens of context'} ${where(found.after, found)}, ${figure(found.from, 'tokens', true)} ${where(found.before, found)}`).join('; ') || null;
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

// Dots that would cover each other move up or down, never sideways: sideways is the value.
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

let state = null, pinned = null, targets = [];
const radius = 4;

// How different: a row for each group, named where it stands, with one dot for each session.
function drawRows() {
  const item = chosen(), { groups } = state;
  $('verdict').textContent = verdict(item);
  const start = started(item), sign = svg('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true' });
  sign.append(svg('path', { d: 'M8 2.5 14.5 13.5H1.5ZM8 6.5v3.5M8 11.9v.1' }));
  $('caution').hidden = start === null;
  $('caution').replaceChildren(...(start === null ? [] : [sign, el('span', '', `Started differently: ${start}`)]));
  $('unit').textContent = `${{ percent: 'percent', seconds: 'seconds' }[item.unit] ?? item.unit}, one dot per session`;
  const values = groups.flatMap(one => having(item, one.sessions).map(session => session.values[item.key]));
  for (const id of ['when-section', 'table-section', 'scale']) $(id).hidden = !values.length;
  if (!values.length) { $('rows').replaceChildren(el('p', 'empty', state.sessions.length ? 'Not recorded for these sessions.' : 'No sessions with these choices.')); return; }
  const most = top(Math.max(...values)), ticks = ticksOf(most);
  const nodes = groups.map((one, index) => {
    const sessions = having(item, one.sessions), plot = el('div', 'row-plot');
    const node = el('button', `row${sessions.length < few ? ' few' : ''}`, el('span', 'row-name', el('strong', '', one.title), el('span', '', one.note)), plot,
      el('span', 'row-value', say(item, typical(item, sessions))), el('span', `row-sessions${sessions.length === 1 ? ' one' : ''}`, count(sessions.length)));
    node.type = 'button';
    node.style.setProperty('--tone', `var(--${one.tone})`);
    node.setAttribute('aria-pressed', String(pinned === index));
    node.onclick = () => { pinned = pinned === index ? null : index; nodes.forEach((other, at) => other.setAttribute('aria-pressed', String(at === pinned))); emphasise(pinned); };
    node.onpointerenter = () => emphasise(index);
    node.onpointerleave = () => emphasise(pinned);
    node.onfocus = () => emphasise(index);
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
  const width = plot.clientWidth, inset = 8, x = value => inset + (value / most) * (width - 2 * inset);
  for (const one of groups) {
    const points = swarm(one.shown.map(session => ({ x: x(session.values[item.key]), session })), 48, radius);
    const height = Math.max(48, 2 * (Math.max(0, ...points.map(point => Math.abs(point.y))) + radius + 4)), node = svg('svg', { width, height, viewBox: `0 0 ${width} ${height}`, 'aria-hidden': 'true' });
    for (const tick of ticks) node.append(svg('line', { class: 'grid', x1: x(tick), x2: x(tick), y1: 0, y2: height }));
    for (const point of points) {
      const dot = svg('circle', { class: 'dot', cx: point.x, cy: height / 2 + point.y, r: radius });
      node.append(dot);
      targets.push({ dot, session: point.session, group: one, plot: one.plot });
    }
    const middling = typical(item, one.shown);
    if (middling !== null) node.append(svg('line', { class: 'typical', x1: x(middling), x2: x(middling), y1: 4, y2: height - 4 }));
    one.plot.append(node);
  }
  const axis = svg('svg', { width, height: 22, viewBox: `0 0 ${width} 22`, 'aria-hidden': 'true' });
  ticks.forEach((tick, index) => axis.append(svg('text', { x: x(tick), y: 16, 'text-anchor': index === 0 ? 'start' : index === ticks.length - 1 ? 'end' : 'middle' }, tickText(item, tick))));
  plot.append(axis);
  drawWhen(item, most, ticks);
}

// When: the same sessions over their days, under the versions of Claude Code. Thinking levels run at the same time, so
// each has a strip of its own; periods and markers follow each other and share one.
function drawWhen(item, most, ticks) {
  const { groups, from, kind, split } = state, when = $('when');
  when.replaceChildren();
  const width = when.clientWidth, narrow = matchMedia('(width < 48rem)').matches, head = narrow ? 36 : 30, foot = 24, days = last - from + 1, step = width / days;
  const bands = kind === 'levels' ? groups.filter(one => one.shown.length).map(one => [one]) : [groups], tall = kind === 'levels' ? 80 : 152, gap = kind === 'levels' ? (narrow ? 30 : 18) : 0;
  const above = narrow && kind === 'levels' ? 18 : 0, height = head + above + bands.length * tall + (bands.length - 1) * gap + foot;
  const x = day => (day - from + 0.5) * step, node = svg('svg', { width, height, viewBox: `0 0 ${width} ${height}`, 'aria-hidden': 'true' });
  when.append(node);

  // A version is named where there is room, the one the periods split at first, then from the newest back.
  if (!narrow) node.append(svg('text', { x: -10, y: 12, 'text-anchor': 'end' }, 'Claude Code'));
  const taken = [];
  for (const { day, version } of updates.filter(one => one.day >= from).sort((a, b) => Number(b.day === split) - Number(a.day === split) || b.day - a.day)) {
    node.append(svg('line', { class: day === split ? 'split' : 'grid', x1: x(day), x2: x(day), y1: 18, y2: height - foot }));
    const text = svg('text', { ...(day === split ? { class: 'ink' } : {}), x: x(day), y: 12, 'text-anchor': 'middle' }, version);
    node.append(text);
    const half = text.getComputedTextLength() / 2, at = Math.min(width - half, Math.max(half, x(day)));
    text.setAttribute('x', at);
    if (taken.some(([a, b]) => at - half < b + 8 && at + half > a - 8)) text.remove(); else taken.push([at - half, at + half]);
  }

  bands.forEach((band, place) => {
    const ceiling = head + above + place * (tall + gap), y = value => ceiling + (1 - value / most) * tall;
    const marks = kind === 'levels' ? [0, most] : ticks.filter((_, index) => ticks.length < 5 || index % 2 === 0);
    for (const tick of marks) {
      node.append(svg('line', { class: 'grid', x1: 0, x2: width, y1: y(tick), y2: y(tick) }));
      node.append(svg('text', narrow ? { class: 'rimmed', x: kind === 'levels' ? width : 0, y: y(tick) - 4, 'text-anchor': kind === 'levels' ? 'end' : 'start' }
        : kind === 'levels' ? { x: width + 10, y: y(tick) + 4 } : { x: -10, y: y(tick) + 4, 'text-anchor': 'end' }, tickText(item, tick)));
    }
    for (const one of band) {
      one.marks = []; one.points = [];
      const mark = part => { part.style.setProperty('--tone', `var(--${one.tone})`); node.append(part); one.marks.push(part); return part; };
      for (const [day, list] of Map.groupBy(one.shown, session => session.day)) list.forEach((session, index) => {
        const aside = list.length === 1 ? 0 : (index / (list.length - 1) - 0.5) * Math.min(step * 0.7, 7 * (list.length - 1));
        const point = { x: x(day) + aside, y: y(session.values[item.key]) };
        one.points.push(point);
        targets.push({ dot: mark(svg('circle', { class: kind === 'levels' ? 'dot faint' : 'dot', cx: point.x, cy: point.y, r: radius })), session, group: one, plot: when });
      });
    }
    const level = (one, sessions, a, b) => {
      const line = svg('line', { class: 'level', x1: a, x2: b, y1: y(typical(item, sessions)), y2: y(typical(item, sessions)) });
      line.style.setProperty('--tone', `var(--${one.tone})`);
      node.append(line);
      one.marks.push(line);
    };
    if (kind === 'levels') {
      const [one] = band;
      node.append(svg('text', { class: 'ink', x: narrow ? 0 : -10, y: narrow ? ceiling - 6 : ceiling + 12, 'text-anchor': narrow ? 'start' : 'end' }, one.title));
      // The middle session of each week with three or more.
      for (let to = last; to >= from; to -= 7) {
        const week = one.shown.filter(session => session.day > to - 7 && session.day <= to);
        if (week.length >= 3) level(one, week, Math.max(0, x(to - 6) - step / 2 + 2), x(to) + step / 2 - 2);
      }
      return;
    }
    const points = band.flatMap(one => one.points), taken = [], floor = ceiling + tall;
    for (const one of [...band].sort((a, b) => b.shown.length - a.shown.length)) {
      if (!one.shown.length) continue;
      const on = one.shown.map(session => session.day), a = x(Math.min(...on)) - Math.max(step / 2, 5), b = x(Math.max(...on)) + Math.max(step / 2, 5), at = y(typical(item, one.shown));
      level(one, one.shown, a, b);
      if (kind === 'experiments' && !one.marker) continue;
      // The name goes as near the middle of its line as it can without covering a dot or another name, or is left out.
      const text = svg('text', { class: 'ink', 'text-anchor': 'middle' }, one.title);
      node.append(text);
      const half = text.getComputedTextLength() / 2, room = Math.max(0, (b - a) / 2 - half), middling = Math.min(width - half, Math.max(half, (a + b) / 2));
      const spots = Array.from({ length: 9 }, (_, index) => middling + (index / 4 - 1) * room).flatMap(left => {
        const near = points.filter(point => Math.abs(point.x - left) < half + radius + 2).map(point => point.y);
        return [at - 8, at + 17, Math.min(at, ...near) - 9, Math.max(at, ...near) + 18].filter(base => base > ceiling + 4 && base < floor - 2 && Math.abs(base - at) < 48)
          .filter(base => !near.some(dot => dot > base - 11 - radius && dot < base + 3 + radius) && !taken.some(other => Math.abs(other.x - left) < other.half + half + 6 && Math.abs(other.y - base) < 14))
          .map(base => ({ x: left, y: base, half, far: Math.abs(left - middling) / 4 + Math.abs(base - at) }));
      }).sort((p, q) => p.far - q.far);
      if (!spots.length) { text.remove(); continue; }
      text.setAttribute('x', spots[0].x); text.setAttribute('y', spots[0].y);
      taken.push(spots[0]); one.marks.push(text);
    }
  });
  const apart = [1, 2, 7, 14, 28].find(size => size * step >= 64) ?? 28;
  for (let day = last; day >= from; day -= apart) {
    const at = x(day), edge = at > width - 20;
    if (at > 18) node.append(svg('text', { x: edge ? width : at, y: height - 4, 'text-anchor': edge ? 'end' : 'middle' }, dated(day)));
  }
}

function emphasise(index) {
  state.groups.forEach((one, at) => one.marks?.forEach(node => node.classList.toggle('away', index !== null && at !== index)));
}

// Every measure of every group. A measure's name shows it in the charts above.
function drawTable() {
  const { groups, kind } = state, shown = groups.filter(one => one.sessions.length), now = chosen();
  const cell = (tag, className, ...children) => el(tag, className, ...children), row = (className, ...cells) => el('tr', className, ...cells);
  const compared = kind === 'periods' && shown.length === 2;
  const head = row('', cell('th', '', ''), ...shown.map(one => { const node = cell('th', '', one.title, el('span', '', one.note)); node.scope = 'col'; return node; }), compared ? cell('th', '', 'Change') : null);
  const basis = [['Sessions', one => one.sessions.length], ['Requests', one => one.sessions.reduce((total, session) => total + session.requests, 0)], ['Projects', one => new Set(one.sessions.map(session => session.project)).size]]
    .map(([name, value]) => row('basis', Object.assign(cell('th', '', name), { scope: 'row' }), ...shown.map(one => cell('td', name === 'Sessions' && one.sessions.length < few ? 'thin' : '', count(value(one)))), compared ? cell('td', '') : null));
  const bodies = [...Map.groupBy(measures, item => item.group)].map(([name, items]) => {
    const rows = items.filter(item => shown.some(one => having(item, one.sessions).length)).map(item => {
      const pick = el('button', 'pick', item.name);
      pick.type = 'button';
      pick.setAttribute('aria-pressed', String(item === now));
      pick.onclick = () => { $('measure').value = item.key; remember(); redraw(); $('measure').scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); };
      const cells = shown.map(one => {
        const found = one.against ? difference(item, one.against, one) : null;
        if (!found?.clear) return cell('td', '', say(item, typical(item, one.sessions)));
        const arrow = el('span', 'arrow', found.by > 0 ? '↑' : '↓');
        arrow.setAttribute('role', 'img');
        arrow.setAttribute('aria-label', `clearly ${found.by > 0 ? 'higher' : 'lower'} than ${one.against.title}`);
        return cell('td', 'clear', arrow, say(item, typical(item, one.sessions)));
      });
      const pair = compared ? difference(item, shown[0], shown[1]) : null;
      return row(item === now ? 'chosen' : '', Object.assign(cell('th', '', pick), { scope: 'row' }), ...cells, compared ? cell('td', pair?.clear ? 'clear' : 'was', moved(pair, item.unit)) : null);
    });
    return rows.length ? el('tbody', '', row('part', Object.assign(cell('th', '', name, items.every(item => item.start) ? el('span', '', 'characters') : null), { scope: 'rowgroup', colSpan: shown.length + 1 + Number(compared) })), ...rows) : null;
  });
  $('table').replaceChildren(el('table', '', el('thead', '', head), el('tbody', '', ...basis), ...bodies));
}

// Reading a session: the nearest dot within reach, marked in both charts.
let reading = [];
function hold(target, point) {
  for (const dot of reading) dot.classList.remove('held');
  reading = [];
  $('tip').hidden = !target;
  if (!target) return;
  const { session } = target, item = chosen(), line = (name, text) => el('div', '', el('span', '', name), el('span', '', text));
  reading = targets.filter(other => other.session === session).map(other => other.dot);
  for (const dot of reading) dot.classList.add('held');
  const marker = session.experiment === null ? 'not recorded' : session.experiment === 'none' ? 'none' : session.experiment;
  $('tip').replaceChildren(el('strong', '', session.project === null ? 'Project not recorded' : lastPart(session.project)), line(item.name, figure(session.values[item.key], item.unit)), line('Requests', count(session.requests)),
    line('Started', dated(session.day, { weekday: 'short' })), line('Claude Code', session.version ?? 'not recorded'), line('Marker', marker));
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

// What changed in the days shown: Claude Code's own changes beside those of the setup.
const kinds = ['system prompt', 'built-in tool', 'beta flag', 'request setting', 'MCP server', 'MCP tool', 'skill', 'instruction file'];
const ofClaude = entry => entry.side === 'claude' && entry.kind !== 'client version' && !entry.variant, ofSetup = entry => entry.side === 'setup' && !entry.variant;
const sayCount = entries => kinds.flatMap(kind => {
  const n = entries.filter(entry => entry.kind === kind).reduce((total, entry) => total + entry.count, 0);
  return n ? [plural(n, kind === 'system prompt' ? 'prompt section' : kind)] : [];
});
const firstDays = 7;
function drawChanges(all = false) {
  const from = state.split ?? state.from, root = $('changes'), rows = [];
  for (let index = last; index >= from; index -= 1) {
    const entries = data.changes.filter(entry => entry.day === index);
    if (entries.length) rows.push({ index, entries });
  }
  if (!rows.length) { root.replaceChildren(el('p', 'empty', 'No changes recorded in these days.')); return; }
  const chevron = () => { const node = svg('svg', { class: 'chevron', viewBox: '0 0 16 16', 'aria-hidden': 'true' }); node.append(svg('path', { d: 'm4 6 4 4 4-4' })); return node; };
  const sizes = entry => (entry.change === 'changed' && entry.before !== null && entry.after !== null ? `${count(entry.before)} → ${count(entry.after)} characters`
    : entry.change === 'no longer sent' ? 'no longer sent' : entry.count > 1 ? `${count(entry.count)} ${entry.change}` : entry.after !== null && entry.change === 'added' ? `added, ${count(entry.after)} characters` : entry.change);
  const list = entries => {
    const found = Map.groupBy(entries, entry => entry.kind);
    return kinds.filter(kind => found.has(kind)).flatMap(kind => [el('h3', '', kind === 'system prompt' ? 'System prompt' : `${capital(kind)}s`),
      el('ul', '', ...found.get(kind).map(entry => el('li', '', entry.name, ' ', el('span', '', sizes(entry)))))]);
  };
  const days = last - from + 1, on = test => `${count(rows.filter(({ entries }) => entries.some(test)).length)} of ${plural(days, 'day')}`;
  root.replaceChildren(el('div', 'change-head', el('span', '', 'Day'), el('span', '', el('b', '', 'Claude Code'), on(entry => entry.kind === 'client version' || ofClaude(entry))), el('span', '', el('b', '', 'Your setup'), on(ofSetup))),
    ...(all ? rows : rows.slice(0, firstDays)).map(({ index, entries }) => {
      const versions = entries.filter(entry => entry.kind === 'client version').map(entry => entry.name);
      const claude = entries.filter(ofClaude), setup = entries.filter(ofSetup), variants = entries.filter(entry => entry.variant);
      const wordings = versions.length || claude.length || setup.length ? null : el('span', 'change-note', `${sayCount(variants).join(' · ')} in another wording`);
      const summary = el('summary', 'change-day', el('span', 'change-date', dated(index, { weekday: 'short' })),
        el('span', 'change-cell', versions.length ? el('span', 'change-version', versions.join(', ')) : null, versions.length && claude.length ? ' · ' : null, sayCount(claude).join(' · '), wordings),
        el('span', 'change-cell', sayCount(setup).join(' · ')), chevron());
      return el('details', '', summary, el('div', 'change-day change-detail', el('span', ''),
        el('div', 'change-cell', ...list(claude), ...(variants.length ? [el('h3', '', 'Also sent in another wording'), el('ul', '', ...[...new Set(variants.map(entry => entry.name))].map(name => el('li', '', name)))] : [])),
        el('div', 'change-cell', ...list(setup))));
    }),
    ...(rows.length > firstDays && !all ? [Object.assign(el('button', 'text-button', `Show all ${rows.length} days`), { type: 'button', onclick: () => drawChanges(true) })] : []));
}

// The way on from what the page shows: the question it raises, in words to hand to Claude, and the answers kept so far.
function drawQuestion() {
  const { kind, groups, split } = state, item = chosen(), pair = strongest(item, groups);
  const held = `${modelName($('model').value)}${kind !== 'levels' && $('level').value ? ` at ${$('level').value}` : ''}${$('project').value ? `, in ${$('project').value}` : ''}`;
  const what = item.name.replace(/^[A-Z](?=[a-z])/, letter => letter.toLowerCase()), since = split === null ? '' : `, from ${dated(split)}`;
  const found = !pair?.clear ? null : kind === 'experiments' ? `${higher(item, pair)} with experiment ${pair.after.name} ${beside[pair.after.where]}` : verdict(item);
  const sides = { periods: `before and ${groups.at(-1)?.since}`, levels: 'at each thinking level', experiments: 'with and without an experiment marker' }[kind];
  const start = started(item), apart = start ? ` They started differently: ${start}.` : '';
  $('question').textContent = found ? `Use cc-insights. In my sessions with ${held}, ${what} is ${found}${since}.${apart} What else differs between those sessions, and which changes to Claude Code or to my own setup fall on the same days?`
    : `Use cc-insights. Compare my sessions with ${held} ${sides}${since}.${apart} What differs between them, and which changes to Claude Code or to my own setup fall on the same days?`;
}
$('copy').onclick = async () => {
  try { await navigator.clipboard.writeText($('question').textContent); $('copy').textContent = 'Copied'; setTimeout(() => { $('copy').textContent = 'Copy'; }, 1500); }
  catch { getSelection().selectAllChildren($('question')); }
};
$('reports-section').hidden = !data.reports.length;
$('reports').replaceChildren(...data.reports.map(report => el('li', '', Object.assign(el('a', '', report.question), { href: report.page }), el('span', '', new Date(report.built).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })))));

const at = text => (text ? new Date(text).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'never');
const bytes = size => (size >= 1e9 ? `${(size / 1e9).toFixed(1)} GB` : `${Math.round(size / 1e6)} MB`);
$('built').textContent = `Built ${at(data.built)}`;
$('problems').hidden = !data.coverage.problems.length;
$('problems').replaceChildren(...data.coverage.problems.map(problem => el('li', '', problem)));
function drawRests() {
  const { sessions, short, kind } = state, c = data.coverage, unrecorded = sessions.filter(session => session.experiment === null).length;
  const rows = [
    ['Sessions', `${count(sessions.length)} with at least ${least} requests by the main agent; ${count(short.length)} shorter left out`],
    ['Typical', `The middle session of a group, each session by its own ${chosen().mean ? 'mean' : 'middle'} request${kind === 'levels' ? '; under When, of each week with three or more' : ''}`],
    ...(kind === 'levels' ? [] : [['Arrows', kind === 'periods' ? 'The sessions of the two periods lie clearly apart, not only their middle ones' : 'The marked sessions lie clearly apart from those without a marker nearest in time']]),
    ...(started(chosen()) ? [['Started differently', 'The typical first request of one group carried at least a quarter more context than that of the other']] : []),
    ...(kind === 'experiments' ? [['Marker', `An identifier Claude Code writes in its logs. What it switches on is not recorded${unrecorded ? `; ${plural(unrecorded, 'session')} without such a record left out` : ''}`]] : []),
    ['Requests', `${count(c.requests.count)} in ${plural(c.requests.conversations, 'conversation')}, ${at(c.requests.from)} to ${at(c.requests.to)}`],
    ['What was sent', c.whatWasSent.requests ? `${count(c.whatWasSent.requests)} requests with a record, from ${at(c.whatWasSent.from)}` : 'no records yet'],
    ['Logs', `${count(c.logs.read)} read${c.logs.goneBeforeTheArchive ? `, ${count(c.logs.goneBeforeTheArchive)} gone before the archive existed` : ''}`],
    ['Archive', c.archive.on ? `${plural(c.archive.logs, 'log')}, ${bytes(c.archive.bytes)}` : 'off'],
    ['Last read', at(c.lastPass?.at)],
  ];
  $('rests').replaceChildren(...rows.flatMap(([name, text]) => [el('dt', '', name), el('dd', '', text)]));
}

function remember() {
  const held = new URLSearchParams([['by', by()], ...kept.filter(name => $(name).value).map(name => [name, $(name).value])]);
  history.replaceState(null, '', `#${held}`);
}
function redraw() { targets = []; hold(null); drawRows(); emphasise(pinned); drawTable(); drawQuestion(); drawRests(); }
function draw() {
  const kind = by();
  $('split').hidden = kind !== 'periods'; $('range').hidden = kind === 'periods'; $('level').hidden = kind === 'levels';
  state = work(); pinned = null;
  redraw(); drawChanges();
}
$('toolbar').addEventListener('change', () => { remember(); draw(); });
$('measure').addEventListener('change', () => { remember(); redraw(); });
draw();
let wide = $('rows').clientWidth;
new ResizeObserver(() => { if ($('rows').clientWidth !== wide) { wide = $('rows').clientWidth; targets = []; hold(null); drawRows(); emphasise(pinned); } }).observe($('rows'));
