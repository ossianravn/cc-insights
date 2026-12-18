import { few, filtered, gather, measure, measures, mix, shift, typical } from './figures.mjs';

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

// Words and numbers
const count = value => Math.round(value).toLocaleString('en-US');
const plural = (n, word) => `${count(n)} ${n === 1 ? word : `${word}s`}`;
function figure(value, unit, short = false) {
  if (value === null || value === undefined) return '–';
  if (unit === 'percent') return `${value.toFixed(1)}%`;
  if (unit === 'seconds') return `${value.toFixed(1)} s`;
  if (short && value >= 1e6) return `${(value / 1e6).toFixed(1)}M`;
  if (short && value >= 10_000) return `${Math.round(value / 1000)}K`;
  return value >= 100 || Number.isInteger(value) ? count(value) : value.toFixed(value >= 10 ? 1 : 2);
}
const minus = text => text.replace('-', '−');
function moved(by, unit) {
  if (!by) return '–';
  if (unit === 'percent') return minus(`${by.by > 0 ? '+' : ''}${by.by.toFixed(1)} pts`);
  if (by.percent === null) return by.by === 0 ? 'same' : 'new';
  const percent = Math.round(by.percent);
  return percent === 0 ? (by.by === 0 ? 'same' : '<1%') : minus(`${percent > 0 ? '+' : ''}${percent}%`);
}
const dateOf = index => { const date = new Date(`${data.firstDay}T12:00:00Z`); date.setUTCDate(date.getUTCDate() + index); return date; };
const dated = (index, options) => dateOf(index).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', ...options });
const span = (from, to) => (from === to ? dated(from) : dateOf(from).getUTCMonth() === dateOf(to).getUTCMonth() && dateOf(from).getUTCFullYear() === dateOf(to).getUTCFullYear()
  ? `${dateOf(from).getUTCDate()}–${dated(to)}` : `${dated(from)} – ${dated(to)}`);
const modelName = id => {
  if (id === null) return 'Model not recorded';
  const match = /^claude-([a-z]+)-([\d-]+?)(?:-\d{8})?$/.exec(id);
  return match ? `${match[1][0].toUpperCase()}${match[1].slice(1)} ${match[2].replaceAll('-', '.')}` : id;
};
const lastPart = path => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

// The choices
const last = data.days - 1;
const requestsPer = column => { const counts = new Map(); for (const value of data.requests[column]) counts.set(value, (counts.get(value) ?? 0) + 1); return counts; };
const choice = (value, text) => { const option = el('option', '', text); option.value = value; return option; };
const group = (label, options) => { const node = el('optgroup', '', ...options); node.label = label; return node; };

// A history too short for a week against what came before it is halved instead.
const updates = [...data.versions].filter(item => item.day > 0).reverse().slice(0, 8);
const lengths = last >= 7 ? [7, 14, 30].filter(days => days <= last) : [Math.max(1, Math.floor(data.days / 2))];
$('period').append(...lengths.map(days => choice(`days-${days}`, days === 1 ? 'Last day' : `Last ${days} days`)),
  ...(updates.length ? [group('Since an update', updates.map(item => choice(`since-${item.day}-${item.version}`, `Since ${item.version} (${dated(item.day)})`)))] : []));

const perModel = requestsPer('model');
$('model').append(choice('', 'All models'), ...data.models.map((id, index) => ({ id, n: perModel.get(index) ?? 0 })).filter(item => item.id !== null)
  .sort((a, b) => b.n - a.n).map(item => choice(item.id, modelName(item.id))));

// The folders most requests came from. Two with the same name are told apart by the folder above.
const perProject = requestsPer('project');
const folders = data.projects.map((path, index) => ({ path, n: perProject.get(index) ?? 0 })).filter(item => item.path !== null).sort((a, b) => b.n - a.n).slice(0, 40);
const names = new Map();
for (const { path } of folders) names.set(lastPart(path).toLowerCase(), (names.get(lastPart(path).toLowerCase()) ?? 0) + 1);
const folderName = path => (names.get(lastPart(path).toLowerCase()) > 1 ? path.split(/[\\/]/).filter(Boolean).slice(-2).join('/') : lastPart(path));
$('project').append(choice('', 'All projects'), ...folders.map(({ path }) => choice(path, folderName(path))));

