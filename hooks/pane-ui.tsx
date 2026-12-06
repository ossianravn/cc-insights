import type { ElementConstructor, EngineInterface, SvgProps } from 'claude-code';
import type { Measure, Metric, ToolCounts } from '../core/trends';
import type { Effort, Scope } from '../core/views';
import type { PaneState } from './pane-state';

export type Kit = Pick<ReturnType<EngineInterface['ui']['resolve']>, 'Box' | 'Text' | 'Button' | 'Select' | 'Input'> &
  { Svg?: ElementConstructor<SvgProps> };
export type PaneLayout = { columns: number; terminal: boolean };
export type Dispatch = (action: string) => Promise<void>;
export type Option = { value: string; label: string };

const exactNumber = new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 });
const compactNumber = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
const shortDate = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' });
const dateTime = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const clockTime = new Intl.DateTimeFormat('en', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

export function number(value: number | null, compact = false) {
  if (value === null) return 'Unavailable';
  return compact && Math.abs(value) >= 100_000 ? compactNumber.format(value) : exactNumber.format(value);
}

export function metricValue(value: number | null, metric: Metric, compact = false) {
  if (value === null) return 'Unavailable';
  if (metric === 'errors') return `${number(value * 100)}%`;
  if (metric === 'duration') return duration(value);
  return number(value, compact);
}

export function delta(previous: number | null, current: number | null, metric: Metric) {
  if (previous === null || current === null) return 'Change unavailable';
  const difference = current - previous;
  const arrow = difference > 0 ? '↑' : difference < 0 ? '↓' : '↔';
  const change = metric === 'errors' ? `${number(Math.abs(difference) * 100)} pp` : metricValue(Math.abs(difference), metric, true);
  const relative = previous === 0 ? 'percent change unavailable' : `${number(Math.abs(difference) / previous * 100)}%`;
  return `${arrow} ${change} · ${relative}`;
}

export function sample(data: Measure, metric: Metric) {
  const unit = metric === 'errors' ? ' known executions' : metric === 'turns' ? ' recorded turns' : '';
  return `n=${number(data.n)}${unit} · ${number(data.covered)}/${number(data.requests)} requests`;
}

export function duration(ms: number | null) {
  if (ms === null || ms < 0) return 'Unavailable';
  if (ms < 1_000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${number(Math.round(ms / 100) / 10)} s`;
  const minutes = Math.floor(ms / 60_000);
  return `${minutes}m ${Math.floor((ms % 60_000) / 1_000)}s`;
}

export function date(value: number, timeZone?: string) {
  return timeZone ? new Intl.DateTimeFormat('en', { timeZone, day: 'numeric', month: 'short', year: 'numeric' }).format(value)
    : shortDate.format(value);
}

export function when(value: number | null, short = false) {
  return value === null ? 'Unavailable' : (short ? clockTime : dateTime).format(value);
}

export function effort(value: Effort | undefined) {
  if (value == null) return 'Unknown';
  return typeof value === 'number' ? String(value) : value.charAt(0).toUpperCase() + value.slice(1);
}

export function scopeName(scope: Scope | null | undefined) {
  switch (scope) {
    case 'main': return 'Main thread';
    case 'subagent': return 'Recorded subagents';
    case 'unknown': return 'Unattributed';
    default: return 'All recorded scopes';
  }
}

export function toolSummary(activity: ToolCounts | null) {
  if (!activity) return 'Tool outcomes unavailable';
  const parts = [`${activity.succeeded} succeeded`, `${activity.errors} errors`];
  if (activity.denied) parts.push(`${activity.denied} denied`);
  if (activity.unresolved) parts.push(`${activity.unresolved} unresolved`);
  if (activity.other) parts.push(`${activity.other} other`);
  return activity.succeeded + activity.errors + activity.denied + activity.unresolved + activity.other === 0
    ? 'No recorded tool calls' : parts.join(' · ');
}

export function action({ Button }: Kit, dispatch: Dispatch, key: string, label: string, options: {
  hotkey?: string; active?: boolean; secondary?: boolean; major?: boolean;
} = {}) {
  // Desktop engines that predate button cards accept native labels.
  return <Button key={key} label={label} hotkey={options.hotkey} plain={options.major ? undefined : true}
    variant={options.major || options.active ? 'primary' : undefined} dimColor={options.secondary && !options.active}
    onPress={() => dispatch(key)} />;
}

export function select({ Select }: Kit, dispatch: Dispatch, key: string, label: string, options: Option[], value?: string) {
  if (!options.length) return null;
  const selected = options.find(option => option.value === value)?.value ?? options[0]?.value;
  return <Select key={key} label={label} options={options} value={selected}
    onSelect={picked => { void dispatch(`${key}:${picked}`); }} />;
}

export function narrow(layout: PaneLayout) {
  return layout.columns < (layout.terminal ? 68 : 54);
}

// Claude rejects the entire pane when any Select exceeds 64 entries.
export function pagedSelect(state: PaneState, kit: Kit, dispatch: Dispatch, key: string,
  label: string, options: Option[], value?: string) {
  if (options.length<=64) return select(kit,dispatch,key,label,options,value);
  const {Box,Input,Text,Button}=kit;
  const current=state.pickers[key]??{search:'',page:0};
  const pinned=options.filter((o,i)=>i===0||o.value===value);
  const term=current.search.trim().toLowerCase();
  const matches=options.filter(o=>!pinned.includes(o)&&o.label.toLowerCase().includes(term));
  const size=60, pages=Math.max(1,Math.ceil(matches.length/size));
  const page=Math.min(current.page,pages-1);
  function update(search:string,next:number) {
    state.pickers[key]={search,page:next};
    void dispatch('picker-refresh');
  }
  return <Box flexDirection="column">
    <Input key={key+'-search'} label={'Find '+label.toLowerCase()} value={current.search}
      placeholder="Type part of a name" onInput={s=>update(s,0)} onSubmit={s=>update(s,0)}/>
    {select(kit,dispatch,key,label,[...pinned,...matches.slice(page*size,(page+1)*size)],value)}
    <Box flexDirection="row" flexWrap="wrap" gap={1}>
      {page>0?<Button key={key+'-prev'} plain label="Previous" onPress={()=>update(current.search,page-1)}/>:null}
      <Text dimColor>{matches.length?'Page '+(page+1)+' of '+pages:'No other matches'}</Text>
      {page+1<pages?<Button key={key+'-next'} plain label="Next" onPress={()=>update(current.search,page+1)}/>:null}
      {term?<Button key={key+'-clear'} plain label="Clear search" onPress={()=>update('',0)}/>:null}
    </Box>
  </Box>;
}
