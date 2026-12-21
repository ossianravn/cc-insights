import { count, dayName, daysName, figure, minus, modelName, moved, plural } from '../page/words.mjs';
import { asset } from './page.mts';
import { thin, type Changed, type Chart, type Compared, type Finding, type Report, type Span } from './report.mts';
import { someProject } from './share.mts';

// Draws a report as one HTML file without scripts, and as Markdown for a bug report. Both say the same. Every text
// in a report came from an agent or a log: it is escaped here, whatever it holds.

const noon = (day: string) => new Date(`${day}T12:00:00Z`);
const span = (of: Span): string => daysName(noon(of.from), noon(of.to));
const dayText = (day: string, options?: object): string => dayName(noon(day), options);
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
const singular = (of: string) => of.replace(/^tool calls.*/, 'tool calls').replace(/^automatic /, '').replace(/^finished /, '').replace(/s$/, '');
const things = (n: number, of: string): string => plural(n, singular(of));
const basisText = { recorded: 'Recorded in the logs', inferred: 'Inferred from the figures' };
const builtOn = (report: Report) => new Date(report.built).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
const versionsText = ({ versions }: Report['covers']) => (!versions.length ? 'not recorded' : versions.length === 1 ? versions[0]! : `${versions[0]} to ${versions.at(-1)}`);

const folderName = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
function heldStill({ filters }: Compared): string | null {
  const held = [filters.model === undefined ? null : modelName(filters.model), filters.effort === undefined ? null : `effort ${filters.effort}`,
    filters.project === undefined ? null : filters.project === someProject ? 'one project' : `project ${folderName(filters.project)}`,
    filters.scope === undefined ? null : filters.scope === 'main' ? 'main agent' : 'subagents',
    filters.experiment === undefined ? null : filters.experiment === 'none' ? 'no experiment' : `experiment ${filters.experiment}`].filter(item => item !== null).join(', ');
  return held ? `${held.replace(/^./, letter => letter.toUpperCase())} only` : null;
}
// Where the kind of work differed too, which a reader needs beside the figures.
function differsText({ differs }: Compared): string | null {
  if (!differs.length) return null;
  const share = (value: number) => `${Math.round(100 * value)}%`;
  const of = (item: Compared['differs'][number]) => {
    if (item.value === null) return `one ${item.dimension}`;
    return item.dimension === 'model' ? modelName(item.value) : item.dimension === 'project' ? `project ${folderName(item.value)}`
      : item.dimension === 'main agent or subagent' ? (item.value === 'main' ? 'the main agent' : 'subagents') : `${item.dimension} ${item.value}`;
  };
  return `The work differed too. Share of the requests: ${differs.map(item => `${of(item)} ${share(item.earlier)} → ${share(item.recent)}`).join(', ')}.`;
}
// The unit, where the measure's name does not already say it.
const unitText = (row: Compared['rows'][number]) => (row.unit === 'percent' || row.unit === 'seconds' || row.measure.toLowerCase().includes(row.unit) ? null : row.unit);
// A comparison used by several findings says only once how the work differed.
const firstWith = (report: Report, finding: Finding) => report.findings.find(item => item.command === finding.command) === finding;

// What a change was, and the sizes it can be told by. Without a name it is a number of things of its kind.
function changeText(row: Changed): { name: string; what: string } {
  const kind = row.kind === 'system prompt' ? 'system prompt section' : row.kind;
  const what = row.change === 'changed' && row.before !== null && row.after !== null ? `${count(row.before)} → ${count(row.after)} characters`
    : row.after !== null && row.count === 1 ? `${row.change}, ${count(row.after)} characters` : row.change;
  return { name: row.name ?? plural(row.count, kind), what: row.name !== null && row.count > 1 ? `${count(row.count)} ${row.change}` : what };
}
const kindText = (row: Changed) => (row.name === null ? null : row.kind === 'client version' ? 'Claude Code' : row.kind === 'system prompt' ? 'system prompt' : row.kind);

