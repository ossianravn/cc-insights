import type { ComparisonDefinition } from '../core/comparisons';
import { metricNames, type Metric, type Side, type TrendAnalysis } from '../core/trends';
import { date, metricValue } from './pane-ui';

const colors = { baseline: '#969EB6', current: '#4BC6BB' };
const glyphs = '▁▂▃▄▅▆▇█';
const sides: Side[] = ['baseline', 'current'];

function ceiling(value: number) {
  if (value === 0) return 1;
  const scale = 10 ** Math.floor(Math.log10(value));
  return Math.ceil(value / scale) * scale;
}

function escapeXml(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

function extent(analysis: TrendAnalysis) {
  return ceiling(analysis.points.reduce((high, point) => Math.max(high, point.measure.value ?? 0), 0));
}

export function terminalChart(analysis: TrendAnalysis, definition: ComparisonDefinition, metric: Metric, columns: number) {
  const max = extent(analysis);
  const cells = Math.max(10, Math.min(36, columns - 12));
  const lines = sides.map(side => {
    const points = analysis.points.filter(point => point.side === side);
    if (!points.some(point => point.measure.value !== null)) return `${side === 'baseline' ? 'Previous' : 'Current '}  —`;
    const start = Date.parse(definition[side].start), end = Date.parse(definition[side].end);
    const slots = new Map<number, number>();
    for (const point of points) {
      if (point.measure.value === null) continue;
      const cell = Math.min(cells - 1, Math.floor(cells * (point.at - start) / (end - start)));
      slots.set(cell, Math.max(slots.get(cell) ?? 0, point.measure.value));
    }
    const text = Array.from({ length: cells }, (_, cell) => {
      const value = slots.get(cell);
      return value === undefined ? '·' : glyphs[Math.min(7, Math.floor(value / max * 8))];
    });
    return `${side === 'baseline' ? 'Previous' : 'Current '}  ${text.join('')}`;
  });
  return { lines, scale: `0–${metricValue(max, metric, true)} · · no sample · shared cells show peak` };
}

export function svgChart(analysis: TrendAnalysis, definition: ComparisonDefinition, metric: Metric, columns: number) {
  const width = Math.min(760, Math.max(255, Math.floor((columns - 3) * 7.5)));
  const height = 190;
  const left = 56, right = width - 10, top = 14, bottom = 136;
  const middle = Math.round((right + left) / 2);
  const maximum = extent(analysis);
  const line = '#7E889D';
  const text = '#939CB0';
  const ranges = Object.fromEntries(sides.map(side => [side, [Date.parse(definition[side].start), Date.parse(definition[side].end)]]));
  function x(side: Side, at: number) {
    const [start = 0, end = 1] = ranges[side] ?? [];
    return (side === 'baseline' ? left : middle) + (middle - left) * (at - start) / (end - start);
  }
  const y = (value: number) => bottom - value * (bottom - top) / maximum;
  const mark = (value: number) => value.toFixed(2);
  const labels = sides.map(side => {
    const [start = 0, end = 1] = ranges[side] ?? [];
    const label = `${date(start)}–${date(end - 1)}`;
    return `<text x="${mark(x(side, (start + end) / 2))}" y="161" text-anchor="middle">${escapeXml(label)}</text>`;
  }).join('');
  const grid = [0, maximum / 2, maximum].map(value =>
    `<path d="M${left} ${mark(y(value))}H${right}" stroke="${line}" stroke-opacity=".33"/>` +
    `<text x="${left - 6}" y="${mark(y(value) + 4)}" text-anchor="end">${escapeXml(metricValue(value, metric, true))}</text>`).join('');
  const series = sides.map(side => {
    const points = analysis.points.filter(point => point.side === side);
    const drawn: string[] = [];
    let previous: string | null = null;
    for (const point of points) {
      const value = point.measure.value;
      if (value === null) {
        previous = null;
        if (!analysis.individual) drawn.push(`<path d="M${mark(x(side, point.at))} 141v2" stroke="${line}" opacity=".55"/>`);
        continue;
      }
      const px = mark(x(side, point.at)), py = mark(y(value));
      if (previous && !analysis.individual) {
        drawn.push(`<path d="M${previous}L${px} ${py}" stroke="${colors[side]}" stroke-width="1.5"/>`);
      }
      const title = `${metricValue(value, metric)} · n=${point.measure.n} · ${point.measure.covered}/${point.measure.requests} requests`;
      drawn.push(`<circle cx="${px}" cy="${py}" r="3" fill="${colors[side]}"><title>${escapeXml(title)}</title></circle>`);
      previous = `${px} ${py}`;
    }
    return drawn.join('');
  }).join('');
  const annotations = analysis.annotations.flatMap(event => sides.map(side => {
    const [start = 0, end = 1] = ranges[side] ?? [];
    if (event.at < start || event.at >= end) return '';
    const px = mark(x(side, event.at));
    return `<path d="M${px} 170l3 3-3 3-3-3Z" fill="#CFAC7B"><title>${event.kind === 'configuration'
      ? 'Configuration observed' : 'Assignment marker observed'}</title></path>`;
  })).join('');
  const axis = `<path d="M${middle} ${top}V${bottom + 7}" stroke="${line}" stroke-dasharray="3 4"/>`;
  const source = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `<g font-family="system-ui,sans-serif" font-size="11" fill="${text}">${grid}${axis}${series}${labels}${annotations}</g></svg>`;
  return { source, alt: `${metricNames[metric]} time chart. Previous period on the left, current on the right. Use Inspect chart to read values.` };
}
