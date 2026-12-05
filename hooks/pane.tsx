import type { EngineInterface } from 'claude-code';
import type { Effort, RequestRow, ViewReply, ViewTotals } from '../core/views';
import type { PaneState } from './pane-state';

type Kit = Pick<ReturnType<EngineInterface['ui']['resolve']>, 'Box' | 'Text' | 'Button'>;
type GroupView = Extract<ViewReply, { view: 'groups' }>;
type RequestsView = Extract<ViewReply, { view: 'requests' }>;
type DetailView = Extract<ViewReply, { view: 'detail' }>;
type NowView = Extract<ViewReply, { view: 'now' }>;
type Press = (action: string) => () => Promise<void>;

function tokens(value: number | null): string {
  if (value === null) return 'Unknown';
  return String(Math.round(value * 10) / 10).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function effort(value: Effort): string {
  return value === null ? 'Unknown effort' : `Effort ${value}`;
}

function model(value: string): string {
  return value.startsWith('claude-') ? value.slice('claude-'.length) : value;
}

function time(value: number | null): string {
  if (value === null) return 'Time unknown';
  const date = new Date(value);
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function volume(summary: ViewTotals): string {
  return `${summary.requests} responses · ${tokens(summary.processed_tokens)} processed · ${tokens(summary.output_tokens)} output`;
}

function reasoning(summary: ViewTotals): string {
  const label = summary.exact_reasoning && summary.exact_reasoning < summary.requests ? 'Known reasoning' : 'Reasoning';
  return `${label} ${tokens(summary.known_reasoning)} · ${summary.exact_reasoning}/${summary.requests} exact`;
}

function rowReasoning(row: RequestRow): string {
  return row.reasoning_tokens === null ? 'Reasoning unknown' : `Reasoning ${tokens(row.reasoning_tokens)} exact`;
}

function toolsLabel(tools: NowView['tools']): string {
  return tools.map(tool => `${tool.name} ${tool.outcome.replaceAll('_', ' ')} ×${tool.count}`).join(' · ');
}

function pages({ Box, Text, Button }: Kit, reply: GroupView | RequestsView, press: Press) {
  if (reply.pages === 1) return null;
  return <Box gap={1}>
    {reply.page > 0 ? <Button key="previous" label="Previous" hotkey="p" onPress={press('previous')} /> : null}
    <Text dimColor>{`Page ${reply.page + 1}/${reply.pages}`}</Text>
    {reply.page + 1 < reply.pages ? <Button key="next" label="Next" hotkey="j" onPress={press('next')} /> : null}
  </Box>;
}

function now({ Box, Text, Button }: Kit, state: PaneState, data: NowView, press: Press) {
  const latest = data.latest;
  const context = state.context;
  return <Box flexDirection="column" gap={1}>
    <Box flexDirection="column">
      <Text bold>Last main response</Text>
      {latest ? <Box flexDirection="column">
        <Text>{`${model(latest.model)} · ${effort(latest.effort)} · ${time(latest.ended_at)}`}</Text>
        <Text>{`${tokens(latest.processed_tokens)} processed · ${tokens(latest.output_tokens)} output`}</Text>
        <Text dimColor>{rowReasoning(latest)}</Text>
        <Button key={`request-${latest.id}`} label="Open response" hotkey="1" onPress={press(`request-${latest.id}`)} />
      </Box> : <Text dimColor>No completed main response in this conversation.</Text>}
    </Box>
    <Box flexDirection="column">
      <Text bold>{state.runningTurn ? 'Main turn in progress' : 'Last main turn'}</Text>
      {data.turn ? <Text>{volume(data.turn)}</Text> : <Text dimColor>No recorded main turn.</Text>}
      {data.tools.length ? <Text dimColor>{toolsLabel(data.tools)}</Text> : null}
    </Box>
    <Box flexDirection="column">
      <Text bold>This conversation</Text>
      {data.summary.requests ? <Text>{volume(data.summary)}</Text> : <Text dimColor>No completed responses.</Text>}
      {data.summary.requests ? <Text dimColor>{reasoning(data.summary)}</Text> : null}
      {data.accounting === 'transcript' ? <Text dimColor>New responses appear after transcript import.</Text> : null}
      <Text dimColor>{context
        ? `Current context ${tokens(context.tokens)} / ${tokens(context.window)} input tokens`
        : 'Current context unavailable'}</Text>
    </Box>
  </Box>;
}

function groups(kit: Kit, state: PaneState, data: GroupView, press: Press) {
  const { Box, Text, Button } = kit;
  const period = state.period === 'week' ? 'Past 7 days' : state.period === 'month' ? 'Past 30 days' : 'All time';
  const scopeLabels = { main: 'Main only', subagent: 'Subagents only', unknown: 'Unknown scope' };
  const scope = state.scope === null ? 'All scopes' : scopeLabels[state.scope];
  return <Box flexDirection="column" gap={1}>
    <Box gap={1} flexWrap="wrap">
      <Button key="session" label={state.currentSessionOnly ? 'This conversation' : 'All conversations'} onPress={press('session')} />
      <Button key="period" label={period} onPress={press('period')} />
      <Button key="scope" label={scope} onPress={press('scope')} />
    </Box>
    <Box flexDirection="column">
      <Text bold>Responses by effort</Text>
      <Text>{data.summary.requests ? volume(data.summary) : 'No completed responses for these filters.'}</Text>
      {data.summary.requests ? <Text dimColor>{reasoning(data.summary)}</Text> : null}
    </Box>
    {data.groups.map((item, index) => <Box flexDirection="column">
      <Button key={`group-${index}`} label={`${effort(item.effort)} · ${model(item.model)} · ${item.scope}`}
        hotkey={String(index + 1)} plain onPress={press(`group-${index}`)} />
      <Text>{`${item.requests} responses · ${tokens(item.processed_tokens)} processed · ${tokens(item.output_tokens)} output`}</Text>
      <Text dimColor>{`Median ${tokens(item.median_processed)} processed / ${tokens(item.median_output)} output`}</Text>
      <Text dimColor>{`p95 ${tokens(item.p95_processed)} processed / ${tokens(item.p95_output)} output`}</Text>
      <Text dimColor>{reasoning(item)}{item.exact_reasoning ? ` · median ${tokens(item.median_reasoning)} · p95 ${tokens(item.p95_reasoning)}` : ''}</Text>
    </Box>)}
    {data.summary.requests ? <Button key="browse" label="Browse all matching responses" hotkey="b" onPress={press('browse')} /> : null}
    {pages(kit, data, press)}
  </Box>;
}

function requests(kit: Kit, state: PaneState, data: RequestsView, press: Press) {
  const { Box, Text, Button } = kit;
  const group = state.location.view === 'requests' ? state.location.group : null;
  return <Box flexDirection="column" gap={1}>
    <Button key="back" label="Back to effort groups" hotkey="b" onPress={press('back')} />
    <Text bold>{group ? `${effort(group.effort)} · ${model(group.model)} · ${group.scope}` : 'Completed responses'}</Text>
    <Text dimColor>{data.total ? `${data.total} responses · newest first` : 'No completed responses for these filters.'}</Text>
    {data.rows.map((row, index) => <Box flexDirection="column">
      <Button key={`request-${row.id}`} label={`${time(row.ended_at)} · ${model(row.model)} · ${effort(row.effort)}`}
        hotkey={String(index + 1)} plain onPress={press(`request-${row.id}`)} />
      <Text dimColor>{`${row.scope} · ${tokens(row.processed_tokens)} processed · ${tokens(row.output_tokens)} output · ${rowReasoning(row)}`}</Text>
    </Box>)}
    {pages(kit, data, press)}
  </Box>;
}

function detail({ Box, Text, Button }: Kit, state: PaneState, data: DetailView, press: Press) {
  const row = data.row;
  const back = state.location.view === 'detail' && state.location.back.view === 'now' ? 'Back to Now' : 'Back to responses';
  if (!row) return <Box flexDirection="column" gap={1}>
    <Button key="back" label={back} hotkey="b" onPress={press('back')} />
    <Text dimColor>This response is no longer available.</Text>
  </Box>;
  const elapsed = row.started_at !== null && row.ended_at !== null && row.ended_at >= row.started_at
    ? `${tokens(row.ended_at - row.started_at)} ms` : 'Unknown duration';
  const location = row.step_index === null ? `${row.scope} · Imported transcript` : `${row.scope} step ${row.step_index + 1} · ${elapsed}`;
  const source = row.reasoning_source === 'transcript_tool_use_ids' ? 'Matched transcript usage'
    : row.reasoning_source === 'transcript_usage' ? 'Recorded transcript usage'
    : row.reasoning_source === 'native_usage' ? 'Claude Code usage' : null;
  const effortLabels: Record<string, string> = {
    client_resolved: 'Effort reported by Claude Code',
    transcript_observed: 'Effort recorded in transcript',
    conflict: 'Recorded effort values disagree.',
  };
  return <Box flexDirection="column" gap={1}>
    <Button key="back" label={back} hotkey="b" onPress={press('back')} />
    <Box flexDirection="column">
      <Text bold>{`${model(row.model)} · ${effort(row.effort)}`}</Text>
      <Text dimColor>{`${time(row.ended_at)} · ${location}`}</Text>
      <Text dimColor>{effortLabels[row.effort_state] ?? 'Effort evidence unavailable'}</Text>
      {row.project_path ? <Text dimColor>{row.project_path}</Text> : null}
      {row.client_version ? <Text dimColor>{`Claude Code ${row.client_version}`}</Text> : null}
    </Box>
    <Box flexDirection="column">
      <Text bold>{`${tokens(row.processed_tokens)} processed · ${tokens(row.output_tokens)} output`}</Text>
      <Text>{`Input ${tokens(row.input_tokens)} · Cache read ${tokens(row.cache_read_tokens)} · Cache write ${tokens(row.cache_write_tokens)}`}</Text>
      <Text>{rowReasoning(row)}</Text>
      {source ? <Text dimColor>{source}</Text> : null}
      {row.reasoning_issue === 'conflict' ? <Text dimColor>Reasoning receipts disagree.</Text> : null}
    </Box>
    <Box flexDirection="column">
      <Text bold>{`Stop: ${row.stop_reason.replaceAll('_', ' ')}`}</Text>
      <Text>{`${row.proposed_count} tool proposals`}</Text>
      {data.tools.length ? <Text dimColor>{toolsLabel(data.tools)}</Text> : null}
    </Box>
  </Box>;
}

function body(kit: Kit, state: PaneState, press: Press) {
  const { Text } = kit;
  const status = state.presentation;
  if (status.status === 'loading') return <Text dimColor>Loading recorded usage…</Text>;
  if (status.status === 'error') return <Text>{`Could not read the ledger. ${status.message}`}</Text>;
  const data = status.reply;
  switch (data.view) {
    case 'now': return now(kit, state, data, press);
    case 'groups': return groups(kit, state, data, press);
    case 'requests': return requests(kit, state, data, press);
    case 'detail': return detail(kit, state, data, press);
  }
}

export function insightsPane(kit: Kit, state: PaneState, dispatch: (action: string) => Promise<void>) {
  const { Box, Button } = kit;
  const mode = state.location.view === 'detail' ? state.location.back.view : state.location.view;
  const press: Press = action => () => dispatch(action);
  return <Box flexDirection="column" gap={state.terminal ? 0 : 1} paddingX={1}>
    <Box gap={1}>
      <Button key="now" label="Now" hotkey="n" onPress={press('now')} variant={mode === 'now' ? 'primary' : 'secondary'} />
      <Button key="groups" label="Requests" hotkey="r" onPress={press('groups')} variant={mode === 'now' ? 'secondary' : 'primary'} />
      <Button key="refresh" label="Refresh" hotkey="u" onPress={press('refresh')} dimColor />
    </Box>
    {body(kit, state, press)}
  </Box>;
}
