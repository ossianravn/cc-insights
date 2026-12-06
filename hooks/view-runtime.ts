import type { EngineInterface } from 'claude-code';
import {historyAction,loadHistory} from './history-runtime';
import { evidenceCount, evidenceObject } from '../core/evidence';
import { parseViewReply } from '../core/views';
import { navigate, preferences, restorePreferences, viewQuery, type PaneState } from './pane-state';

const paneId = 'insights-usage';
const preferencesKey = 'insights.preferences.v1';

export async function readPanePreferences($: EngineInterface, state: PaneState) {
  try {
    restorePreferences(state, await $.store.get(preferencesKey));
  } catch {
    $.ui.log('Insights could not read pane preferences.', { to: 'debug' });
  }
}

async function loadView($: EngineInterface, state: PaneState, showLoading: boolean) {
  const revision = ++state.revision;
  if (showLoading) {
    state.presentation = { status: 'loading' };
    $.ui.invalidate('ui.render');
  }
  try {
    const query = viewQuery(state, await $.session.id());
    const [result, context] = await Promise.all([
      $.process.run([state.node, `${$.plugin.root}/helper/main.mts`, 'view'], {
        stdin: JSON.stringify(query), timeoutMs: 30_000,
      }),
      query.view === 'now' ? $.session.usage().then(usage => usage.context).catch(() => null) : null,
    ]);
    if (revision !== state.revision) return;
    if (result.exitCode !== 0) throw new Error(result.stderr.trim() || 'SQLite helper failed.');
    const reply = parseViewReply(JSON.parse(result.stdout));
    if (reply.view !== query.view) throw new Error('The SQLite helper returned a different view.');
    state.presentation = { status: 'ready', reply };
    state.latest = { reply, at: Date.now() };
    if (reply.view === 'now') {
      state.context = typeof context?.tokens === 'number' ? { tokens: context.tokens, window: context.window } : null;
    }
  } catch (error) {
    if (revision !== state.revision) return;
    const message = error instanceof Error ? error.message.slice(0, 160) : 'Unknown helper error.';
    state.presentation = { status: 'error', message };
  }
  $.ui.invalidate('ui.render');
}

function followsCapture(state: PaneState) {
  return state.shown && (state.location.view === 'now' || state.location.view === 'compare');
}

export async function refreshVisible($: EngineInterface, state: PaneState) {
  if(state.refreshExplore){if(state.shown)await state.refreshExplore();return}
  if (state.history.open) {
    if (state.shown&&!state.history.loading) void loadHistory($,state);
    return;
  }
  if (!followsCapture(state) || state.presentation.status === 'loading') return;
  try {
    const panes = await $.ui.panes();
    if (followsCapture(state) && panes.some(pane => pane.id === paneId && pane.isShown)) {
      await loadView($, state, false);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 160) : 'Unknown pane error.';
    $.ui.log(`Insights refresh: ${message}`, { to: 'debug' });
  }
}

export async function pressInsights($: EngineInterface, state: PaneState, action: string) {
  if (action==='picker-refresh') { $.ui.invalidate('ui.render'); return; }
  if (action.startsWith('h:')) return historyAction($,state,action);
  if (action==='back' && state.location.view==='detail' && state.history.panel==='records') {
    return historyAction($,state,'h:open');
  }
  state.history.open=false;
  if (action.startsWith('record:')) {
    state.location={view:'detail',id:Number(action.slice(7)),back:{view:'now'}};
    return loadView($,state,true);
  }
  if (action==='now'||action==='compare') state.history.panel='';
  if (action === 'save-comparison' || action === 'export-requests') {
    const ready = state.presentation;
    if (ready.status !== 'ready' || ready.reply.view !== state.location.view) return;
    const name = `Compare ${new Date().toISOString()}`;
    try {
      if (action === 'save-comparison' && ready.reply.view === 'compare') {
        const result = await $.process.run([state.node, `${$.plugin.root}/helper/main.mts`, 'save-comparison', name, '-', ready.reply.fingerprint],
          { stdin: JSON.stringify(ready.reply.definition), timeoutMs: 4_000 });
        if (result.exitCode !== 0) throw new Error(result.stderr.trim() || 'The comparison could not be saved.');
        state.notice = `Saved ${name}`;
      } else if (action === 'export-requests' && ready.reply.view === 'requests') {
        const query = viewQuery(state, await $.session.id());
        if (query.view !== 'requests') return;
        const result = await $.process.run([state.node, `${$.plugin.root}/helper/main.mts`, 'export-selection'],
          { stdin: JSON.stringify({ ...query, fingerprint: ready.reply.fingerprint ?? undefined }), timeoutMs: 8_000 });
        if (result.exitCode !== 0) throw new Error(result.stderr.trim() || 'The requests could not be exported.');
        const exported = evidenceObject(JSON.parse(result.stdout));
        if (typeof exported?.path !== 'string') throw new Error('The helper did not return an export path.');
        state.notice = `Exported ${exported.requests} requests to ${exported.path}`;
      }
    } catch (error) {
      state.notice = error instanceof Error ? error.message.slice(0, 180) : 'Could not save your selection.';
    }
    $.ui.invalidate('ui.render');
    return;
  }
  const before = JSON.stringify(preferences(state));
  const shouldLoad = navigate(state, action);
  const after = preferences(state);
  if (before !== JSON.stringify(after)) {
    try { await $.store.set(preferencesKey, after); }
    catch { $.ui.log('Insights could not save pane preferences.', { to: 'debug' }); }
  }
  if (shouldLoad) await loadView($, state, true);
  else $.ui.invalidate('ui.render');
}