// HTML
const escape = (text: string) => text.replace(/[&<>"]/g, sign => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[sign]!));
const inline = (text: string) => escape(text).replace(/`([^`]+)`/g, '<code>$1</code>');
const paragraphs = (text: string, className: string) => text.split(/\n\s*\n/).map(part => `<p class="${className}">${inline(part.trim())}</p>`).join('');
const percent = (value: number) => `${Math.round(value * 100) / 100}%`;

// A round height for the scale, at or just above the largest value.
function ceiling(value: number) {
  if (value <= 0) return 1;
  const size = 10 ** Math.floor(Math.log10(value));
  return size * [1, 1.5, 2, 3, 4, 5, 6, 8, 10].find(step => step * size >= value * 0.999)!;
}

// The drawing is stretched to the width it gets, with lines and dots that keep their size; what is written stands
// beside it as text, so that it stays readable on a phone.
function chartHtml(chart: Chart): string {
  const days = daysBetween(chart.from, chart.to) + 1, top = ceiling(Math.max(...chart.points.map(point => point.value)));
  const x = (day: string, part = 0) => 100 * (daysBetween(chart.from, day) + part) / days, y = (value: number) => 100 - 100 * value / top;
  const inside = (day: string, of: Span) => day >= of.from && day <= of.to;
  const side = (day: string) => (inside(day, chart.earlier) ? 'earlier' : inside(day, chart.recent) ? 'recent' : 'between');
  const n = (value: number) => Math.round(value * 100) / 100;
  const band = (of: Span, name: string) => `<rect class="band-${name}" x="${n(x(of.from))}" y="0" width="${n(x(of.to, 1) - x(of.from))}" height="100"/>`;
  const level = (of: Chart['earlier'], name: string) => (of.level === null ? '' : `<path class="level level-${name}" d="M${n(x(of.from))} ${n(y(of.level))}H${n(x(of.to, 1))}"/>`);
  // The line of a daily value breaks where a day holds nothing.
  const line = chart.each ? '' : `<path class="daily" d="${chart.points.map((point, index) =>
    `${index > 0 && daysBetween(chart.points[index - 1]!.day, point.day) === 1 ? 'L' : 'M'}${n(x(point.day, 0.5))} ${n(y(point.value))}`).join('')}"/>`;
  const dots = chart.points.map(point => `<path class="dot dot-${side(point.day)}" d="M${n(x(point.day, point.part))} ${n(y(point.value))}h0"><title>${dayText(point.day)}: ${
    figure(point.value, chart.unit)}${chart.unit === 'percent' || chart.unit === 'seconds' ? '' : ` ${chart.unit}`}${chart.each ? '' : `, ${things(point.n, chart.of)}`}</title></path>`).join('');

  // The update that the recent period follows is always named; the others where there is room.
  const main = chart.versions.filter(item => item.day <= chart.recent.from).at(-1) ?? chart.versions[0];
  const named: { version: string; day: string }[] = main ? [main] : [];
  for (const item of [...chart.versions].reverse()) if (named.every(other => Math.abs(x(other.day) - x(item.day)) >= 10)) named.push(item);
  const place = (at: number) => `style="left:${percent(at)}"${at < 5 ? ' class="at-start"' : at > 95 ? ' class="at-end"' : ''}`;
  const labels = named.map(item => `<span ${place(x(item.day))}><b${item === main ? '' : ' class="other"'}>${escape(item.version)}</b></span>`).join('');
  const marks = chart.versions.map(item => `<path class="update" d="M${n(x(item.day))} 0V100"><title>${escape(item.version)}, first seen ${dayText(item.day)}</title></path>`).join('');
  const split = x(chart.recent.from), axis = [`<span class="at-start" style="left:0">${dayText(chart.from)}</span>`,
    split > 14 && split < 86 ? `<span style="left:${percent(split)}">${dayText(chart.recent.from)}</span>` : '', `<span class="at-end" style="left:100%">${dayText(chart.to)}</span>`].join('');
  const said = [['earlier', chart.earlier], ['recent', chart.recent]].map(([name, of]) => `${name} ${span(of as Span)}: ${figure((of as Chart['earlier']).level, chart.unit)}`).join('; ');
  const scale = (value: number) => figure(value, chart.unit, true).replace('.0%', '%').replace('.0 s', ' s');
  // The unit is written where the name of the measure does not hold it.
  const unit = chart.measure.toLowerCase().includes(chart.unit) ? '' : chart.unit, key = chart.each ? `one dot per ${singular(chart.of)}` : 'one dot per day';
  return `<figure class="chart"><figcaption>${escape(chart.measure)} <span>${unit ? `${unit}, ${key}` : key}</span></figcaption>
<div class="updates" aria-hidden="true">${labels}</div>
<div class="plot"><svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label="${escape(chart.measure)}. ${escape(said)}">${band(chart.earlier, 'earlier')}${band(chart.recent, 'recent')}<path class="grid" d="M0 0H100M0 50H100M0 100H100"/>${marks}${line}${dots}${level(chart.earlier, 'earlier')}${level(chart.recent, 'recent')}</svg>
<div class="scale" aria-hidden="true"><span>${scale(top)}</span><span>${scale(top / 2)}</span><span>0</span></div></div>
<div class="axis" aria-hidden="true">${axis}</div></figure>`;
}

