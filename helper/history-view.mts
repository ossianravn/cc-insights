import {isDeepStrictEqual} from 'node:util';
import {createHash} from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { dayMs, isoDay, midnight, thinkingGroup, type HistorySelection } from '../core/history.ts';
import { measure, metrics, type Measurement, type Metric } from '../core/trends.ts';
import { sources } from './discovery.mts';
import { transaction } from './ledger.mts';
import { requestPerformance } from './request-performance.mts';

type Row=Measurement & {
  model:string; session_id:string|null; project:string|null; scope:string; effort:string|number|null;
  observed_effort:string|number|null; effort_state:string; version:string|null; settings:string|null;
  assignment_marker:string|null; assignment_observed_at:number|null; assignment_source:string|null;
  assignment_match:string|null; assignment_state:string|null; assignment_association:string|null;
  assignment_cache_at:number|null; configuration_observed_at:number|null; group:string;
};
function distribution(rows:Row[],metric:Metric) {
  const values=rows.flatMap(r=>{
    const value=measure([r],metric).value;
    return value==null?[]:[value];
  }).sort((a,b)=>a-b);
  const percentile=(p:number)=>values[Math.ceil(values.length*p)-1]??null;
  return {...measure(rows,metric),median:percentile(.5),p90:percentile(.9)};
}
function markers(rows:Row[]) {
  const last=new Map<string,string>();
  const events:{at:number;kind:string;value:string}[]=[];
  function add(kind:string,at:number|null,value:string|null) {
    if (at==null || !value || last.get(kind)===value) return;
    last.set(kind,value);
    events.push({at,kind,value});
  }
  for (const r of rows) {
    add('Client',r.ended_at,r.version);
    add('Configuration',r.configuration_observed_at,r.settings);
    add('Assignment',r.assignment_observed_at,JSON.stringify({
      marker:r.assignment_marker,state:r.assignment_state,source:r.assignment_source,match:r.assignment_match,
      cache:r.assignment_cache_at==null?null:new Date(r.assignment_cache_at).toISOString(),
      association:r.assignment_association??'No verified request association'
    }));
  }
  return events.sort((a,b)=>b.at-a.at);
}

