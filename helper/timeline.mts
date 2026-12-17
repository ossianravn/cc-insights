import {labels} from '../core/explore.ts'
import {fmt,type Builder} from './blocks.mts'
import {days,shift} from './calendar.mts'
import type {Fact} from './facts.mts'
import {distribution,group,measure,ofTool,sum,value} from './measures.mts'
import {inside,type Population} from './population.mts'
export function unusual(p:Population){
 const groups=group(p.rows,r=>r.day),flags=[]
 for(const k of ['output','reasoning','processed']){
   const series=[...groups].map(([date,rows])=>({date,m:measure(rows,k)}))
   for(const d of series){
     if(![p.dates.earlier,p.dates.recent].some(r=>r&&d.date>=r.a&&d.date<=r.b)||d.m.mean==null)continue
     const start=shift(d.date,-28)
     const ref=series.filter(x=>x.date>=start&&x.date<d.date&&x.date<p.dates.today&&x.m.mean!=null)
     const median=distribution(ref.map(x=>x.m.mean!)).median
     const mad=median==null?null:distribution(ref.map(x=>Math.abs(x.m.mean!-median))).median
     const threshold=median==null||mad==null?null:Math.max(3*1.4826*mad,.25*Math.abs(median))
     flags.push({method:'unusual daily average v1',date:d.date,k,start,median,mad,threshold,candidate:d.m,
       reference:ref.map(x=>({date:x.date,ids:x.m.ids,mean:x.m.mean})),provisional:d.date>=p.dates.today,
       flagged:ref.length<7||threshold==null?null:Math.abs(d.m.mean-median!)>threshold})
   }
 }
 return flags
}
type Event={at:number,kind:string,label:string,ids:number[]}
export function events(p:Population){
 const map=new Map<string,Event>(),last=new Map<string,string>()
 for(const r of p.selected.flat()){
   const context=JSON.stringify([r.assignmentEnvironment,r.roots,r.model,r.entry,r.session,r.project])
   for(const [kind,at,v] of [['Version',r.end,r.version],['Configuration',r.configuration,r.settings],['Assignment',r.assignment,r.marker]] as const){
     if(at==null||!v)continue
     const key=kind+' '+v+(kind==='Configuration'?' '+r.snapshotId:kind==='Assignment'?' '+r.assignmentId:''),prior=last.get(context+kind)
     if(!map.has(key))map.set(key,{at,kind,label:'First seen in selection / '+kind+' / '+v,ids:[]})
     const first=map.get(key)!
     first.at=Math.min(first.at,at);first.ids.push(r.id)
     if(prior&&prior!==v&&r.session&&r.project&&r.entry){
       let label=prior+' to '+v
       if(kind==='Configuration'){
         const a=JSON.parse(prior),c=JSON.parse(v)
         label=[...new Set([...Object.keys(a),...Object.keys(c)])].filter(k=>JSON.stringify(a[k])!==JSON.stringify(c[k]))
           .map(k=>k+' '+JSON.stringify(a[k])+' to '+JSON.stringify(c[k])).join(', ')
       }
       map.set(context+kind+at,{at,kind,label:kind+' changed in '+r.project+' / '+label,ids:[r.id]})
     }
     last.set(context+kind,v)
   }
 }
 return [...map.values()].sort((a,c)=>c.at-a.at)
}
export function timeline(b:Builder,p:Population){
 const {q,dates,selected,cal}=p,{title,text,note,go,pick,page}=b
 title('Changes and updates')
 note('First seen means first observed in these records. A change nearby cannot establish a cause.')
 title('Latest recorded assignment observation')
 const observationsInScope=p.turnRows.filter(r=>p.turnIds.has(r.id)&&r.assignment!=null&&!p.excluded.has(cal.day(r.assignment)))
 const latest=observationsInScope.filter(r=>r.marker).sort((a,c)=>c.assignment!-a.assignment!)[0]
 if(latest){
   const at=latest.assignment!
   note('Recorded state / '+(latest.assignmentState||'unknown'))
   text(latest.marker+' / '+cal.instant(at)+' / '+latest.model+' / '+latest.entry)
   note(fmt((p.now-at)/3600000)+' hours before this snapshot / '+latest.source+' / '+latest.match+' / '+(latest.association||'unlinked'))
   if(![dates.earlier,dates.recent].some(r=>r&&at>=r.start&&at<r.end))note('Outside the displayed intervals')
   if(latest.cache!=null)note('Cache '+cal.instant(latest.cache)+' / age at observation '+fmt((at-latest.cache)/3600000)+' h')
   go('Inspect observation','request',{id:String(latest.id)})
 }else text('No assignment marker recorded for this selection.')
 selected.forEach((rs,i)=>{
   const range=i?dates.recent:dates.earlier
   if(!range)return
   const observations=observationsInScope.filter(r=>r.assignment!>=range.start&&r.assignment!<range.end)
   note((i?'Recent':'Earlier')+' / '+new Set(observations.filter(r=>r.marker).map(r=>r.assignmentId??r.assignment)).size+' marker observations / '+rs.filter(r=>r.association).length+' of '+rs.length+' requests linked by inference')
   for(const [state,items] of group(observations,r=>r.assignmentState||'unknown'))note(state+' / '+items.length+' cache checks')
 })
 go('How assignments are collected','help');go('Check collection status','settings')
 pick('Timeline','category',[['','All observations'],['Version'],['Configuration'],['Assignment'],['Usage']])
 const observations=events(p),flags=unusual(p)
 b.audit.events=observations;b.audit.unusual=flags
 note('Unusual daily average v1 compares each day with up to 28 preceding calendar days, including earlier history. At least seven measured closed days are required. The difference must exceed both 25% of the absolute median and 3 x 1.4826 times the median absolute deviation. Today and ongoing imports are provisional.')
 note(flags.filter(f=>f.flagged==null).length+' daily measures lack enough reference days.')
 const items=observations.map((e,i)=>({...e,target:{view:'event',event:String(i)} as Record<string,string>}))
 for(const [date,fs] of group(flags.filter(f=>f.flagged),f=>f.date)){
   items.push({at:cal.start(date),kind:'Usage',ids:[],label:'Unusual '+fs.map(f=>labels[f.k]+' '+fmt(f.candidate.mean)+' ('+f.candidate.n+'/'+f.candidate.selected+', '+f.reference.length+' reference days)').join(', '),
     target:{view:'day',date,metric:fs[0]!.k}})
 }
 if(q.near){note('Nearest observations to '+q.near);go('Show chronological order','changes',{near:''})}
 const distance=(t:number)=>Math.abs(t-cal.start(q.near!))
 for(const item of page(items.filter(x=>!q.category||x.kind===q.category).sort((a,c)=>q.near?distance(a.at)-distance(c.at):c.at-a.at))){
   text(cal.instant(item.at)+' / '+item.label)
   go(item.kind==='Usage'?'Investigate this day':'Inspect observation ('+item.ids.length+' requests)',item.target.view!,item.target)
 }
}
export function eventDetail(b:Builder,p:Population){
 const e=events(p)[Number(p.q.event)]
 if(!e){b.text('This observation is unavailable. Return to the timeline.');return}
 b.title(e.label);b.text(p.cal.instant(e.at))
 const range=[p.dates.earlier,p.dates.recent].find(r=>r&&e.at>=r.start&&e.at<r.end)
 if(range){
   const span=Math.min(e.at-range.start,range.end-e.at)
   const start=p.q.equal?e.at-span:range.start,end=p.q.equal?e.at+span:range.end
   const rows=p.rows.filter(r=>r.end!>=start&&r.end!<end)
   b.note('Before starts '+p.cal.instant(start)+' ('+fmt((e.at-start)/3600000)+' h). After starts at the observation and ends just before '+p.cal.instant(end)+' ('+fmt((end-e.at)/3600000)+' h). All selected versions remain included.')
   for(const k of ['output','reasoning','processed','calls'])b.metric([rows.filter(r=>r.end!<e.at),rows.filter(r=>r.end!>=e.at)],k)
   b.go(p.q.equal?'Use full interval':'Use equal time on both sides','event',{equal:p.q.equal?'':'1'})
 }
 b.go('Choose custom calendar windows','dates')
 b.records(p.all,new Set(e.ids),'Observation evidence')
}
export function day(b:Builder,p:Population){
 const {q,selected,dates}=p,date=q.date!,k=q.metric||'output'
 const period=date>=dates.recent.a?selected[1]:selected[0]
 const rows=period.filter(r=>r.day===date),rest=period.filter(r=>r.day!==date)
 b.title(date+' / '+rows.length+' requests')
 if(!rows.length)b.text('No recorded requests')
 for(const key of ['session','project','version'] as const){
   const groups=group(rows,r=>r[key]||'')
   b.note((groups.size-Number(groups.has('')))+' known '+key+' values / '+(groups.get('')?.length||0)+' unknown')
   if(key==='version')b.text([...groups.keys()].filter(Boolean).join(', ')||'Version unavailable')
 }
 b.note('Rest excludes this day from its own comparison period.')
 for(const key of new Set([k,'output','reasoning','processed']))b.metric([rest,rows],key,labels[key],ofTool(key)?q.tool:'')
 const ranked=rows.flatMap(r=>{const v=value(r,k,q.tool);return v==null?[]:[{r,v}]}).sort((a,c)=>c.v-a.v||a.r.id-c.r.id)
 const total=sum(ranked.map(x=>x.v)),top=sum(ranked.slice(0,3).map(x=>x.v))
 b.title('Largest contributors / '+labels[k])
 b.text(ranked.length+' measured. Top '+Math.min(3,ranked.length)+' share '+(total?fmt(100*top/total)+'%':'undefined'))
 b.audit.concentration={total,top,ids:ranked.map(x=>x.r.id)}
 let running=0
 for(const x of ranked.slice(0,3)){running+=x.v;b.go(fmt(x.v)+' / cumulative '+(total?fmt(100*running/total)+'%':'undefined')+' / #'+x.r.id,'request',{id:String(x.r.id)})}
 b.go('Compare without this day','home',{exclude:[...p.excluded,date].join(',')})
 for(const f of unusual(p).filter(f=>f.date===date)){
   b.note(labels[f.k]+' / '+f.start+' through '+shift(date,-1)+' / '+f.reference.length+' reference days / median '+fmt(f.median)+' / threshold '+fmt(f.threshold)+' / '+(f.flagged==null?'insufficient history':f.flagged?'flagged':'within threshold'))
   b.go('Reference requests / '+labels[f.k],'reference',{referenceMetric:f.k})
 }
 b.title('All requests on this day');b.records(rows)
}
