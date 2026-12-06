import {isoDay} from '../core/history';
import {metricNames,metrics} from '../core/trends';
import {action,delta,metricValue,number,pagedSelect,toolSummary,when,type Dispatch,type Kit,type PaneLayout} from './pane-ui';
import type {PaneState} from './pane-state';
import {historyChart} from './history-chart';

export function historyPane(kit:Kit,state:PaneState,layout:PaneLayout,dispatch:Dispatch) {
  const {Box,Text,Svg,Input}=kit;
  const view=state.history,d=view.data,q=view.query;
  const button=(key:string,label:string)=>action(kit,dispatch,'h:'+key,label,
    {hotkey:layout.terminal&&key==='panel:records'?'v':undefined});
  const panel=(key:string,label:string)=>button('panel:'+key,view.panel===key?'Close '+label:label);
  const pick=(key:string,label:string,items:string[],value?:string,all?:string)=>
    pagedSelect(state,kit,dispatch,'h:'+key,label,[...(all?[{value:'*',label:all}]:[]),
      ...items.map(value=>({value,label:value==='main'?'Main agent':value}))],value||'*');
  const warning=<Box flexDirection="column">
    {view.error?<Text>{'Could not refresh. '+view.error+(view.at?' · Showing '+when(view.at):'')}</Text>:null}
    {view.scanError?<Text>{'Scan failed. '+view.scanError}</Text>:null}
    {state.notice?<Text>{state.notice}</Text>:null}
    {view.loading&&!d?<Text dimColor>Reading saved history…</Text>:null}
    {view.error?button('reset','Reset filters and retry'):null}
  </Box>;
  if (!d) return warning;
  const busy=d.inventory.some(s=>s.pending||s.requested);
  const issues=d.inventory.reduce((n,s)=>n+Number(s.issues),0);
  const files=d.inventory.reduce((n,s)=>n+Number(s.files),0);
  const status=busy?'Indexing':!files?'No transcripts found':issues?'Partial history':'Scan complete';
  const metric=d.selection.metric,fmt=(v:number|null)=>metricValue(v,metric,true);
  const chart=historyChart(d,layout.columns);
  const svg=!layout.terminal&&Svg&&chart.series.length>0;
  const assignment=d.events.find(e=>e.kind==='Assignment');
  const utc=(at:number)=>new Date(at).toISOString().slice(0,19).replace('T',' ')+' UTC';
  const page=q.page??0;
  const nav=<Box flexDirection="row" flexWrap="wrap" gap={1}>
    {panel('sources','Sources')}{panel('filters','Filters')}{button('open','Refresh')}
  </Box>;
  const header=<Box flexDirection="column">
    {warning}
    <Text>{`${status} · ${files} files found · ${d.inventory.length} sources${issues?' · '+issues+' issues':''}`}</Text>
    {busy?<Text dimColor>{d.inventory.reduce((n,s)=>n+Number(s.pending),0)+' paths queued so far'}</Text>:null}
    <Text size="footnote">{`${number(d.requests)} requests · ${d.projects.length} projects · ${d.conversations} conversations`}</Text>
    {d.first!=null&&d.last!=null?<Text size="footnote">{`Saved ${isoDay(d.first)} – ${isoDay(d.last)} UTC · ${d.undated} undated`}</Text>:null}
    {nav}
  </Box>;
  if (view.panel==='sources') return <Box flexDirection="column">{header}
    {d.inventory.map(s=><Text key={String(s.root)}>{String(s.root)+' · '+s.files+' files · '+s.pending+' queued paths · last pass '+when(Number(s.completed)||null)}</Text>)}
    {d.issues.map(i=><Text key={String(i.root)+String(i.path)}>{String(i.path)+' · '+i.issue}</Text>)}
    {issues>d.issues.length?<Text>Showing the first 50 issues</Text>:null}
    {button('scan','Scan now / retry')}
    <Input key="source-path" label="Additional transcript folder" value={view.root??''} placeholder="Absolute path"
      onInput={v=>{view.root=v;}} onSubmit={v=>{view.root=v;void dispatch('h:add');}}/>
    {button('add','Add source and scan')}
    <Text>Choose a local Claude folder on this operating system. Windows and WSL histories stay separate. Removing logs leaves saved usage available.</Text>
  </Box>;
  if (view.panel==='records') return <Box flexDirection="column">{warning}
    {button('panel:records','Back to History')}
    <Text>{d.model+' · '+number(d.selected)+' matching requests · UTC'}</Text>
    {pick('group','Thinking',d.groups.map(g=>g.label),q.group,'All selected groups')}
    {pick('date','Date',[...new Set(d.groups.flatMap(g=>g.points.map(p=>p.day)))].sort(),q.date,'Entire interval')}
    {q.date?d.groups.filter(g=>!q.group||g.label===q.group).map(g=>
      <Text key={g.label}>{g.label+' · '+fmt(g.points.find(p=>p.day===q.date)?.value??null)}</Text>):null}
    {d.records.map((r,i)=>action(kit,dispatch,'record:'+r.id,
      new Date(r.ended_at).toISOString().slice(0,16)+' · '+r.group+' · '+number(r.output_tokens)+' output',
      {hotkey:layout.terminal?String((i+1)%10):undefined}))}
    <Box flexDirection="row">{page?button('page:'+(page-1),'Previous'):null}
      {(page+1)*10<d.selected?button('page:'+(page+1),'Next'):null}{button('export','Export selection')}</Box>
  </Box>;
  return <Box flexDirection="column" gap={layout.terminal?0:.5}>
    {header}
    {view.panel==='filters'?<Box flexDirection="column">
      {pick('origin','Origin',['main','subagent','unknown'],q.origin,'All origins')}
      {pick('source','Transcript source',d.inventory.map(s=>String(s.root)),q.source,'All sources including native')}
      {pick('project','Project',d.projects,q.project,'All projects')}
      {pick('thinking','Thinking evidence',['all','effective'],q.thinking)}
      {button('reset','Reset filters')}
    </Box>:null}
    {pagedSelect(state,kit,dispatch,'h:model','Model',[{value:'*',label:'Most used automatically'},
      ...d.models.map(m=>({value:m.model,label:m.model+' · '+number(m.count)}))],d.model)}
    {pagedSelect(state,kit,dispatch,'h:period','Dates',[{value:'7',label:'Last 7 days'},{value:'30',label:'Last 30 days'},
      {value:'all',label:'All retained dates'},{value:'custom',label:'Custom dates'}],q.period)}
    {view.panel==='dates'?<Box flexDirection="column">
      <Input key="from" label="From UTC" placeholder="YYYY-MM-DD" value={state.customStart} onInput={v=>{state.customStart=v;}} onSubmit={v=>{state.customStart=v;}}/>
      <Input key="through" label="Through UTC" placeholder="YYYY-MM-DD" value={state.customEnd} onInput={v=>{state.customEnd=v;}} onSubmit={v=>{state.customEnd=v;}}/>
      {button('apply','Apply dates')}
    </Box>:null}
    {pagedSelect(state,kit,dispatch,'h:metric','Daily mean',metrics.map(value=>({value,label:metricNames[value]+
      (value==='errors'||value==='turns'?'':' per request')})),q.metric)}
    <Text>{isoDay(d.start)+' – '+isoDay(d.end-1)+' UTC'+(chart.peak?' · scale 0–'+fmt(chart.peak):'')}</Text>
    {q.origin||q.project||q.source?<Text>{[q.origin,q.project,q.source].filter(Boolean).join(' · ')}</Text>:null}
    {q.thinking==='effective'?<Text>{d.count+' effective · '+d.excluded+' excluded'}</Text>:null}
    {!d.count?<Box flexDirection="column"><Text>No matching dated requests. Check sources or widen the selection.</Text>
      {button('period:all','Show all retained dates')}{button('reset','Clear filters')}</Box>:null}
    {svg&&Svg?<Svg source={chart.svg} alt="Daily means by thinking evidence. Dots show measured days. Dashed lines mark observations."/>:null}
    {svg&&d.events.length?<Text size="caption" dimColor>Dashed lines mark observations in Changes.</Text>:null}
    {!svg&&chart.compressed?<Text dimColor>Each column shows the highest daily mean in that span.</Text>:null}
    <Text mono dimColor>Thinking · mean · covered / requests</Text>
    {d.groups.map((g,i)=><Box key={g.label} flexDirection="column">
      <Text mono color={chart.series[i]?.color as `#${string}`}>{g.label+' · '+fmt(g.summary.value)+' · '+number(g.summary.covered)+' / '+number(g.summary.requests)}</Text>
      {!svg?<Text mono>{'│'+chart.series[i]?.bars+'│'}</Text>:null}
      {g.baseline&&g.current?<Text>{fmt(g.baseline.value)+' → '+fmt(g.current.value)+' · '+delta(g.baseline.value,g.current.value,metric)}</Text>:null}
      {metric==='calls'||metric==='errors'?<Text>{toolSummary(g.tools)+' · '+g.tools.proposals+' proposed'}</Text>:null}
    </Box>)}
    {q.compare?<Text>{'Earlier '+isoDay(d.earlier)+' to '+new Date(d.split).toISOString()+' (exclusive), then through '+isoDay(d.end-1)}</Text>:null}
    <Box flexDirection="row" flexWrap="wrap" gap={1}>
      {button('panel:records','View requests')}{panel('details','Totals')}{panel('changes','Changes')}
      {button('compare',q.compare?'End comparison':'Compare previous period')}{button('export','Export')}
    </Box>
    {view.panel==='details'?<Text>{'Separately, across all sources and origins for this model and interval, '+d.attempts?.attempts+
      ' unfinished transcript messages reported '+(d.attempts?.output??'unknown')+' output tokens across '+d.attempts?.known+' known values. These may be provisional.'}</Text>:null}
    {view.panel==='details'&&d.toolNames.length?<Text>{'Most frequent named proposals · '+d.toolNames.map(t=>t.name+' '+t.n).join(' · ')}</Text>:null}
    {view.panel==='details'?d.groups.map(g=><Box key={g.label} flexDirection="column">
      <Text>{g.label+' · median '+fmt(g.summary.median)+' · p90 '+fmt(g.summary.p90)}</Text>
      {g.totals.map(t=><Text key={t.metric}>{t.metric+' · '+number(t.sum)+' recorded · '+t.covered+'/'+t.requests}</Text>)}
      <Text>Open a request for input and cache counts. File bytes, retries and budgets lack reliable coverage.</Text>
    </Box>):null}
    {view.panel==='changes'?<Box flexDirection="column">
      <Text>{assignment?'Latest selected assignment observation · '+utc(assignment.at)+' '+assignment.value:'No assignment observation in this selection.'}</Text>
      <Text>Observed values can vary across projects. Select an observation to compare before and after.</Text>
      {d.events.filter(e=>e.at>=d.start&&e.at<d.end).map((e,i)=>action(kit,dispatch,'h:boundary:'+e.at+':'+i,utc(e.at)+' '+e.kind+' · '+e.value))}
    </Box>:null}
  </Box>;
}
