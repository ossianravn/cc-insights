import type {DatabaseSync} from 'node:sqlite'
import {paired} from './measures.mts'
export type Tool={id:string,name:string,outcome:string,native?:string,reported?:string,ms?:number,
 // Tokens Claude wrote to make the call, and tokens its result added to the context.
 written?:number,returned?:number
}
export type Fact={
 id:number,session:string|null,agent:string|null,step:number|null,turn:string|null,finish:number|null,turnMs:number|null,gap:number,
 model:string,scope:string,project:string|null,version:string|null,entry:string|null,roots:string[],path:string|null,
 start:number|null,end:number|null,effort:string|number|null,observed:string|number|null,state:string,level:string,evidence:string,
 input:number|null,write:number|null,read:number|null,output:number|null,reasoning:number|null,processed:number|null,
 complete:boolean,tools:Tool[],day:string,settings:string|null,configuration:number|null,assignment:number|null,
 marker:string|null,cache:number|null,match:string|null,association:string|null,source:string|null,issue:string|null,
 assignmentState?:string|null,assignmentId?:number|null,assignmentEnvironment?:string|null,snapshotId?:number|null,
 conflicts:string,identity:string,message:string|null,provider:string|null,reasoningSource:string|null,
 completion?:string|null,requested?:string|null,record?:string|null
}
export function classify(r:Pick<Fact,'state'|'effort'|'observed'>){
 if(r.state==='conflict')return {level:'Conflicting',evidence:'conflicting'}
 const v=r.effort??r.observed
 if(v==null)return {level:'Unknown',evidence:'unknown'}
 if(r.state.includes('inferred'))return {level:'Inferred '+v,evidence:'inferred'}
 return {level:String(v),evidence:r.effort!=null?'verified':'observed'}
}
export function outcome(native?:string,reported?:string){
 if(!native||native==='unresolved')return reported||'unresolved'
 if(!reported||native===reported||reported==='reported_error'&&['denied','execution_error'].includes(native))return native
 return 'conflict'
}
const sql=`SELECT r.id,r.session_id session,r.agent_id agent,r.step_index step,r.turn_id turn,t.ended_at finish,t.duration_ms turnMs,
 t.reason turnReason,(EXISTS(SELECT 1 FROM capture_gaps g WHERE g.session_id=r.session_id) OR
 EXISTS(SELECT 1 FROM model_steps z WHERE z.session_id=r.session_id AND z.turn_id=r.turn_id
 AND z.agent_key=coalesce(r.agent_id,'') AND z.stop_reason IS NULL)) gap,
 coalesce(r.reported_model,r.requested_model,'Unknown') model,r.requested_model requested,r.scope,
 r.observed_project_path project,r.observed_client_version version,coalesce(c.entrypoint,r.observed_entrypoint) entry,
 l.source_path path,l.message_id message,l.provider_request_id provider,l.source_record_id record,
 r.started_at start,r.ended_at end,coalesce(r.effort,CASE WHEN ne.source='request_boundary' THEN n.effort END) effort,
 coalesce(r.observed_effort,json_extract(l.effort,'$')) observed,r.effort_state state,
 r.input_tokens input,r.cache_write_tokens write,r.cache_read_tokens read,r.output_tokens output,r.reasoning_tokens reasoning,
 r.processed_tokens processed,r.reasoning_source reasoningSource,r.reasoning_issue issue,l.conflicts conflicts,
 r.identity_source identity,r.stop_reason completion,r.settings,r.configuration_observed_at configuration,r.assignment_observed_at assignment,
 r.assignment_observation_id assignmentId,d.config_observation_id configurationId,o.snapshot_id snapshotId,
 a.environment assignmentEnvironment,a.organization assignmentOrganization,a.model assignmentModel,a.entrypoint assignmentEntry,
 r.assignment_marker marker,r.assignment_cache_at cache,r.assignment_match AS "match",r.assignment_association association,
 r.assignment_source source,r.assignment_state assignmentState,r.prior_context_tokens priorContext,
 l.id archive,c.complete,n.proposed_tools nativeTools,np.names,np.complete nativeComplete,r.proposed_tools proposals,
 (SELECT json_group_array(DISTINCT f.root) FROM transcript_origins o JOIN history_files f ON f.path=o.path WHERE o.transcript_id=l.id) roots
 FROM analyzed_requests r JOIN ledger_request_ids k ON k.id=r.id
 LEFT JOIN transcript_native_links x ON x.native_id=k.native_id
 LEFT JOIN transcript_responses l ON l.id=coalesce(r.transcript_row_id,x.transcript_id)
 LEFT JOIN proposal_coverage c ON c.response_id=l.id
 LEFT JOIN requests n ON n.id=k.native_id LEFT JOIN native_effort_evidence ne ON ne.native_id=n.id
 LEFT JOIN request_diagnostics d ON d.native_id=k.native_id
 LEFT JOIN native_proposals np ON np.native_id=k.native_id
 LEFT JOIN config_observations o ON o.id=d.config_observation_id
 LEFT JOIN assignment_observations a ON a.id=r.assignment_observation_id
 LEFT JOIN turns t ON t.session_id=r.session_id AND t.turn_id=r.turn_id AND t.agent_key=coalesce(r.agent_id,'')
 ORDER BY r.ended_at,r.id`
