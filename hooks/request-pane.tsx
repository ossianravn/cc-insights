import { evidenceCount, evidenceObject, evidenceText } from '../core/evidence';
import type { ViewReply } from '../core/views';
import type { PaneState } from './pane-state';
import { action, duration, effort, number, scopeName, toolSummary, when, type Dispatch, type Kit, type PaneLayout } from './pane-ui';
import { requestDuration, requestTable } from './session-pane';

type Groups = Extract<ViewReply, { view: 'groups' }>;
type Requests = Extract<ViewReply, { view: 'requests' }>;
type Detail = Extract<ViewReply, { view: 'detail' }>;
type Changes = Extract<ViewReply, { view: 'changes' }>;

function pages(kit: Kit, data: Groups | Requests | Changes, layout: PaneLayout, dispatch: Dispatch) {
  const { Box, Text } = kit;
  const more = data.view === 'changes' ? data.hasMore : data.page < data.pages - 1;
  if (!data.page && !more) return null;
  return <Box flexWrap="wrap" alignItems="center" gap={1}>
    {data.page > 0 ? action(kit, dispatch, 'previous', 'Previous', { hotkey: layout.terminal ? 'p' : undefined }) : null}
    <Text size="footnote" dimColor>{`Page ${data.page + 1}${data.view === 'changes' ? '' : ` of ${data.pages}`}`}</Text>
    {more ? action(kit, dispatch, 'next', 'Next', { hotkey: layout.terminal ? 'j' : undefined }) : null}
  </Box>;
}

export function requestsPane(kit: Kit, state: PaneState, data: Requests, layout: PaneLayout, dispatch: Dispatch) {
  const { Box, Text } = kit;
  const location = state.location;
  const selection = location.view === 'requests' ? location.comparison : undefined;
  const title = location.view === 'requests' ? location.title : 'Requests';
  return <Box flexDirection="column" gap={layout.terminal ? 0 : 0.6}>
    {action(kit, dispatch, 'back', '‹ Back', { hotkey: layout.terminal ? 'b' : undefined })}
    <Text size="heading" weight="semibold">{title}</Text>
    <Text size="footnote" dimColor>{`${number(data.total)} matching requests · newest completed first`}</Text>
    {selection ? <Text size="footnote" dimColor>{[
      selection.cohort !== 'scoped' && selection.definition.comparable.model,
      scopeName(selection.definition.comparable.scope),
      selection.cohort === 'level' ? `${effort(selection.level)} thinking` : '',
      selection.cohort === undefined && selection.definition.comparable.effort != null
        && `${effort(selection.definition.comparable.effort)} thinking`,
      selection.selection?.start !== undefined && `${when(selection.selection.start)} to ${when(selection.selection.end ?? null)}`,
    ].filter(Boolean).join(' · ')}</Text> : null}
    {data.rows.length ? requestTable(kit, dispatch, layout, data.rows) : <Text dimColor>No recorded requests match this selection.</Text>}
    {pages(kit, data, layout, dispatch)}
    {data.total ? action(kit, dispatch, 'export-requests', 'Export selected requests') : null}
  </Box>;
}

export function groupsPane(kit: Kit, data: Groups, layout: PaneLayout, dispatch: Dispatch) {
  const { Box, Text } = kit;
  return <Box flexDirection="column" gap={layout.terminal ? 0 : 0.6}>
    <Text size="heading" weight="semibold">Recorded requests</Text>
    <Text size="footnote" dimColor>{`${data.summary.requests} requests · ${data.effortCoverage.resolved} verified thinking · ${data.summary.exact_reasoning} exact reasoning`}</Text>
    {data.groups.map((group, index) => <Box flexDirection="column">
      {action(kit, dispatch, `group-${index}`, `${group.model} · ${effort(group.effort)} · ${scopeName(group.scope)}`)}
      <Text size="footnote" dimColor tabular>{`${group.requests} requests · ${number(group.output_tokens)} output · ${group.exact_reasoning}/${group.requests} exact reasoning`}</Text>
    </Box>)}
    {data.summary.requests ? action(kit, dispatch, 'browse', 'Browse all recorded requests', { hotkey: layout.terminal ? 'r' : undefined })
      : action(kit, dispatch, 'show-import', 'Import history')}
    {pages(kit, data, layout, dispatch)}
  </Box>;
}

