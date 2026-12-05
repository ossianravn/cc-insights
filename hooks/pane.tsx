import type { EngineInterface } from 'claude-code';
import { evidenceCount, evidenceObject, evidenceText } from '../core/evidence';
import type { Effort, RequestRow, ViewReply, ViewTotals } from '../core/views';
import type { PaneState } from './pane-state';

type Kit = Pick<ReturnType<EngineInterface['ui']['resolve']>, 'Box' | 'Text' | 'Button'>;
type GroupView = Extract<ViewReply, { view: 'groups' }>;
type RequestsView = Extract<ViewReply, { view: 'requests' }>;
type DetailView = Extract<ViewReply, { view: 'detail' }>;
type NowView = Extract<ViewReply, { view: 'now' }>;
type CompareView = Extract<ViewReply, { view: 'compare' }>;
type ChangesView = Extract<ViewReply, { view: 'changes' }>;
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

function assignmentLabel(observation: NonNullable<NowView['assignment']>) {
  const { marker, state, ageMs, match, association } = observation;
  if (marker === null) return `Assignment cache · ${state}`;
  const age = ageMs === null ? 'age unknown' : `${Math.floor(ageMs / 60_000)} min old at observation`;
  const relation = association === 'inferred' ? 'inferred for request' : match === 'model_org_entrypoint'
    ? 'matching model, organization and entrypoint' : 'partial cache match';
  return `Observed assignment ID ${marker} · cached ${age}${state === 'stale' ? ' · stale' : ''} · ${relation}`;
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
        {data.assignment ? <Text dimColor>{assignmentLabel(data.assignment)}</Text> : null}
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
  const back = state.location.view === 'requests' && state.location.comparison ? 'Back to Compare' : 'Back to effort groups';
  return <Box flexDirection="column" gap={1}>
    <Button key="back" label={back} hotkey="b" onPress={press('back')} />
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
  const diagnostics = data.diagnostics;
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
      {diagnostics?.settings?.effort != null ? <Text dimColor>{`Configured effort ${diagnostics.settings.effort}`}</Text> : null}
    </Box>
    <Box flexDirection="column">
      <Text bold>{`${tokens(row.processed_tokens)} processed · ${tokens(row.output_tokens)} output`}</Text>
      <Text>{`Input ${tokens(row.input_tokens)} · Cache read ${tokens(row.cache_read_tokens)} · Cache write ${tokens(row.cache_write_tokens)}`}</Text>
      <Text>{rowReasoning(row)}</Text>
      {source ? <Text dimColor>{source}</Text> : null}
      {row.reasoning_issue === 'conflict' ? <Text dimColor>Reasoning receipts disagree.</Text> : null}
    </Box>
    <Box flexDirection="column">
      <Text bold>{`Stop reason · ${row.stop_reason.replaceAll('_', ' ')}`}</Text>
      <Text>{`${row.proposed_count} tool proposals`}</Text>
      {data.tools.length ? <Text dimColor>{toolsLabel(data.tools)}</Text> : null}
    </Box>
    {diagnostics?.messageCount != null || diagnostics?.priorContextTokens != null || diagnostics?.assignment
      ? <Box flexDirection="column">
        <Text bold>Request evidence</Text>
        {diagnostics.messageCount !== null ? <Text>{`${tokens(diagnostics.messageCount)} messages sent`}</Text> : null}
        {diagnostics.priorContextTokens !== null ? <Text>{`Last measured context before turn ${tokens(diagnostics.priorContextTokens)} tokens`}</Text> : null}
        {diagnostics.toolCount !== null ? <Text>{`${diagnostics.toolCount} registered tools at sampling`}</Text> : null}
        {diagnostics.serverToolCount !== null ? <Text>{`${diagnostics.serverToolCount} server-side tool calls`}</Text> : null}
        {diagnostics.assignment ? <Text dimColor>{assignmentLabel(diagnostics.assignment)}</Text> : null}
      </Box> : null}
  </Box>;
}