function periods() {
  const value = $('period').value;
  const from = value.startsWith('days-') ? last - Number(value.slice(5)) + 1 : Number(value.split('-')[1]);
  return { from, to: last, days: last - from + 1 };
}
// What a period is compared with depends on its length, so these options follow it.
function offerAgainst(keep) {
  const { from, days } = periods(), options = [choice('same', from === 0 ? 'no earlier days' : days === 1 ? 'the day before' : `the ${days} days before`)];
  for (const longer of [14, 30]) if (longer > days && from >= longer) options.push(choice(String(longer), `the ${longer} days before`));
  if (from > days) options.push(choice('all', 'everything before'));
  $('against').replaceChildren(...options);
  if (options.some(option => option.value === keep)) $('against').value = keep;
}

// The choices stay in the address, so that a reload or a bookmark brings them back.
const held = new URLSearchParams(location.hash.slice(1));
const restore = name => { const value = held.get(name); if (value !== null && [...$(name).options].some(option => option.value === value)) $(name).value = value; };
$('period').value = last >= 28 ? 'days-14' : $('period').options[0].value;
restore('period'); restore('model'); restore('project'); offerAgainst(held.get('against') ?? 'same');

// Day by day: what is drawn, in groups that share a way of reading
const strips = [
  { title: 'Each day', items: [{ key: 'requests', name: 'Requests', unit: 'requests', bars: true }] },
  { title: 'Tokens per request, median', items: [['context', 'Context'], ['write', 'Written to cache'], ['output', 'Output'], ['reasoning', 'Reasoning']] },
  { title: 'Tokens per conversation, median', items: [['first', 'Context of the first request', s => s.starts.map(item => item.context)], ['compacted', 'Context when compacted', s => s.compactions.map(item => item.before)]] },
  { title: 'Time and tools', items: [['seconds', 'Response time, median'], ['calls', 'Tool calls per request, mean'], ['failed', 'Failed tool calls']] },
].map(part => ({ ...part, items: part.items.map(item => (Array.isArray(item) ? { key: item[0], name: item[1], points: item[2], unit: measure[item[0]].unit, mean: item[0] === 'calls' } : item)) }));
const read = (item, side) => (item.mean ? side.mean : typical(side));

const lanes = [
  { key: 'versions', name: 'Claude Code versions' },
  { key: 'claude', name: 'Prompt and built-in tools' },
  { key: 'setup', name: 'MCP servers, skills, instructions' },
];
const replaced = entry => !entry.variant;
const inLane = { claude: entry => entry.side === 'claude' && entry.kind !== 'client version' && replaced(entry), setup: entry => entry.side === 'setup' && replaced(entry) };

let state = null;

function work() {
  const recent = periods(), against = $('against').value;
  const length = against === 'same' ? recent.days : against === 'all' ? recent.from : Number(against);
  const earlier = { from: Math.max(0, recent.from - length), to: recent.from - 1 };
  const days = filtered(data, { model: $('model').value || null, project: $('project').value || null });
  const a = gather(data, days, earlier.from, earlier.to), b = gather(data, days, recent.from, recent.to);
  // The axis goes back 90 days, and further when the periods do.
  const start = Math.max(0, Math.min(last - 89, earlier.from));
  const shown = Array.from({ length: last - start + 1 }, (_, index) => gather(data, days, start + index, start + index));
  state = { recent, earlier, a, b, start, shown };
}