const context=(r:Fact)=>r.input==null||r.write==null||r.read==null?null:r.input+r.write+r.read
// Characters recorded for the calls of one request: what Claude wrote for each, what each returned, and the text beside them.
type Sizes={wrote:(number|null)[],got:(number|null)[],text:number}
// The wrapping around every call and every result takes some tokens as well.
const wrapping=60,perToken=2.3
function divide(tokens:number,sizes:(number|null)[],beside=0){
 const total=sizes.reduce<number>((n,v)=>n+v!+wrapping,beside)
 return sizes.map(v=>Math.round(tokens*(v!+wrapping)/total))
}
// Token counts belong to whole requests, so the calls of one request share them by the characters each call held.
function measureCalls(rows:Fact[],sizes:Map<Fact,Sizes>){
 const last=new Map<string,Fact>()
 for(const next of rows){
   const own=sizes.get(next)
   if(own&&paired(next)&&own.wrote.every(v=>v!=null))
     divide(next.output!-next.reasoning!,own.wrote,own.text).forEach((v,i)=>{next.tools[i]!.written=v})
   if(!next.session||next.end==null)continue
   const key=JSON.stringify([next.session,next.agent,next.scope]),r=last.get(key),held=r&&sizes.get(r)
   last.set(key,next)
   // No source counts the tokens of a result. The same agent's next request holds everything this one held, plus
   // what Claude wrote and what its tools returned, so the rest of the growth is the results. A compacted context,
   // another model's tokens or a missing step would give a wrong difference, so those stay unknown.
   if(!held||r.model!==next.model||held.got.some(v=>v==null))continue
   if(r.turn&&r.turn===next.turn&&r.step!=null&&next.step!=null&&next.step!==r.step+1)continue
   const before=context(r),after=context(next)
   if(before==null||after==null||r.output==null||after-before<r.output)continue
   const added=after-before-r.output,expected=held.got.reduce<number>((n,v)=>n+v!+wrapping,0)/perToken
   // Growth far beyond what came back is something else, such as instructions sent again.
   if(added>3*(expected+200)&&added-expected>4000)continue
   divide(added,held.got).forEach((v,i)=>{r.tools[i]!.returned=v})
 }
 return rows
}
export function facts(db:DatabaseSync):Fact[]{
 const archived=db.prepare(`SELECT p.name,p.size wrote,max(t.size) got,min(t.outcome) lo,max(t.outcome) hi FROM transcript_tool_proposals p
 LEFT JOIN transcript_memberships m ON m.response_id=p.response_id
 LEFT JOIN transcript_tool_results t ON t.session_id=m.session_id AND t.agent_key=? AND t.tool_use_id=p.tool_use_id
 WHERE p.response_id=? AND p.tool_use_id=?`)
 const native=db.prepare('SELECT * FROM tool_calls LEFT JOIN execution_stage USING(session_id,tool_use_id) WHERE session_id=? AND agent_id IS ? AND tool_use_id=?')
 const proposals=db.prepare('SELECT tool_use_id FROM transcript_tool_proposals WHERE response_id=?')
 const beside=db.prepare('SELECT coalesce(sum(size),0) n FROM response_text WHERE response_id=?'),sizes=new Map<Fact,Sizes>()
 const rows=Array.from(db.prepare(sql).iterate(),raw=>{
   const {archive,nativeTools,proposals:ids,roots,complete,...rest}=raw
   const r=rest as unknown as Fact
   if(String(r.conflicts).includes('"effort"'))r.state='conflict'
   const live:string[]=JSON.parse(String(nativeTools??'[]'))
   const saved:string[]=archive==null?[]:nativeTools==null?JSON.parse(String(ids)):proposals.all(archive).map(p=>String(p.tool_use_id))
   const all=new Set<string>([...JSON.parse(String(ids)),...live,...saved])
   const names:string[]=JSON.parse(String(raw.names??'[]'))
   r.complete=archive==null?raw.nativeComplete===1:complete===1&&
     (nativeTools==null||all.size===new Set(live).size&&all.size===new Set(saved).size)
   const held:Sizes={wrote:[],got:[],text:0}
   r.tools=Array.from(all,id=>{
     const a=archive==null?undefined:archived.get(r.agent??'',archive,id),n=nativeTools==null?undefined:native.get(r.session,r.agent,id)
     const reported=a?.lo!==a?.hi?'conflict':a?.lo?String(a.lo):undefined
     const direct=n?.outcome==='execution_error'&&n.ran===0?'reported_error':n?.outcome?String(n.outcome):undefined
     held.wrote.push(a?.wrote==null?null:Number(a.wrote));held.got.push(a?.got==null?null:Number(a.got))
     if(a?.name&&n?.name&&a.name!==n.name)r.complete=false
     const ms=n&&n.ran!==0&&direct!=='denied'?Number(n.ended_at)-Number(n.started_at):-1
     return {id,name:String(n?.name??a?.name??names[live.indexOf(id)]??'Unknown tool'),native:direct,reported,outcome:outcome(direct,reported),ms:ms>=0?ms:undefined}
   })
   if(archive!=null&&r.complete&&r.tools.length){held.text=Number(beside.get(archive)!.n);sizes.set(r,held)}
   return Object.assign(r,classify(r),{roots:JSON.parse(String(roots)),day:''})
 })
 return measureCalls(rows,sizes)
}