async function enrichActiveSession($: EngineInterface, state: PaneState) {
  try {
    const [sessionId, info] = await Promise.all([$.session.id(), $.session.info()]);
    if (!info.transcriptPath) return { text: 'Claude Code did not provide a transcript path for this conversation.' };
    const result = await $.process.run(
      [state.node, `${$.plugin.root}/helper/main.mts`, 'enrich-session', sessionId, info.transcriptPath],
      { timeoutMs: 8_000 },
    );
    if (result.exitCode !== 0) throw new Error(result.stderr.trim() || 'The transcript could not be read.');
    const reply = evidenceObject(JSON.parse(result.stdout));
    const added = evidenceCount(reply?.added);
    const unknown = evidenceCount(reply?.remainingUnknown);
    if (added === null || unknown === null) throw new Error('The SQLite helper returned an invalid enrichment result.');
    if (state.shown) await loadView($, state, false);
    return { text: `Added exact reasoning to ${added} responses. ${unknown} responses still have unknown reasoning.` };
  } catch (error) {
    const detail = error instanceof Error ? error.message.slice(0, 200) : 'The helper failed.';
    return { text: `Insights could not enrich this conversation. ${detail}` };
  }
}

export async function openInsights($: EngineInterface, state: PaneState, args: string) {
  state.history.open=args===''||args==='history';
  state.history.panel='';
  switch (args) {
    case 'history':
    case '': break;
    case 'session':
    case 'now': state.location = { view: 'now' }; state.screen = 'now'; break;
    case 'requests': state.location = { view: 'groups', page: 0 }; break;
    case 'trends':
    case 'compare':
      state.location = { view: 'compare' };
      state.screen = 'compare';
      break;
    case 'changes': state.location = { view: 'changes', page: 0 }; break;
    case 'enrich': return enrichActiveSession($, state);
    default: return { text: 'Use /cc-insights with session, trends, requests, changes, or enrich.' };
  }
  state.drawer = null;
  state.notice = null;
  if (args === 'session' || args === 'now' || args === 'trends' || args === 'compare') {
    try { await $.store.set(preferencesKey, preferences(state)); }
    catch { $.ui.log('Insights could not save pane preferences.', { to: 'debug' }); }
  }
  if (state.history.open) await loadHistory($,state);
  else await loadView($, state, true);
  const opened = await $.ui.open({
    id: paneId, title: 'Insights', focus: true, closeOnEscape: true,
    ...(state.terminal ? { placement: 'full' } : { rows: 22, columns: 70 }),
  });
  state.shown = opened.isPlaced;
  if (state.shown) return { text: '' };
  if (state.history.open) {
    const h=state.history;
    return {text:h.error??`History · ${h.data?.requests} saved requests · ${h.data?.model??'No model yet'} · ${h.data?.count} selected`};
  }
  if (state.presentation.status === 'ready') {
    const reply = state.presentation.reply;
    if (reply.view === 'now' || reply.view === 'groups') {
      const { requests, processed_tokens, output_tokens, exact_reasoning } = reply.summary;
      const scope = reply.view === 'now' ? 'This conversation' : 'Matching conversations';
      return { text: `${scope}: ${requests} responses, ${processed_tokens ?? 'unknown'} processed, ${output_tokens ?? 'unknown'} output, ${exact_reasoning}/${requests} exact reasoning.` };
    }
    if (reply.view === 'compare') {
      const { baseline, current } = reply.summary.observed;
      return { text: `Earlier ${baseline.requests} responses and ${baseline.output_tokens ?? 'unknown'} output tokens. Recent ${current.requests} responses and ${current.output_tokens ?? 'unknown'} output tokens.` };
    }
    if (reply.view === 'changes') return { text: `Insights found ${reply.entries.length} change entries on this page.` };
  }
  return { text: state.presentation.status === 'error'
    ? `Insights could not read SQLite. ${state.presentation.message}` : 'Insights pane is unavailable on this surface.' };
}
