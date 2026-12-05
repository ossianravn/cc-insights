import type { ViewReply } from '../core/views';
import { action, number, when, type Dispatch, type Kit, type PaneLayout } from './pane-ui';
import { visibleReply, type PaneState } from './pane-state';
import { changesPane, detailPane, groupsPane, requestsPane } from './request-pane';
import { sessionPane } from './session-pane';
import { trendsPane } from './trends-pane';

type Delivery = {
  pending: number;
  pendingGaps: number;
  failedWrites: number;
  lastWriteError: string | null;
  lastWriteAt: number | null;
};
type Geometry = { columns?: number; delivery?: Delivery; placement?: string };
const idle: Delivery = { pending: 0, pendingGaps: 0, failedWrites: 0, lastWriteError: null, lastWriteAt: null };
type Capture = Extract<ViewReply, { view: 'now' }>['capture'];

function label(capture: Capture | null, delivery: Delivery) {
  if ((capture?.dropped ?? 0) > 0 || delivery.pendingGaps > 0) return 'Capture gap';
  if (delivery.pending > 0) return `${delivery.pending} writes pending`;
  if (delivery.lastWriteError) return 'Capture needs retry';
  if ((capture?.missing_native ?? 0) > 0 || capture?.transcript_status === 'pending') return 'Catching up';
  const saved = capture?.last_write_at ?? delivery.lastWriteAt;
  return saved === null ? 'Capture status' : `Saved ${when(saved, true)}`;
}

function captureDrawer(kit: Kit, capture: Capture | null, delivery: Delivery, dispatch: Dispatch) {
  const { Box, Text } = kit;
  return <Box flexDirection="column">
    <Text weight="semibold">Capture status</Text>
    <Text size="footnote">{`Last durable write · ${when(capture?.last_write_at ?? delivery.lastWriteAt)}`}</Text>
    <Text size="footnote">{`${delivery.pending} queued writes · ${delivery.failedWrites} failed attempts${
      delivery.lastWriteError ? ` · ${delivery.lastWriteError}` : ''}`}</Text>
    <Text size="footnote">{`Dropped observations · ${number((capture?.dropped ?? 0) + delivery.pendingGaps)}`}</Text>
    <Text size="footnote">{`Transcript ${capture?.transcript_status?.replaceAll('_', ' ') ?? 'unknown'} · ${
      number(capture?.missing_native ?? null)} native rows awaiting a transcript match`}</Text>
    <Text size="footnote">{`History import · ${capture?.imported_files ?? 'unknown'} complete · ${capture?.pending_files ?? 'unknown'} pending`}</Text>
    <Text size="footnote" dimColor>{`Session records · ${capture?.accounting === 'native' ? 'Claude Code events'
      : capture?.accounting === 'transcript' ? 'Local transcript' : 'Source unavailable'}`}</Text>
    <Text size="caption" dimColor>Reasoning coverage requires exact counts. Subagent ancestry and auxiliary traffic may be unavailable.</Text>
    <Box flexWrap="wrap" gap={1}>
      {action(kit, dispatch, 'refresh', 'Refresh')}
      {action(kit, dispatch, 'show-import', 'Import history')}
    </Box>
  </Box>;
}

function importDrawer(kit: Kit) {
  const { Box, Text } = kit;
  return <Box flexDirection="column">
    <Text weight="semibold">Import history</Text>
    <Text size="footnote">From the cc-insights checkout, run this command to index your local Claude Code projects.</Text>
    <Text size="footnote" mono>node helper/main.mts import --projects</Text>
    <Text size="caption" dimColor>Then refresh Capture status. You can also pass a transcript file or directory.</Text>
  </Box>;
}

function content(kit: Kit, state: PaneState, reply: ViewReply | null, layout: PaneLayout, dispatch: Dispatch) {
  if (!reply) return null;
  switch (reply.view) {
    case 'now': return sessionPane(kit, state, reply, layout, dispatch);
    case 'compare': return trendsPane(kit, state, reply, layout, dispatch);
    case 'groups': return groupsPane(kit, reply, layout, dispatch);
    case 'requests': return requestsPane(kit, state, reply, layout, dispatch);
    case 'detail': return detailPane(kit, reply, layout, dispatch);
    case 'changes': return changesPane(kit, state, reply, layout, dispatch);
  }
}

export function insightsPane(kit: Kit, state: PaneState, dispatch: Dispatch, geometry: Geometry = {}) {
  const { Box, Text } = kit;
  const layout = { columns: geometry.columns || (state.terminal ? 80 : 44), terminal: state.terminal };
  const reply = visibleReply(state);
  const capture = reply?.view === 'now' || reply?.view === 'compare' ? reply.capture : null;
  const delivery = geometry.delivery ?? idle;
  const status = label(capture, delivery);
  if (geometry.placement === 'widget') return <Text size="footnote" wrap="truncate-end">{`Insights · ${status}`}</Text>;
  return <Box flexDirection="column" gap={state.terminal ? 0 : 0.7} paddingX={state.terminal ? 0 : 1}>
    <Box flexDirection="row" justifyContent="space-between" alignItems="center" flexWrap="wrap">
      <Text size="heading" weight="semibold">Insights</Text>
      {action(kit, dispatch, 'show-capture', status, { secondary: true, active: state.drawer === 'capture',
        hotkey: state.terminal ? 'i' : undefined })}
    </Box>
    <Box flexDirection="row" gap={1} alignItems="center">
      {action(kit, dispatch, 'now', 'Session', { active: state.screen === 'now', hotkey: state.terminal ? 's' : undefined })}
      {action(kit, dispatch, 'compare', 'Trends', { active: state.screen === 'compare', hotkey: state.terminal ? 't' : undefined })}
      {state.terminal && layout.columns >= 56 ? <Text dimColor>Tab focus · Enter select · Esc close</Text> : null}
    </Box>
    {state.drawer === 'capture' ? captureDrawer(kit, capture, delivery, dispatch) : null}
    {state.drawer === 'import' ? importDrawer(kit) : null}
    {state.notice ? <Text size="footnote">{state.notice}</Text> : null}
    {state.presentation.status === 'error' ? <Box flexDirection="column">
      <Text weight="semibold">Could not refresh recorded usage</Text>
      <Text size="footnote">{state.presentation.message}</Text>
      {reply && state.latest ? <Text size="footnote" dimColor>{`Showing data from ${when(state.latest.at)}`}</Text> : null}
      {action(kit, dispatch, 'refresh', 'Retry', { hotkey: state.terminal ? 'u' : undefined })}
      {state.location.view === 'requests' ? action(kit, dispatch, 'back', 'Back to refresh the selection') : null}
    </Box> : null}
    {state.presentation.status === 'loading' && !reply ? <Text dimColor>Loading recorded usage…</Text> : null}
    {content(kit, state, reply, layout, dispatch)}
  </Box>;
}
