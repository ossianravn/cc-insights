import type { EngineInterface } from 'claude-code';
import { evidenceCount, evidenceObject } from '../core/evidence';
import { parseViewReply } from '../core/views';
import { navigate, viewQuery, type PaneState } from './pane-state';

const paneId = 'insights-usage';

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
        stdin: JSON.stringify(query), timeoutMs: 2_500,
      }),
      query.view === 'now' ? $.session.usage().then(usage => usage.context).catch(() => null) : null,
    ]);
    if (revision !== state.revision) return;
    if (result.exitCode !== 0) throw new Error(result.stderr.trim() || 'SQLite helper failed.');
    const reply = parseViewReply(JSON.parse(result.stdout));
    if (reply.view !== query.view) throw new Error('The SQLite helper returned a different view.');
    state.presentation = { status: 'ready', reply };
    state.context = typeof context?.tokens === 'number' ? { tokens: context.tokens, window: context.window } : null;
  } catch (error) {
    if (revision !== state.revision) return;
    const message = error instanceof Error ? error.message.slice(0, 160) : 'Unknown helper error.';
    state.presentation = { status: 'error', message };
  }
  $.ui.invalidate('ui.render');
}

export async function refreshVisibleNow($: EngineInterface, state: PaneState) {
  if (!state.shown || state.location.view !== 'now') return;
  try {
    const panes = await $.ui.panes();
    if (state.shown && state.location.view === 'now' && panes.some(pane => pane.id === paneId && pane.isShown)) {
      await loadView($, state, false);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 160) : 'Unknown pane error.';
    $.ui.log(`Insights refresh: ${message}`, { to: 'debug' });
  }
}

export async function pressInsights($: EngineInterface, state: PaneState, action: string) {
  if (navigate(state, action)) await loadView($, state, true);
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
  switch (args) {
    case '':
    case 'now': state.location = { view: 'now' }; break;
    case 'requests': state.location = { view: 'groups', page: 0 }; break;
    case 'compare': state.location = { view: 'compare' }; break;
    case 'changes': state.location = { view: 'changes', page: 0 }; break;
    case 'enrich': return enrichActiveSession($, state);
    default: return { text: 'Use /cc-insights with now, requests, compare, changes, or enrich.' };
  }
  await loadView($, state, true);
  const opened = await $.ui.open({
    id: paneId, title: 'Insights', focus: true, closeOnEscape: true,
    ...(state.terminal ? { placement: 'full' } : { rows: 22, columns: 70 }),
  });
  state.shown = opened.isPlaced;
  if (state.shown) return { text: '' };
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
