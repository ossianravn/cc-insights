import type {Fact,Tool} from './facts.mts'
export const group=<T,>(rows:T[],key:(r:T)=>string)=>{
 const m=new Map<string,T[]>()
 for(const r of rows){const k=key(r);if(!m.has(k))m.set(k,[]);m.get(k)!.push(r)}
 return m
}
export const sum=(a:number[])=>a.reduce((x,y)=>x+y,0)
export function quantile(sorted:number[],p:number){
 if(!sorted.length)return null
 const i=(sorted.length-1)*p,a=Math.floor(i)
 return sorted[a]!+(sorted[Math.ceil(i)]!-sorted[a]!)*(i-a)
}
export function distribution(values:number[]){
 const v=[...values].sort((a,b)=>a-b),total=sum(v)
 return {n:v.length,total:v.length?total:null,mean:v.length?total/v.length:null,min:v[0]??null,
 median:quantile(v,.5),p90:quantile(v,.9),p95:quantile(v,.95),max:v.at(-1)??null}
}
export const error=(t:Tool)=>['reported_error','execution_error'].includes(t.outcome)
export const resolved=(t:Tool)=>error(t)||t.outcome==='succeeded'
export const paired=(r:Fact)=>r.output!=null&&r.reasoning!=null&&r.reasoning<=r.output&&!r.issue
export const components=(r:Fact)=>[r.input,r.write,r.read,r.output].every(v=>v!=null&&v>=0)
export const named=(r:Fact,name='')=>name?r.tools.filter(t=>t.name===name):r.tools
// Measures that can be narrowed to one tool.
export const ofTool=(k:string)=>['frequency','returned','written'].includes(k)
// Measures with one sample for each call instead of each request.
const perCall:Record<string,(t:Tool)=>number|null|undefined>={
 failure:t=>resolved(t)?+error(t):null,toolTime:t=>t.ms==null?null:t.ms/1000,
 returned:t=>t.returned,written:t=>t.written
}
export function value(r:Fact,k:string,name=''):number|null{
 switch(k){
 case 'returned':case 'written':return distribution(named(r,name).flatMap(t=>t[k]??[])).mean
 case 'count':return 1
 case 'duration':return r.start!=null&&r.end!=null&&r.end>=r.start?(r.end-r.start)/1000:null
 case 'calls':case 'frequency':return r.complete?named(r,name).length:null
 case 'completed':return r.complete&&named(r,name).every(t=>resolved(t)||t.outcome==='denied')?named(r,name).filter(resolved).length:null
 case 'other':return paired(r)?r.output!-r.reasoning!:null
 case 'reasoning':if(r.issue)return null
 }
 const v=r[k as keyof Fact]
 return typeof v==='number'&&v>=0?v:null
}
export function measure(rows:Fact[],metric:string,name=''){
 const samples:number[]=[],ids:number[]=[],invocations:[number,string][]=[]
 let conflict=0,invalid=0
 for(const r of rows){
   const before=samples.length
   if(perCall[metric]){
     for(const t of named(r,name)){
       const v=perCall[metric](t)
       if(v!=null){samples.push(v);invocations.push([r.id,t.id])}
     }
   }else{
     const v=value(r,metric,name)
     if(v!=null){
       samples.push(v)
       if(['calls','frequency','completed'].includes(metric))
         for(const t of named(r,name))if(metric!=='completed'||resolved(t))invocations.push([r.id,t.id])
     }
     else if(metric==='reasoning'&&r.issue==='conflict'||metric==='completed'&&named(r,name).some(t=>t.outcome==='conflict'))conflict++
     else if(metric==='duration'&&r.start!=null&&r.end!=null||metric==='other'&&r.output!=null&&r.reasoning!=null)invalid++
   }
   if(samples.length>before)ids.push(r.id)
 }
 const stats=distribution(samples),scale=['failure','frequency'].includes(metric)?100:1
 const denominatorUnit=perCall[metric]?'invocations':'model requests'
 const unit=metric==='failure'?'percent':metric==='frequency'?'calls per 100 eligible requests':
   ['duration','toolTime'].includes(metric)?'seconds':['calls','completed'].includes(metric)?'calls':metric==='count'?'requests':'tokens'
 return {method:'explore/1',metric,name,unit,denominatorUnit,statistic:scale===100?'aggregate rate':'mean',
  selected:rows.length,covered:ids.length,ids,invocations,conflict,invalid,
  missing:rows.length-ids.length-conflict-invalid,...stats,numerator:stats.total,denominator:stats.n,
  value:metric==='count'?rows.length:stats.mean==null?null:stats.mean*scale}
}
export function change(a:number|null,b:number|null){
 const delta=a==null||b==null?null:b-a
 return {delta,percent:delta==null||!a?null:100*delta/a}
}
export function turns(all:Fact[],matches:Set<number>,start:number,end:number,excluded:Set<string>,day?:(t:number)=>string){
 const eligible=[],rejected=[]
 for(const [key,members] of group(all.filter(r=>r.turn&&r.session),r=>JSON.stringify([r.session,r.agent,r.turn]))){
   const first=members[0]!,selected=members.filter(r=>matches.has(r.id))
   if(!selected.length||first.finish==null||first.finish<start||first.finish>=end)continue
   const detail={key,finish:first.finish,seconds:first.turnMs==null?null:first.turnMs/1000,
    members:members.map(r=>r.id),selected:selected.map(r=>r.id),count:selected.length}
   const steps=members.map(r=>r.step).sort((a,b)=>Number(a)-Number(b))
   if((day&&excluded.has(day(first.finish)))||members.some(r=>excluded.has(r.day)))rejected.push({...detail,reason:'An excluded date removes the completion or a member'})
   else if(members.some(r=>r.gap||!r.day||r.step==null||r.end!>first.finish!)||
     steps.some((s,i)=>s!==i))rejected.push({...detail,reason:'Missing steps, a capture gap or inconsistent times'})
   else eligible.push(detail)
 }
 return {eligible,rejected,counts:distribution(eligible.map(t=>t.count)),seconds:distribution(eligible.flatMap(t=>t.seconds??[]))}
}