// A transcript can cover an entire session without identifying a tool-free
// native step. Keep its native identity for turn accounting only.
export function turnSupport(db:DatabaseSync,canonical:Fact[]){
 const seen=new Set(canonical.map(r=>r.id))
 const extra:Fact[]=[]
 for(const row of db.prepare(`SELECT k.id,n.session_id session,n.agent_id agent,n.step_index step,n.turn_id turn,
   t.ended_at finish,t.duration_ms turnMs,t.reason turnReason,n.started_at start,n.ended_at end,
   EXISTS(SELECT 1 FROM capture_gaps g WHERE g.session_id=n.session_id) OR EXISTS(
     SELECT 1 FROM model_steps z WHERE z.session_id=n.session_id AND z.turn_id=n.turn_id
     AND z.agent_key=coalesce(n.agent_id,'') AND z.stop_reason IS NULL) gap,
   coalesce(n.reported_model,n.requested_model,'Unknown') model,
   CASE WHEN n.agent_id IS NULL THEN 'main' ELSE 'subagent' END scope,
   s.project_path project,s.client_version version,s.entrypoint entry,s.settings,c.observed_at configuration,
   CASE WHEN e.source='request_boundary' THEN n.effort END effort,
   coalesce(json_extract(e.observed_effort,'$'),n.effort) observed,coalesce(e.source,'legacy_observed') state,
   n.input_tokens input,n.cache_write_tokens write,n.cache_read_tokens read,n.output_tokens output,
   n.reasoning_tokens reasoning,n.processed_tokens processed,n.reasoning_issue issue,n.reasoning_source reasoningSource,
   a.observed_at assignment,a.marker,a.cache_at cache,a.match AS "match",a.source,a.state assignmentState,
   a.id assignmentId,a.environment assignmentEnvironment,c.snapshot_id snapshotId,
   n.stop_reason completion,n.proposed_tools proposals
   FROM requests n JOIN ledger_request_ids k ON k.native_id=n.id
   LEFT JOIN turns t ON t.session_id=n.session_id AND t.turn_id=n.turn_id AND t.agent_key=coalesce(n.agent_id,'')
   LEFT JOIN native_effort_evidence e ON e.native_id=n.id
   LEFT JOIN request_diagnostics d ON d.native_id=n.id
   LEFT JOIN config_observations c ON c.id=d.config_observation_id
   LEFT JOIN config_snapshots s ON s.id=c.snapshot_id
   LEFT JOIN assignment_observations a ON a.id=d.assignment_observation_id ORDER BY n.ended_at,k.id`).iterate()){
   if(seen.has(Number(row.id)))continue
   const r=row as unknown as Fact
   extra.push(Object.assign(r,classify(r),{identity:'Native turn evidence only',tools:[],roots:[],complete:false,day:'',
    association:null,path:null,message:null,provider:null,conflicts:''}))
 }
 return extra
}
