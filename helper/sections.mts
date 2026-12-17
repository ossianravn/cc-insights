import type {Picked} from '../core/explore.ts'
import {cap,fmt,grew,part,points,whole,type Builder,type Pair} from './blocks.mts'
import {buckets} from './calendar.mts'
import {group,measure,paired,sum,value} from './measures.mts'
import type {Fact} from './facts.mts'
import {namedLevel,type Population} from './population.mts'
// " at Xhigh" for a sentence or heading about the level in focus, and nothing when every level is included.
export function atLevel(level=''){
 return !level||level==='*'?'':' at '+(namedLevel(level)?'':'level ')+cap(level)
}
// Sections shared by the pages that follow one measure: its chart, its versions and the records behind it.
// `at` reads the measure from one day's or week's requests, and `average` is its value over each whole period.
export function chart(b:Builder,p:Population,label:string,at:(rows:Fact[])=>{value:number|null,n:number},average:(number|null)[],statistic?:string,weeks=false){
 const {dates,selected}=p,ranges=dates.earlier?[dates.earlier,dates.recent]:[dates.recent],byDay=group(selected.flat(),r=>r.day)
 // More than about two months of days would leave bars too thin to read.
 const weekly=weeks||ranges.some(r=>buckets(r,false).length>31)
 const points=ranges.flatMap(r=>buckets(r,weekly).map(x=>({...x,...at([...byDay].flatMap(([d,v])=>d>=x.date&&d<=x.end?v:[]))})))
 b.add('plot',label+', by '+(weekly?'week':'day'),{split:dates.recent.a,average:dates.earlier?average:average.slice(1),...(statistic?{statistic}:{}),points})
 return points
}
const short=new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',timeZone:'UTC'})
// "Dec 5" for a calendar day given as YYYY-MM-DD.
export const monthDay=(d:string)=>short.format(Date.parse(d+'T00:00Z'))
// A tall bar catches the eye first. When only a few requests are behind it, say so.
export function thin(b:Builder,points:ReturnType<typeof chart>){
 const known=points.filter(x=>x.value!=null).sort((x,y)=>y.value!-x.value!),[top,next]=known
 if(top&&next&&top.n<30&&top.value!>=1.5*next.value!)
   b.note('The tallest bar, '+monthDay(top.date)+(top.date===top.end?'':' – '+monthDay(top.end))+', is the '+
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
// What share of all tokens the largest twentieth of the requests holds.
export function top(rows:Fact[],k:string){
 const v=rows.flatMap(r=>value(r,k)??[]).sort((x,y)=>y-x),total=sum(v)
 return v.length<100||!total?null:100*sum(v.slice(0,Math.round(v.length/20)))/total
}
// Which conversations these requests belong to, and how much of a measure each holds. `date` narrows the conversation
// that a row opens to one day.
export function conversations(b:Builder,rows:Fact[],o:{label:string,at?:string,most:string,head:string,of:(r:Fact)=>number|null,show:Figure,stamp:(r:Fact)=>string,date?:string}){
 const all=sum(rows.map(r=>o.of(r)??0))
 const items=[...group(rows.filter(r=>r.session),r=>r.session!)].map(([session,rs])=>({session,n:rs.length,last:rs.at(-1)!,total:sum(rs.map(r=>o.of(r)??0))}))
 if(!items.length)return
 const order=(rank:(x:typeof items[0])=>number)=>items.map((_,i)=>i).sort((x,y)=>rank(items[y]!)-rank(items[x]!)||x-y)
 b.title(o.label+(o.at??''))
 listing(b,o.label,['Last request','Requests',o.head,'Share'],items,[{value:'most',label:o.most,rows:order(x=>x.total)},{value:'latest',label:'Latest',rows:order(x=>x.last.end??0)}],{
   cells:x=>[o.stamp(x.last),fmt(x.n),o.show(x.total),all?part(100*x.total/all):'–'],after:x=>x.last.project?folder(x.last.project):'',
   open:x=>({view:'conversation',session:x.session,id:'',date:o.date??'',page:'0',detail:''})},'conversations','conversations')
}
// Reasoning as a share of output, over requests that recorded both.
export function reasoned(rows:Fact[]){
 const both=rows.filter(paired),output=sum(both.map(r=>r.output!))
 return output?100*sum(both.map(r=>r.reasoning!))/output:null
}
export type Figure=(v:number|null|undefined)=>string
// Everything below the comparison on a page about tokens per request: one measure by day, how much the requests differ,
// each version of Claude Code, and the requests themselves. `pair` holds the requests that count, and `shares` adds rows.
export function follow(b:Builder,p:Population,o:{view:string,k:string,pair:Pair,label:string,at:string,show?:Figure,
 shares:[string,(rows:Fact[])=>number|null][],note?:string|false,head:string[],cells:(r:Fact)=>string[],most:string,more?:{value:string,label:string,keep:(r:Fact)=>boolean}[]}){
 const {view,k,pair,label,at,show=whole}=o,compare=!!p.dates.earlier,median=p.q.chartStat==='median'
 const used=new Set(pair.flat()),now=pair.map(rows=>measure(rows,k)),[a,c]=now as [ReturnType<typeof measure>,ReturnType<typeof measure>]
 const read=(m:typeof a)=>median?m.median:m.value
 b.gap()
 for(const [chartStat,word] of [['','Average'],['median','Median']] as const)b.go(word,view,{chartStat},{tone:(chartStat==='median')===median?'primary':'secondary',line:'stat'})
 thin(b,chart(b,p,label+at,rows=>{const m=measure(rows.filter(r=>used.has(r)),k);return {value:read(m),n:m.n}},now.map(read),median?'median':undefined))
 const row=(title:string,x:string,y:string,d:string)=>compare?[title,x,y,d]:[title,y]
 const tokens=(title:string,m:'median'|'p90')=>row(title,show(a[m]),show(c[m]),grew(a[m],c[m]))
 const percent=(title:string,read:(rows:Fact[])=>number|null)=>{const [x,y]=pair.map(read);return row(title,part(x),part(y),points(x,y))}
 b.title('How much requests differ'+at)
 b.table('How much requests differ',row('','Earlier','Recent','Change'),[tokens('Median request','median'),tokens('Nine in ten stay below','p90'),
   percent('Share held by the largest 5%',rows=>top(rows,k)),...o.shares.map(([title,read])=>percent(title,read)),row('Requests measured',fmt(a.n),fmt(c.n),'')])
 if(o.note)b.note(o.note)
 versions(b,pair.flat(),['Requests','Average','Median'],rows=>{const m=measure(rows,k);return m.n<20?null:[fmt(m.n),show(m.value),show(m.median)]},label+at)
 const rows=pair.flat().filter(r=>value(r,k)!=null).reverse(),stamp=stamps(p.q.zone!),ordered=rows.map((_,i)=>i).sort((x,y)=>value(rows[y]!,k)!-value(rows[x]!,k)!||x-y)
 b.title('Requests'+at)
 listing(b,'Requests',['When',...o.head],rows,[{value:'largest',label:o.most,rows:ordered},{value:'latest',label:'Latest',rows:rows.map((_,i)=>i)},
   ...(o.more??[]).map(({keep,...v})=>({...v,rows:rows.flatMap((r,i)=>keep(r)?[i]:[])})).filter(v=>v.rows.length)],{
   cells:r=>[stamp(r),...o.cells(r)],after:r=>r.project?folder(r.project):'',open:opened},'requests','requests')
}
