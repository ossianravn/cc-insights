import type { ComparisonDefinition } from '../core/comparisons';
import { initialHistory, type HistorySelection } from '../core/history';
import type { HistoryResult } from '../helper/history-view.mts';
import { evidenceCount, evidenceObject, evidenceText } from '../core/evidence';
import { isMetric } from '../core/trend-codec';
import type { EffortEvidence, Metric, Side, TrendSelection } from '../core/trends';
import type { ComparisonDrilldown, Effort, GroupKey, Scope, ViewQuery, ViewReply } from '../core/views';

type Groups = { view: 'groups'; page: number };
type Requests = { view: 'requests'; group: GroupKey | null; page: number; back: 'now' | 'compare' | 'groups';
  groupPage?: number; comparison?: ComparisonDrilldown; title: string; until?: number; fingerprint?: string };
type Navigation = { view: 'now' } | Groups | Requests | { view: 'compare' } | { view: 'changes'; page: number };
type Location = Navigation | { view: 'detail'; id: number; back: Navigation };
type GoodView = { reply: ViewReply; at: number };
type Drawer = 'filters' | 'capture' | 'changes' | 'levels' | 'point' | 'import' | 'custom' | 'distribution';
type Dates = { baseline: ComparisonDefinition['baseline']; current: ComparisonDefinition['current'] };
type TrendOptions = {
  days: 7 | 14 | 30; dates?: Dates; scope: Scope | undefined; model?: string; effort?: Effort;
  evidence: EffortEvidence; position?: 'first' | 'later' | 'unknown'; project?: string; metric: Metric;
  reasoning?: 'exact' | 'unknown';
};
export type PaneState = {
  explore?:import('./explore-runtime').Explorer;
  refreshExplore?:()=>Promise<void>;
  pickers: Record<string,{search:string;page:number}>;
  history: {open:boolean; query:HistorySelection; panel:string; data?:HistoryResult; at?:number;
    error?:string; scanError?:string; lockedSince?:number; loading?:boolean; root?:string; active?:string; timer?:{cancel:()=>void}};
  node: string; terminal: boolean; shown: boolean; revision: number;
  runningTurn: string | null; runningSince: number | null;
  context: { tokens: number; window: number } | null;
  location: Location; screen: 'now' | 'compare'; latest: GoodView | null;
  presentation: { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; reply: ViewReply };
  scope: Scope | null; trend: TrendOptions; drawer: Drawer | null;
  point: string | null; annotation: string | null; notice: string | null;
  customStart: string; customEnd: string; changesCurrentOnly: boolean;
};

const day = 86_400_000;

export function newPaneState(): PaneState {
  return {
    pickers:{},
    history:{open:false,query:initialHistory(),panel:''},
    node: 'node', terminal: false, shown: false, revision: 0, runningTurn: null, runningSince: null, context: null,
    screen: 'now', location: { view: 'now' }, latest: null, presentation: { status: 'loading' },
    scope: 'main', trend: { days: 14, scope: 'main', evidence: 'verified', metric: 'output' },
    drawer: null, point: null, annotation: null, notice: null, customStart: '', customEnd: '', changesCurrentOnly: true,
  };
}

function scope(value: unknown): Scope | undefined {
  return value === 'main' || value === 'subagent' || value === 'unknown' ? value : undefined;
}

export function preferences(state: PaneState) {
  return { screen: state.screen, ...state.trend,
    trendScope: state.trend.scope ?? null, sessionScope: state.scope };
}

