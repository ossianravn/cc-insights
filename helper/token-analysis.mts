import {labels} from '../core/explore.ts'
import {fmt,sign,type Builder,type Pair} from './blocks.mts'
import {components,paired} from './measures.mts'
import {days} from './calendar.mts'
import type {Population} from './population.mts'
export function tokens(b:Builder,p:Population){
 const {selected,dates}=p,{title,text,note,go,metric}=b
 title('What changed in tokens per request?')
 metric(selected,'processed')
 const common=selected.map(rs=>rs.filter(components)) as unknown as Pair
 note('All four parts use the same complete requests. Earlier '+common[0].length+'/'+selected[0].length+', recent '+common[1].length+'/'+selected[1].length+'.')
 const moves=[]
 for(const k of ['input','write','read','output','processed']){
   const [a,c]=metric(common,k,k==='processed'?'Sum of the four parts':labels[k])
   if(a.value!=null&&c.value!=null&&k!=='processed')moves.push({k,d:c.value-a.value})
 }
 if(moves.length){
   title('Contributions to the change')
   const net=moves.reduce((n,m)=>n+m.d,0)
   for(const m of moves.sort((x,y)=>Math.abs(y.d)-Math.abs(x.d)))text(labels[m.k]+'  '+sign(m.d)+' tokens per request'+(net?' / '+fmt(100*m.d/net,1)+'% of net change':' / no net change'))
 }
 go('Explore cache reads','trend',{metric:'read',point:''});go('Compare response generation','levels')
 metric(selected,'output','All measured output per request')
 title('What was in the output?')
 note('Reported reasoning is part of output. We subtract it on each request where both counts agree on that relationship.')
 const pairedRows=selected.map(rs=>rs.filter(paired)) as unknown as Pair
 for(const k of ['output','reasoning','other'])metric(pairedRows,k,'Paired / '+labels[k])
 note('Excluded where missing, conflicting or reasoning exceeds output. Earlier '+(selected[0].length-pairedRows[0].length)+', recent '+(selected[1].length-pairedRows[1].length)+'.')
 title('Recorded totals')
 for(const [i,r] of [dates.earlier,dates.recent].entries())if(r)text((i?'Recent':'Earlier')+' / '+days(r.a,r.b)+' calendar days / '+fmt(selected[i]!.length)+' requests')
 for(const k of ['processed','output','reasoning'])metric(selected,k,'Total '+labels[k],undefined,true)
 note('Processed tokens include repeated reads of cached context. Prices, subscription usage and answer quality cannot be inferred from these counts.')
 go('Work per recorded turn','timing');go('What can Insights measure?','help')
}
