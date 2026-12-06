import {explain,labels,routes,type Picked} from '../core/explore.ts'
import {builder,cap,diff,fmt,type Builder} from './blocks.mts'
import {friendly,paths,type Population} from './population.mts'
import {buckets} from './calendar.mts'
import {group,measure} from './measures.mts'
import type {Fact} from './facts.mts'
import {investigate} from './investigate.mts'
export type Inventory={sources:Record<string,unknown>[],issues:Record<string,unknown>[],saved:Record<string,unknown>[],unfinished:number,platform:string,write:number}
export function context(b:Builder,p:Population){
 const {q,dates,selected,both}=p,{text,note,go,pick}=b
 const projects=paths(q)
 pick('Model','model',[...new Set([...p.models,...(q.model?[q.model]:[])])].map(m=>[m,friendly(m)+' / '+fmt(p.counts.get(m)?.length??0)]))
 text((projects.length===1?projects[0]||'Unknown path':projects.length?projects.length+' project paths':'All projects')+
   ' / '+(q.origin==='main'?'Main agent':q.origin||'All origins')+(q.source?' / '+q.source:'')+(q.verified?' / Verified only':'')+
   (q.position?' / '+q.position:'')+(q.coverage?' / reasoning '+q.coverage:''))
 if(q.exclude)note('Excluded days in '+q.zone+' / '+q.exclude)
 if(q.sources&&q.sources!=='[]')note('Selected local sources / '+JSON.parse(q.sources).join(', '))
 go('Filters','filters')
 const range=(r:typeof dates.recent)=>r.a+' to '+r.b
 text('Recent   '+range(dates.recent)+(dates.recent.b===dates.today?' (today unfinished)':''))
 text(dates.earlier?'Earlier   '+range(dates.earlier):'Comparison off')
 if(dates.earlier&&!selected[0].length)note('No matching earlier requests. Recent measurements remain available.')
 go(q.zone+' / Change dates or comparison','dates')
 const ordered=[...new Set([...p.model.map(r=>r.level),...(q.level?[q.level]:[])])].filter(x=>x!=='*')
 const rank=(s:string)=>['low','medium','high','xhigh','max'].indexOf(s.toLowerCase())
 ordered.sort((a,b)=>(rank(a)<0?99:rank(a))-(rank(b)<0?99:rank(b))||a.localeCompare(b))
 pick('Recorded thinking','level',[['*','All levels'],...ordered.map(l=>[l,cap(l)])],q.level||'*')
 note((q.auto?'Most used known level when selected. ':'')+fmt(selected[1].length)+' of '+fmt(both[1].length)+' recent model requests'+
   (dates.earlier?' / '+fmt(selected[0].length)+' of '+fmt(both[0].length)+' earlier':''))
 if(!selected[1].length){text('No recent requests match this selection.');go('Try all dates and levels','home',{period:'all',compare:'off',level:'*',auto:''})}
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
 const status=inventory.sources.some(s=>s.pending||s.requested)?'Indexing. Results may change.':inventory.issues.length?'Partial history / '+inventory.issues.length+' issues':'Local history'
 const standalone=['settings','session','saved','help','request','conversation'].includes(q.view!)
 if(!all.length&&!standalone){
   title('Reading local Claude Code history')
   text('Results appear as requests are saved. Collection continues in the background.')
   go('View collection status','settings')
 }else{
 if(!standalone)context(b,p)
 switch(q.view){
 case 'home':{
   title(dates.earlier?'What changed?':'Recent usage')
   const [a,c]=selected.map(rs=>measure(rs,'output'))
   if(c!.value!=null)text(cap(q.level==='*'?'All levels':q.level||'Selected')+' averaged '+fmt(c!.value,0)+' output tokens per request'+
     (a!.value==null?'.':' ('+diff(a!.value,c!.value)+' from '+fmt(a!.value,0)+').'))
   note('Averages per model request. Open a measured count to see the records.')
   const unavailable=[]
   for(const k of ['output','reasoning','processed','calls']){
     if(selected.some(rs=>measure(rs,k).n))metric(selected,k)
     else unavailable.push(labels[k])
   }
   if(unavailable.length){note('No measurements here for '+unavailable.join(', ')+'.');go('Check measurement coverage','help')}
   go('Compare thinking levels','levels')
   if(q.exclude)go('Restore excluded days','home',{exclude:''})
   if(!q.learned){note(explain);go('Got it','home',{learned:'1'})}
   title('Investigate')
   for(const [v,label] of Object.entries(routes))go(label,v)
   go('Summary and save','summary');go('Saved investigations','saved');go('What counts as a request?','help')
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
 else if(routes[q.view!]||['day','trend','outcomes','origins','timing'].includes(q.view!))
   go('Summary and save','summary',{question:q.view!})
 }
 if(q.view!=='settings')go(status+' / Details','settings')
 return {blocks,audit:b.audit}
}
