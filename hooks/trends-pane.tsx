import { evidenceCount, evidenceObject, evidenceText } from '../core/evidence';
import { metricNames, metrics, type ChangeAnnotation, type Measure, type Metric } from '../core/trends';
import type { ViewReply } from '../core/views';
import type { PaneState } from './pane-state';
import { action, date, delta, effort, metricValue, narrow, number, sample, scopeName, pagedSelect, when,
  type Dispatch, type Kit, type PaneLayout } from './pane-ui';
import { svgChart, terminalChart } from './trend-chart';

type Trends = Extract<ViewReply, { view: 'compare' }>;
type Analysis = NonNullable<Trends['analysis']>;

const optional = { label: 'Any', value: '' };
const ranges = [{ value: '7', label: '7 days' }, { value: '14', label: '14 days' }, { value: '30', label: '30 days' },
  { value: 'custom', label: 'Custom dates' }];

function shortLabel(value: string) {
  if (value.length < 31) return value;
  return value.slice(0, 20) + '…' + value.slice(-9);
}

function selectors(kit: Kit, state: PaneState, data: Trends, dispatch: Dispatch) {
  const { Box } = kit;
  const { model, effort: selected, effortEvidence } = data.definition.comparable;
  const list = effortEvidence === 'observed' ? data.choices.observed : data.choices.efforts;
  const efforts = effortEvidence === 'unresolved' ? [{ value: '', label: 'Unresolved' }]
    : list.flatMap(value => value === null ? [] : [{ value: JSON.stringify(value), label: effort(value) }]);
  const models = [...new Set([...(model ? [model] : []), ...data.choices.models])];
  return <Box flexDirection="row" flexWrap="wrap" gap={1} alignItems="center">
    {pagedSelect(state,kit, dispatch, 'model', 'Model', models.length
      ? models.map(model => ({ value: model, label: shortLabel(model) })) : [{ value: '', label: 'No history' }], model)}
    {pagedSelect(state,kit, dispatch, 'effort', 'Thinking', efforts.length ? efforts : [{ value: '', label: 'Unverified' }],
      selected == null ? '' : JSON.stringify(selected))}
    {pagedSelect(state,kit, dispatch, 'days', 'Period', ranges, state.trend.dates ? 'custom' : String(state.trend.days))}
  </Box>;
}

