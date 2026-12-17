import type {Picked} from '../core/explore.ts'
import type {Fact} from './facts.mts'
import {calendar,periods,type Range} from './calendar.mts'
import {group} from './measures.mts'
export const inside=(r:Fact,p:Range|null)=>!!p&&r.end!=null&&r.end>=p.start&&r.end<p.end
export const paths=(q:Picked):string[]=>q.paths?JSON.parse(q.paths):[]
export const friendly=(m:string)=>m.replace(/^claude-(opus|sonnet|haiku|fable)-(\d+)-(\d+)$/i,(_,s,a,b)=>s[0].toUpperCase()+s.slice(1)+' '+a+'.'+b)
// Known thinking levels from least to most, then any others by name.
const levelNames=['low','medium','high','xhigh','max']
export const namedLevel=(s:string)=>levelNames.includes(s.toLowerCase())
export const byLevel=(a:string,b:string)=>{
 const rank=(s:string)=>namedLevel(s)?levelNames.indexOf(s.toLowerCase()):levelNames.length
 return rank(a)-rank(b)||a.localeCompare(b)
}
export function localZone(){
 try{return Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC'}catch{return 'UTC'}
}
// Any choice of dates leaves a selection that can be shown. An earlier period that no longer lies before the recent one gives way
// to the days just before it. Before the first day of history there is nothing to compare: `alone` marks that, so that the
// comparison comes back with other dates. A day outside the new dates gives way to Day by day.
export function settle(all:Fact[],input:Picked,now:number){
 const {alone,...q}:Picked={zone:localZone(),period:'30',compare:'equal',...input},ordered=(a?:string,b?:string)=>!!a&&!!b&&a<=b
 if(alone)q.compare='equal'
 if(q.period==='custom'&&!ordered(q.start,q.end))q.period='30'
 const ends=all.flatMap(r=>r.end??[]),first=ends[0]??now
 const {recent}=periods({...q,compare:'off'},now,first,ends.at(-1)??now)
 if(q.compare==='custom'&&!(ordered(q.from,q.through)&&q.through!<recent.a))q.compare='equal'
 if(q.compare==='equal'&&calendar(q.zone!).day(first)>=recent.a){q.compare='off';q.alone='1'}
 const {earlier}=periods(q,now,first,ends.at(-1)??now)
 if(q.date&&['day','week','bucket','reference'].includes(q.view||'')&&![recent,earlier].some(r=>r&&q.date!>=r.a&&q.date!<=r.b))q.view='trend'
 return q
}
export function population(all:Fact[],input:Picked,now:number,support:Fact[]=[]){
 const local=localZone()
 const q:Picked={zone:local,period:'30',compare:'equal',view:'home',...input}
 const cal=calendar(q.zone!),dated=all.filter(r=>r.end!=null)
 for(const r of [...dated,...support])r.day=r.end==null?'':cal.day(r.end)
 const dates=periods(q,now,dated[0]?.end??now,dated.at(-1)?.end??now)
 const excluded=new Set(dates.excluded.map(d=>d.a)),projects=new Set(paths(q))
 const roots=new Set<string>(q.sources?JSON.parse(q.sources):q.source?[q.source]:[])
 const matches=(r:Fact)=>(!projects.size||projects.has(r.project??''))&&(!q.origin||r.scope===q.origin)&&
   (!roots.size||r.roots.some(root=>roots.has(root)))&&(!q.position||(q.position==='unknown'?r.step==null:q.position==='first'?r.step===0:r.step!=null&&r.step>0))&&
   (!q.coverage||(q.coverage==='known')===(r.reasoning!=null&&!r.issue))
 const scope=all.filter(matches)
 const kept=scope.filter(r=>r.day&&!excluded.has(r.day))
 const catalog=group(all,r=>r.model),counts=group(kept.filter(r=>inside(r,dates.recent)),r=>r.model)
 const models=[...catalog.keys()].sort((a,b)=>(counts.get(b)?.length??0)-(counts.get(a)?.length??0)||
   catalog.get(b)!.length-catalog.get(a)!.length||a.localeCompare(b))
 q.model ||= models[0]||''
 const model=kept.filter(r=>r.model===q.model)
 const allowed=(r:Fact)=>r.model===q.model&&(!q.verified||r.evidence==='verified')
 const pool=model.filter(allowed)
 const pair=(rows:Fact[])=>[rows.filter(r=>inside(r,dates.earlier)),rows.filter(r=>inside(r,dates.recent))] as const
 const both=pair(pool),levels=group([...both[0],...both[1]],r=>r.level)
 if(!q.level){
   const known=both[1].filter(r=>['verified','observed'].includes(r.evidence))
   const best=[...group(known,r=>r.level)].sort((a,b)=>b[1].length-a[1].length)[0]
   if(best){q.level=best[0];q.auto='1'}
   else if(both[1].length)q.level='*'
 }
 const focus=(r:Fact)=>!q.level||q.level==='*'||r.level===q.level
 const rows=pool.filter(focus),selected=pair(rows)
 return {q,now,all,dates,cal,local,first:cal.day(dated[0]?.end??now),models,counts,catalog,model,pool,both,levels,rows,selected,pair,excluded,
   turnRows:[...all,...support],support,
   turnIds:new Set([...scope,...support.filter(matches)].filter(r=>allowed(r)&&focus(r)).map(r=>r.id))}
}
export type Population=ReturnType<typeof population>