export function restorePreferences(state: PaneState, value: unknown) {
  const saved = evidenceObject(value);
  if (!saved) return;
  state.screen = saved.screen === 'compare' ? 'compare' : 'now';
  state.scope = saved.sessionScope === null ? null : scope(saved.sessionScope) ?? 'main';
  state.trend.scope = saved.trendScope === null ? undefined : scope(saved.trendScope) ?? 'main';
  if (saved.days === 7 || saved.days === 14 || saved.days === 30) state.trend.days = saved.days;
  if (isMetric(saved.metric)) state.trend.metric = saved.metric;
  if (saved.evidence === 'observed' || saved.evidence === 'unresolved') state.trend.evidence = saved.evidence;
  state.trend.model = evidenceText(saved.model) ?? undefined;
  state.trend.project = evidenceText(saved.project) ?? undefined;
  state.trend.effort = (typeof saved.effort === 'number' ? evidenceCount(saved.effort) : evidenceText(saved.effort)) ?? undefined;
  if (saved.position === 'first' || saved.position === 'later' || saved.position === 'unknown') state.trend.position = saved.position;
  if (saved.reasoning === 'exact' || saved.reasoning === 'unknown') state.trend.reasoning = saved.reasoning;
  const dates = evidenceObject(saved.dates);
  const baseline = evidenceObject(dates?.baseline);
  const current = evidenceObject(dates?.current);
  const left = readPeriod(baseline);
  const right = readPeriod(current);
  if (left && right) state.trend.dates = { baseline: left, current: right };
}

function readPeriod(row: Record<string, unknown> | null) {
  const start = evidenceText(row?.start), end = evidenceText(row?.end);
  if (!start || !end || !Number.isFinite(Date.parse(start)) || Date.parse(end) <= Date.parse(start)) return undefined;
  if (!Number.isFinite(Date.parse(end))) return undefined;
  return { start, end, clientVersion: evidenceText(row?.clientVersion) ?? undefined };
}

function period(start: number, end: number) {
  return { start: new Date(start).toISOString(), end: new Date(end).toISOString() };
}

function rolling(days: number): Dates {
  const end = new Date();
  end.setHours(0, 0, 0, 0);
  end.setDate(end.getDate() + 1);
  const edge = (offset: number) => {
    const date = new Date(end);
    date.setDate(date.getDate() - offset);
    return date.getTime();
  };
  return { baseline: period(edge(2 * days), edge(days)), current: period(edge(days), edge(0)) };
}

export function viewQuery(state: PaneState, sessionId: string): ViewQuery {
  const { location, trend } = state;
  const sessionList = location.view === 'requests' && location.back === 'now';
  const filters = { sessionId: sessionList ? sessionId : null, since: null,
    until: sessionList ? location.until : null, scope: sessionList ? state.scope : null };
  switch (location.view) {
    case 'now': return { view: 'now', sessionId, turnId: state.runningTurn, scope: state.scope };
    case 'groups': return { ...location, filters };
    case 'requests': return { view: 'requests', group: location.group, page: location.page, filters,
      comparison: location.comparison, fingerprint: location.fingerprint };
    case 'detail': return { view: 'detail', id: location.id };
    case 'changes': return { ...location, sessionId: state.changesCurrentOnly ? sessionId : null };
    case 'compare': return { view: 'compare', activeSession: sessionId, definition: {
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', ...(trend.dates ?? rolling(trend.days)),
      metric: trend.metric, comparable: { model: trend.model, effort: trend.effort, scope: trend.scope,
        effortEvidence: trend.evidence, position: trend.position, project: trend.project, reasoningCoverage: trend.reasoning },
    } };
  }
}

export function visibleReply(state: PaneState) {
  return state.presentation.status === 'ready' ? state.presentation.reply
    : state.latest?.reply.view === state.location.view ? state.latest.reply : null;
}

const drawers: Drawer[] = ['filters', 'capture', 'changes', 'levels', 'point', 'import', 'custom', 'distribution'];
type Compare = Extract<ViewReply, { view: 'compare' }>;
type Drill = Pick<ComparisonDrilldown, 'cohort' | 'level' | 'selection'>;

function drill(state: PaneState, reply: Compare, side: Side, title: string, selection?: TrendSelection, extra?: Drill) {
  state.location = { view: 'requests', group: null, page: 0, back: 'compare', title,
    comparison: { definition: reply.definition, period: side, fingerprint: reply.fingerprint, filtered: true, selection, ...extra } };
}