function rangeLabel(period: Trends['definition']['current'], zone: string) {
  const clock = new Intl.DateTimeFormat('en', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const start = Date.parse(period.start), end = Date.parse(period.end);
  if (clock.format(start) !== '00:00' || clock.format(end) !== '00:00') return `${date(start, zone)} ${clock.format(start)} – ${
    date(end, zone)} ${clock.format(end)}${period.clientVersion ? ` · v${period.clientVersion}` : ''}`;
  return `${date(Date.parse(period.start), zone)} – ${date(Date.parse(period.end) - 1, zone)}${
    period.clientVersion ? ` · v${period.clientVersion}` : ''}`;
}

function chart(kit: Kit, state: PaneState, data: Trends, analysis: Analysis, metric: Metric, layout: PaneLayout, dispatch: Dispatch) {
  const { Box, Text, Svg } = kit;
  const points = analysis.points.filter(point => point.measure.requests > 0);
  const haveValues = points.some(point => point.measure.n > 0);
  const inspected = points.find(point => point.key === state.point);
  const stamp = (start: number, end: number) => date(start) === date(end - 1) ? date(start) : `${date(start)}–${date(end - 1)}`;
  const chartContent = haveValues && !layout.terminal ? svgChart(analysis, data.definition, metric, layout.columns) : null;
  const terminal = haveValues && layout.terminal ? terminalChart(analysis, data.definition, metric, layout.columns) : null;
  return <Box flexDirection="column">
    <Text size="footnote" weight="semibold">{`${metricNames[metric]} over time`}</Text>
    {chartContent && Svg ? <Svg source={chartContent.source} alt={chartContent.alt} isInteractive /> : null}
    {terminal ? <Box flexDirection="column">
      {terminal.lines.map(line => <Text mono wrap="truncate-end">{line}</Text>)}
      <Text dimColor>{terminal.scale}</Text>
    </Box> : null}
    {haveValues ? <Text size="caption" dimColor>{analysis.individual
      ? 'Recorded requests · previous left, current right'
      : 'Daily buckets or wider for long ranges · missing data shown as gaps'}</Text>
      : <Text size="footnote" dimColor>No measurements to plot in this cohort.</Text>}
    {points.length ? pagedSelect(state,kit, dispatch, 'point', 'Inspect chart', [{ value: '', label: 'Select a point' },
      ...points.map(point => ({ value: point.key, label: `${point.side === 'baseline' ? 'Previous' : 'Current'} · ${
        point.requestId ? when(point.at) : stamp(point.start, point.end)} · ${metricValue(point.measure.value, metric, true)}` }))],
    state.point ?? '') : null}
    {state.drawer === 'point' && inspected ? <Box flexDirection="column">
      <Text tabular>{`${metricValue(inspected.measure.value, metric)} · ${sample(inspected.measure, metric)}`}</Text>
      <Text size="caption" dimColor>{`${when(inspected.start)}${
        inspected.requestId ? ' · one completed request' : ` to ${when(inspected.end)} · mean of all eligible measurements`}`}</Text>
      {inspected.measure.covered ? action(kit, dispatch, 'point-requests', 'View point requests') : null}
    </Box> : null}
  </Box>;
}

function related(kit: Kit, metric: Metric, label: string, value: Measure, earlier: Measure, dispatch: Dispatch) {
  const { Box, Text } = kit;
  return <Box flexDirection="column" flexGrow={1}>
    <Text size="footnote" dimColor>{label}</Text>
    <Text size="heading" weight="semibold" tabular>{metricValue(value.value, metric, true)}</Text>
    <Text size="caption" dimColor>{`Previous ${metricValue(earlier.value, metric, true)} · ${sample(value, metric)}`}</Text>
    {value.n ? action(kit, dispatch, `tokens-used:${metric}-current`, 'Current samples', { secondary: true }) : null}
    {earlier.n ? action(kit, dispatch, `tokens-used:${metric}-baseline`, 'Previous samples', { secondary: true }) : null}
  </Box>;
}

function eventName(event: ChangeAnnotation) {
  if (event.kind === 'assignment') return 'Observed assignment marker';
  if (event.details.versionAssociation === 'cross-session') return 'Client versions observed across sessions';
  return event.details.previousVersion && event.details.clientVersion !== event.details.previousVersion
    ? 'Client version change' : event.details.previousVersion ? 'Configuration change' : 'Configuration observed';
}

function annotationDetails(kit: Kit, event: ChangeAnnotation, dispatch: Dispatch) {
  const { Box, Text } = kit;
  const details = event.details;
  const settings = evidenceObject(details.settings);
  const previous = evidenceObject(details.previousSettings);
  const newVersion = evidenceText(details.clientVersion), oldVersion = evidenceText(details.previousVersion);
  const changed = settings && previous ? Object.keys(settings).filter(key => settings[key] !== previous[key]) : [];
  return <Box flexDirection="column">
    <Text weight="semibold">{`${eventName(event)} · ${when(event.at)}`}</Text>
    {event.kind === 'assignment' ? <Box flexDirection="column">
      <Text>{[details.previousMarker && `${details.previousMarker} →`, details.marker ?? 'Unavailable',
        details.state, details.match].filter(Boolean).join(' · ')}</Text>
      <Text dimColor size="footnote">{`Source ${details.source ?? 'unavailable'} · cache ${when(evidenceCount(details.cacheAt))} · association inferred`}</Text>
    </Box> : <Box flexDirection="column">
      <Text>{[oldVersion && oldVersion !== newVersion && `v${oldVersion} →`, newVersion && `v${newVersion}`,
        details.entrypoint, settings?.model].filter(Boolean).join(' · ') || 'Configuration sample'}</Text>
      {changed.map(key => <Text size="footnote" dimColor>{`${key} · ${String(previous?.[key] ?? 'unavailable')} → ${String(settings?.[key] ?? 'unavailable')}`}</Text>)}
      <Text size="footnote" dimColor>Source · local Claude Code configuration sample</Text>
    </Box>}
    {action(kit, dispatch, 'compare-before-after', 'Compare before/after')}
  </Box>;
}

function filters(kit: Kit, state: PaneState, data: Trends, dispatch: Dispatch) {
  const { Box, Text, Input } = kit;
  const { trend } = state;
  if (state.drawer === 'custom') return <Box flexDirection="column">
    <Text size="footnote" dimColor>Enter inclusive dates as YYYY-MM-DD. The previous period has the same length.</Text>
    <Input key="custom-start" label="Start date" placeholder="YYYY-MM-DD" value={state.customStart}
      onSubmit={value => { void dispatch(`custom-start:${value}`); }}
      onInput={value => { state.customStart = value; }} />
    <Input key="custom-end" label="End date" placeholder="YYYY-MM-DD" value={state.customEnd}
      onSubmit={value => { void dispatch(`custom-end:${value}`); }}
      onInput={value => { state.customEnd = value; }} />
    {action(kit, dispatch, 'custom-apply', 'Apply dates')}
  </Box>;
  if (state.drawer !== 'filters') return null;
  return <Box flexDirection="column" gap={1}>
    {pagedSelect(state,kit, dispatch, 'project', 'Project', [{ label: 'All projects', value: '' },
      ...data.choices.projects.map(value => ({ value, label: shortLabel(value) }))], trend.project ?? '')}
    {pagedSelect(state,kit, dispatch, 'trend-scope', 'Scope', ['main', 'subagent', 'unknown', 'all'].map(value => ({
      value, label: scopeName(value === 'all' ? undefined : value === 'main' ? 'main' : value === 'subagent' ? 'subagent' : 'unknown'),
    })), trend.scope ?? 'all')}
    {pagedSelect(state,kit, dispatch, 'position', 'Request position', [optional,
      { value: 'first', label: 'First in turn' }, { value: 'later', label: 'Later in turn' },
      { value: 'unknown', label: 'Unknown position' }], trend.position ?? '')}
    {pagedSelect(state,kit, dispatch, 'evidence', 'Thinking evidence', [{ value: 'verified', label: 'Verified effective level' },
      { value: 'observed', label: 'Observed client input' }, { value: 'unresolved', label: 'Unresolved effective level' }], trend.evidence)}
    {pagedSelect(state,kit, dispatch, 'reasoning-filter', 'Reasoning coverage', [optional,
      { value: 'exact', label: 'Exact counts' }, { value: 'unknown', label: 'Unavailable counts' }], trend.reasoning ?? '')}
    <Box flexWrap="wrap" gap={1}>
      {action(kit, dispatch, 'refresh', 'Refresh', { hotkey: state.terminal ? 'u' : undefined })}
      {action(kit, dispatch, 'save-comparison', 'Save comparison')}
      {action(kit, dispatch, 'show-import', 'Import history')}
    </Box>
  </Box>;
}

export function trendsPane(kit: Kit, state: PaneState, data: Trends, layout: PaneLayout, dispatch: Dispatch) {
  const { Box, Text } = kit;
  const analysis = data.analysis;
  if (!analysis) return <Text dimColor>No trend data.</Text>;
  const { baseline, current, comparable, timeZone } = data.definition;
  const metric = data.definition.metric ?? 'output';
  const recent = analysis.current.selected, earlier = analysis.baseline.selected;
  const shaky = analysis.effort.observedOnly + analysis.effort.unknown + analysis.effort.conflicting;
  const project = comparable.project?.split(/[\\/]/).at(-1) || 'All projects';
  const selection = comparable.effortEvidence === 'observed' ? 'Observed thinking'
    : comparable.effortEvidence === 'unresolved' ? 'Unresolved thinking' : 'Verified thinking';
  const mean = metric === 'errors' || metric === 'turns' ? metricNames[metric] : metric === 'duration'
    ? 'Mean request duration' : `Mean ${metricNames[metric].toLowerCase()} per request`;
  return <Box flexDirection="column" gap={layout.terminal ? 0 : 0.65}>
    {selectors(kit, state, data, dispatch)}
    <Box flexDirection="row" flexWrap="wrap" gap={1} alignItems="center">
      <Text size="caption" dimColor>{`${scopeName(comparable.scope)} · ${project} · ${selection}`}</Text>
      {action(kit, dispatch, 'show-filters', 'Filters', { hotkey: layout.terminal ? 'f' : undefined, active: state.drawer === 'filters' })}
    </Box>
    {filters(kit, state, data, dispatch)}
    <Box flexDirection="column">
      <Text size="footnote" dimColor>{`Current · ${rangeLabel(current, timeZone)}`}</Text>
      <Text size="footnote" dimColor>{`Previous · ${rangeLabel(baseline, timeZone)}`}</Text>
    </Box>
    <Box flexDirection="column">
      <Text size="footnote" weight="medium">{mean}</Text>
      <Box flexDirection="row" alignItems="center" flexWrap="wrap" gap={1}>
        <Text size="title" weight="semibold" tabular>{metricValue(recent.value, metric, true)}</Text>
        <Text size="footnote" tabular>{delta(earlier.value, recent.value, metric)}</Text>
      </Box>
      {recent.requests || earlier.requests
        ? <Text size="footnote" dimColor>{`Current ${sample(recent, metric)} · previous ${metricValue(earlier.value, metric, true)} · ${sample(earlier, metric)}`}</Text>
        : <Text size="footnote" dimColor>No requests match this cohort.</Text>}
      {analysis.modelBaseline.requests === 0 ? <Text size="footnote" dimColor>Previous period has no recorded requests.</Text> : null}
      {recent.requests === 0 && analysis.modelCurrent.requests > 0 ? <Text size="footnote" dimColor>{`Selected model · ${
        analysis.modelCurrent.requests} recorded requests · ${metricValue(analysis.modelCurrent.value, metric)} across all thinking levels`}</Text> : null}
    </Box>
    {chart(kit, state, data, analysis, metric, layout, dispatch)}
    <Box flexDirection="row" flexWrap="wrap" gap={1}>
      {recent.n ? action(kit, dispatch, 'measure:current', 'View current samples', { major: true }) : null}
      {earlier.n ? action(kit, dispatch, 'measure:baseline', 'Previous samples') : null}
      {recent.requests && recent.covered !== recent.requests ? action(kit, dispatch, 'cohort:current', 'All current cohort requests') : null}
      {analysis.modelCurrent.requests && recent.requests === 0 ? action(kit, dispatch, 'modeled:current', 'View recorded requests') : null}
      {!recent.requests && analysis.effort.observedOnly > 0 && state.trend.evidence === 'verified'
        ? action(kit, dispatch, 'evidence:observed', 'Analyze observed levels', { major: true }) : null}
      {!analysis.modelCurrent.requests && !analysis.modelBaseline.requests ? action(kit, dispatch, 'show-import', 'Import history') : null}
    </Box>
    <Box flexDirection={narrow(layout) ? 'column' : 'row'} gap={1}>
      {related(kit, 'processed', 'Mean processed tokens', analysis.current.processed, analysis.baseline.processed, dispatch)}
      {related(kit, 'reasoning', 'Mean reported reasoning', analysis.current.reasoning, analysis.baseline.reasoning, dispatch)}
    </Box>
    {pagedSelect(state,kit, dispatch, 'metric', 'Chart metric', metrics.map(value => ({ value, label: metricNames[value] })), metric)}
    {recent.requests ? action(kit, dispatch, 'show-distribution', 'Token distribution', { secondary: true }) : null}
    {supporting(kit, state, data, analysis, metric, shaky, dispatch)}
  </Box>;
}

function supporting(kit: Kit, state: PaneState, data: Trends, analysis: Analysis, metric: Metric, shaky: number, dispatch: Dispatch) {
  const { Box, Text } = kit;
  const { effort: coverage, allCurrent, allBaseline, annotations, levels } = analysis;
  const event = annotations.find(event => event.key === state.annotation);
  return <Box flexDirection="column" gap={1}>
    <Box flexDirection="column">
      <Text size="footnote" weight="semibold">Thinking evidence in the selected model</Text>
      <Text size="footnote" dimColor>{`${coverage.resolved} verified · ${coverage.observedOnly} observed only · ${coverage.conflicting} conflicting · ${coverage.unknown} unknown`}</Text>
      {shaky > 0 ? <Box flexWrap="wrap" gap={1}>
        {analysis.current.requests || state.trend.evidence !== 'verified'
          ? action(kit, dispatch, 'evidence:observed', 'Analyze observed levels', { active: state.trend.evidence === 'observed' }) : null}
        {action(kit, dispatch, 'evidence:verified', 'Verified levels', { active: state.trend.evidence === 'verified' })}
        {analysis.modelCurrent.requests ? action(kit, dispatch, 'unresolved:current', 'Current unresolved') : null}
        {analysis.modelBaseline.requests ? action(kit, dispatch, 'unresolved:baseline', 'Previous unresolved') : null}
      </Box> : null}
    </Box>
    {annotations.length ? <Box flexDirection="column">
      {pagedSelect(state,kit, dispatch, 'annotation', 'Changes', [{ value: '', label: `${annotations.length} recorded observations` },
        ...annotations.map(item => ({ value: item.key, label: `${date(item.at)} · ${eventName(item)}` }))], state.annotation ?? '')}
      {event && state.drawer === 'changes' ? annotationDetails(kit, event, dispatch) : null}
    </Box> : null}
    {levels.length && state.trend.evidence !== 'unresolved' ? <Box flexDirection="column">
      {action(kit, dispatch, 'show-levels', 'Compare thinking levels', { active: state.drawer === 'levels' })}
      {(state.drawer === 'levels' || analysis.individual) ? levels.map((row, index) => <Box flexDirection="column">
        <Text weight="medium" tabular>{`${effort(row.effort)} · ${metricValue(row.current.value, metric, true)} (n=${row.current.n}) · previous ${metricValue(
          row.baseline.value, metric, true)} (n=${row.baseline.n})`}</Text>
        <Box flexWrap="wrap" gap={1}>
          <Text size="caption" dimColor>{delta(row.baseline.value, row.current.value, metric)}</Text>
          {row.current.n ? action(kit, dispatch, `level:${index}-current`, 'Current requests') : null}
          {row.baseline.n ? action(kit, dispatch, `level:${index}-baseline`, 'Previous requests') : null}
        </Box>
      </Box>) : null}
    </Box> : null}
    <Box flexDirection="column">
      <Text size="footnote" weight="semibold">All selected work · mixed models and thinking levels</Text>
      <Text tabular>{`${metricValue(allCurrent.value, metric, true)} · previous ${metricValue(allBaseline.value, metric, true)} · ${delta(allBaseline.value, allCurrent.value, metric)}`}</Text>
      <Text size="caption" dimColor>{`Current ${sample(allCurrent, metric)} · previous ${sample(allBaseline, metric)}`}</Text>
      <Box flexWrap="wrap" gap={1}>
        {allCurrent.n ? action(kit, dispatch, 'mixture:current', 'Current samples') : null}
        {allBaseline.n ? action(kit, dispatch, 'mixture:baseline', 'Previous samples') : null}
      </Box>
    </Box>
    {analysis.individual ? action(kit, dispatch, 'show-import', 'Import history', { secondary: true }) : null}
    {state.drawer === 'distribution' ? <Box flexDirection="column">
      {(['current', 'baseline'] as const).map(side => {
        const stats = data.summary.comparable[side];
        const row = (label: string, sum: number | null, n: number, median: number | null, p95: number | null) =>
          <Text size="footnote" tabular>{`${label} · ${number(sum)} total · n=${n}${n > 1
            ? ` · median ${number(median)} · p95 ${number(p95)}` : ''}`}</Text>;
        return <Box flexDirection="column">
          <Text weight="medium">{side === 'current' ? 'Current period' : 'Previous period'}</Text>
          {row('Output', stats.output_tokens, stats.output_usage, stats.median_output, stats.p95_output)}
          {row('Processed', stats.processed_tokens, stats.complete_usage, stats.median_processed, stats.p95_processed)}
          {row('Exact reasoning', stats.known_reasoning, stats.exact_reasoning, stats.median_reasoning, stats.p95_reasoning)}
        </Box>;
      })}
    </Box> : null}
  </Box>;
}
