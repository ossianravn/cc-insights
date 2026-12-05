import type { RequestRow, ViewReply, ViewTotals } from '../core/views';
import type { PaneState } from './pane-state';
import { action, duration, effort, narrow, number, scopeName, select, toolSummary, when,
  type Dispatch, type Kit, type PaneLayout } from './pane-ui';

type Session = Extract<ViewReply, { view: 'now' }>;

const scopes = [
  { value: 'main', label: 'Main thread' }, { value: 'subagent', label: 'Recorded subagents' },
  { value: 'all', label: 'All recorded scopes' }, { value: 'unknown', label: 'Unattributed' },
];

export function requestDuration(row: RequestRow) {
  return row.started_at === null || row.ended_at === null ? null : row.ended_at - row.started_at;
}

function requestTools(row: RequestRow) {
  const tool = row.activity;
  if (!tool) return '—';
  const uncertain = tool.other + tool.unresolved;
  return `${tool.succeeded + tool.errors} done${tool.errors ? ` · ${tool.errors} err` : ''}${
    tool.denied ? ` · ${tool.denied} denied` : ''}${uncertain ? ` · ${uncertain} ?` : ''}`;
}

export function requestTable(kit: Kit, dispatch: Dispatch, layout: PaneLayout, rows: RequestRow[]) {
  const { Box, Text, Button } = kit;
  const compact = narrow(layout);
  const timeWidth = layout.terminal ? 12 : 9;
  const effortWidth = 12;
  const cell = (value: string, width: number, heading = false) => <Box width={width} flexShrink={0}>
    <Text size="footnote" dimColor={heading} weight={heading ? 'medium' : 'regular'} tabular wrap="truncate-end">{value}</Text>
  </Box>;
  return <Box flexDirection="column">
    <Box gap={1} flexDirection="row" alignItems="center">
      {cell('Time', timeWidth, true)}
      {cell('Thinking', effortWidth, true)}
      {cell('Output', compact ? 11 : 13, true)}
      {!compact ? cell('Tools', 19, true) : null}
      {!compact ? cell('Duration', 12, true) : null}
    </Box>
    {rows.map((row, index) => {
      const observed = row.observed_effort === null ? 'Unknown' : `~${effort(row.observed_effort)}`;
      const level = row.effort === null ? observed : effort(row.effort);
      const stamp = when(row.ended_at, true);
      const key = `request:${row.id}`;
      return <Box key={key} gap={1} flexDirection="row" alignItems="center">
        <Box width={timeWidth} flexShrink={0}>
          <Button key={key} label={stamp === 'Unavailable' ? 'Open' : stamp} plain
            hotkey={layout.terminal && index < 8 ? String(index + 1) : undefined} onPress={() => dispatch(key)} />
        </Box>
        {cell(level, effortWidth)}
        {cell(number(row.output_tokens, true), compact ? 11 : 13)}
        {!compact ? cell(requestTools(row), 19) : null}
        {!compact ? cell(duration(requestDuration(row)), 12) : null}
      </Box>;
    })}
  </Box>;
}

function available(total: ViewTotals) {
  return `${number(total.output_tokens)} output · ${number(total.processed_tokens)} processed`;
}

function turnTools(tools: Session['tools']) {
  const sum = (outcome: string) => tools.filter(tool => tool.outcome === outcome).reduce((total, tool) => total + tool.count, 0);
  const succeeded = sum('succeeded'), errors = sum('execution_error'), denied = sum('denied');
  const other = tools.reduce((total, tool) => total + tool.count, 0) - succeeded - errors - denied;
  return [`${succeeded} succeeded`, `${errors} errors`, denied ? `${denied} denied` : '',
    other ? `${other} other outcomes` : ''].filter(Boolean).join(' · ');
}