function calendarInput(value: string) {
  const utc = new Date(value + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(utc.getTime()) || !utc.toISOString().startsWith(value)) return null;
  return new Date(value + 'T00:00:00');
}

function customDates(state: PaneState) {
  const start = calendarInput(state.customStart);
  const last = calendarInput(state.customEnd);
  if (!start || !last || last < start || +last - +start > 366 * day) {
    state.notice = 'Enter a start and end date as YYYY-MM-DD, up to one year.';
    return false;
  }
  last.setDate(last.getDate() + 1);
  const span = Math.round((+last - +start) / day);
  const previous = new Date(start);
  previous.setDate(previous.getDate() - span);
  state.trend.dates = { baseline: period(+previous, +start), current: period(+start, +last) };
  state.drawer = null;
  return true;
}

function trendAction(state: PaneState, reply: Compare, key: string, value: string): boolean {
  const trend = state.trend;
  const side = value.endsWith('baseline') ? 'baseline' : 'current';
  const when = side === 'baseline' ? 'Previous' : 'Current';
  switch (key) {
    case 'model':
      trend.model = reply.choices.models.find(model => model === value);
      trend.effort = undefined;
      return true;
    case 'effort': {
      const efforts = trend.evidence === 'observed' ? reply.choices.observed : reply.choices.efforts;
      trend.effort = efforts.find(effort => JSON.stringify(effort) === value) ?? undefined;
      return true;
    }
    case 'evidence':
      if (value !== 'observed' && value !== 'unresolved' && value !== 'verified') return false;
      trend.evidence = value;
      trend.effort = undefined;
      return true;
    case 'days':
      if (value === 'custom') { state.drawer = 'custom'; return false; }
      if (value !== '7' && value !== '14' && value !== '30') return false;
      trend.days = value === '7' ? 7 : value === '14' ? 14 : 30;
      trend.dates = undefined;
      return true;
    case 'trend-scope':
      trend.scope = scope(value);
      trend.effort = undefined;
      return true;
    case 'project':
      trend.project = reply.choices.projects.find(project => project === value);
      trend.effort = undefined;
      return true;
    case 'position':
      trend.position = value === 'first' || value === 'later' || value === 'unknown' ? value : undefined;
      return true;
    case 'reasoning-filter':
      trend.reasoning = value === 'exact' || value === 'unknown' ? value : undefined;
      return true;
    case 'metric':
      if (!isMetric(value)) return false;
      trend.metric = value;
      state.point = null;
      return true;
    case 'compare-before-after': {
      const event = reply.analysis?.annotations.find(event => event.key === state.annotation);
      if (!event) return false;
      const span = trend.days * day;
      const previous = evidenceText(event.details.previousVersion);
      const current = evidenceText(event.details.clientVersion);
      const hasVersions = previous !== null && current !== null && previous !== current;
      const model = reply.definition.comparable.model;
      trend.model = model;
      trend.effort = reply.definition.comparable.effort;
      trend.dates = { baseline: { ...period(event.at - span, event.at), clientVersion: hasVersions ? previous : undefined },
        current: { ...period(event.at, event.at + span), clientVersion: hasVersions ? current : undefined } };
      state.drawer = null;
      return true;
    }
    case 'custom-start': state.customStart = value; return false;
    case 'custom-end': state.customEnd = value; return false;
    case 'custom-apply': return customDates(state);
    case 'point': state.point = value; state.drawer = 'point'; return false;
    case 'annotation': state.annotation = value; state.drawer = 'changes'; return false;
    case 'point-requests': {
      const point = reply.analysis?.points.find(point => point.key === state.point);
      if (!point) return false;
      drill(state, reply, point.side, 'Requests at selected point', { metric: trend.metric,
        start: point.start, end: point.end, requestId: point.requestId });
      return true;
    }
    case 'measure':
      drill(state, reply, side, `${when} period · measured requests`, { metric: trend.metric }); return true;
    case 'tokens-used': {
      const metric = value.slice(0, value.lastIndexOf('-'));
      if (!isMetric(metric)) return false;
      drill(state, reply, side, `${when} period · measured requests`, { metric }); return true;
    }
    case 'cohort':
      drill(state, reply, side, `${when} period · comparable requests`); return true;
    case 'mixture':
      drill(state, reply, side, `${when} period · all selected work`, { metric: trend.metric }, { cohort: 'scoped' }); return true;
    case 'modeled':
      drill(state, reply, side, `${when} period · selected model`, undefined, { cohort: 'model' }); return true;
    case 'unresolved':
      drill(state, reply, side, `${when} period · unresolved thinking`, undefined, { cohort: 'unresolved' }); return true;
    case 'level': {
      const level = reply.analysis?.levels[Number(value.split('-')[0])]?.effort;
      if (level === undefined) return false;
      drill(state, reply, side, `${when} period · ${level} thinking`, { metric: trend.metric }, { cohort: 'level', level });
      return true;
    }
    default: return false;
  }
}