function comparedHtml(compare: Compared, chart: Chart | undefined, first: boolean): string {
  const key = (name: string, color: string, of: Compared['earlier']) => `<p class="period-key" style="--key:var(--${color})"><strong>${name} <span>${span(of)}</span></strong><span>${plural(of.requests, 'request')} in ${plural(of.conversations, 'conversation')}</span></p>`;
  const held = heldStill(compare), differs = first ? differsText(compare) : null;
  const rows = compare.rows.map(row => {
    const before = row.rate ? row.earlier.mean : row.earlier.median, after = row.rate ? row.recent.mean : row.recent.median, most = Math.max(before ?? 0, after ?? 0);
    const bar = (value: number | null) => `<i style="width:${percent(most ? 100 * (value ?? 0) / most : 0)}"></i>`;
    const based = `${count(row.earlier.n)} and ${things(row.recent.n, row.of)}`;
    return `<div class="measure"><p class="measure-name">${escape(row.measure)}${unitText(row) ? ` <span>${unitText(row)}</span>` : ''}</p><div class="bars" aria-hidden="true">${bar(before)}${bar(after)}</div>
<p class="measure-figure"><span class="was">${figure(before, row.unit)}</span><b>${figure(after, row.unit)}</b><span>${moved(row.rate ? row.mean : row.median, row.unit)}</span></p>
<p class="measure-basis">${row.rate ? '' : `Median; the mean went ${figure(row.earlier.mean, row.unit)} → ${figure(row.recent.mean, row.unit)}. `}<span${thin(row) ? ' class="thin"' : ''}>Based on ${based}.</span></p></div>`;
  }).join('');
  return `<div class="periods">${key('Earlier', 'earlier', compare.earlier)}${key('Recent', 'recent', compare.recent)}${held ? `<p class="held">${escape(held)}</p>` : ''}</div>
${chart ? chartHtml(chart) : ''}
<div class="measures"><div class="measure measure-head" aria-hidden="true"><p></p><div></div><p class="measure-figure"><span>Earlier</span><span>Recent</span><span>Change</span></p></div>${rows}</div>${differs ? `<p class="note">${escape(differs)}</p>` : ''}`;
}

function changesHtml({ rows, more }: NonNullable<Finding['changes']>): string {
  const items = rows.map((row, index) => {
    const { name, what } = changeText(row), kind = kindText(row);
    return `<tr><td class="day">${rows[index - 1]?.day === row.day ? `<span class="sr-only">${dayText(row.day)}</span>` : dayText(row.day)}</td><td><span class="name">${escape(name)}</span>${kind ? ` <span class="quiet">${escape(kind)}</span>` : ''}</td><td class="what">${escape(what)}</td></tr>`;
  }).join('');
  return `<table class="changes"><tbody>${items}</tbody></table>${more ? `<p class="note">And ${plural(more, 'other change')}.</p>` : ''}`;
}

