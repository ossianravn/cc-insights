import { evidenceCount, evidenceObject, evidenceText, type EvidenceEffort } from './evidence.ts';
import type { Scope } from './views.ts';
import { metrics, type Metric, type EffortEvidence } from './trends.ts';

export type Period = {
  start: string;
  end: string;
  clientVersion?: string;
  cachedAssignment?: string;
};

export type ComparableWork = {
  model?: string;
  effort?: EvidenceEffort;
  effortEvidence?: EffortEvidence;
  scope?: Scope;
  project?: string;
  position?: 'first' | 'later' | 'unknown';
  stopReason?: string;
  reasoningCoverage?: 'exact' | 'unknown';
  minPriorContext?: number;
  maxPriorContext?: number;
};

export type ComparisonDefinition = {
  timeZone: string;
  baseline: Period;
  current: Period;
  sessionId?: string;
  comparable: ComparableWork;
  metric?: Metric;
};

function object(value: unknown, keys: readonly string[], label: string) {
  const row = evidenceObject(value);
  if (!row || Object.keys(row).some(key => !keys.includes(key))) throw new Error(`Invalid ${label}.`);
  return row;
}

function text(value: unknown, label: string) {
  const parsed = evidenceText(value);
  if (parsed === null) throw new Error(`Expected ${label}.`);
  return parsed;
}

function providedText(value: unknown, label: string) {
  return value === undefined ? undefined : text(value, label);
}

function providedCount(value: unknown, label: string) {
  if (value === undefined) return undefined;
  const parsed = evidenceCount(value);
  if (parsed === null) throw new Error(`Expected a nonnegative integer for ${label}.`);
  return parsed;
}

function providedChoice<T extends string>(value: unknown, choices: readonly T[], label: string): T | undefined {
  if (value === undefined) return undefined;
  const chosen = choices.find(choice => choice === value);
  if (chosen === undefined) throw new Error(`Invalid ${label}.`);
  return chosen;
}

function time(value: unknown) {
  const date = text(value, 'a date-time with a UTC offset or Z');
  const day = date.slice(0, 10);
  const midnight = Date.parse(day);
  const timestamp = Date.parse(date);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(date) ||
      !Number.isFinite(timestamp) || !Number.isFinite(midnight) || new Date(midnight).toISOString().slice(0, 10) !== day) {
    throw new Error('Expected a valid date-time with a UTC offset or Z.');
  }
  return new Date(timestamp).toISOString();
}

function period(value: unknown): Period {
  const row = object(value, ['start', 'end', 'clientVersion', 'cachedAssignment'], 'comparison period');
  const start = time(row.start);
  const end = time(row.end);
  if (Date.parse(end) <= Date.parse(start)) throw new Error('A comparison period must end after it starts.');
  return { start, end, clientVersion: providedText(row.clientVersion, 'a client version'),
    cachedAssignment: providedText(row.cachedAssignment, 'a cached assignment marker') };
}

function comparable(value: unknown): ComparableWork {
  const row = object(value, [
    'model', 'effort', 'effortEvidence', 'scope', 'project', 'position', 'stopReason', 'reasoningCoverage',
    'minPriorContext', 'maxPriorContext',
  ], 'comparable-work filters');
  const low = providedCount(row.minPriorContext, 'minimum prior context');
  const high = providedCount(row.maxPriorContext, 'maximum prior context');
  if (low !== undefined && high !== undefined && high < low) throw new Error('Invalid prior context range.');
  return {
    model: providedText(row.model, 'a model ID'),
    effort: row.effort === null ? null : typeof row.effort === 'number'
      ? providedCount(row.effort, 'effort') : providedText(row.effort, 'an effort level'),
    effortEvidence: providedChoice(row.effortEvidence, ['verified', 'observed', 'unresolved'], 'effort evidence'),
    scope: providedChoice(row.scope, ['main', 'subagent', 'unknown'], 'scope'),
    project: providedText(row.project, 'a project path'),
    position: providedChoice(row.position, ['first', 'later', 'unknown'], 'request position'),
    stopReason: providedText(row.stopReason, 'a stop reason'),
    reasoningCoverage: providedChoice(row.reasoningCoverage, ['exact', 'unknown'], 'reasoning coverage'),
    minPriorContext: low,
    maxPriorContext: high,
  };
}

export function parseComparisonDefinition(value: unknown): ComparisonDefinition {
  const row = object(value, ['timeZone', 'baseline', 'current', 'sessionId', 'comparable', 'metric'], 'comparison definition');
  const timeZone = text(row.timeZone, 'a time zone');
  new Intl.DateTimeFormat('en', { timeZone });
  return {
    timeZone, baseline: period(row.baseline), current: period(row.current),
    sessionId: providedText(row.sessionId, 'a conversation ID'),
    comparable: comparable(row.comparable ?? {}),
    metric: providedChoice(row.metric, metrics, 'trend metric'),
  };
}
