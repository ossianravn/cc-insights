import {labels} from '../core/explore.ts'
import {fmt,grew,one,part,short,since,whole,type Builder,type Pair} from './blocks.mts'
import {change,components,group,measure,paired,sum,value} from './measures.mts'
import {days} from './calendar.mts'
import type {Fact} from './facts.mts'
import type {Population} from './population.mts'
import {atLevel,chart,folder,follow,listing,reasoned,stamps} from './sections.mts'
type Compared=readonly [ReturnType<typeof measure>,ReturnType<typeof measure>]
// The parts of a request, largest first as a rule, under the name each has in the table and in a sentence.
const parts=[['processed','All tokens'],['read','Cache reads'],['write','Cache creation'],['output','Output'],['input','Uncached input']] as const
const bases=[['','Per request'],['total','In total']] as const
const tokens=(v:number|null|undefined)=>v!=null&&v<10?one(v):whole(v)
const context=(r:Fact)=>r.input!+r.write!+r.read!
// How much of what Claude read came from the cache.
function cached(rows:Fact[]){
 const total=sum(rows.map(context))
 return total?100*sum(rows.map(r=>r.read!))/total:null
}
const list=(said:string[])=>said.length<2?said.join(''):said.slice(0,-1).join(', ')+' and '+said.at(-1)
const times=(percent:number,noun:string)=>Math.abs(percent)<.5?'about as many '+noun:fmt(Math.abs(percent),0)+'% '+(percent>0?'more ':'fewer ')+noun
function headline(p:Population,use:Pair,of:Record<string,Compared>,total:boolean){
 const at=atLevel(p.q.level),[a,c]=of.processed!,compare=!!p.dates.earlier&&a.n>0
 if(!c.n)return p.selected[1].length?'No recent request'+at+' recorded all four token counts.'
   :'No recent requests were recorded'+at+'.'+(a.n?' Before that, Claude processed '+whole(a.value)+' tokens per request on average.':'')
 const hit=cached(use[1]),read=hit==null?'':' '+fmt(hit,0)+'% of the context came from the cache.'
 if(total){
   const said='Claude processed '+short(c.total)+' tokens in '+fmt(c.n)+(c.n===1?' request':' requests')+at+since(a.total,c.total,short)+'.'
   return said+(compare?' There were '+times(100*(c.n-a.n)/a.n,'requests')+', and each processed '+times(100*(c.value!-a.value!)/a.value!,'tokens')+'.':'')+read
 }
 const said=['Claude processed '+whole(c.value)+' tokens per request'+at+' on average'+since(a.value,c.value,whole)+'.'+read]
 if(compare){
   const moves=parts.slice(1).map(([k,name])=>({name:name.toLowerCase(),d:of[k]![1].value!-of[k]![0].value!})).sort((x,y)=>Math.abs(y.d)-Math.abs(x.d)),all=sum(moves.map(m=>Math.abs(m.d)))
   // Every part that made up a real share of the movement, so opposite directions stay visible.
   const real=moves.filter(m=>Math.abs(m.d)>=1&&Math.abs(m.d)>=.02*all)
   if(real.length)said.push('Per request, '+list(real.map(m=>m.name+(m.d>0?' rose by ':' fell by ')+whole(Math.abs(m.d))+(m===real[0]?' tokens':'')))+'.')
 }
 return said.join(' ')
}
// The figures a saved investigation keeps from this view. Older ones replay only while these stay the same.
function audit(b:Builder,p:Population,common:Pair){
 const keep=(label:string,pair:Pair,k:string,total=false)=>{
   const [earlier,recent]=pair.map(rows=>measure(rows,k)) as [Compared[0],Compared[1]]
   b.audit[label]={earlier,recent,change:change(total?earlier.total:earlier.value,total?recent.total:recent.value)}
 }
 const both=p.selected.map(rows=>rows.filter(paired)) as unknown as Pair
 keep(labels.processed!,p.selected,'processed')
 for(const k of ['input','write','read','output'])keep(labels[k]!,common,k)
 keep('Sum of the four parts',common,'processed')
 keep('All measured output per request',p.selected,'output')
 for(const k of ['output','reasoning','other'])keep('Paired / '+labels[k],both,k)
 for(const k of ['processed','output','reasoning'])keep('Total '+labels[k],p.selected,k,true)
}
// What Claude's requests were made of, as an average request or as everything together. The four parts add up, because
// only requests that recorded all of them count. Choosing a part shows it below.
export function tokenPage(b:Builder,p:Population){
 const {q,selected,dates}=p,compare=!!dates.earlier,total=q.tokenBasis==='total',at=atLevel(q.level)
 const [k,name]=parts.find(([m])=>m===q.tokenPart)??parts[0]
 const use=selected.map(rows=>rows.filter(components)) as unknown as Pair
 audit(b,p,use)
 const of=Object.fromEntries(parts.map(([m])=>[m,use.map(rows=>measure(rows,m)) as unknown as Compared]))
 // A conversation's first request, and an agent's, has nothing in the cache yet.
 const begun=new Set<string>(),first=new Set<number>()
 for(const r of p.all){const key=JSON.stringify([r.session,r.agent]);if(!begun.has(key)){begun.add(key);first.add(r.id)}}
 const missed=(r:Fact)=>components(r)&&!first.has(r.id)&&context(r)>=20000&&r.read!<context(r)/2
 b.title('Token consumption')
 b.text(headline(p,use,of,total))
 for(const [tokenBasis,label] of bases)b.go(label,'tokens',{tokenBasis},{tone:(tokenBasis==='total')===total?'primary':'secondary',line:'measure'})
 const read=(m:Compared[0])=>total?m.total:m.value,show=total?short:tokens,all=of.processed![1].total
 if(use.flat().length)b.table('Tokens',[total?'Tokens in total':'Average tokens per request',...(compare?['Earlier','Recent','Change']:['Recent']),'Share'],
   parts.map(([m,label])=>{const [x,y]=of[m]!.map(read);return [label,...(compare?[show(x),show(y),grew(x,y)]:[show(y)]),!all?'–':m==='processed'?'100%':part(100*(of[m]![1].total??0)/all)]}),
   {key:'tokens',after:parts.map(([m])=>m===k?'shown below':''),open:parts.map(([tokenPart])=>({view:'tokens',tokenPart,page:'0'})),views:[{value:'part',label:'By part',rows:parts.map((_,i)=>i)}]})
 const left=selected.flat().length-use.flat().length,spans=[dates.earlier,dates.recent].map(r=>r?days(r.a,r.b):0)
 b.note('Each request sends the conversation so far, so the same context counts every time it is read.'+
   (left?' '+fmt(left)+(left===1?' request lacks one of the counts and is':' requests lack one of the counts and are')+' left out.':'')+
   (total&&compare&&spans[0]!==spans[1]?' The periods are '+spans[0]+' and '+spans[1]+' days long.':'')+' Token counts do not show price or plan usage.')
 if(total&&use.flat().length){
   b.gap()
   const kept=new Set(use.flat()),day=(rows:Fact[])=>{const m=measure(rows.filter(r=>kept.has(r)),k);return {value:m.total,n:m.n}}
   chart(b,p,name+at,day,of[k]!.map(m=>m.total),'total')
   conversations(b,p,use[1],k,name,at)
 }else if(use.flat().length){
   const shares:[string,(rows:Fact[])=>number|null][]=[['Context read from the cache',cached],['Requests that missed the cache',rows=>rows.length?100*rows.filter(missed).length/rows.length:null]]
   if(k==='write')shares.push(['Cache creation in those requests',rows=>{const all=sum(rows.map(r=>r.write!));return all?100*sum(rows.filter(missed).map(r=>r.write!))/all:null}])
   if(k==='output')shares.push(['Reasoning’s share of output',reasoned])
   // The list shows the part it is ordered by, next to the whole.
   const [last,head]=k==='output'?['output','Output'] as const:k==='input'?['input','Uncached'] as const:['write','Creation'] as const
   follow(b,p,{view:'tokens',k,pair:use,label:(k==='processed'?'Tokens':name)+' per request',at,show:tokens,shares,
     head:['Tokens','Cache reads',head],cells:r=>[whole(value(r,'processed')),whole(r.read),whole(r[last])],most:k==='processed'?'Most tokens':'Most '+name.toLowerCase(),
     more:[{value:'missed',label:'Missed the cache',keep:missed}],
     note:use.flat().some(missed)&&'A request missed the cache when under half of a context of 20,000 tokens or more came from it. The first request of a conversation or a subagent does not count.'})
 }
 b.gap()
 b.pick('Look further','view',[['projects','By project'],['trend','Day by day'],['levels','Reasoning and output'],['origins','Main agent and subagents'],['timing','Time and turns'],
   ['records','Every request'],['summary','Summary and save'],['help','What the counts mean']],'projects',{hold:true,line:'further'})
 b.go('Open','projects',{submit:'1',question:'tokens',projectMetric:k,metric:k,point:'',['stat_'+k]:q.chartStat==='median'&&!total?'median':'mean'},{tone:'secondary',line:'further'})
}
// Which conversations the recent tokens went to.
function conversations(b:Builder,p:Population,rows:Fact[],k:string,name:string,at:string){
 const all=measure(rows,k).total,stamp=stamps(p.q.zone!)
 const items=[...group(rows.filter(r=>r.session),r=>r.session!)].map(([session,rs])=>({session,n:rs.length,last:rs.at(-1)!,total:sum(rs.map(r=>value(r,k)??0))}))
 if(!items.length)return
 const order=(rank:(x:typeof items[0])=>number)=>items.map((_,i)=>i).sort((x,y)=>rank(items[y]!)-rank(items[x]!)||x-y)
 b.title('Recent conversations'+at)
 listing(b,'Recent conversations',['Last request','Requests',k==='processed'?'Tokens':name,'Share'],items,[{value:'most',label:'Most tokens',rows:order(x=>x.total)},{value:'latest',label:'Latest',rows:order(x=>x.last.end??0)}],{
   cells:x=>[stamp(x.last),fmt(x.n),short(x.total),all?part(100*x.total/all):'–'],after:x=>x.last.project?folder(x.last.project):'',
   open:x=>({view:'conversation',session:x.session,id:'',date:'',page:'0',detail:''})},'conversations','conversations')
}
