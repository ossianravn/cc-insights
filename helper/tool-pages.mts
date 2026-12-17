import type {Picked} from '../core/explore.ts'
import {cap,fmt,type Builder} from './blocks.mts'
import {buckets} from './calendar.mts'
import {change,error,group,measure,named,resolved} from './measures.mts'
import type {Population} from './population.mts'
import type {Tool} from './facts.mts'
const tenth=(v:number)=>v.toLocaleString('en-US',{minimumFractionDigits:1,maximumFractionDigits:1})
const one=(v:number|null|undefined)=>v==null?'–':!v?'0':v<.05?'<0.1':tenth(v)
const plus=(v:number)=>Math.abs(v)<.05?'0':(v>0?'+':'')+tenth(v)
const part=(v:number|null|undefined)=>v==null?'–':one(v)+'%'
export const took=(ms:number|null|undefined)=>ms==null?'–':ms<1000?Math.round(ms)+' ms':ms<60000?tenth(ms/1000)+' s'
 :Math.floor(ms/60000)+'m '+Math.floor(ms%60000/1000)+'s'
function moved(a:number|null|undefined,c:number|null|undefined){
 if(a==null||c==null||!a&&!c)return '–'
 // Beyond ten times, a percentage is harder to read than the factor.
 return !a?'New':c/a>=10?fmt(c/a,0)+'×':plus(100*(c-a)/a)+'%'
}
// ", up 39% from 164.0" for a sentence that has just named the recent value.
function since(a:number|null,c:number|null){
 if(a==null||c==null)return ''
 if(!a)return c?', after none in the earlier period':''
 const percent=100*(c-a)/a
 return Math.abs(percent)<.5?', about the same as before':', '+(c>a?'up':'down')+(c/a<10?' '+fmt(Math.abs(percent),0)+'%':'')+' from '+one(a)
}
// An MCP tool is recorded as mcp__<server>__<tool>. Show the tool first, then a short form of its server.
export function toolName(name:string){
 const [,server,tool]=/^mcp__(.+?)__(.+)$/.exec(name)??[]
 if(!server)return {tool:name,server:''}
 const plugin=/^plugin_(.+)_\1$/.exec(server)
 return {tool:tool!,server:plugin?plugin[1]!:server.startsWith('claude_ai_')?server.slice(10).replaceAll('_',' ')
   :/^[0-9a-f]{8}-[0-9a-f-]{27}$/.test(server)?server.slice(0,8):server}
}
const spoken=(name:string)=>{const n=toolName(name);return n.tool+(n.server?' ('+n.server+')':'')}
const often=(bad:number,known:number)=>bad>=3&&bad/known>=.05
function further(b:Builder){
 b.gap()
 b.pick('Look further','view',[['projects','By project'],['trend','Day by day'],['origins','Main agent and subagents'],
   ['outcomes','How calls ended'],['timing','Time and turns'],['summary','Summary and save']],'projects',{hold:true,line:'further'})
 b.go('Open','projects',{submit:'1',question:'tools',projectMetric:'frequency',metric:'frequency',point:'',outcome:''},{tone:'secondary',line:'further'})
}
// What the rates on these pages are counted over.
function basis(p:Population){
 const [a,c]=p.selected.map(rows=>rows.filter(r=>r.complete).length),left=p.selected.flat().filter(r=>!r.complete).length
 return 'Counted over '+(p.dates.earlier?fmt(a!)+' earlier and ':'')+fmt(c!)+' recent requests.'+
   (left?' '+fmt(left)+' more have an incomplete tool list and are left out.':'')
}
// Every tool in one table. Choosing a row opens that tool.
export function tools(b:Builder,p:Population){
 const {q,selected}=p,compare=!!p.dates.earlier
 const audited=(label:string,name='')=>{
   const [earlier,recent]=selected.map(rows=>measure(rows,'frequency',name))
   b.audit[label]={earlier,recent,change:change(earlier!.value,recent!.value)}
   return [earlier!,recent!] as const
 }
 const all=audited('All tools')
 if(q.tool)audited(q.tool,q.tool)
 const use=new Map<string,{calls:number[],known:number[],bad:number[]}>()
 const requests=selected.map((rows,i)=>{
   for(const r of rows)for(const t of r.tools){
     let u=use.get(t.name)
     if(!u)use.set(t.name,u={calls:[0,0],known:[0,0],bad:[0,0]})
     if(r.complete)u.calls[i]!++
     if(resolved(t))u.known[i]!++
     if(error(t))u.bad[i]!++
   }
   return rows.filter(r=>r.complete).length
 })
 const list=[...use].map(([tool,u])=>{
   const [a,c]=u.calls.map((n,i)=>requests[i]?100*n/requests[i]!:null)
   return {tool,a:a??null,c:c??null,rank:q.toolOrder==='change'?a==null||c==null?-1:Math.abs(a-c):c??-1}
 }).sort((x,y)=>y.rank-x.rank)
 b.audit.tools=list
 b.title('Tool calls')
 if(!list.length){b.text('No tool calls are recorded in this selection.');further(b);return}
 const bad=(x:{tool:string})=>use.get(x.tool)!.bad[1]!,known=(x:{tool:string})=>use.get(x.tool)!.known[1]!
 const delta=(x:typeof list[0])=>(x.c??0)-(x.a??0)
 const said=['Claude requested '+one(all[1].value)+' tool calls per 100 model requests'+(compare?since(all[0].value,all[1].value):'')+'.']
 if(compare&&requests[0]&&requests[1]){
   const ranked=[...list].sort((x,y)=>delta(y)-delta(x)),up=ranked[0]!,down=ranked.at(-1)!
   const most=(x:typeof up,word:string)=>spoken(x.tool)+' '+word+' most, from '+one(x.a)+' to '+one(x.c)
   const both=[delta(up)>=.5&&most(up,'rose'),delta(down)<=-.5&&most(down,'fell')].filter(Boolean)
   if(both.length)said.push(both.join(', and ')+'.')
 }
 const worst=[...list].sort((x,y)=>bad(y)-bad(x))[0]!
 if(often(bad(worst),known(worst)))said.push('Most failures came from '+spoken(worst.tool)+': '+fmt(bad(worst))+' of '+fmt(known(worst))+' recent calls.')
 b.text(said.join(' '))
 const row=(label:string,a:number|null,c:number|null,failed:number,of:number)=>
   [label,...(compare?[one(a),one(c),moved(a,c)]:[one(c)]),of?part(100*failed/of):'–']
 const total=(k:'known'|'bad')=>[...use.values()].reduce((n,u)=>n+u[k][1]!,0)
 const rows=[row('All tools',all[0].value,all[1].value,total('bad'),total('known')),...list.map(x=>row(toolName(x.tool).tool,x.a,x.c,bad(x),known(x)))]
 const order=(rank:(x:typeof list[0])=>number,keep=list)=>[...keep].sort((x,y)=>rank(y)-rank(x)||(y.c??0)-(x.c??0)||(y.a??0)-(x.a??0)).map(x=>list.indexOf(x)+1)
 const failing=list.filter(bad)
 b.table('Tool calls',['Calls per 100 requests',...(compare?['Earlier','Recent','Change']:['Recent']),'Failed'],rows,{key:'tools',find:'Find',pinned:1,
   after:['',...list.map(x=>toolName(x.tool).server)],open:['',...list.map(x=>x.tool)].map(tool=>({view:'tool',tool,page:'0'})),
   views:[{value:'used',label:'Most used',rows:order(x=>x.c??0)},...(compare?[{value:'change',label:'Largest change',rows:order(x=>Math.abs(delta(x)))}]:[]),
     ...(failing.length?[{value:'failed',label:'Most failures',rows:order(bad,failing)}]:[])]})
 b.note(basis(p)+' Failed is the share of recent calls that ended in an error.')
 further(b)
}
export const results:[string,string,(t:Tool)=>boolean][]=[['failed','Failed',error],['succeeded','Succeeded',t=>t.outcome==='succeeded'],
 ['denied','Denied',t=>t.outcome==='denied'],['unresolved','No result',t=>t.outcome==='unresolved'],['conflict','Unclear',t=>t.outcome==='conflict']]
