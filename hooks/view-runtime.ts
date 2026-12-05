import type { EngineInterface } from 'claude-code';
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

export async function openInsights($: EngineInterface, state: PaneState, args: string) {
  if (args !== '' && args !== 'now' && args !== 'requests') {
    return { text: 'Use /cc-insights now or /cc-insights requests.' };
  }
  state.location = args === 'requests' ? { view: 'groups', page: 0 } : { view: 'now' };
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
  }
  return { text: state.presentation.status === 'error'
    ? `Insights could not read SQLite. ${state.presentation.message}` : 'Insights pane is unavailable on this surface.' };
}
