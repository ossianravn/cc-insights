import type { GroupKey, Scope, ViewQuery, ViewReply } from '../core/views';

type Groups = { view: 'groups'; page: number };
type Requests = { view: 'requests'; group: GroupKey | null; page: number; groupPage: number };
type Navigation = { view: 'now' } | Groups | Requests;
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
};

export function newPaneState(): PaneState {
  return {
    node: 'node', terminal: false, shown: false, revision: 0, runningTurn: null, context: null,
    location: { view: 'now' }, presentation: { status: 'loading' },
    period: 'all', scope: null, currentSessionOnly: false,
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
    case 'requests': return { view: location.view, group: location.group, page: location.page, filters };
    case 'detail': return { view: location.view, id: location.id };
  }
}

export function navigate(state: PaneState, action: string): boolean {
  const { location, presentation } = state;
  const reply = presentation.status === 'ready' ? presentation.reply : null;
  if (action === 'now') state.location = { view: 'now' };
  else if (action === 'groups') state.location = { view: 'groups', page: 0 };
  else if (action === 'refresh') return true;
  else if (action === 'back' && location.view === 'detail') state.location = location.back;
  else if (action === 'back' && location.view === 'requests') {
    state.location = { view: 'groups', page: location.groupPage };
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