export function navigate(state: PaneState, action: string): boolean {
  const { location } = state;
  const reply = visibleReply(state);
  const split = action.indexOf(':');
  const key = split === -1 ? action : action.slice(0, split);
  const value = split === -1 ? '' : action.slice(split + 1);
  state.notice = null;
  const drawer = drawers.find(drawer => key === `show-${drawer}`);
  if (drawer) { state.drawer = state.drawer === drawer ? null : drawer; return false; }
  if (action === 'now' || action === 'compare') {
    state.location = { view: action }; state.screen = action; state.drawer = null; return true;
  }
  if (action === 'refresh') return true;
  if (action === 'back' && location.view === 'detail') state.location = location.back;
  else if (action === 'back' && location.view === 'requests') {
    state.location = location.back === 'groups' ? { view: 'groups', page: location.groupPage ?? 0 } : { view: location.back };
  } else if (action === 'changes') state.location = { view: 'changes', page: 0 };
  else if (action === 'history' && location.view === 'now') {
    state.location = { view: 'requests', group: null, page: 0, back: 'now', title: 'Session requests', until: Date.now() + 1 };
  } else if (key === 'session-scope' && location.view === 'now') state.scope = scope(value) ?? null;
  else if (location.view === 'compare' && reply?.view === 'compare') return trendAction(state, reply, key, value);
  else if (action === 'browse' && location.view === 'groups' && reply?.view === 'groups') {
    state.location = { view: 'requests', group: null, page: 0, groupPage: reply.page, back: 'groups', title: 'Recorded requests' };
  } else if (action.startsWith('group-') && location.view === 'groups' && reply?.view === 'groups') {
    const group = reply.groups[Number(action.slice(6))];
    if (!group) return false;
    state.location = { view: 'requests', group, page: 0, groupPage: reply.page, back: 'groups', title: 'Requests by thinking level' };
  } else if (action === 'changes-session' && location.view === 'changes') {
    state.changesCurrentOnly = !state.changesCurrentOnly;
    state.location = { view: 'changes', page: 0 };
  } else if (action === 'previous' || action === 'next') {
    if (location.view !== 'groups' && location.view !== 'requests' && location.view !== 'changes') return false;
    if (!reply || reply.view !== location.view) return false;
    const page = reply.page + (action === 'next' ? 1 : -1);
    if (page < 0 || (reply.view === 'changes' ? action === 'next' && !reply.hasMore : page >= reply.pages)) return false;
    state.location = location.view === 'requests' && reply.view === 'requests'
      ? { ...location, page, fingerprint: reply.fingerprint ?? undefined } : { ...location, page };
  } else if (key === 'request') {
    const id = Number(value);
    const shown = reply?.view === 'now' ? reply.latest?.id === id || reply.recent.some(row => row.id === id)
      : reply?.view === 'requests' && reply.rows.some(row => row.id === id);
    if (!shown || location.view === 'detail') return false;
    const back = location.view === 'requests' && reply?.view === 'requests'
      ? { ...location, fingerprint: reply.fingerprint ?? undefined } : location;
    state.location = { view: 'detail', id, back };
  } else return false;
  return true;
}