const listed=200
// One tool, or every tool when none is chosen: the comparison, each day, and the calls themselves.
export function tool(b:Builder,p:Population){
 const {q,selected,dates}=p,compare=!!dates.earlier,name=q.tool||'',{tool:short,server}=toolName(name)
 const pair=(k:string)=>{
   const [earlier,recent]=selected.map(rows=>measure(rows,k,name)) as [ReturnType<typeof measure>,ReturnType<typeof measure>]
   b.audit[k]={earlier,recent,change:change(earlier.value,recent.value)}
   return [earlier,recent] as const
 }
 const rate=pair('frequency'),failure=pair('failure'),time=pair('toolTime')
 b.title(name?short:'All tool calls')
 if(server)b.note('An MCP tool, recorded as '+name+'.')
 const calls=selected.flatMap((rows,i)=>rows.flatMap(r=>named(r,name).map(t=>({r,t,i})))).reverse()
 if(!calls.length){
   b.text(name?'This selection has no recorded '+short+' calls.':'No tool calls are recorded in this selection.')
   b.go('All tools','tools',{tool:''},{tone:'secondary'});return
 }
 const recent=failure[1]
 b.text((name?'Claude called '+short+' '+one(rate[1].value)+' times':'Claude requested '+one(rate[1].value)+' tool calls')+' per 100 model requests'+
   (compare?since(rate[0].value,rate[1].value):'')+'.'+(often(recent.total??0,recent.n)?' Of '+fmt(recent.n)+' recent calls, '+fmt(recent.total)+' failed.':''))
 const points=(a:number|null,c:number|null)=>a==null||c==null?'–':plus(c-a)+' pp'
 const using=selected.map(rows=>{const known=rows.filter(r=>r.complete);return known.length?100*known.filter(r=>named(r,name).length).length/known.length:null})
 const ms=time.map(m=>m.median==null?null:m.median*1000)
 const made=[0,1].map(i=>calls.filter(c=>c.i===i).length)
 const row=(label:string,a:string,c:string,d:string)=>compare?[label,a,c,d]:[label,c]
 b.table('Comparison',row('','Earlier','Recent','Change'),[
   row('Calls per 100 requests',one(rate[0].value),one(rate[1].value),moved(rate[0].value,rate[1].value)),
   row('Requests with a call',part(using[0]),part(using[1]),points(using[0]!,using[1]!)),
   row('Calls that failed',part(failure[0].value),part(failure[1].value),points(failure[0].value,failure[1].value)),
   row('Median time per call',took(ms[0]),took(ms[1]),moved(ms[0],ms[1])),
   row('Calls in total',fmt(made[0]!),fmt(made[1]!),'')])
 const timed=time[0].n+time[1].n
 b.note(basis(p)+(timed<calls.length?' Time is known for '+fmt(timed)+' of '+fmt(calls.length)+' calls.':''))
 b.gap()
 const ranges=dates.earlier?[dates.earlier,dates.recent]:[dates.recent],byDay=group(selected.flat(),r=>r.day)
 // More than about two months of days would leave bars too thin to read.
 const weekly=ranges.some(r=>buckets(r,false).length>31)
 b.add('plot','Calls per 100 requests, by '+(weekly?'week':'day'),{split:dates.recent.a,average:(compare?rate:[rate[1]]).map(m=>m.value),
   points:ranges.flatMap(r=>buckets(r,weekly).map(x=>{
     const m=measure([...byDay].flatMap(([d,v])=>d>=x.date&&d<=x.end?v:[]),'frequency',name)
     return {...x,value:m.value,n:m.n}
   }))})
 b.title('Latest calls')
 const when=new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone:q.zone})
 const kinds=results.map(([value,label,is])=>({value,label,rows:calls.flatMap((c,i)=>is(c.t)?[i]:[])})).filter(k=>k.rows.length)
 const everything={value:'all',label:'All results',rows:calls.map((_,i)=>i)}
 const views=kinds.length>1?[everything,...kinds]:[everything]
 const sent=[...new Set(views.flatMap(v=>v.rows.slice(0,listed)))].sort((x,y)=>x-y),at=new Map(sent.map((i,n)=>[i,n]))
 const rows=sent.map(i=>calls[i]!),open:Picked[]=rows.map(c=>({view:'request',id:String(c.r.id),page:'0',detail:''}))
 const stamp=(c:typeof calls[0])=>c.r.end==null?'Undated':when.format(c.r.end)
 b.table('Latest calls',[name?'When':'Tool','Result','Took'],rows.map(c=>[name?stamp(c):toolName(c.t.name).tool,
   results.find(([,,is])=>is(c.t))?.[1]??cap(c.t.outcome),took(c.t.ms)]),{key:'calls',open,
   after:rows.map(c=>[name?'':stamp(c),c.r.project?.split(/[\\/]/).filter(Boolean).at(-1)].filter(Boolean).join(' · ')),
   views:views.map(v=>({value:v.value,label:v.label+' ('+fmt(v.rows.length)+')',rows:v.rows.slice(0,listed).map(i=>at.get(i)!)}))})
 if(views.some(v=>v.rows.length>listed))b.note('Each list holds its latest '+listed+' calls.')
 further(b)
}
