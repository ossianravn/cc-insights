import {outcomes} from '../core/explore.ts'
import {fmt,type Builder} from './blocks.mts'
import {measure,named,turns,distribution,resolved,error} from './measures.mts'
import type {Population} from './population.mts'
export function results(b:Builder,p:Population){
 const {q,selected}=p,{title,note,go,metric}=b
 title('Outcomes / '+(q.tool||'All tools'))
 note('Failures include reported and confirmed execution errors, once per call. The denominator is known successes and errors. Historical errors may include denials.')
 const rates=metric(selected,'failure','Recorded failures among known results (%)',q.tool)
 for(const [i,m] of rates.entries())note((i?'Recent':'Earlier')+' / '+(m.total??0)+' failures in '+m.n+' known results')
 metric(selected,'completed','Completed calls per fully resolved request',q.tool)
 for(const key of outcomes){
   const counts=selected.map(rs=>rs.reduce((n,r)=>n+named(r,q.tool).filter(t=>t.outcome===key).length,0))
   b.row(key.replaceAll('_',' '),counts[0]!,counts[1]!)
   if(counts.some(Boolean))go('Affected requests / '+key,'affected',{outcome:key})
 }
 go('Timing','timing')
}
export function timing(b:Builder,p:Population){
 const {q,selected,dates}=p,{title,note,text,go,metric,page}=b
 title('Timing / '+(q.tool||'All tools'))
 const pair=q.tool?selected.map(rs=>rs.filter(r=>named(r,q.tool).length)) as [typeof selected[0],typeof selected[1]]:selected
 for(const k of ['duration','toolTime']){
   const m=metric(pair,k,k==='duration'?'Request seconds':'Timed invocation seconds',q.tool)
   m.forEach((v,i)=>note((i?'Recent':'Earlier')+' / '+v.n+' timed / median '+fmt(v.median)+' / p90 '+fmt(v.p90)))
 }
 title('Selected-model requests per recorded turn using this model/level')
 note('Turns use their completion date and include matching earlier steps. Tool focus applies only to timing above. A missing start cannot be recovered from a completion timestamp.')
 for(const [i,r] of [dates.earlier,dates.recent].entries()){
   if(!r)continue
   const result=turns(p.turnRows,p.turnIds,r.start,r.end,p.excluded,p.cal.day)
   b.audit['turns'+i]=result
   const m=result.counts
   text((i?'Recent':'Earlier')+' / '+m.n+' complete turns / '+result.rejected.length+' incomplete or excluded')
   for(const t of page(result.rejected,3))go(t.reason,'turn',{turnKey:t.key})
   if(!m.n){note('No usable complete turn links here. Historical responses alone cannot establish work per instruction.');continue}
   text('Mean '+fmt(m.mean)+' / median '+fmt(m.median)+' / p90 '+fmt(m.p90)+' / p95 '+fmt(m.p95))
   note('Turn seconds / mean '+fmt(result.seconds.mean)+' / median '+fmt(result.seconds.median))
   for(const t of page(result.eligible))go(p.cal.instant(t.finish)+' / '+t.count+' matching steps','turn',{turnKey:t.key})
 }
 go('Check live collection','settings')
}
export function affected(b:Builder,p:Population){
 b.title((p.q.tool||'All tools')+' / '+(p.q.outcome||'All proposals'))
 for(const [i,rs] of p.selected.entries())b.records(rs.filter(r=>named(r,p.q.tool).some(t=>!p.q.outcome||t.outcome===p.q.outcome)),undefined,i?'Recent':'Earlier')
}