type Cell = string | number | null;
const isDay = (value: Cell): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
const cell = (value: Cell) => (value === null ? '–' : typeof value === 'number' ? minus(figure(value, '')) : isDay(value) ? dayText(value) : value);
function tableHtml({ columns, rows }: NonNullable<Finding['table']>): string {
  const numeric = columns.map((_, index) => rows.every(row => row[index] === null || typeof row[index] === 'number'));
  const one = (tag: string, text: string, kind: string) => `<${tag}${kind ? ` class="${kind}"` : ''}>${escape(text)}</${tag}>`;
  const head = columns.map((name, index) => one('th', name, numeric[index] ? 'number' : '')).join('');
  const body = rows.map(row => `<tr>${row.map((value, index) => one('td', cell(value), numeric[index] ? 'number' : isDay(value) ? 'day' : '')).join('')}</tr>`).join('');
  return `<div class="scroll"><table class="table"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

// The days of a chart as a table, so that its figures can be read without the drawing.
function chartDays(chart: Chart): { columns: string[]; rows: Cell[][] } {
  const days = new Map<string, Chart['points']>();
  for (const point of chart.points) days.set(point.day, [...(days.get(point.day) ?? []), point]);
  return { columns: ['Day', chart.each ? `Median, ${chart.unit}` : chart.unit.replace(/^./, letter => letter.toUpperCase()), chart.of.replace(/^./, letter => letter.toUpperCase())],
    rows: [...days].map(([day, points]) => {
      const sorted = points.map(point => point.value).sort((a, b) => a - b), at = (sorted.length - 1) / 2;
      return [day, (sorted[Math.floor(at)]! + sorted[Math.ceil(at)]!) / 2, points.reduce((sum, point) => sum + point.n, 0)];
    }) };
}

function findingHtml(finding: Finding, report: Report): string {
  const body = finding.compare ? comparedHtml(finding.compare, finding.chart, firstWith(report, finding)) : finding.changes ? changesHtml(finding.changes) : tableHtml(finding.table!);
  return `<section><h2>${inline(finding.claim)}</h2><p class="basis">${basisText[finding.basis]}</p>${finding.text ? paragraphs(finding.text, 'text') : ''}
${body}
<details><summary>${finding.chart ? 'Query and daily figures' : 'Query'}</summary><pre>${escape(finding.command)}</pre>${finding.chart ? tableHtml(chartDays(finding.chart)) : ''}</details></section>`;
}

export function reportHtml(report: Report): string {
  const { covers } = report;
  const body = `<header><p class="built">Claude Code report, ${builtOn(report)}</p><h1>${inline(report.question)}</h1>${paragraphs(report.answer, 'answer')}</header>
${report.findings.map(item => findingHtml(item, report)).join('\n')}
${report.notShown.length ? `<section><h2>What the logs do not show</h2><ul class="not-shown">${report.notShown.map(item => `<li>${inline(item)}</li>`).join('')}</ul></section>` : ''}
<section><h2>About the data</h2><dl class="coverage"><dt>Period</dt><dd>${dayText(covers.from)} – ${dayText(covers.to, { year: 'numeric' })}, ${plural(covers.requests, 'request')}</dd>
<dt>Claude Code</dt><dd>${escape(versionsText(covers))}, on ${escape(report.platform)}</dd><dt>Source</dt><dd>Claude Code’s own logs on one computer, read by cc-insights ${escape(report.cli)}</dd></dl></section>`;
  const filled: Record<string, string> = { title: escape(report.question), style: asset('base.css') + asset('report.css'), body };
  return asset('report.html').replace(/<!--(title|style|body)-->/g, (_, name: string) => filled[name]!);
}

// Markdown, as GitHub reads it
const safe = (text: string) => text.replace(/[\\<>*_[\]|#~@]/g, sign => (sign === '@' ? '@\u200b' : sign === '<' ? '&lt;' : sign === '>' ? '&gt;' : `\\${sign}`));
const prose = (text: string) => text.split(/(`[^`]+`)/).map(part => (part.startsWith('`') ? part : safe(part))).join('');
const tableText = (columns: string[], rows: string[][], right: boolean[]) => [`| ${columns.join(' | ')} |`, `| ${right.map(side => (side ? '---:' : '---')).join(' | ')} |`, ...rows.map(row => `| ${row.join(' | ')} |`)].join('\n');
const folded = (title: string, body: string) => `<details><summary>${title}</summary>\n\n${body}\n\n</details>`;
const plainTable = ({ columns, rows }: NonNullable<Finding['table']>) => tableText(columns.map(safe), rows.map(row => row.map(value => safe(cell(value)))), columns.map((_, index) => rows.every(row => typeof row[index] !== 'string')));