function compare({ Box, Text, Button }: Kit, state: PaneState, data: CompareView, press: Press) {
  const { baseline, current } = data.definition;
  return <Box flexDirection="column" gap={1}>
    <Box flexWrap="wrap" gap={1}>
      <Button key="comparison-days" label={`${state.comparisonDays}-day periods`} onPress={press('comparison-days')} />
      <Button key="comparison-scope" label={state.comparisonScope === 'main' ? 'Compare main thread' : 'Compare subagents'}
        onPress={press('comparison-scope')} />
      <Button key="comparison-session" label={state.currentSessionOnly ? 'This conversation' : 'All conversations'}
        onPress={press('comparison-session')} />
    </Box>
    <Box flexDirection="column">
      <Text dimColor>{`Earlier ${time(Date.parse(baseline.start))} to ${time(Date.parse(baseline.end))}`}</Text>
      <Text dimColor>{`Recent ${time(Date.parse(current.start))} to ${time(Date.parse(current.end))}`}</Text>
    </Box>
    {(['observed', 'comparable'] as const).map((kind, index) => {
      const { baseline: earlier, current: recent } = data.summary[kind];
      return <Box flexDirection="column">
        <Text bold>{kind === 'observed' ? 'All selected work' : 'Comparable work'}</Text>
        <Text>{`Mean processed ${tokens(earlier.mean_processed)} → ${tokens(recent.mean_processed)} · Mean output ${tokens(earlier.mean_output)} → ${tokens(recent.mean_output)}`}</Text>
        <Text dimColor>{`${earlier.requests} → ${recent.requests} responses · ${earlier.turns} → ${recent.turns} recorded turns · ${earlier.sessions} → ${recent.sessions} conversations`}</Text>
        <Text dimColor>{`Exact reasoning ${earlier.exact_reasoning}/${earlier.requests} → ${recent.exact_reasoning}/${recent.requests}`}</Text>
        <Box gap={1}>
          <Button key={`${kind}-baseline`} label="Earlier responses" hotkey={String(index * 2 + 1)}
            onPress={press(`${kind}-baseline`)} />
          <Button key={`${kind}-current`} label="Recent responses" hotkey={String(index * 2 + 2)}
            onPress={press(`${kind}-current`)} />
        </Box>
      </Box>;
    })}
  </Box>;
}

function changes({ Box, Text, Button }: Kit, state: PaneState, data: ChangesView, press: Press) {
  return <Box flexDirection="column" gap={1}>
    <Button key="changes-session" label={state.changesCurrentOnly ? 'This conversation' : 'All conversations'}
      onPress={press('changes-session')} />
    {data.entries.length === 0 ? <Text dimColor>No recorded changes in this selection.</Text> : null}
    {data.entries.map(entry => {
      const { details, kind } = entry;
      const settings = evidenceObject(details.settings);
      const version = evidenceText(details.clientVersion);
      const summary = kind === 'configuration'
        ? [version && `Claude Code ${version}`, evidenceText(details.entrypoint), evidenceText(settings?.model),
          settings?.effort != null && `configured effort ${settings.effort}`,
          typeof settings?.thinkingEnabled === 'boolean' && (settings.thinkingEnabled ? 'thinking enabled' : 'thinking off'),
          typeof settings?.fastMode === 'boolean' && (settings.fastMode ? 'fast mode enabled' : 'fast mode off'),
          evidenceText(settings?.promptCacheTtl) && `prompt cache ${settings?.promptCacheTtl}`,
          evidenceCount(details.toolCount) !== null && `${details.toolCount} registered tools`].filter(Boolean).join(' · ')
        : kind === 'assignment'
          ? [evidenceText(details.model), evidenceText(details.marker), evidenceText(details.state)].filter(Boolean).join(' · ')
          : [evidenceText(details.model), effort(evidenceText(details.effort) ?? evidenceCount(details.effort))].filter(Boolean).join(' · ');
      const title = kind === 'configuration' ? 'Configuration' : kind === 'assignment' ? 'Assignment cache' : 'Main request settings';
      return <Box flexDirection="column">
        <Text bold>{`${time(entry.observedAt)} · ${title}`}</Text>
        <Text>{summary || 'Evidence unavailable'}</Text>
      </Box>;
    })}
    {data.page > 0 || data.hasMore ? <Box gap={1}>
      {data.page > 0 ? <Button key="previous" label="Previous" hotkey="p" onPress={press('previous')} /> : null}
      {data.hasMore ? <Button key="next" label="Next" hotkey="j" onPress={press('next')} /> : null}
    </Box> : null}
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
    case 'compare': return compare(kit, state, data, press);
    case 'changes': return changes(kit, state, data, press);
  }
}

export function insightsPane(kit: Kit, state: PaneState, dispatch: (action: string) => Promise<void>) {
  const { Box, Button } = kit;
  const mode = state.location.view === 'detail' ? state.location.back.view : state.location.view;
  const press: Press = action => () => dispatch(action);
  return <Box flexDirection="column" gap={state.terminal ? 0 : 1} paddingX={1}>
    <Box gap={1} flexWrap="wrap">
      <Button key="now" label="Now" hotkey="n" onPress={press('now')} variant={mode === 'now' ? 'primary' : 'secondary'} />
      <Button key="groups" label="Requests" hotkey="r" onPress={press('groups')}
        variant={mode === 'groups' || mode === 'requests' ? 'primary' : 'secondary'} />
      <Button key="compare" label="Compare" hotkey="c" onPress={press('compare')} variant={mode === 'compare' ? 'primary' : 'secondary'} />
      <Button key="changes" label="Changes" hotkey="h" onPress={press('changes')} variant={mode === 'changes' ? 'primary' : 'secondary'} />
      <Button key="refresh" label="Refresh" hotkey="u" onPress={press('refresh')} dimColor />
    </Box>
    {body(kit, state, press)}
  </Box>;
}