export function detailPane(kit: Kit, data: Detail, layout: PaneLayout, dispatch: Dispatch) {
  const when=(at:number|null)=>at==null?'Unavailable':new Date(at).toISOString().slice(0,19).replace('T',' ')+' UTC';
  const { Box, Text } = kit;
  const { row, diagnostics } = data;
  const assignment = diagnostics?.assignment;
  const field = (label: string, value: string) => <Text size="footnote" tabular>{`${label}  ${value}`}</Text>;
  return <Box flexDirection="column" gap={layout.terminal ? 0 : 0.65}>
    {action(kit, dispatch, 'back', '‹ Back', { hotkey: layout.terminal ? 'b' : undefined })}
    <Text size="heading" weight="semibold">Request details</Text>
    {row ? <Box flexDirection="column" gap={0.45}>
      <Text weight="medium">{row.model}</Text>
      <Text size="footnote" dimColor>{`${scopeName(row.scope)} · ${when(row.ended_at)} · ${row.stop_reason.replaceAll('_', ' ')}`}</Text>
      <Text size="heading" weight="semibold" tabular>{`${number(row.output_tokens)} output tokens`}</Text>
      {field('Processed tokens', number(row.processed_tokens))}
      {field('Uncached input', number(row.input_tokens))}
      {field('Cache read', number(row.cache_read_tokens))}
      {field('Cache write', number(row.cache_write_tokens))}
      {field('Reported reasoning', number(row.reasoning_tokens))}
      {field('Reasoning evidence', row.reasoning_source ?? row.reasoning_issue ?? 'No exact count')}
      {field('Effective thinking', `${effort(row.effort)} · ${row.effort_state.replaceAll('_', ' ')}`)}
      {field('Observed client input', effort(row.observed_effort))}
      {field('Duration', duration(requestDuration(row)))}
      {field('Request start', when(row.started_at))}
      {field('Request completion', when(row.ended_at))}
      <Text size="heading" weight="semibold">Tools</Text>
      {field('Proposals', number(row.proposed_count))}
      <Text size="footnote" dimColor>{toolSummary(row.activity)}</Text>
      {data.tools.map(tool => field(tool.name, `${tool.count} ${tool.outcome.replaceAll('_', ' ')}`))}
      <Text size="heading" weight="semibold">Capture evidence</Text>
      {field('Record', `#${row.id} · ${row.identity_source.replaceAll('_', ' ')}`)}
      {field('Usage fields', row.processed_tokens !== null ? 'Complete additive usage' : 'Incomplete additive usage')}
      {row.step_index !== null ? field('Position in turn', String(row.step_index + 1)) : null}
      {diagnostics?.requestedModel ? field('Requested model', diagnostics.requestedModel) : null}
      {diagnostics?.reportedModel ? field('Reported model', diagnostics.reportedModel) : null}
      {diagnostics?.messageId ? field('Message ID', diagnostics.messageId) : null}
      {diagnostics?.providerRequestId ? field('Provider request ID', diagnostics.providerRequestId) : null}
      {row.client_version ? field('Claude Code', [row.client_version, diagnostics?.entrypoint, diagnostics?.builtAt].filter(Boolean).join(' · ')) : null}
      {row.project_path ? field('Project', row.project_path) : null}
      {diagnostics?.configurationObservedAt ? field('Configuration sampled', when(diagnostics.configurationObservedAt)) : null}
      {diagnostics?.settings?.model ? field('Configured model', diagnostics.settings.model) : null}
      {diagnostics?.settings?.effort != null ? field('Configured thinking', String(diagnostics.settings.effort)) : null}
      {diagnostics?.settings?.thinkingEnabled != null ? field('Thinking enabled', String(diagnostics.settings.thinkingEnabled)) : null}
      {diagnostics?.settings?.fastMode != null ? field('Fast mode', String(diagnostics.settings.fastMode)) : null}
      {diagnostics?.settings?.promptCacheTtl ? field('Prompt-cache TTL', diagnostics.settings.promptCacheTtl) : null}
      {diagnostics?.messageCount != null ? field('Messages in request', number(diagnostics.messageCount)) : null}
      {diagnostics?.priorContextTokens != null ? field('Prior context', number(diagnostics.priorContextTokens)) : null}
      {diagnostics?.serverToolCount != null ? field('Server tool uses', number(diagnostics.serverToolCount)) : null}
      {diagnostics?.toolCount != null ? field('Registered tools', number(diagnostics.toolCount)) : null}
      {assignment ? field('Observed assignment marker', [assignment.marker ?? 'Unavailable', assignment.state,
        assignment.source, assignment.match, assignment.association, when(assignment.observedAt),
        assignment.ageMs === null ? '' : `${duration(assignment.ageMs)} old at observation`].filter(Boolean).join(' · ')) : null}
    </Box> : <Text dimColor>This request is unavailable in the ledger.</Text>}
  </Box>;
}

export function changesPane(kit: Kit, state: PaneState, data: Changes, layout: PaneLayout, dispatch: Dispatch) {
  const { Box, Text } = kit;
  return <Box flexDirection="column" gap={layout.terminal ? 0 : 0.6}>
    <Text size="heading" weight="semibold">Changes</Text>
    {action(kit, dispatch, 'changes-session', state.changesCurrentOnly ? 'This conversation' : 'All conversations')}
    {!data.entries.length ? <Text dimColor>No changes recorded in this selection.</Text> : null}
    {data.entries.map(entry => {
      const { details, kind } = entry;
      const settings = evidenceObject(details.settings);
      const summary = kind === 'configuration' ? [details.clientVersion, details.entrypoint, settings?.model,
        settings?.effort != null && `thinking ${settings.effort}`]
        : kind === 'assignment' ? [details.model, details.marker, details.state, details.match]
          : [details.model, effort(evidenceText(details.effort) ?? evidenceCount(details.effort)), details.effortSource];
      return <Box flexDirection="column">
        <Text weight="medium">{`${when(entry.observedAt)} · ${kind === 'assignment' ? 'Observed assignment marker' : kind}`}</Text>
        <Text size="footnote" dimColor>{summary.filter(Boolean).join(' · ') || 'Evidence unavailable'}</Text>
      </Box>;
    })}
    {pages(kit, data, layout, dispatch)}
  </Box>;
}
