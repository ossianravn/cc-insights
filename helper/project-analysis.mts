import {labels} from '../core/explore.ts'
import {fmt,sign,diff,type Builder,type Pair} from './blocks.mts'
import {group,measure,ofTool,sum} from './measures.mts'
import type {Population} from './population.mts'
export function mix(pair:Pair,k:string,name=''){
 const [a,c]=pair.map(rows=>group(rows,r=>r.project||''))
 const paths=[...new Set([...a!.keys(),...c!.keys()])].filter(Boolean).map(path=>{
   const earlier=measure(a!.get(path)||[],k,name),recent=measure(c!.get(path)||[],k,name)
   return {path,earlier,recent,delta:earlier.value==null||recent.value==null?null:recent.value-earlier.value,weight:0}
 })
 const shared=paths.filter(x=>x.delta!=null)
 const total=sum(shared.map(x=>x.recent.n))
 for(const x of shared)x.weight=x.recent.n/total
 const keys=new Set(shared.map(x=>x.path))
 const rows=pair.map(rs=>rs.filter(r=>keys.has(r.project||''))) as [typeof pair[0],typeof pair[1]]
 const adjusted=shared.length?['earlier','recent'].map(key=>sum(shared.map(x=>x.weight*(key==='earlier'?x.earlier:x.recent).value!))):[]
 return {paths,shared,rows,adjusted,lower:shared.filter(x=>x.delta!<0).length,higher:shared.filter(x=>x.delta!>0).length}
}
export function projects(b:Builder,p:Population){
 const {q,selected}=p,{title,text,note,go,metric,pick,input,page}=b
 const k=q.projectMetric||'reasoning',name=ofTool(k)?q.tool:''
 title('Differences across projects')
 pick('Measure','projectMetric',['reasoning','output','processed','frequency','returned','written'].map(x=>[x,labels[x]!]),k)
 if(name)text(k==='frequency'?'Requested '+name+' calls per 100 eligible requests':labels[k]+' / '+name)
 note('Each working directory counts as a separate path. Unknown paths count only in all work.')
 metric(selected,k,'All selected work',name)
 const m=mix(selected,k,name)
 b.audit.mix={paths:m.paths,adjusted:k==='frequency'?null:m.adjusted}
 if(m.shared.length){
   metric(m.rows,k,'Paths measured in both periods',name)
   text(m.lower+' lower, '+m.higher+' higher, '+(m.shared.length-m.lower-m.higher)+' unchanged')
   selected.forEach((rows,i)=>{
     const all=measure(rows,k,name),shared=measure(m.rows[i]!,k,name)
     note((i?'Recent':'Earlier')+' / '+shared.n+' of '+all.n+' measured ('+fmt(all.n?100*shared.n/all.n:null,1)+'%). '+(rows.length-shared.n)+' excluded.')
   })
   if(k!=='frequency'){
     b.row('Same recent project mix',m.adjusted[0]!,m.adjusted[1]!)
     note('Both averages use each shared path’s share of recent measured requests. Tasks within a path can still differ.')
     const change=m.adjusted[1]!-m.adjusted[0]!
     text('With the same project mix, the recent average is '+(Math.abs(change)<1e-10?'unchanged':change<0?'lower':'higher')+'.')
     go('Show calculation','weights')
   }
 }else text('No known path has measurements in both periods.')
 go('Main agent versus subagents','origins')
 input('Find a path','search');input('Minimum measured in each period','minimum',''+(q.minimum||0))
 go('Filter this table only','projects',{submit:'1'})
 pick('Sort','order',[['activity','Recent activity'],['change','Largest absolute change']],q.order||'activity')
 const list=(q.showAll||!m.shared.length?m.paths:m.shared).filter(x=>x.path.toLowerCase().includes((q.search||'').toLowerCase())&&
  Math.min(x.earlier.n,x.recent.n)>=Number(q.minimum||0)).sort((a,c)=>q.order==='change'?Math.abs(c.delta||0)-Math.abs(a.delta||0):c.recent.n-a.recent.n)
 text(list.length+' of '+(q.showAll||!m.shared.length?m.paths:m.shared).length+' shown. Shared results use all '+m.shared.length+' eligible paths.')
 go(q.showAll?'Show shared only':'Include paths measured in one period','projects',{showAll:q.showAll?'':'1'})
 if(list.length)go('Use these '+list.length+' paths','projects',{paths:JSON.stringify(list.map(x=>x.path)),search:'',minimum:'0'})
 for(const x of page(list,5)){
   const pair=p.pair(p.rows.filter(r=>r.project===x.path))
   metric(pair,k,x.path,name)
   note('Difference '+sign(x.delta)+(x.weight&&k!=='frequency'?' / weight '+fmt(x.weight*100,3)+'%':''))
   go('Investigate this project','projects',{paths:JSON.stringify([x.path]),minimum:'0',search:''})
 }
}
export function weights(b:Builder,p:Population){
 const m=mix(p.selected,p.q.projectMetric||'reasoning')
 b.title('Same recent project mix')
 b.text('Multiply each path average by its share of all recent measured requests on shared paths. Sum those products for each period.')
 const total=sum(m.shared.map(x=>x.recent.n))
 for(const x of b.page(m.shared)){
   b.text(x.path+' / '+x.recent.n+' of '+total+' / weight '+x.weight)
   b.row('Measured requests',x.earlier.n,x.recent.n)
   b.row('Mean',x.earlier.mean,x.recent.mean)
   b.row('Weighted contribution',x.weight*x.earlier.mean!,x.weight*x.recent.mean!)
   b.go('Investigate this project','projects',{paths:JSON.stringify([x.path]),minimum:'0',search:''})
 }
}
export function origins(b:Builder,p:Population){
 b.title('Which work changed?')
 for(const [origin,rs] of group(p.selected.flat(),r=>r.scope)){
   const pair=p.pair(rs),label=origin==='main'?'Main agent':origin
   b.title(label)
   for(const k of ['reasoning','output',...(ofTool(p.q.projectMetric||'')?[p.q.projectMetric!]:[])])
     b.metric(pair,k,label+' / '+labels[k]+(ofTool(k)?' / '+(p.q.tool||'all tools'):''),ofTool(k)?p.q.tool:'')
   b.go('Investigate '+label,'home',{origin})
 }
 b.go('Include every origin','origins',{origin:''})
}
