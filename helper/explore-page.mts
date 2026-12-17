import {explain,labels,routes,type Picked} from '../core/explore.ts'
import {builder,cap,diff,fmt,type Builder} from './blocks.mts'
import {friendly,paths,type Population} from './population.mts'
import {buckets} from './calendar.mts'
import {change,group,measure} from './measures.mts'
import type {Fact} from './facts.mts'
import {investigate} from './investigate.mts'
export type Inventory={sources:Record<string,unknown>[],issues:Record<string,unknown>[],saved:Record<string,unknown>[],unfinished:number,platform:string,write:number}
const monthDay=new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',timeZone:'UTC'})
// "Nov 7 – Dec 6, 2026" for two calendar days given as YYYY-MM-DD.
export function span(a:string,b:string){
 const md=(d:string)=>monthDay.format(Date.parse(d+'T00:00Z'))
 return a.slice(0,4)===b.slice(0,4)?md(a)+' – '+md(b)+', '+b.slice(0,4):md(a)+', '+a.slice(0,4)+' – '+md(b)+', '+b.slice(0,4)
}
const days=(r:{a:string,b:string})=>Math.round((Date.parse(r.b)-Date.parse(r.a))/86400000)+1
export function context(b:Builder,p:Population){
 const {q,dates,selected,both}=p,{text,note,go,pick,field,gap}=b
 const projects=paths(q)
 pick('Model','model',[...new Set([...p.models,...(q.model?[q.model]:[])])].map(m=>[m,friendly(m)]),q.model||'',{line:'pick'})
 const ordered=[...new Set([...p.model.map(r=>r.level),...(q.level?[q.level]:[])])].filter(x=>x!=='*')
 const rank=(s:string)=>['low','medium','high','xhigh','max'].indexOf(s.toLowerCase())
 ordered.sort((a,b)=>(rank(a)<0?99:rank(a))-(rank(b)<0?99:rank(b))||a.localeCompare(b))
 pick('Thinking','level',[['*','All levels'],...ordered.map(l=>[l,cap(l)])],q.level||'*',{line:'pick'})
 go('Filters','filters',{},{tone:'secondary',line:'pick'})
 const scope=[projects.length===1?projects[0]||'Unknown path':projects.length?projects.length+' project paths':'All projects',
   q.origin==='main'?'Main agent':q.origin||'All origins',q.source,q.verified&&'Verified levels only',q.position,q.coverage&&'Reasoning '+q.coverage]
 const level=q.level&&q.level!=='*'?cap(q.level):''
 const share=level?(q.auto?level+' is the most used recorded level, ':level+': ')+fmt(selected[1].length)+' of '+fmt(both[1].length)+' recent requests'
   :fmt(selected[1].length)+' recent requests'
 note([...scope.filter(Boolean),share].join(' · '))
 if(q.exclude)note('Excluded days in '+q.zone+': '+q.exclude.split(',').join(', '))
 if(q.sources&&q.sources!=='[]')note('Selected local sources: '+JSON.parse(q.sources).join(', '))
 gap()
 field('Recent',span(dates.recent.a,dates.recent.b)+(dates.recent.b===dates.today?' (today unfinished)':''))
 field('Earlier',dates.earlier?span(dates.earlier.a,dates.earlier.b):'Comparison off')
 field('Time zone',q.zone!,{line:'zone'})
 go('Change dates','dates',{},{tone:'secondary',line:'zone'})
 if(dates.earlier&&!selected[0].length)note('No matching earlier requests. Recent measurements remain available.')
 if(!selected[1].length){text('No recent requests match this selection.');go('Try all dates and levels','home',{period:'all',compare:'off',level:'*',auto:''},{tone:'secondary'})}
 gap()
}
const measured=['output','reasoning','processed','calls']
const tableLabel=(k:string)=>k==='calls'?'Tool calls requested':labels[k]!
// One computed sentence about the comparison, from whichever measures are available.
function headline(p:Population){
 const {dates,selected}=p
 const pct=(k:string)=>change(measure(selected[0],k).value,measure(selected[1],k).value).percent
 const amount=(v:number,noun:string)=>Math.abs(v)<0.05?'about as many '+noun:fmt(Math.abs(v),1)+'% '+(v>0?'more ':'fewer ')+noun
 const [reasoning,output,calls]=['reasoning','output','calls'].map(pct)
 const said=[reasoning!=null&&'reported '+amount(reasoning,'reasoning tokens'),output!=null&&'generated '+amount(output,'output tokens')].filter(Boolean)
 const e=dates.earlier!,next=Date.parse(e.b)+86400000===Date.parse(dates.recent.a)&&days(e)===days(dates.recent)
 const ref=next?'the previous '+days(e)+' days':span(e.a,e.b)
 if(!said.length&&calls==null)return 'Too few measurements to compare these periods.'
 return 'Compared with '+ref+', Claude '+(said.length?said.join(' and ')+' per model request.'+(calls==null?'':' It requested '+amount(calls,'tool calls')+' per request.')
   :'requested '+amount(calls!,'tool calls')+' per model request.')
}
function landing(b:Builder,p:Population){
 const {q,dates,selected}=p,{title,text,note,go,table}=b
 const compare=!!dates.earlier
 title(compare?'What changed?':'Recent usage')
 text(compare?headline(p):'Averages per model request, '+span(dates.recent.a,dates.recent.b)+'.')
 const rows:string[][]=[],missing:string[]=[]
 let gaps=[false,false]
 for(const k of measured){
   const [a,c]=selected.map(rs=>measure(rs,k))
   if(!a!.n&&!c!.n){missing.push(labels[k]!);continue}
   const d=['processed','output','reasoning'].includes(k)?0:2
   b.audit[tableLabel(k)]={earlier:a,recent:c,change:change(a!.value,c!.value)}
   rows.push(compare?[tableLabel(k),fmt(a!.value,d),fmt(c!.value,d),diff(a!.value,c!.value)]:[tableLabel(k),fmt(c!.value,d)])
   gaps=[gaps[0]||a!.covered<a!.selected,gaps[1]||c!.covered<c!.selected]
 }
 if(rows.length)table('Per model request',compare?['Per model request','Earlier','Recent','Change']:['Per model request','Recent'],rows)
 const counts=compare?fmt(selected[0].length)+' earlier and '+fmt(selected[1].length)+' recent requests.':fmt(selected[1].length)+' recent requests.'
 const gap=compare&&gaps[0]&&gaps[1]?'Some measurements are missing in both periods.':compare&&gaps[0]?'Some earlier measurements are missing.'
   :gaps[1]?'Some recent measurements are missing.':'Every measurement shown is available.'
 note(counts+' '+gap+(missing.length?' Not recorded here: '+missing.join(', ')+'.':''))
 go('View supporting requests','records',{},{tone:'primary',line:'act'})
 if(compare)go('Compare thinking levels','levels',{},{tone:'secondary',line:'act'})
 go('Measurement coverage','coverage',{},{tone:'secondary',line:'act'})
 if(q.exclude)go('Restore excluded days','home',{exclude:''},{tone:'secondary',line:'act'})
 if(!q.learned){note(explain,{line:'learn'});go('Got it','home',{learned:'1'},{tone:'secondary',line:'learn'})}
 b.gap()
 // A pane older than 0.7.6 opens the choice as soon as it is picked, and its button opens the first one.
 b.pick('Investigate','view',[...Object.entries(routes),['summary','Summary and save'],['saved','Saved investigations'],
   ['help','What counts as a request?']],'levels',{hold:true,line:'investigate'})
 go('Open','levels',{submit:'1'},{tone:'secondary',line:'investigate'})
}
export function describe(rows:Fact[]){
 const count=(key:'session'|'project')=>{
   const n=new Set(rows.flatMap(r=>r[key]??[])).size
   return n+' known '+(key==='session'?'conversation':'path')+(n===1?'':'s')+' ('+rows.filter(r=>!r[key]).length+' unattributed requests)'
 }
 return count('session')+' / '+count('project')
}
function trend(b:Builder,p:Population){
 const {q,dates,selected}=p,{title,pick,go,text,note,add,metric}=b
 const k=q.metric||'reasoning',name=k==='frequency'?q.tool||'':'',weekly=q.unit==='week'
 const ranges=dates.earlier?[dates.earlier,dates.recent]:[dates.recent]
 const rows=selected.flat(),byDay=group(rows,r=>r.day)
 const median=q.stat==='median'&&k!=='frequency'
 title((labels[k]||k)+(name?' / '+name:'')+' / '+(median?'Median':'Average'))
 pick('Interval','unit',[['day','Daily'],['week','Weekly']],q.unit||'day')
 if(k!=='frequency')pick('Statistic','stat',[['mean','Average'],['median','Median']],q.stat||'mean')
 const data=ranges.flatMap(r=>buckets(r,weekly).map(bucket=>{
   const included=[...byDay].flatMap(([d,v])=>d>=bucket.date&&d<=bucket.end?v:[])
   const m=measure(included,k,name)
   return {...bucket,included,ids:m.ids,value:median?m.median:m.value,n:m.n}
 }))
 const index=Math.max(0,data.findIndex(d=>d.date===(q.point||data.filter(d=>d.n).at(-1)?.date)))
 const point=data[index]!
 q.point=point.date
 if(!point.n)note(point.included.length?'Requests exist, but this measure is missing.':'No recorded requests')
 b.audit.buckets=data.map(({included,...d})=>d)
 add('plot',labels[k]!,{points:data.map(({included,ids,...d})=>d),selected:point.date})
 pick('Inspect','point',data.map(d=>[d.date,d.date+(weekly?' to '+d.end+(Date.parse(d.end)-Date.parse(d.date)<518400000?' (partial week)':''):'')+' / '+fmt(d.value)]),point.date)
 if(index)go('Previous date','trend',{point:data[index-1]!.date})
 if(index+1<data.length)go('Next date','trend',{point:data[index+1]!.date})
 text(point.date+' to '+point.end+' / '+fmt(point.value)+' / '+point.n+' of '+point.included.length+' measured')
 text(describe(point.included))
 go('Requests behind this value','bucket',{date:point.date,until:point.end})
 for(const key of ['output','reasoning']){const m=measure(point.included,key);note(labels[key]+' mean '+fmt(m.value)+' ('+m.n+' measured)')}
 go(weekly?'Inspect days this week':'Investigate this day',weekly?'week':'day',{date:point.date,until:point.end})
 go('Show full period','trend',{point:''})
 go('Inspect changes near this date','changes',{near:point.date})
 title('Distribution across both periods')
 metric(selected,k,labels[k],name)
 for(const [i,rs] of selected.entries()){
   if(!i&&!dates.earlier)continue
   const m=measure(rs,k,name)
   text((i?'Recent':'Earlier')+' / '+m.n+' measured / average '+fmt(m.value))
   if(k!=='frequency')note('Min '+fmt(m.min)+' / Median '+fmt(m.median)+' / p90 '+fmt(m.p90)+' / p95 '+fmt(m.p95)+' / Max '+fmt(m.max))
 }
 note('Median is the middle measured request. At p90, about 90% are at or below that value.')
 go('Compare projects','projects',{projectMetric:k});go('Main agent versus subagents','origins',{projectMetric:k});go('See observations','changes')
}
export function render(p:Population,inventory:Inventory){
 const {q,all,selected,dates}=p,b=builder(q),{blocks,title,text,note,go,input,pick,metric,records}=b
 const status=inventory.sources.some(s=>s.pending||s.requested)?'Indexing local history. Results may change.'
   :fmt(all.length)+' requests in local history'+(inventory.issues.length?' · '+inventory.issues.length+' source issues':'')
 const standalone=['settings','session','saved','help','request','conversation'].includes(q.view!)
 if(!all.length&&!standalone){
   title('Reading local Claude Code history')
   text('Results appear as requests are saved. Collection continues in the background.')
   go('View collection status','settings')
 }else{
 if(!standalone)context(b,p)
 switch(q.view){
 case 'home':landing(b,p);break
 case 'coverage':{
   const ks=measured.filter(k=>selected.some(rs=>measure(rs,k).n)),compare=!!dates.earlier
   // A detail page replaces these blocks with the records behind one measure.
   if(q.detail){for(const k of ks)metric(selected,k);break}
   title('Measurement coverage')
   note('Each average uses only the requests that recorded that measure.')
   const share=(m:ReturnType<typeof measure>)=>fmt(m.covered)+' of '+fmt(m.selected)
   b.table('Measured requests',compare?['Measured requests','Earlier','Recent']:['Measured requests','Recent'],ks.map(k=>{
     const [a,c]=selected.map(rs=>measure(rs,k))
     return compare?[tableLabel(k),share(a!),share(c!)]:[tableLabel(k),share(c!)]
   }))
   note('Open a measure to see the requests behind its averages.')
   for(const k of ks)go(tableLabel(k),'coverage',{detail:labels[k]!,recordPage:'0'},{tone:'secondary',line:'open'})
   break
 }
 case 'levels':{
   const k=q.response||'reasoning'
   title('Across recorded thinking levels')
   pick('Average per request','response',[['reasoning','Reported reasoning tokens'],['output','Output tokens']],k)
   note('Some levels are confirmed. Others come from recorded settings.')
   go('View evidence','evidence')
   const order=['low','medium','high','xhigh','max']
   const rank=(s:string)=>order.includes(s.toLowerCase())?order.indexOf(s.toLowerCase()):99
   for(const [level,rs] of [...p.levels].sort(([x],[y])=>rank(x)-rank(y)||x.localeCompare(y))){
     const pair=p.pair(rs)
     metric(pair,k,cap(level))
     if(!pair[1].length)note('No recent requests')
     go('Inspect '+cap(level),'trend',{level,auto:'',metric:k,point:q['point_'+k]||''})
   }
   break
 }
 case 'trend':trend(b,p);break
 case 'bucket':{
   const rows=selected.flat().filter(r=>r.day>=q.date!&&r.day<=q.until!)
   const m=measure(rows,q.metric||'reasoning',q.metric==='frequency'?q.tool:'')
   title(q.date+' through '+q.until+' / '+labels[m.metric])
   records(rows,new Set(m.ids));break
 }
 case 'evidence':
   title('Where thinking levels came from')
   for(const [key,rs] of group(p.model,r=>r.level+' / '+r.evidence)){
     const [a,c]=p.pair(rs);if(a.length+c.length)b.row(key,a.length,c.length)
   }
   go(q.verified?'Include recorded settings':'Use verified levels only','home',{verified:q.verified?'':'1'});break
 case 'filters':{
   const list=[...new Set(all.map(r=>r.project??''))].sort()
   pick('Project','path',[['*','All projects'],...list.map(x=>[JSON.stringify([x]),x||'Unknown path'])],q.paths||'*')
   pick('Origin','origin',[['','All origins'],['main','Main agent'],['subagent','Subagents'],['unknown','Unknown'],['auxiliary','Auxiliary']])
   const roots:string[]=q.sources?JSON.parse(q.sources):q.source?[q.source]:[]
   go('Use all local sources','filters',{sources:'',source:''})
   for(const s of inventory.sources){
     const root=String(s.root),on=roots.includes(root)
     go((on?'Remove source / ':'Include source / ')+root,'filters',{source:'',sources:JSON.stringify(on?roots.filter(x=>x!==root):[...roots,root])})
   }
   pick('Evidence','verified',[['','All recorded levels'],['1','Verified only']])
   pick('Request position','position',[['','Any'],['first','First recorded step'],['later','Later steps'],['unknown','Position unknown']])
   pick('Reasoning count','coverage',[['','Any'],['known','Known'],['missing','Missing']])
   go('Review thinking evidence','evidence')
   for(const d of p.excluded)go('Restore '+d,'filters',{exclude:[...p.excluded].filter(x=>x!==d).join(',')})
   go('Use these filters','home');go('Reset filters','home',{paths:'',sources:'',source:'',origin:'',verified:'',position:'',coverage:'',exclude:'',level:'',auto:''});break
 }
 case 'dates':
   for(const [period,label] of [['7','Last 7 days'],['30','Last 30 days'],['all','All retained history']] as const)go(label,'home',{period,compare:'equal'})
   go('Previous equal calendar period','home',{compare:'equal'});go('Turn comparison off','home',{compare:'off'})
   input('Recent start','start',dates.recent.a);input('Recent through','end',dates.recent.b)
   go('Use recent dates','home',{period:'custom',compare:q.compare==='off'?'off':'equal',submit:'1'})
   input('Earlier start','from',dates.earlier?.a);input('Earlier through','through',dates.earlier?.b)
   go('Use both date ranges','home',{period:'custom',compare:'custom',submit:'1'});break
 case 'records':records(selected.flat().reverse());break
 case 'request':{
   const r=p.turnRows.find(r=>String(r.id)===q.id)
   if(!r){text('Request unavailable in this snapshot.');break}
   title(r.model+' / '+cap(r.level)+' / '+r.evidence)
   text(r.end==null?'Undated':p.cal.instant(r.end))
   text(fmt(r.output)+' output / '+fmt(r.reasoning)+' reasoning / '+fmt(r.processed)+' processed')
   text('Other output / '+fmt(measure([r],'other').value))
   text('Uncached '+fmt(r.input)+' / cache creation '+fmt(r.write)+' / cache reads '+fmt(r.read))
   title('Tools and outcomes')
   if(!r.tools.length)note(r.complete?'No tools requested':'Tool list unavailable')
   for(const t of r.tools)note(t.name+' / '+t.outcome+' / '+(t.ms==null?'time unknown':t.ms+' ms'))
   title('Conversation and context')
   if(r.session)go('Open historical conversation','conversation',{session:r.session})
   if(r.session)go('Surrounding requests','surrounding',{session:r.session})
   if(r.project)go('Investigate this project','home',{paths:JSON.stringify([r.project])})
   go('Investigate this origin','home',{origin:r.scope})
   title('Original identifiers and evidence')
   for(const [key,v] of Object.entries(r))note(key+'   '+(v==null?'Unknown':JSON.stringify(v)))
   break
 }
 default:investigate(b,p,inventory)
 }
 if(q.detail)blocks.splice(0,blocks.length,...b.details)
 // The tools page offers saving among its own choices.
 else if(routes[q.view!]&&q.view!=='tools'||['day','trend','outcomes','origins','timing'].includes(q.view!))
   go('Summary and save','summary',{question:q.view!})
 }
 if(q.view!=='settings'){b.gap();note(status,{line:'status'});go('Details','settings',{},{tone:'secondary',line:'status'})}
 return {blocks,audit:b.audit}
}