function drawSummary() {
  const { earlier, recent, a, b } = state;
  const key = (name, color, range, side) => {
    const node = el('p', 'period-key', el('strong', '', name, range.to < range.from ? null : el('span', '', `  ${span(range.from, range.to)}`)),
      el('span', '', `${plural(side.rows.length, 'request')} in ${plural(new Set(side.rows.map(index => data.requests.conversation[index])).size, 'conversation')}`));
    node.style.setProperty('--key', `var(--${color})`);
    return node;
  };
  const differs = mix(data, a, b).filter(item => !(item.column === 'model' && $('model').value) && !(item.column === 'project' && $('project').value));
  const naming = { model: name => modelName(name), effort: name => (name === null ? 'Effort not recorded' : `Effort ${name}`), project: name => (name === null ? 'Project not recorded' : lastPart(name)) };
  const share = value => `${Math.round(100 * value)}%`;
  $('summary').replaceChildren(key('Earlier', 'earlier', earlier, a), key('Recent', 'recent', recent, b),
    ...(differs.length ? [el('div', 'mix', el('strong', '', 'The work differed too'),
      el('ul', '', ...differs.map(item => el('li', '', `${naming[item.column](item.name)}: ${share(item.before)} → ${share(item.after)} of requests`))))] : []));
}

