import {explain,labels} from '../core/explore.ts'
import {fmt,cap,diff,type Builder} from './blocks.mts'
import {population,type Population} from './population.mts'
import {describe,type Inventory} from './explore-page.mts'
import {tokens} from './token-analysis.mts'
import {projects,origins,mix,weights} from './project-analysis.mts'
import {results,timing,affected} from './tool-analysis.mts'
import {tools,tool} from './tool-pages.mts'
import {timeline,day,eventDetail,unusual} from './timeline.mts'
import {group,measure,turns} from './measures.mts'
import {shift} from './calendar.mts'
function summary(b:Builder,p:Population){
 const {q,selected}=p,{title,text,note,go,metric,input}=b
 title(q.title||'What the records show')
 if(q.question)b.note('Investigation / '+q.question+(q.tool?' / '+q.tool:''))
 for(const k of ['output','reasoning','processed','calls']){
   const [a,c]=metric(selected,k)
   note('Median '+fmt(a.median)+' to '+fmt(c.median)+' / p90 '+fmt(a.p90)+' to '+fmt(c.p90))
 }
 title('What affects the comparison?')
 const k=q.projectMetric||'reasoning',m=mix(selected,k,k==='frequency'?q.tool:'')
 b.audit.weights=m.paths
 if(m.shared.length){
   text(labels[k]+' fell in '+m.lower+' of '+m.shared.length+' shared paths and rose in '+m.higher+'.')
   if(k!=='frequency')b.row('Holding recent project frequency constant',m.adjusted[0]!,m.adjusted[1]!)
 }else note('No paths measured in both periods for '+labels[k]+'.')
 go('Inspect project weights','projects')
 for(const [origin,rs] of group(selected.flat(),r=>r.scope)){
   const pair=p.pair(rs)
   for(const key of ['output','reasoning']){
     const [a,c]=pair.map(rows=>measure(rows,key))
     text((origin==='main'?'Main agent':origin)+' / '+labels[key]+' '+diff(a!.value,c!.value)+' ('+a!.n+' then '+c!.n+' measured)')
   }
 }
 go('Inspect origins','origins')
 for(const [level,rs] of p.levels){
   const pair=p.pair(rs),a=measure(pair[0],'reasoning'),c=measure(pair[1],'reasoning')
   if(a.n&&c.n)text(cap(level)+' reasoning / '+diff(a.mean,c.mean)+' ('+a.n+' then '+c.n+' measured)')
 }
 go('Compare thinking levels','levels',{response:'reasoning'})
 if(q.question==='tools'||q.question==='outcomes'){
   metric(selected,'frequency',(q.tool||'All tools')+' calls per 100 requests',q.tool)
   metric(selected,'failure','Recorded failures (%)',q.tool)
   go('Inspect tool outcomes','outcomes')
 }
 if(q.question==='tokens')go('Inspect component contributions','tokens')
 if(q.date&&['day','trend'].includes(q.question||''))go('Inspect concentration on '+q.date,'day')
 const flags=unusual(p)
 b.audit.flags=flags
 for(const f of flags.filter(f=>f.flagged).reverse().slice(0,3))go(f.date+' / unusual '+labels[f.k]+' / '+f.candidate.n+' measured','day',{date:f.date,metric:f.k})
 go('Inspect changes and reference days','changes')
 title('What remains unresolved?')
 note('Task difficulty may differ. Token counts cannot establish answer quality or a model change.')
 if(!selected.flat().some(r=>r.association))note('No supported assignment link in this selection.')
 go('Inspect selected requests','records')
 if(q.snapshot){
   go('Export saved JSON and text','summary',{operation:'export'})
   go('Refresh as a new saved revision','summary',{operation:'update'})
 }else{
   input('Investigation title','title')
   note('Saved locally. Replay includes the full local usage snapshot, including paths and identifiers outside the selection. Review before sharing.')
   go('Save investigation','summary',{operation:'save',submit:'1'})
 }
 go('Saved investigations','saved',{snapshot:''})
}
function conversation(b:Builder,p:Population){
 const {q,all}=p,live=q.view==='session',id=live?q.active:q.session
 const rows=all.filter(r=>id&&r.session===id),latest=rows.at(-1)
 b.title(live?'This conversation':'Historical conversation')
 if(!latest){b.text('No finalized requests recorded for this conversation yet.');b.go('Check collection','settings');return}
 b.note(id+' / '+rows[0]!.day+' to '+latest.day)
 b.text('Latest recorded request / '+latest.model+' / '+latest.level+' ('+latest.evidence+')')
 const assignment=p.turnRows.filter(r=>r.session===id&&r.marker).sort((a,c)=>c.assignment!-a.assignment!)[0]
 b.note(assignment?'Latest observed assignment '+assignment.marker+' / '+p.cal.instant(assignment.assignment!):'No recorded assignment marker')
 b.title('Full conversation / '+rows.length+' requests')
 b.text('Processed '+fmt(measure(rows,'processed').total)+' / output '+fmt(measure(rows,'output').total)+' / reported reasoning '+fmt(measure(rows,'reasoning').total))
 for(const [outcome,calls] of group(rows.flatMap(r=>r.tools),t=>t.outcome))b.note(outcome.replaceAll('_',' ')+' / '+calls.length+' calls')
 for(const [key,rs] of group(rows,r=>[r.model,r.level,r.scope==='main'?'Main agent':r.scope].join(' / '))){
   b.text(key+' / '+rs.length+' requests')
   for(const k of ['processed','output','reasoning','calls','completed','duration','failure']){
     const m=measure(rs,k)
     b.note(labels[k]+' '+fmt(k==='failure'?m.value:m.total)+' / '+m.covered+' of '+rs.length+' requests measured')
   }
   const r=rs[0]!
   b.go('Explore this model and level','home',{model:r.model,level:r.level,auto:'',date:''})
   const last=rs.filter(t=>t.turn).at(-1)
   if(last){
     const members=p.turnRows.filter(t=>t.session===id&&t.agent===last.agent&&t.turn===last.turn)
     b.note('Latest linked turn / '+members.length+' linked steps / '+(last.turnMs==null?'completion unavailable':fmt(last.turnMs/1000)+' seconds'))
   }
 }
 const ref=live?population(all,{...q,model:latest.model,level:latest.level},p.now):p
 const d=live?'':q.date||all.find(r=>String(r.id)===q.id)?.day
 const recent=!(d&&d<ref.dates.recent.a),period=ref.selected[recent?1:0]
 const slice=period.filter(r=>r.session===id&&(!d||r.day===d)),ids=new Set(slice.map(r=>r.id))
 const range=recent?ref.dates.recent:ref.dates.earlier
 b.title('Selected slice versus the rest')
 b.note(ref.q.model+' / '+ref.q.level+' / '+range?.a+' through '+range?.b+' '+q.zone+' / '+(d||'whole selected period'))
 for(const k of ['output','reasoning','processed'])b.metric([period.filter(r=>!ids.has(r.id)),slice],k)
 b.pick('Full conversation','activity',[['recent','Most recent'],['largest','Largest output'],['tools','Tool activity']],q.activity||'recent')
 b.records(q.activity==='tools'?rows.filter(r=>r.tools.length):q.activity==='largest'?[...rows].sort((a,c)=>(c.output??-1)-(a.output??-1)):rows.reverse())
}
function settings(b:Builder,p:Population,i:Inventory){
 const {title,text,note,go,input,pick,page}=b,dated=p.all.filter(r=>r.end!=null)
 title('Local history / '+i.platform)
 note('Each installation reads its own local Claude profile. Windows and WSL histories stay separate.')
 text(fmt(p.all.length)+' finalized requests / '+describe(p.all))
 if(dated.length)note(p.cal.instant(dated[0]!.end!)+' through '+p.cal.instant(dated.at(-1)!.end!))
 note((p.all.length-dated.length)+' undated / '+i.unfinished+' unfinished transcript responses outside totals')
 for(const s of i.sources){
   text(String(s.root));note(s.files+' files found / '+s.processed+' processed / '+s.pending+' paths queued / '+s.issues+' issues')
   note('Last completed pass '+(s.completed?p.cal.instant(Number(s.completed)):'Pending'))
 }
 note('Last durable capture write '+(i.write?p.cal.instant(i.write):'Unknown'))
 go('Scan now or retry','settings',{operation:'scan'})
 input('Additional local transcript folder','root');go('Add source','settings',{operation:'add',submit:'1'})
 for(const issue of page(i.issues))note(issue.path+' / '+issue.issue)
 title('Calendar and data')
 pick('Time zone','zone',[...new Set(['UTC',p.q.zone!,...Intl.supportedValuesOf('timeZone')])].map(z=>[z]))
 note('Changing zone keeps excluded calendar dates and recalculates their boundaries.')
 go('Collection and measurement help','help');go('Saved investigations and exports','saved')
 input('New SQLite backup path','destination');go('Back up local history','settings',{operation:'backup',submit:'1'})
 title('All recorded models')
 for(const [model,rs] of page([...p.catalog]))go(model+' / '+fmt(rs.length),'home',{model,level:'',auto:''})
}
export function investigate(b:Builder,p:Population,i:Inventory){
 const {q}=p
 switch(q.view){
 case 'settings':return settings(b,p,i)
 case 'summary':return summary(b,p)
 case 'conversation':case 'session':return conversation(b,p)
 case 'surrounding':{
   const list=p.all.filter(r=>r.session===q.session),at=list.findIndex(r=>String(r.id)===q.id)
   b.title('Nearby requests in conversation order')
   b.records(list.slice(Math.max(0,at-2),at+3));return
 }
 case 'tokens':return tokens(b,p)
 case 'tools':return tools(b,p)
 case 'tool':return tool(b,p)
 case 'outcomes':return results(b,p)
 case 'affected':return affected(b,p)
 case 'timing':return timing(b,p)
 case 'projects':return projects(b,p)
 case 'weights':return weights(b,p)
 case 'origins':return origins(b,p)
 case 'changes':return timeline(b,p)
 case 'event':return eventDetail(b,p)
 case 'day':return day(b,p)
 case 'week':
   b.title(q.date+' through '+q.until)
   for(let d=q.date!;d<=q.until!;d=shift(d,1))b.go(d,'day',{date:d})
   return
 case 'reference':{
   const f=unusual(p).find(x=>x.date===q.date&&x.k===q.referenceMetric)
   b.title('Reference days, including history outside the selection')
   b.records(p.all,new Set(f?.reference.flatMap(x=>x.ids)));return
 }
 case 'turn':{
   const members=p.turnRows.filter(r=>JSON.stringify([r.session,r.agent,r.turn])===q.turnKey)
   b.title('All linked steps in completion order')
   b.note('The turn belongs to its completion date. Only steps matching the model, level and filters count.')
   for(const r of members)b.go((p.turnIds.has(r.id)?'Matching':'Other')+' / '+r.day+' / step '+r.step,'request',{id:String(r.id)})
   return
 }
 case 'saved':
   b.title('Saved investigations')
   if(!i.saved.length)b.text('Open Summary and save from Explore to keep a local copy.')
   for(const s of b.page(i.saved))b.go(s.title+' / '+p.cal.instant(Number(s.created))+(s.parent?' / new revision':''),'summary',{open:String(s.id)})
   b.note('Earlier comparison files retain their original methods. Use list-comparisons, export-comparison and replay-comparison in the local helper. Old exports cannot prove whether missing tool lists were empty.')
   return
 case 'help':
   b.title('What can I learn here?');b.text(explain)
   b.text('Only finalized steps enter comparisons. Missing counts stay unknown. A measured zero counts. Thinking settings can be observed without proof of the applied level. Reasoning tokens are separately reported.')
   b.text('A cached assignment marker is a clue. Insights checks model, organisation, entry point and age. A matching observation within 24 hours before a request supports an inference. Missing, stale or ambiguous evidence cannot confirm an active assignment.')
   b.text('Timing needs both boundaries. Turns need linked steps and a completion. A tool request can be denied or have no recorded result.')
   b.text('Insights stores usage metadata locally. Unique files, bytes read, charges, allowance use and answer quality need other evidence. Prompts and private reasoning text are outside this ledger.')
   b.go('Check live collection','settings')
 }
}