function findingText(finding: Finding, report: Report): string {
  const lines = [`## ${prose(finding.claim)}`, `*${basisText[finding.basis]}.*${finding.text ? ` ${prose(finding.text)}` : ''}`];
  if (finding.compare) {
    const { compare } = finding, held = heldStill(compare), differs = firstWith(report, finding) ? differsText(compare) : null;
    const value = (side: { mean: number | null; median: number | null }, rate: boolean, unit: string) => (rate ? figure(side.mean, unit) : `${figure(side.median, unit)} (mean ${figure(side.mean, unit)})`);
    const of = (side: Compared['earlier']) => `${span(side)}: ${plural(side.requests, 'request')} in ${plural(side.conversations, 'conversation')}`;
    lines.push(`${held ? `${safe(held)}. ` : ''}Earlier is ${of(compare.earlier)}. Recent is ${of(compare.recent)}.`);
    lines.push(tableText(['Median (mean)', 'Earlier', 'Recent', 'Change', 'Based on'],
      compare.rows.map(row => [`${safe(row.measure)}${unitText(row) ? `, ${unitText(row)}` : ''}`, value(row.earlier, row.rate, row.unit), value(row.recent, row.rate, row.unit),
        moved(row.rate ? row.mean : row.median, row.unit), `${count(row.earlier.n)} and ${things(row.recent.n, row.of)}`]), [false, true, true, true, false]));
    if (differs) lines.push(safe(differs));
    if (finding.chart) lines.push(folded(`${safe(finding.chart.measure)} by day`, plainTable(chartDays(finding.chart))));
  } else if (finding.changes) {
    lines.push(tableText(['Day', 'What', 'Change'], finding.changes.rows.map(row => { const { name, what } = changeText(row), kind = kindText(row); return [dayText(row.day), `${safe(name)}${kind ? ` (${kind})` : ''}`, safe(what)]; }), [false, false, false]));
    if (finding.changes.more) lines.push(`And ${plural(finding.changes.more, 'other change')}.`);
  } else lines.push(plainTable(finding.table!));
  lines.push(folded('Query', `\`\`\`\n${finding.command.replaceAll('```', "'''")}\n\`\`\``));
  return lines.join('\n\n');
}

export function reportText(report: Report): string {
  const { covers } = report;
  return [`# ${prose(report.question)}`, prose(report.answer), ...report.findings.map(item => findingText(item, report)),
    ...(report.notShown.length ? ['## What the logs do not show', report.notShown.map(item => `- ${prose(item)}`).join('\n')] : []),
    '## About the data', `${dayText(covers.from)} – ${dayText(covers.to, { year: 'numeric' })}, ${plural(covers.requests, 'request')}. Claude Code ${versionsText(covers)}, on ${report.platform}. Figures from Claude Code's own logs on one computer, read by cc-insights ${report.cli}.`].join('\n\n') + '\n';
}
