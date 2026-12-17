import type {Block,Picked} from '../core/explore.ts'
import {labels} from '../core/explore.ts'
import type {Fact} from './facts.mts'
import {change,measure} from './measures.mts'
export const fmt=(v:number|null,d=2)=>v==null?'No data':v.toLocaleString('en-US',{maximumFractionDigits:d})
export const sign=(v:number|null,d=2)=>v==null?'-':(v>0?'+':'')+fmt(v,d)
export const cap=(s:string)=>s.replace(/^./,c=>c.toUpperCase())
export function diff(a:number|null,b:number|null,rate=false){
 const c=change(a,b)
 return c.delta==null?'-':rate?sign(c.delta)+' pp':c.percent==null?sign(c.delta)+' (from zero)':sign(c.percent,1)+'%'
}
// Figures in the tables and sentences of the redesigned pages. A dash marks a value that was not recorded.
export const tenth=(v:number)=>v.toLocaleString('en-US',{minimumFractionDigits:1,maximumFractionDigits:1})
export const one=(v:number|null|undefined)=>v==null?'–':!v?'0':v<.05?'<0.1':tenth(v)
export const whole=(v:number|null|undefined)=>v==null?'–':fmt(v,0)
// Token counts are whole, except the very small ones.
export const tokens=(v:number|null|undefined)=>v!=null&&v<10?one(v):whole(v)
export const part=(v:number|null|undefined)=>v==null?'–':one(v)+'%'
const plus=(v:number)=>Math.abs(v)<.05?'0':(v>0?'+':'')+tenth(v)
export const points=(a:number|null|undefined,c:number|null|undefined)=>a==null||c==null?'–':plus(c-a)+' pp'
export function moved(a:number|null|undefined,c:number|null|undefined){
 if(a==null||c==null||!a&&!c)return '–'
 // Beyond ten times, a percentage is harder to read than the factor.
 return !a?'New':c/a>=10?fmt(c/a,0)+'×':plus(100*(c-a)/a)+'%'
}
// A change from zero has no percentage.
export const grew=(a:number|null|undefined,c:number|null|undefined)=>a?moved(a,c):'–'
// "401.9M" or "1.10B" for totals too long to read digit by digit.
export const short=(v:number|null|undefined)=>v==null?'–':v>=1e9?(v/1e9).toFixed(2)+'B':v>=1e6?(v/1e6).toFixed(1)+'M':fmt(v,0)
// ", up 39% from 164.0" for a sentence that has just named the recent value.
export function since(a:number|null,c:number|null,show=one){
 if(a==null||c==null)return ''
 if(!a)return c?', after none in the earlier period':''
 const percent=100*(c-a)/a
 return Math.abs(percent)<.5?', about the same as before':', '+(c>a?'up':'down')+(c/a<10?' '+fmt(Math.abs(percent),0)+'%':'')+' from '+show(a)
}
export type Pair=readonly [Fact[],Fact[]]
export function builder(q:Picked){
 const blocks:Block[]=[],details:Block[]=[],audit:Record<string,unknown>={}
 const sides=q.view==='day'?['Rest','Day']:['session','conversation'].includes(q.view!)?['Rest','Slice']:q.view==='event'?['Before','After']:['Earlier','Recent']
 const single=q.compare==='off'&&sides[0]==='Earlier'
 type More=Partial<Block>
 const add=(kind:Block['kind'],label:string,more:More={})=>{blocks.push({kind,label,...more})}
 const title=(s:string)=>add('heading',s),text=(s:string,more:More={})=>add('text',s,more),note=(s:string,more:More={})=>add('note',s,more)
 const go=(s:string,view:string,set:Picked={},more:More={})=>add('button',s,{set:{page:'0',view,...set},...more})
 const input=(label:string,key:string,value=q[key]||'')=>add('input',label,{key,value})
 const pick=(label:string,key:string,items:string[][],value=q[key]||'',more:More={})=>add('select',label,{key,value,options:items.map(([v,l])=>({value:v!,label:l??v!})),...more})
 const field=(label:string,value:string,more:More={})=>add('field',label,{value,...more})
 const table=(label:string,head:string[],rows:string[][],more:More={})=>add('table',label,{head,rows,...more})
 const gap=()=>add('gap','')
 const row=(label:string,a:number|null,b:number|null,rate=false,d=2)=>add('row',label,{cells:single?['Recent '+fmt(b,d)]:[sides[0]+' '+fmt(a,d),sides[1]+' '+fmt(b,d),'Change '+diff(a,b,rate)]})
 const metric=(pair:Pair,k:string,label=labels[k]!,name='',total=false)=>{
   const [a,b]=[measure(pair[0],k,name),measure(pair[1],k,name)]
   audit[label]={earlier:a,recent:b,change:change(total?a.total:a.value,total?b.total:b.value)}
   if(q.detail===label){
     const start=blocks.length
     for(const [period,m] of [['Earlier',a],['Recent',b]] as const){
       if(period==='Earlier'&&single)continue
       const i=period==='Earlier'?0:1
       title(sides[i]+' / '+label)
       text(fmt(m.covered)+' of '+fmt(m.selected)+' requests contributed. Numerator '+fmt(m.total,6)+' across '+fmt(m.n)+' '+m.denominatorUnit+'.')
       note((total?'Total':m.statistic)+' / '+String((total?m.total:m.value)??'unavailable')+' '+m.unit)
       if(m.invocations.length)note(fmt(m.invocations.length)+' contributing calls in '+fmt(new Set(m.invocations.map(x=>x[0])).size)+' distinct requests.')
       note('Missing '+m.missing+' / conflicting '+m.conflict+' / invalid '+m.invalid)
       records(pair[i],new Set(m.ids),'Contributing')
     }
     details.push(...blocks.splice(start))
   }else{
     row(label,total?a.total:a.value,total?b.total:b.value,k==='failure',['processed','output','reasoning','read','write','input'].includes(k)?0:2)
     go((single?'':fmt(a.covered)+'/'+fmt(a.selected)+' then ')+fmt(b.covered)+'/'+fmt(b.selected)+' measured  >',q.view!,{detail:label,page:q.page||'0',recordPage:'0'})
   }
   return [a,b] as const
 }
 function page<T>(items:T[],size=10,key='page'){
   const n=Math.min(Math.max(0,Number(q[key])||0),Math.max(0,Math.ceil(items.length/size)-1))
   if(items.length>size){
     note('Page '+(n+1)+' of '+Math.ceil(items.length/size))
     if(n)go('Previous',q.view!,{page:q.page||'0',[key]:String(n-1)})
     if((n+1)*size<items.length)go('Next',q.view!,{page:q.page||'0',[key]:String(n+1)})
   }
   return items.slice(n*size,n*size+size)
 }
 function records(rows:Fact[],ids?:Set<number>,prefix=''){
   const list=ids?rows.filter(r=>ids.has(r.id)):rows
   note(prefix+' '+fmt(list.length)+' requests')
   for(const r of page(list,6,q.detail?'recordPage':'page'))go((r.day||'Undated')+' / '+fmt(r.output)+' output / #'+r.id,'request',{id:String(r.id),detail:''})
 }
 return {blocks,details,audit,add,title,text,note,go,input,pick,field,table,gap,row,metric,page,records}
}
export type Builder=ReturnType<typeof builder>
