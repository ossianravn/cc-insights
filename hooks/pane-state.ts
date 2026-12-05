import type { GroupKey, RequestFilters, Scope, ViewQuery, ViewReply } from '../core/views';

type Groups = { view: 'groups'; page: number };
type Requests = { view: 'requests'; group: GroupKey | null; page: number; groupPage: number; comparison?: RequestFilters };
type Navigation = { view: 'now' } | Groups | Requests | { view: 'compare' } | { view: 'changes'; page: number };
type Location = Navigation | { view: 'detail'; id: number; back: Navigation };
type Presentation = { status: 'loading' } | { status: 'error'; message: string } |
  { status: 'ready'; reply: ViewReply };
type Period = 'all' | 'week' | 'month';

export type PaneState = {
  node: string;
  terminal: boolean;
  shown: boolean;
  revision: number;
  runningTurn: string | null;
  context: { tokens: number; window: number } | null;
  location: Location;
  presentation: Presentation;
  period: Period;
  scope: Scope | null;
  currentSessionOnly: boolean;
  comparisonDays: 7 | 30;
  comparisonScope: 'main' | 'subagent';
  changesCurrentOnly: boolean;
};

export function newPaneState(): PaneState {
  return {
    node: 'node', terminal: false, shown: false, revision: 0, runningTurn: null, context: null,
    location: { view: 'now' }, presentation: { status: 'loading' },
    period: 'all', scope: null, currentSessionOnly: false,
    comparisonDays: 7, comparisonScope: 'main', changesCurrentOnly: true,
  };
}

export function viewQuery(state: PaneState, sessionId: string): ViewQuery {
  const { location, period, scope, currentSessionOnly } = state;
  const days = period === 'week' ? 7 : period === 'month' ? 30 : null;
  const filters = {
    sessionId: currentSessionOnly ? sessionId : null,
    since: days === null ? null : Date.now() - days * 86_400_000,
    scope,
  };
  switch (location.view) {
    case 'now': return { view: location.view, sessionId, turnId: state.runningTurn };
    case 'groups': return { ...location, filters };
    case 'requests': return { view: location.view, group: location.group, page: location.page,
      filters: location.comparison ?? filters };
    case 'detail': return { view: location.view, id: location.id };
    case 'changes': return { ...location, sessionId: state.changesCurrentOnly ? sessionId : null };
    case 'compare': {
      const end = Date.now();
      const span = state.comparisonDays * 86_400_000;
      const iso = (value: number) => new Date(value).toISOString();
      const boundary = iso(end - span);
      return { view: location.view, definition: {
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
        baseline: { start: iso(end - 2 * span), end: boundary },
        current: { start: boundary, end: iso(end) },
        sessionId: currentSessionOnly ? sessionId : undefined,
        comparable: { scope: state.comparisonScope },
      } };
    }
  }
}

export function navigate(state: PaneState, action: string): boolean {
  const { location, presentation } = state;
  const reply = presentation.status === 'ready' ? presentation.reply : null;
  if (action === 'now') state.location = { view: 'now' };
  else if (action === 'groups') state.location = { view: 'groups', page: 0 };
  else if (action === 'compare') state.location = { view: 'compare' };
  else if (action === 'changes') state.location = { view: 'changes', page: 0 };
  else if (action === 'refresh') return true;
  else if (action === 'back' && location.view === 'detail') state.location = location.back;
  else if (action === 'back' && location.view === 'requests') {
    state.location = location.comparison ? { view: 'compare' } : { view: 'groups', page: location.groupPage };
  } else if (location.view === 'groups' && action === 'session') {
    state.currentSessionOnly = !state.currentSessionOnly;
    state.location = { ...location, page: 0 };
  } else if (location.view === 'groups' && action === 'period') {
    state.period = state.period === 'all' ? 'week' : state.period === 'week' ? 'month' : 'all';
    state.location = { ...location, page: 0 };
  } else if (location.view === 'groups' && action === 'scope') {
    const scopes: (Scope | null)[] = [null, 'main', 'subagent', 'unknown'];
    state.scope = scopes[(scopes.indexOf(state.scope) + 1) % scopes.length] ?? null;
    state.location = { ...location, page: 0 };
  } else if (location.view === 'groups' && reply?.view === 'groups' && action === 'browse') {
    state.location = { view: 'requests', group: null, page: 0, groupPage: reply.page };
  } else if (location.view === 'groups' && reply?.view === 'groups' && action.startsWith('group-')) {
    const group = reply.groups[Number(action.slice('group-'.length))];
    if (!group) return false;
    state.location = { view: 'requests', group: { model: group.model, effort: group.effort, scope: group.scope },
      page: 0, groupPage: reply.page };
  } else if (location.view === 'compare' && action === 'comparison-days') {
    state.comparisonDays = state.comparisonDays === 7 ? 30 : 7;
  } else if (location.view === 'compare' && action === 'comparison-scope') {
    state.comparisonScope = state.comparisonScope === 'main' ? 'subagent' : 'main';
  } else if (location.view === 'compare' && action === 'comparison-session') {
    state.currentSessionOnly = !state.currentSessionOnly;
  } else if (location.view === 'compare' && reply?.view === 'compare' &&
      /^(observed|comparable)-(baseline|current)$/.test(action)) {
    const period = action.endsWith('baseline') ? reply.definition.baseline : reply.definition.current;
    state.location = { view: 'requests', group: null, page: 0, groupPage: 0, comparison: {
      since: Date.parse(period.start), until: Date.parse(period.end), sessionId: reply.definition.sessionId ?? null,
      scope: action.startsWith('comparable') ? reply.definition.comparable.scope ?? null : null,
    } };
  } else if (location.view === 'changes' && action === 'changes-session') {
    state.changesCurrentOnly = !state.changesCurrentOnly;
    state.location = { view: 'changes', page: 0 };
  } else if (location.view === 'changes' && reply?.view === 'changes' && (action === 'previous' || action === 'next')) {
    if (action === 'previous' && reply.page === 0 || action === 'next' && !reply.hasMore) return false;
    state.location = { ...location, page: reply.page + (action === 'next' ? 1 : -1) };
  } else if (action === 'previous' || action === 'next') {
    if (location.view !== 'groups' && location.view !== 'requests') return false;
    if (reply?.view !== location.view) return false;
    const page = reply.page + (action === 'next' ? 1 : -1);
    if (page < 0 || page >= reply.pages) return false;
    state.location = { ...location, page };
  } else if (action.startsWith('request-')) {
    const id = Number(action.slice('request-'.length));
    const displayed = reply?.view === 'now' ? reply.latest?.id === id
      : reply?.view === 'requests' && reply.rows.some(row => row.id === id);
    if (location.view === 'detail' || !displayed) return false;
    state.location = { view: 'detail', id, back: location };
  } else return false;
  return true;
}