// A round number at or above the largest value, for the top of a scale.
function top(value) {
  if (!(value > 0)) return 1;
  const size = 10 ** Math.floor(Math.log10(value));
  return [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map(step => step * size).find(step => step >= value * 0.999);
}

// The top of a strip's scale. One day far above the rest would press everything else flat, so the scale then stops
// above the usual days, and what lies beyond it is marked at the edge.
function scaleOf(values, levels) {
  const sorted = [...values].sort((x, y) => x - y), usual = sorted[Math.floor(0.95 * (sorted.length - 1))] ?? 0, most = sorted.at(-1) ?? 0;
  return top(Math.max(most > 1.6 * usual ? 1.1 * usual : most, ...levels.map(level => (level ?? 0) * 1.05)));
}

let plots = [];
function drawDays() {
  const { recent, earlier, a, b, start, shown } = state, root = $('days');
  const n = shown.length;
  root.classList.remove('reading');
  plots = [];
  const strip = (className, label, scale = null) => {
    const plot = el('div', 'strip-plot'), node = el('div', `strip ${className}`, label, plot, scale ?? el('div'));
    return { node, plot };
  };
  const nodes = [];
  const axis = strip('axis', el('div', 'strip-label'));
  nodes.push(axis.node);
  for (const lane of lanes) {
    const label = el('div', 'strip-label', el('div', 'strip-name', lane.name));
    lane.strip = strip('lane', label);
    nodes.push(lane.strip.node);
  }
  for (const part of strips) {
    nodes.push(el('div', 'group-title', part.title));
    for (const item of part.items) {
      const value = item.bars ? s => ({ n: s.rows.length, mean: s.days ? s.rows.length / s.days : null, median: null }) : s => measure[item.key].value(s);
      const figures = el('div', 'strip-figure');
      const label = el('div', 'strip-label', el('div', 'strip-name', item.name), figures);
      const daily = shown.map(value), before = value(a), after = value(b);
      const levels = [read(item, before), read(item, after)];
      const points = item.points ? shown.map(item.points) : null;
      const height = scaleOf(points ? points.flat().filter(value => value !== null) : daily.filter(side => item.bars || side.n >= few).map(side => read(item, side)).filter(value => value !== null), levels);
      const bare = daily.every(side => read(item, side) === null);
      const scale = el('div', 'strip-scale', ...(bare ? [] : [el('span', '', figure(height, item.unit, true).replace('.0%', '%').replace('.0 s', ' s')), el('span', '', '0')]));
      item.strip = strip('', label, scale);
      const by = levels[0] === null || levels[1] === null ? null : { by: levels[1] - levels[0], percent: levels[0] === 0 ? null : 100 * (levels[1] - levels[0]) / levels[0] };
      const rest = () => figures.replaceChildren(el('b', '', figure(levels[1], item.unit, true)), el('span', '', levels[0] === null ? '' : `was ${figure(levels[0], item.unit, true)}`), el('span', '', by && by.by !== 0 ? moved(by, item.unit) : ''));
      rest();
      Object.assign(item, { daily, levels, height, figures, rest, dots: points });
      nodes.push(item.strip.node);
    }
  }
  root.replaceChildren(...nodes);

  const width = axis.plot.clientWidth, step = width / n, x = index => (index - start + 0.5) * step, edge = index => (index - start) * step;
  state.x = x; state.step = step; state.plotLeft = () => axis.plot.getBoundingClientRect().left;
  const canvas = (plot, height) => {
    const node = svg('svg', { width, height, viewBox: `0 0 ${width} ${height}`, 'aria-hidden': 'true' });
    node.append(svg('rect', { class: 'band-earlier', x: edge(earlier.from), y: 0, width: (earlier.to - earlier.from + 1) * step, height }),
      svg('rect', { class: 'band-recent', x: edge(recent.from), y: 0, width: (recent.to - recent.from + 1) * step, height }));
    plot.append(node);
    return node;
  };
  // The newest version of a day stands for it. Only updates inside the two periods run through the charts.
  const versions = [...new Map(data.versions.filter(item => item.day >= start).map(item => [item.day, item])).values()], updates = versions.filter(item => item.day >= earlier.from);
  const cursorOf = (node, height) => { const line = svg('line', { class: 'cursor', y1: 0, y2: height }); node.append(line); return line; };

  // The axis: the two periods named over their days, then dates as far apart as their words need.
  const head = svg('svg', { width, height: 44, viewBox: `0 0 ${width} 44`, 'aria-hidden': 'true' });
  for (const [range, name] of [[earlier, 'Earlier'], [recent, 'Recent']]) {
    if (range.to < range.from) continue;
    const from = edge(range.from), wide = (range.to - range.from + 1) * step;
    head.append(svg('rect', { class: `key-${name.toLowerCase()}`, x: from, y: 41, width: Math.max(2, wide - 2), height: 3, rx: 1 }));
    if (wide > 52) head.append(svg('text', { class: 'ink', x: from, y: 12 }, name));
  }
  const apart = Math.max(1, Math.ceil(64 / step)), every = [1, 2, 7, 14, 28].find(days => days >= apart) ?? apart;
  for (let index = last; index >= start; index -= every) {
    const at = x(index), anchor = at > width - 24 ? 'end' : at < 24 ? 'start' : 'middle';
    head.append(svg('text', { x: anchor === 'end' ? width : anchor === 'start' ? 0 : at, y: 32, 'text-anchor': anchor }, dated(index)));
  }
  axis.plot.append(head);

  for (const lane of lanes) {
    const height = lane.key === 'versions' ? 40 : 28, node = canvas(lane.strip.plot, height);
    if (lane.key === 'versions') {
      for (const item of updates) node.append(svg('line', { class: 'update-line', x1: x(item.day), x2: x(item.day), y1: 26, y2: height }));
      for (const item of versions) node.append(svg('circle', { class: 'mark', cx: x(item.day), cy: 26, r: 3.5 }));
      // A version's name stands beside its dot where there is room, and above it where there is not: first the update
      // the recent period begins with, then from the newest back. Outside the two periods only the first place is used.
      const beside = versions.map(item => [x(item.day) - 7, x(item.day) + 7]), above = [];
      for (const item of [...versions].reverse().sort((p, q) => Number(q.day === recent.from) - Number(p.day === recent.from))) {
        const at = x(item.day), name = svg('text', { class: 'ink', x: at + 8, y: 30 }, item.version);
        node.append(name);
        const wide = name.getComputedTextLength(), free = (taken, from) => from >= 0 && from + wide <= width + 44 && taken.every(([a, b]) => from + wide + 4 <= a || from >= b);
        if (free(beside, at + 8)) beside.push([at + 8, at + 12 + wide]);
        else if (item.day >= earlier.from && free(above, at - wide / 2)) { name.setAttribute('x', at - wide / 2); name.setAttribute('y', 14); above.push([at - wide / 2, at + wide / 2 + 4]); }
        else name.remove();
      }
    } else {
      for (const item of updates) node.append(svg('line', { class: 'update-line', x1: x(item.day), x2: x(item.day), y1: 0, y2: height }));
      const perDay = new Map();
      for (const entry of data.changes) if (entry.day >= start && inLane[lane.key](entry)) perDay.set(entry.day, (perDay.get(entry.day) ?? 0) + 1);
      const most = Math.max(...perDay.values()), wide = Math.max(1, Math.min(24, step - 2));
      for (const [index, changes] of perDay) { const tall = Math.max(2, 22 * Math.sqrt(changes / most)); node.append(svg('rect', { class: 'bar', x: x(index) - wide / 2, y: height - 2 - tall, width: wide, height: tall, rx: Math.min(2, wide / 2) })); }
    }
    plots.push({ cursor: cursorOf(node, height) });
  }

  for (const part of strips) for (const item of part.items) {
    const height = 64, y = value => height - 2 - Math.min(1, value / item.height) * (height - 8), node = canvas(item.strip.plot, height);
    // Beyond the scale: an arrowhead at the edge, above the day it belongs to.
    const beyond = at => svg('path', { class: 'beyond', d: `M${at - 3.5} 6.5 L${at} 2 L${at + 3.5} 6.5 Z` });
    for (const version of updates) node.append(svg('line', { class: 'update-line', x1: x(version.day), x2: x(version.day), y1: 0, y2: height }));
    const values = item.daily.map((side, index) => ({ index: start + index, value: read(item, side), n: side.n }));
    if (item.bars) {
      const wide = Math.max(1, Math.min(24, step - 2));
      for (const { index, value } of values) if (value) node.append(svg('rect', { class: 'bar', x: x(index) - wide / 2, y: y(value), width: wide, height: height - 2 - y(value), rx: Math.min(2, wide / 2) }));
    } else if (item.dots) {
      // One dot per conversation or compaction, side by side within its day.
      item.dots.forEach((found, offset) => {
        const index = start + offset, known = found.filter(value => value !== null);
        const kind = index >= recent.from ? 'dot-recent' : index >= earlier.from ? 'dot-earlier' : 'dot';
        known.forEach((value, at) => {
          const across = x(index) + (known.length === 1 ? 0 : (at / (known.length - 1) - 0.5) * step * 0.6);
          node.append(value > item.height ? beyond(across) : svg('circle', { class: kind, cx: across, cy: y(value), r: 2.25 }));
        });
      });
    } else {
      // A day without enough to measure breaks the line; it is not a zero.
      const solid = day => day !== undefined && day.value !== null && day.n >= few;
      let path = '', open = false;
      for (const day of values) { if (!solid(day)) { open = false; continue; } path += `${open ? 'L' : 'M'}${x(day.index).toFixed(1)} ${y(day.value).toFixed(1)}`; open = true; }
      node.append(svg('path', { class: 'daily', d: path }));
      values.forEach((day, at) => {
        if (day.value === null) return;
        if (day.value > item.height) node.append(beyond(x(day.index)));
        else if (!solid(day) || (!solid(values[at - 1]) && !solid(values[at + 1]))) node.append(svg('circle', { class: solid(day) ? 'dot' : 'thin', cx: x(day.index), cy: y(day.value), r: 2.25 }));
      });
    }
    for (const [level, range, name] of [[item.levels[0], earlier, 'earlier'], [item.levels[1], recent, 'recent']]) {
      if (level !== null) node.append(svg('line', { class: `level-${name}`, x1: edge(range.from) + 1, x2: edge(range.to + 1) - 1, y1: y(level), y2: y(level) }));
    }
    const cursor = cursorOf(node, height), dot = svg('circle', { class: 'cursor-dot', r: 4.5 });
    node.append(dot);
    plots.push({ cursor, dot, item, y });
  }
}

// Reading a day: one line through every strip, the day's own figures in place of the periods', and its changes.
const kinds = ['system prompt', 'built-in tool', 'beta flag', 'request setting', 'MCP server', 'MCP tool', 'skill', 'instruction file'];
const sayCount = entries => kinds.flatMap(kind => {
  const n = entries.filter(entry => entry.kind === kind).reduce((total, entry) => total + entry.count, 0);
  return n ? [plural(n, kind === 'system prompt' ? 'prompt section' : kind)] : [];
});
let reading = null;
function readDay(index, point) {
  if (index === reading && !point) return;
  reading = index;
  const root = $('days'), tip = $('tip');
  root.classList.toggle('reading', index !== null);
  tip.hidden = index === null;
  if (index === null) { for (const { item } of plots) item?.rest(); return; }
  const at = state.x(index);
  for (const { cursor, dot, item, y } of plots) {
    cursor.setAttribute('x1', at); cursor.setAttribute('x2', at);
    if (!item) continue;
    const side = item.daily[index - state.start], value = read(item, side);
    if (value === null || item.bars) dot.removeAttribute('cy'); else { dot.setAttribute('cx', at); dot.setAttribute('cy', y(value)); }
    const of = item.bars ? '' : plural(side.n, (measure[item.key].of).replace(/s$/, ''));
    item.figures.replaceChildren(el('b', '', figure(item.bars ? side.n : value, item.unit, true)), el('span', '', value === null ? `on ${dated(index)}` : of));
  }
  const entries = data.changes.filter(entry => entry.day === index);
  const version = entries.filter(entry => entry.kind === 'client version').map(entry => entry.name);
  const line = (name, text) => el('div', '', el('span', '', name), el('span', '', text));
  const claude = sayCount(entries.filter(inLane.claude)), setup = sayCount(entries.filter(inLane.setup));
  tip.replaceChildren(el('strong', '', dated(index, { weekday: 'short' })),
    ...(version.length ? [line('New version', version.join(', '))] : []),
    ...[...claude, ...setup].map(text => line(text.replace(/^[\d,]+ /, '').replace(/^./, letter => letter.toUpperCase()), text.match(/^[\d,]+/)[0])),
    ...(version.length + claude.length + setup.length ? [] : [el('span', 'quiet', 'No changes recorded')]));
  const left = state.plotLeft() + at, box = tip.getBoundingClientRect();
  const beside = left + 16 + box.width > innerWidth - 8 ? left - 16 - box.width : left + 16;
  tip.style.left = `${Math.max(8, beside)}px`;
  tip.style.top = `${Math.max(8, Math.min(innerHeight - box.height - 8, (point ?? root.getBoundingClientRect().top + 60) + 12))}px`;
  if (!point) $('spoken').textContent = `${dated(index, { weekday: 'long' })}. ${version.length ? `New version ${version.join(', ')}. ` : ''}${plots.filter(plot => plot.item).map(({ item }) => `${item.name} ${figure(read(item, item.daily[index - state.start]), item.unit, true)}`).join(', ')}.`;
}
const dayAt = event => {
  const index = state.start + Math.floor((event.clientX - state.plotLeft()) / state.step);
  return index < state.start || index > last ? null : index;
};
$('days').addEventListener('pointermove', event => readDay(dayAt(event), event.clientY));
$('days').addEventListener('pointerdown', event => readDay(dayAt(event), event.clientY));
// A finger leaves when it lifts, which is when the day is read: what was tapped stays until a tap elsewhere or a scroll.
let touched = false;
$('days').addEventListener('pointerleave', event => { touched = event.pointerType === 'touch'; if (!touched) readDay(null); });
document.addEventListener('pointerdown', event => { if (!$('days').contains(event.target)) readDay(null); });
addEventListener('scroll', () => { if (touched) readDay(null); }, { passive: true });
$('days').addEventListener('blur', () => readDay(null));
$('days').addEventListener('keydown', event => {
  const to = { ArrowLeft: (reading ?? last + 1) - 1, ArrowRight: (reading ?? last - 1) + 1, Home: state.start, End: last }[event.key];
  if (event.key === 'Escape') readDay(null);
  if (to === undefined) return;
  event.preventDefault();
  readDay(Math.max(state.start, Math.min(last, to)));
});

// The same changes as a list to read: what Claude Code changed beside what the setup changed.
const firstDays = 7;
function drawChanges(all = false) {
  const { recent } = state, root = $('changes'), rows = [];
  for (let index = recent.to; index >= recent.from; index -= 1) {
    const entries = data.changes.filter(entry => entry.day === index);
    if (entries.length) rows.push({ index, entries });
  }
  if (!rows.length) { root.replaceChildren(el('p', 'empty', 'No changes recorded in this period.')); return; }
  const chevron = () => { const node = svg('svg', { class: 'chevron', viewBox: '0 0 16 16', 'aria-hidden': 'true' }); node.append(svg('path', { d: 'm4 6 4 4 4-4' })); return node; };
  const sizes = entry => (entry.change === 'changed' && entry.before !== null && entry.after !== null ? `${count(entry.before)} → ${count(entry.after)} characters`
    : entry.change === 'no longer sent' ? 'no longer sent' : entry.count > 1 ? `${count(entry.count)} ${entry.change}` : entry.after !== null && entry.change === 'added' ? `added, ${count(entry.after)} characters` : entry.change);
  const list = entries => {
    const found = Map.groupBy(entries, entry => entry.kind);
    return kinds.filter(kind => found.has(kind)).flatMap(kind => [el('h3', '', kind === 'system prompt' ? 'System prompt' : `${kind.replace(/^./, letter => letter.toUpperCase())}s`),
      el('ul', '', ...found.get(kind).map(entry => el('li', '', entry.name, ' ', el('span', '', sizes(entry)))))]);
  };
  const shown = all ? rows : rows.slice(0, firstDays);
  root.replaceChildren(el('div', 'change-head', el('span', '', 'Day'), el('span', '', 'Claude Code'), el('span', '', 'Your setup')),
    ...shown.map(({ index, entries }) => {
      const versions = entries.filter(entry => entry.kind === 'client version').map(entry => entry.name);
      const claude = entries.filter(inLane.claude), setup = entries.filter(inLane.setup), variants = entries.filter(entry => entry.variant);
      const summary = el('summary', 'change-day', el('span', 'change-date', dated(index, { weekday: 'short' })),
        el('span', 'change-cell', versions.length ? el('span', 'change-version', versions.join(', ')) : null, versions.length && claude.length ? ' · ' : null, sayCount(claude).join(' · ')),
        el('span', 'change-cell', sayCount(setup).join(' · ')), chevron());
      const node = el('details', '', summary, el('div', 'change-day change-detail', el('span', ''),
        el('div', 'change-cell', ...list(claude), ...(variants.length ? [el('h3', '', 'Also sent in another wording'), el('ul', '', ...[...new Set(variants.map(entry => entry.name))].map(name => el('li', '', name)))] : [])),
        el('div', 'change-cell', ...list(setup))));
      return node;
    }),
    ...(rows.length > firstDays && !all ? [Object.assign(el('button', 'text-button', `Show all ${rows.length} days`), { type: 'button', onclick: () => drawChanges(true) })] : []));
}

const firstShifts = 8;
function drawShifts(all = false) {
  const found = measures.map(item => shift(item, state.a, state.b)).filter(item => item.distance >= 0).sort((x, y) => y.distance - x.distance);
  const root = $('shifts');
  if (!found.length) { root.replaceChildren(el('p', 'empty', 'Nothing to compare: one of the periods holds no requests.')); return; }
  const cell = (tag, className, text) => el(tag, className, text);
  const over = el('tr', 'over', cell('th', '', ''), Object.assign(cell('th', '', 'Median, or rate'), { colSpan: 3 }), Object.assign(cell('th', 'mean', 'Mean'), { colSpan: 3 }), Object.assign(cell('th', 'basis', 'Based on'), { colSpan: 2 }));
  const head = el('tr', '', cell('th', '', 'Measure'), cell('th', 'first-of-group', 'Earlier'), cell('th', '', 'Recent'), cell('th', '', 'Change'),
    cell('th', 'first-of-group mean', 'Earlier'), cell('th', 'mean', 'Recent'), cell('th', 'mean', 'Change'), cell('th', 'first-of-group basis', 'Earlier'), cell('th', 'basis', 'Recent'));
  const rows = (all ? found : found.slice(0, firstShifts)).map(({ item, earlier, recent, mean, median }) => {
    const rate = earlier.median === null || recent.median === null, unit = item.unit;
    const on = side => cell('td', 'basis', `${count(side.n)}`);
    const least = Math.min(earlier.n, recent.n), thin = least < few ? el('span', 'thin-note', `rests on ${least === 1 ? plural(1, item.of.replace(/s$/, '')) : `${count(least)} ${item.of}`}`) : null;
    const before = on(earlier), after = on(recent);
    before.classList.add('first-of-group', 'was'); after.append(` ${item.of}`);
    return el('tr', '', el('td', '', item.name, thin),
      cell('td', 'first-of-group was', rate ? figure(earlier.mean, unit) : figure(earlier.median, unit)), cell('td', 'now', rate ? figure(recent.mean, unit) : figure(recent.median, unit)), cell('td', '', moved(rate ? mean : median, unit)),
      cell('td', 'first-of-group mean was', rate ? '' : figure(earlier.mean, unit)), cell('td', 'mean', rate ? '' : figure(recent.mean, unit)), cell('td', 'mean', rate ? '' : moved(mean, unit)), before, after);
  });
  root.replaceChildren(el('div', 'scroll', el('table', '', el('thead', '', over, head), el('tbody', '', ...rows))),
    ...(found.length > firstShifts && !all ? [Object.assign(el('button', 'text-button', `Show all ${found.length} measures`), { type: 'button', onclick: () => drawShifts(true) })] : []));
}

function drawStart() {
  const root = $('start'), whole = shift(measure.first, state.a, state.b);
  const parts = measures.filter(item => item.start).map(item => shift(item, state.a, state.b)).filter(item => item.earlier.n && item.recent.n)
    .sort((x, y) => Math.max(y.earlier.median, y.recent.median) - Math.max(x.earlier.median, x.recent.median));
  if (!parts.length) { root.replaceChildren(el('p', 'empty', 'No conversation in both periods has a record of what it started with.')); return; }
  const most = Math.max(...parts.flatMap(item => [item.earlier.median, item.recent.median]));
  const bar = value => { const node = el('i', ''); node.style.width = `${100 * value / most}%`; return node; };
  root.replaceChildren(el('p', 'part-total', 'Context of the first request', el('b', '', `${figure(whole.recent.median, 'tokens')} tokens`), `was ${figure(whole.earlier.median, 'tokens')}`),
    el('div', 'part part-head', el('div', '', 'Characters, median'), el('div', 'part-bars'), el('div', 'part-figure', el('span', '', 'Earlier'), el('span', '', 'Recent'), el('span', '', 'Change'))),
    ...parts.map(({ item, earlier, recent, median }) => el('div', 'part', el('div', 'part-name', item.name), el('div', 'part-bars', bar(earlier.median), bar(recent.median)),
      el('div', 'part-figure', el('span', 'was', figure(earlier.median, 'characters')), el('b', '', figure(recent.median, 'characters')), el('span', '', moved(median, 'characters'))))));
}

function drawCoverage() {
  const c = data.coverage, at = text => (text ? new Date(text).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'never');
  const size = bytes => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`);
  const rows = [
    ['Requests', `${count(c.requests.count)} in ${plural(c.requests.conversations, 'conversation')}, ${at(c.requests.from)} to ${at(c.requests.to)}`],
    ['What was sent', c.whatWasSent.requests ? `${count(c.whatWasSent.requests)} requests with a record, from ${at(c.whatWasSent.from)}` : 'no records yet'],
    ['Logs', `${count(c.logs.read)} read${c.logs.goneBeforeTheArchive ? `, ${count(c.logs.goneBeforeTheArchive)} gone before the archive existed` : ''}`],
    ['Archive', c.archive.on ? `${plural(c.archive.logs, 'log')}, ${size(c.archive.bytes)}` : 'off'],
    ['Last read', at(c.lastPass?.at)],
  ];
  $('coverage').replaceChildren(...rows.flatMap(([name, text]) => [el('dt', '', name), el('dd', '', text)]));
  $('built').textContent = `Built ${at(data.built)}`;
  $('problems').hidden = !c.problems.length;
  $('problems').replaceChildren(...c.problems.map(problem => el('li', '', problem)));
}

function draw() { work(); drawSummary(); drawDays(); drawChanges(); drawShifts(); drawStart(); }
$('toolbar').addEventListener('change', event => {
  if (event.target.id === 'period') offerAgainst($('against').value);
  const chosen = new URLSearchParams(['period', 'against', 'model', 'project'].filter(name => $(name).value).map(name => [name, $(name).value]));
  history.replaceState(null, '', `#${chosen}`);
  draw();
});
drawCoverage();
draw();
let wide = $('days').clientWidth;
new ResizeObserver(() => { if ($('days').clientWidth !== wide) { wide = $('days').clientWidth; drawDays(); } }).observe($('days'));
