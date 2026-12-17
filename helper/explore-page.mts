import {brief,explain,labels,previous,routes,type Picked} from '../core/explore.ts'
import {builder,cap,diff,fmt,type Builder} from './blocks.mts'
import {byLevel,friendly,paths,type Population} from './population.mts'
import {change,group,measure} from './measures.mts'
import type {Fact} from './facts.mts'
import {dayByDay} from './day-page.mts'
import {investigate} from './investigate.mts'
import {reasoning} from './reasoning-page.mts'
import {record,request} from './request-page.mts'
export type Inventory={sources:Record<string,unknown>[],issues:Record<string,unknown>[],saved:Record<string,unknown>[],unfinished:number,platform:string,write:number}
const monthDay=new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',timeZone:'UTC'})
// "Nov 7 – Dec 6, 2026" for two calendar days given as YYYY-MM-DD.
export function span(a:string,b:string){
 const md=(d:string)=>monthDay.format(Date.parse(d+'T00:00Z'))
 return a.slice(0,4)===b.slice(0,4)?md(a)+' – '+md(b)+', '+b.slice(0,4):md(a)+', '+a.slice(0,4)+' – '+md(b)+', '+b.slice(0,4)
}
const days=(r:{a:string,b:string})=>Math.round((Date.parse(r.b)-Date.parse(r.a))/86400000)+1
export function context(b:Builder,p:Population){
 const {q,dates,selected,both}=p,{text,note,go,pick,gap}=b
 const projects=paths(q)
 pick('Model','model',[...new Set([...p.models,...(q.model?[q.model]:[])])].map(m=>[m,friendly(m)]),q.model||'',{line:'pick'})
 const ordered=[...new Set([...p.model.map(r=>r.level),...(q.level?[q.level]:[])])].filter(x=>x!=='*').sort(byLevel)
 pick('Thinking','level',[['*','All levels'],...ordered.map(l=>[l,cap(l)])],q.level||'*',{line:'pick'})
 go('Filters','filters',{},{tone:'secondary',line:'pick'})
 const scope=[projects.length===1?projects[0]||'Unknown path':projects.length?projects.length+' project paths':'All projects',
   q.origin==='main'?'Main agent':q.origin||'All origins',q.source,q.verified&&'Verified levels only',q.position,q.coverage&&'Reasoning '+q.coverage]
 const level=q.level&&q.level!=='*'?cap(q.level):''
 const requests=dates.earlier?' recent requests':' requests'
 const share=level?(q.auto?level+' is the most used recorded level, ':level+': ')+fmt(selected[1].length)+' of '+fmt(both[1].length)+requests
   :fmt(selected[1].length)+requests
 note([...scope.filter(Boolean),share].join(' · '))
 if(q.sources&&q.sources!=='[]')note('Selected local sources: '+JSON.parse(q.sources).join(', '))
 gap()
 when(b,p)
 if(q.exclude){
   note('Left out: '+q.exclude.split(',').map(d=>brief(d,d,dates.today)).join(', '),{line:'without'})
   go('Put back',q.view!,{exclude:''},{tone:'secondary',line:'without'})
 }
 if(dates.earlier&&!selected[0].length)note('No matching requests in the earlier period.')
 if(!selected[1].length){text('No matching requests in these dates.');go('Show all dates and levels','home',{period:'all',compare:'equal',level:'*',auto:''},{tone:'secondary'})}
 gap()
}
// The two periods on display: how they are chosen, and the days that gives.
function when(b:Builder,p:Population){
 const {q,first,dates:{recent,earlier,today}}=p,n=days(recent),before=first<recent.a
 const counts:Record<string,number>={}
 for(const r of p.rows)counts[r.day]=(counts[r.day]??0)+1
 const presets=[['1','Today'],['yesterday','Yesterday'],['7','Last 7 days'],['14','Last 14 days'],['30','Last 30 days'],['90','Last 90 days'],['all','All history']]
 // A period longer than the whole history shows nothing that All history does not.
 b.pick('Period','period',[...presets.filter(([v])=>v===q.period||!(Number(v)>days({a:first,b:today}))),
   ...(q.period==='custom'?[['custom',brief(recent.a,recent.b,today)]]:[])],q.period,{line:'dates',choose:'recent',
   calendar:{first,today,recent:[recent.a,recent.b],earlier:earlier?[earlier.a,earlier.b]:null,compare:q.alone?'equal':q.compare!,counts}})
 if(before)b.pick('Compared with','compare',[['equal',previous(n,recent.a===today)],
   ...(q.compare==='custom'&&earlier?[['custom',brief(earlier.a,earlier.b,today)]]:[]),['off','Nothing']],q.compare,{line:'dates',choose:'earlier'})
 const shown=brief(recent.a,recent.b,today)+(recent.b!==today?'':n>1?' (today so far)':' (so far)')
 b.note([earlier?'Recent: '+shown:shown,earlier&&'Earlier: '+brief(earlier.a,earlier.b,today),
   first>(earlier??recent).a&&'History starts '+brief(first,first,today),q.zone!==p.local&&'Days in '+q.zone].filter(Boolean).join(' · '),{key:'dates'})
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
 const ref=next?days(e)>1?'the previous '+days(e)+' days':'the day before':span(e.a,e.b)
 if(!said.length&&calls==null)return 'Too few measurements to compare these periods.'
 return 'Compared with '+ref+', Claude '+(said.length?said.join(' and ')+' per model request.'+(calls==null?'':' It requested '+amount(calls,'tool calls')+' per request.')
   :'requested '+amount(calls!,'tool calls')+' per model request.')
}
function landing(b:Builder,p:Population){
 const {q,dates,selected}=p,{title,text,note,go,table}=b
 const compare=!!dates.earlier
 title(compare?'What changed?':'Average usage')
 text(compare?headline(p):'What one model request took on average, '+span(dates.recent.a,dates.recent.b)+'.')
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
 if(rows.length)table('Per model request',compare?['Per model request','Earlier','Recent','Change']:['Per model request','Average'],rows)
 const counts=compare?fmt(selected[0].length)+' earlier and '+fmt(selected[1].length)+' recent requests.':fmt(selected[1].length)+' requests.'
 const gap=compare&&gaps[0]&&gaps[1]?'Some measurements are missing in both periods.':compare&&gaps[0]?'Some earlier measurements are missing.'
   :gaps[1]?'Some '+(compare?'recent ':'')+'measurements are missing.':'Every measurement shown is available.'
 note(counts+' '+gap+(missing.length?' Not recorded here: '+missing.join(', ')+'.':''))
 go('View supporting requests','records',{},{tone:'primary',line:'act'})
 if(compare)go('Compare thinking levels','levels',{},{tone:'secondary',line:'act'})
 go('Measurement coverage','coverage',{},{tone:'secondary',line:'act'})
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
export function render(p:Population,inventory:Inventory){
 const {q,all,selected,dates}=p,b=builder(q),{blocks,title,text,note,go,pick,metric,records}=b
 const status=inventory.sources.some(s=>s.pending||s.requested)?'Indexing local history. Results may change.'
   :fmt(all.length)+' requests in local history'+(inventory.issues.length?' · '+inventory.issues.length+' source issues':'')
 const standalone=['settings','session','saved','help','request','record','conversation'].includes(q.view!)
 if(!all.length&&!standalone){
   title('Reading local Claude Code history')
   text('Results appear as requests are saved. Collection continues in the background.')
   go('View collection status','settings')
 }else{
 if(!standalone)context(b,p)
 switch(q.view){
 case 'home':case 'dates':landing(b,p);break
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
 case 'levels':reasoning(b,p);break
 case 'trend':dayByDay(b,p);break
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
 case 'records':records(selected.flat().reverse());break
 case 'request':request(b,p);break
 case 'record':record(b,p);break
 default:investigate(b,p,inventory)
 }
 if(b.details.length)blocks.splice(0,blocks.length,...b.details)
 // These pages offer saving among their own choices.
 else if(routes[q.view!]&&!['levels','tokens','tools'].includes(q.view!)||['outcomes','origins','timing'].includes(q.view!))
   go('Summary and save','summary',{question:q.view!})
 }
 if(q.view!=='settings'){b.gap();note(status,{line:'status'});go('Details','settings',{},{tone:'secondary',line:'status'})}
 return {blocks,audit:b.audit}
}