export function history(db:DatabaseSync,q:HistorySelection,includeRows=false,now=Date.now()) {
  if (!metrics.includes(q.metric) || !['7','30','all','custom'].includes(q.period) ||
      !['all','effective'].includes(q.thinking)) throw Error('Invalid history selection');
  return transaction(db,()=>{
    const inventory=sources(db);
    const issues=db.prepare('SELECT root,path,issue FROM history_files WHERE issue IS NOT NULL ORDER BY root,path LIMIT 50').all();
    const all=db.prepare(`SELECT r.id,r.session_id,r.scope,COALESCE(r.reported_model,r.requested_model,'(unknown)') model,
      observed_project_path project,observed_client_version version,r.started_at,r.ended_at,
      input_tokens,cache_read_tokens,cache_write_tokens,output_tokens,processed_tokens,reasoning_tokens,
      r.effort,observed_effort,effort_state,settings,configuration_observed_at,assignment_marker,
      assignment_observed_at,assignment_source,assignment_match,assignment_state,assignment_association,
      assignment_cache_at,r.identity_source,r.transcript_row_id,log.source_path,log.message_id,log.provider_request_id,
      (? IS NULL OR EXISTS(SELECT 1 FROM transcript_origins o JOIN history_files f ON f.path=o.path
        WHERE o.transcript_id=COALESCE(r.transcript_row_id,link.transcript_id) AND f.root=?)) belongs
      FROM analyzed_requests r JOIN ledger_request_ids k ON k.id=r.id
      LEFT JOIN transcript_native_links link ON link.native_id=k.native_id
      LEFT JOIN transcript_responses log ON log.id=COALESCE(r.transcript_row_id,link.transcript_id)
      ORDER BY r.ended_at,r.id`).all(q.source??null,q.source??null) as unknown as (Row & {belongs:number})[];
    const dated=all.filter(r=>r.ended_at!=null);
    const first=dated[0]?.ended_at??null,last=dated.at(-1)?.ended_at??null;
    const tomorrow=midnight(isoDay(now))+dayMs;
    const end=q.period==='custom'?midnight(q.end??'')+dayMs:q.period==='all'&&last!=null?midnight(isoDay(last))+dayMs:tomorrow;
    const start=q.period==='custom'?midnight(q.start??''):q.period==='all'?midnight(isoDay(first??now)):end-Number(q.period)*dayMs;
    if (start>=end) throw Error('The end date must be on or after the start date.');
    const scoped=dated.filter(r=>r.belongs && (!q.project||r.project===q.project) && (!q.origin||r.scope===q.origin));
    const inPeriod=(r:Row)=>r.ended_at>=start && r.ended_at<end;
    const catalog=new Map<string,{model:string;count:number;total:number}>();
    for (const r of all) if (!catalog.has(r.model)) catalog.set(r.model,{model:r.model,count:0,total:0});
    for (const r of scoped) {
      const item=catalog.get(r.model)!;
      item.total++;
      if (inPeriod(r)) item.count++;
    }
    const models=[...catalog.values()].sort((a,b)=>b.count-a.count||b.total-a.total||a.model.localeCompare(b.model));
    const model=q.model && catalog.has(q.model)?q.model:models[0]?.model;
    const split=q.compare?q.boundary??start:start;
    if (split<start || split>=end) throw Error('Choose a comparison boundary inside the interval.');
    const earlier=q.compare && q.boundary==null?start-(end-start):start;
    const population=scoped.filter(r=>r.model===model && r.ended_at>=earlier && r.ended_at<end);
    for (const r of population) r.group=thinkingGroup(r);
    const kept=population.filter(r=>q.thinking==='all'||r.group.endsWith(' · effective'));
    const rows=kept.filter(inPeriod);
    const events=markers(rows);
    const attempts=db.prepare(`SELECT count(*) attempts,count(json_extract(usage,'$.output')) known,
      sum(json_extract(usage,'$.output')) output FROM transcript_responses WHERE stop_reason IS NULL
      AND reported_model=? AND observed_at>=? AND observed_at<?`).get(model??null,start,end);
    if (includeRows || ['calls','errors','turns'].includes(q.metric)) {
      const perf=requestPerformance(db,kept.map(r=>r.id));
      for (const r of kept) r.performance=perf.get(r.id);
    }
    const groups=summarize(kept,rows,q,split);
    const digest=createHash('sha256');
    for (const r of kept) digest.update(JSON.stringify(r));
    const fingerprint=digest.digest('hex');
    const toolNames=q.metric==='calls'||q.metric==='errors'?db.prepare(`
      WITH selected AS MATERIALIZED (
        SELECT id,session_id,agent_id,proposed_tools,transcript_row_id FROM ledger_requests
        WHERE id IN (SELECT value FROM json_each(?))
      ), named AS (
        SELECT p.name FROM selected s JOIN transcript_tool_proposals p ON p.response_id=s.transcript_row_id
        UNION ALL
        SELECT t.name FROM selected s JOIN json_each(s.proposed_tools) p JOIN tool_calls t
        ON t.session_id=s.session_id AND t.agent_id IS s.agent_id AND t.tool_use_id=p.value
        WHERE s.transcript_row_id IS NULL
      ) SELECT name,count(*) n FROM named WHERE name IS NOT NULL GROUP BY name ORDER BY n DESC LIMIT 20
    `).all(JSON.stringify(rows.map(r=>r.id))):[];
    const selected=rows.filter(r=>(!q.group||r.group===q.group)&&(!q.date||isoDay(r.ended_at)===q.date)).reverse();
    const page=Math.max(0,Math.floor(q.page??0));
    const projects=[...new Set(all.flatMap(r=>r.project?[r.project]:[]))].sort();
    return {version:2,timezone:'UTC',selection:{...q,model},start,end,split,earlier,first,last,models,model,groups,
      inventory,issues,events,attempts,projects,fingerprint,toolNames,requests:all.length,undated:all.length-dated.length,
      conversations:new Set(all.flatMap(r=>r.session_id?[r.session_id]:[])).size,
      excluded:population.filter(inPeriod).length-rows.length,count:rows.length,selected:selected.length,
      records:selected.slice(page*10,page*10+10),rows:includeRows?selected:undefined,
      comparisonRows:includeRows&&q.compare?kept:undefined};
  },'read');
}
export type HistoryResult=ReturnType<typeof history>;

function summarize(kept:Row[],rows:Row[],q:HistorySelection,split:number) {
  return [...new Set(kept.map(r=>r.group))].sort().map(label=>{
    const members=rows.filter(r=>r.group===label);
    const daily=new Map<string,Row[]>();
    for (const r of members) {
      const day=isoDay(r.ended_at);
      if (!daily.has(day)) daily.set(day,[]);
      daily.get(day)!.push(r);
    }
    const before=kept.filter(r=>r.group===label&&r.ended_at<split);
    return {label,summary:distribution(members,q.metric),
      baseline:q.compare?measure(before,q.metric):null,
      current:q.compare?measure(members.filter(r=>r.ended_at>=split),q.metric):null,
      points:[...daily].map(([day,list])=>({day,...measure(list,q.metric)})),
      totals:['output','processed','reasoning'].map(m=>({metric:m,...measure(members,m as Metric)})),
      tools:members.reduce((t,r)=>{
        if (r.performance) for (const k of Object.keys(t) as (keyof typeof t)[]) t[k]+=r.performance[k];
        return t;
      },{proposals:0,succeeded:0,errors:0,denied:0,other:0,unresolved:0})};
  });
}

export function replayHistory(data:HistoryResult) {
  const {comparisonRows,selection,start,end,earlier,split}=data;
  if (data.version!==2 || data.timezone!=='UTC' || !selection.compare || !comparisonRows)
    throw Error('Expected an exported History comparison.');
  const ids=new Set<number>();
  for (const row of comparisonRows) {
    if (ids.has(row.id)||row.model!==selection.model||row.ended_at<earlier||row.ended_at>=end||
        row.group!==thinkingGroup(row)||(selection.thinking==='effective'&&!row.group.endsWith(' · effective')))
      throw Error('Inconsistent comparison membership.');
    ids.add(row.id);
  }
  const rows=comparisonRows.filter(r=>r.ended_at>=start);
  const groups=summarize(comparisonRows,rows,selection,split);
  return {matchesExport:isDeepStrictEqual(groups,data.groups),groups};
}
