import type {Picked} from '../core/explore.ts'
import {fmt,type Builder} from './blocks.mts'
import {buckets} from './calendar.mts'
import {group} from './measures.mts'
import type {Fact} from './facts.mts'
import type {Population} from './population.mts'
// Sections shared by the pages that follow one measure: its chart, its versions and the records behind it.
// `at` reads the measure from one day's or week's requests, and `average` is its value over each whole period.
export function chart(b:Builder,p:Population,label:string,at:(rows:Fact[])=>{value:number|null,n:number},average:(number|null)[],statistic?:string){
 const {dates,selected}=p,ranges=dates.earlier?[dates.earlier,dates.recent]:[dates.recent],byDay=group(selected.flat(),r=>r.day)
 // More than about two months of days would leave bars too thin to read.
 const weekly=ranges.some(r=>buckets(r,false).length>31)
 const points=ranges.flatMap(r=>buckets(r,weekly).map(x=>({...x,...at([...byDay].flatMap(([d,v])=>d>=x.date&&d<=x.end?v:[]))})))
 b.add('plot',label+', by '+(weekly?'week':'day'),{split:dates.recent.a,average:dates.earlier?average:average.slice(1),...(statistic?{statistic}:{}),points})
 return points
}
const monthDay=new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',timeZone:'UTC'})
// A tall bar catches the eye first. When only a few requests are behind it, say so.
export function thin(b:Builder,points:ReturnType<typeof chart>){
 const known=points.filter(x=>x.value!=null).sort((x,y)=>y.value!-x.value!),[top,next]=known
 if(top&&next&&top.n<30&&top.value!>=1.5*next.value!)
   b.note('The tallest bar, '+monthDay.format(Date.parse(top.date+'T00:00Z'))+(top.date===top.end?'':' – '+monthDay.format(Date.parse(top.end+'T00:00Z')))+', is the '+
     (b.blocks.at(-1)!.statistic??'average')+' of only '+top.n+(top.n===1?' request.':' requests.'))
}
// The same measures for each version of Claude Code. Work differs between versions too, so this shows when, not why.
// `cells` gives a version's figures, or nothing when it holds too few to average.
export function versions(b:Builder,rows:Fact[],head:string[],cells:(rows:Fact[])=>string[]|null,lead:string){
 const order=new Intl.Collator('en',{numeric:true})
 const list=[...group(rows.filter(r=>r.version),r=>r.version!)].sort(([x],[y])=>order.compare(y,x))
   .flatMap(([version,rs])=>{const found=cells(rs);return found?[[version,...found]]:[]})
 if(list.length<2)return
 b.title('By Claude Code version')
 b.table('By Claude Code version',['Version',...head],list.slice(0,8))
 b.note(lead+(list.length>8?' for the latest 8 of '+list.length+' versions':'')+'. The work differs between versions as well, so a step here is not proof of what caused it.')
}
export const listed=200
// Several orders of the same records as one table. Only the rows some order shows are sent.
export function listing<T>(b:Builder,label:string,head:string[],items:T[],views:{value:string,label:string,rows:number[]}[],
 show:{cells:(x:T)=>string[],after:(x:T)=>string,open:(x:T)=>Picked},key:string,noun:string){
 const sent=[...new Set(views.flatMap(v=>v.rows.slice(0,listed)))].sort((x,y)=>x-y),at=new Map(sent.map((i,n)=>[i,n])),rows=sent.map(i=>items[i]!)
 b.table(label,head,rows.map(show.cells),{key,open:rows.map(show.open),after:rows.map(show.after),
   views:views.map(v=>({...v,rows:v.rows.slice(0,listed).map(i=>at.get(i)!)}))})
 if(views.some(v=>v.rows.length>listed))b.note('Each list holds '+fmt(listed)+' '+noun+' at most.')
}
export const stamps=(zone:string)=>{
 const when=new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone:zone})
 return (r:Fact)=>r.end==null?'Undated':when.format(r.end)
}
export const folder=(path:string)=>path.split(/[\\/]/).filter(Boolean).at(-1)??path
export const opened=(r:Fact):Picked=>({view:'request',id:String(r.id),page:'0',detail:''})