export function sessionPane(kit: Kit, state: PaneState, data: Session, layout: PaneLayout, dispatch: Dispatch) {
  const { Box, Text } = kit;
  const latest = data.latest;
  const context = state.context;
  const turns = data.turn;
  const gap = layout.terminal ? 0 : 0.6;
  return <Box flexDirection="column" gap={layout.terminal ? 1 : 1.4}>
    <Box flexDirection="column" gap={gap}>
      <Text size="heading" weight="semibold">Current session</Text>
      {latest ? <Box flexDirection="column">
        <Text weight="medium" wrap="truncate-end">{latest.model}</Text>
        <Text size="footnote" dimColor>{`Main thread · ${latest.effort === null
          ? latest.observed_effort === null ? 'Thinking unknown' : `${effort(latest.observed_effort)} observed`
          : `${effort(latest.effort)} verified`}`}</Text>
      </Box> : <Text dimColor>No completed main request in this session.</Text>}
      <Text size="footnote" dimColor>{context && context.window > 0
        ? `Context window ${number(context.tokens)} / ${number(context.window)} · ${Math.round(context.tokens / context.window * 100)}%`
        : 'Context window unavailable'}</Text>
    </Box>
    <Box flexDirection="column" gap={gap}>
      <Text size="heading" weight="semibold">Latest completed request</Text>
      {latest ? <Box flexDirection="column">
        <Box flexDirection="row" gap={1} flexWrap="wrap" alignItems="center">
          <Text size="title" weight="semibold" tabular>{number(latest.output_tokens, true)}</Text>
          <Text size="footnote">output tokens</Text>
          <Text size="footnote" dimColor>{when(latest.ended_at)}</Text>
        </Box>
        <Text tabular>{`${number(latest.processed_tokens)} processed · ${number(latest.reasoning_tokens)} reported reasoning`}</Text>
        <Text size="footnote" dimColor>{`${duration(requestDuration(latest))} · ${toolSummary(latest.activity)}`}</Text>
        {action(kit, dispatch, `request:${latest.id}`, 'Request details')}
      </Box> : <Text dimColor>Usage will appear when a request finishes.</Text>}
    </Box>
    <Box flexDirection="column" gap={gap}>
      <Text size="heading" weight="semibold">{state.runningTurn ? 'Main turn in progress' : 'Last main turn'}</Text>
      {turns ? <Box flexDirection="column">
        <Text tabular>{`${turns.requests} requests · ${number(turns.output_tokens)} output tokens`}</Text>
        <Text size="footnote" dimColor>{[
          data.tools.length ? turnTools(data.tools) : 'No recorded tool outcomes',
          state.runningSince === null ? data.turnDuration === null ? '' : duration(data.turnDuration)
            : `${duration(Date.now() - state.runningSince)} elapsed`,
          data.turnReason?.replaceAll('_', ' '),
        ].filter(Boolean).join(' · ')}</Text>
      </Box> : <Text dimColor>Turn boundaries unavailable for this session.</Text>}
    </Box>
    <Box flexDirection="column" gap={gap}>
      <Text size="heading" weight="semibold">Conversation totals</Text>
      {select(kit, dispatch, 'session-scope', 'Scope', scopes, state.scope ?? 'all')}
      <Text tabular>{`${number(data.summary.requests)} requests · ${available(data.summary)}`}</Text>
      <Text size="footnote" dimColor tabular>{`${number(data.summary.known_reasoning)} reported reasoning · ${data.summary.exact_reasoning}/${data.summary.requests} exact`}</Text>
    </Box>
    <Box flexDirection="column" gap={gap}>
      <Text size="heading" weight="semibold">Recent requests</Text>
      {data.recent.length ? requestTable(kit, dispatch, layout, data.recent) : <Text dimColor>{`No requests · ${scopeName(state.scope)}`}</Text>}
      {data.recent.some(row => row.effort === null && row.observed_effort !== null)
        ? <Text size="caption" dimColor>~ Thinking observed in the client</Text> : null}
      {data.recent.length ? action(kit, dispatch, 'history', 'Browse session requests', { hotkey: layout.terminal ? 'r' : undefined })
        : action(kit, dispatch, 'show-import', 'Import history')}
    </Box>
  </Box>;
}
