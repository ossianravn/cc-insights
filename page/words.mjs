// How figures, days and names are written, the same on the overview page and in a report.

export const count = value => Math.round(value).toLocaleString('en-US');
export const plural = (n, word) => `${count(n)} ${n === 1 ? word : `${word}s`}`;
export const minus = text => text.replace('-', '−');

export function figure(value, unit, short = false) {
  if (value === null || value === undefined) return '–';
  if (unit === 'percent') return `${value.toFixed(1)}%`;
  if (unit === 'seconds') return `${value.toFixed(1)} s`;
  if (short && value >= 1e6) return `${(value / 1e6).toFixed(1)}M`;
  if (short && value >= 10_000) return `${Math.round(value / 1000)}K`;
  return value >= 100 || Number.isInteger(value) ? count(value) : value.toFixed(value >= 10 ? 1 : 2);
}

// A change, from what it is in the unit and in percent.
export function moved(by, unit) {
  if (!by) return '–';
  if (unit === 'percent') return minus(`${by.by > 0 ? '+' : ''}${by.by.toFixed(1)} pts`);
  if (by.percent === null) return by.by === 0 ? 'same' : 'new';
  const percent = Math.round(by.percent);
  return percent === 0 ? (by.by === 0 ? 'same' : '<1%') : minus(`${percent > 0 ? '+' : ''}${percent}%`);
}

// Days are dates at noon, universal time, so that no time zone moves them.
export const dayName = (date, options) => date.toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', ...options });
export function daysName(from, to) {
  if (from.getTime() === to.getTime()) return dayName(from);
  const sameMonth = from.getUTCMonth() === to.getUTCMonth() && from.getUTCFullYear() === to.getUTCFullYear();
  return sameMonth ? `${from.getUTCDate()}–${dayName(to)}` : `${dayName(from)} – ${dayName(to)}`;
}

export const modelName = id => {
  if (id === null) return 'Model not recorded';
  const match = /^claude-([a-z]+)-([\d-]+?)(?:-\d{8})?$/.exec(id);
  return match ? `${match[1][0].toUpperCase()}${match[1].slice(1)} ${match[2].replaceAll('-', '.')}` : id;
};
