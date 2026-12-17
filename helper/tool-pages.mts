import {labels,type Picked} from '../core/explore.ts'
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
const whole=(v:number|null|undefined)=>v==null?'–':fmt(v,0)
// ", up 39% from 164.0" for a sentence that has just named the recent value.
function since(a:number|null,c:number|null,show=one){
 if(a==null||c==null)return ''
 if(!a)return c?', after none in the earlier period':''
 const percent=100*(c-a)/a
 return Math.abs(percent)<.5?', about the same as before':', '+(c>a?'up':'down')+(c/a<10?' '+fmt(Math.abs(percent),0)+'%':'')+' from '+show(a)
}
// " (up 39%)" where a sentence names several values.
function turned(a:number|null,c:number|null){
 if(!a||c==null)return ''
 const percent=100*(c-a)/a
 return Math.abs(percent)<.5?' (unchanged)':' ('+(c>a?'up ':'down ')+(c/a<10?fmt(Math.abs(percent),0)+'%':'from '+whole(a))+')'
}
const sizes=(written:Compared,returned:Compared)=>written[1].value==null||returned[1].value==null?'':
 ' On average, a call took '+whole(written[1].value)+' tokens to write'+turned(written[0].value,written[1].value)+
 ' and returned '+whole(returned[1].value)+turned(returned[0].value,returned[1].value)+'.'
type Compared=readonly [ReturnType<typeof measure>,ReturnType<typeof measure>]
const metrics=[['frequency','Calls'],['returned','Tokens returned'],['written','Tokens written']] as const
// An investigation saved before results were measured has no sizes, and its pages stay as they were.
const sized=(p:Population)=>p.selected.some(rows=>rows.some(r=>r.tools.some(t=>t.returned!=null||t.written!=null)))
const metricOf=(p:Population)=>sized(p)?metrics.find(([k])=>k===p.q.toolMetric)?.[0]??'frequency':'frequency'
function choose(b:Builder,view:string,now:string){
 for(const [toolMetric,label] of metrics)b.go(label,view,{toolMetric},{tone:toolMetric===now?'primary':'secondary',line:'measure'})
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
function further(b:Builder,metric:string){
 b.gap()
 b.pick('Look further','view',[['projects','By project'],['trend','Day by day'],['origins','Main agent and subagents'],
   ['outcomes','How calls ended'],['timing','Time and turns'],['summary','Summary and save']],'projects',{hold:true,line:'further'})
 b.go('Open','projects',{submit:'1',question:'tools',projectMetric:metric,metric,point:'',outcome:''},{tone:'secondary',line:'further'})
}
// What the rates on these pages are counted over.
function basis(p:Population){
 const [a,c]=p.selected.map(rows=>rows.filter(r=>r.complete).length),left=p.selected.flat().filter(r=>!r.complete).length
 return 'Counted over '+(p.dates.earlier?fmt(a!)+' earlier and ':'')+fmt(c!)+' recent requests.'+
   (left?' '+fmt(left)+' more have an incomplete tool list and are left out.':'')
}
const meaning:Record<string,string>={
 returned:'Tokens returned is how much the context had grown by the next request, less what Claude wrote. Reminders sent with a result count too.',
 written:'Tokens written is the request’s output without its reasoning and without text beside the call.'}
const shared=' Calls made in one request share its tokens by length.'
// Every tool in one table. Choosing a row opens that tool.
export function tools(b:Builder,p:Population){
 const {q,selected}=p,compare=!!p.dates.earlier,k=metricOf(p)
 const audited=(label:string,name='',metric='frequency')=>{
   const [earlier,recent]=selected.map(rows=>measure(rows,metric,name))
   b.audit[label]={earlier,recent,change:change(earlier!.value,recent!.value)}
   return [earlier!,recent!] as const
 }
 const all=audited('All tools')
 if(q.tool)audited(q.tool,q.tool)
 const size=sized(p)?{written:audited('Tokens written','','written'),returned:audited('Tokens returned','','returned')}:null
 const use=new Map<string,{calls:number[],known:number[],bad:number[],total:number[],n:number[]}>()
 const requests=selected.map((rows,i)=>{
   for(const r of rows){
     for(const t of r.tools){
       let u=use.get(t.name)
       if(!u)use.set(t.name,u={calls:[0,0],known:[0,0],bad:[0,0],total:[0,0],n:[0,0]})
       if(r.complete)u.calls[i]!++
       if(resolved(t))u.known[i]!++
       if(error(t))u.bad[i]!++
       const tokens=k==='frequency'?null:t[k]
       if(tokens!=null){u.total[i]!+=tokens;u.n[i]!++}
     }
   }
   return rows.filter(r=>r.complete).length
 })
 const list=[...use].map(([tool,u])=>{
   const [a,c]=u.calls.map((n,i)=>requests[i]?100*n/requests[i]!:null)
   return {tool,a:a??null,c:c??null,rank:q.toolOrder==='change'?a==null||c==null?-1:Math.abs(a-c):c??-1}
 }).sort((x,y)=>y.rank-x.rank)
 b.audit.tools=list
 b.title('Tool calls')
 if(!list.length){b.text('No tool calls are recorded in this selection.');further(b,k);return}
 if(size&&k!=='frequency'){
   const mean=(x:typeof list[0],i:number)=>{const u=use.get(x.tool)!;return u.n[i]?u.total[i]!/u.n[i]!:null}
   const tokens=(x:typeof list[0])=>use.get(x.tool)!.total[1]!
   const sum=list.reduce((n,x)=>n+tokens(x),0),total=size[k]
   // What a change in size per call came to over the recent calls, so one long call does not lead the list.
   const grew=(x:typeof list[0])=>{const [a,c]=[mean(x,0),mean(x,1)];return a==null||c==null?null:(c-a)*use.get(x.tool)!.n[1]!}
   const ranked=(rank:(x:typeof list[0])=>number,keep=list)=>[...keep].sort((x,y)=>rank(y)-rank(x)||(y.c??0)-(x.c??0)).map(x=>list.indexOf(x)+1)
   const top=[...list].sort((x,y)=>tokens(y)-tokens(x))[0]!,up=compare?[...list].sort((x,y)=>(grew(y)??0)-(grew(x)??0))[0]!:undefined
   const said=[(k==='returned'?'A tool call returned ':'A tool call took ')+whole(total[1].value)+(k==='returned'?' tokens':' tokens to write')+' on average'+since(total[0].value,total[1].value,whole)+'.']
   if(sum)said.push(spoken(top.tool)+' accounts for '+fmt(100*tokens(top)/sum,0)+'% of everything '+(k==='returned'?'returned':'written')+'.')
   if(up&&(grew(up)??0)>=.02*sum)said.push((up===top?'It also grew most, from ':'The largest increase came from '+spoken(up.tool)+', from ')+whole(mean(up,0))+' to '+whole(mean(up,1))+' tokens per call.')
   b.text(said.join(' '))
   choose(b,'tools',k)
   const line=(label:string,a:number|null,c:number|null,share:string)=>[label,...(compare?[whole(a),whole(c),moved(a,c)]:[whole(c)]),share]
   const known=list.filter(x=>mean(x,1)!=null||mean(x,0)!=null)
   b.table('Tool calls',[k==='returned'?'Tokens returned per call':'Tokens written per call',...(compare?['Earlier','Recent','Change']:['Recent']),'Share'],
     [line('All tools',total[0].value,total[1].value,sum?'100%':'–'),...list.map(x=>line(toolName(x.tool).tool,mean(x,0),mean(x,1),mean(x,1)==null||!sum?'–':part(100*tokens(x)/sum)))],
     {key:'tools',find:'Find',pinned:1,after:['',...list.map(x=>toolName(x.tool).server)],open:['',...list.map(x=>x.tool)].map(tool=>({view:'tool',tool,page:'0'})),
       views:[{value:'used',label:'Largest share',rows:ranked(tokens,known)},
         ...(compare?[{value:'change',label:'Largest change',rows:ranked(x=>Math.abs(grew(x)??0),known.filter(x=>grew(x)!=null))}]:[]),
         {value:'size',label:'Most per call',rows:ranked(x=>mean(x,1)??-1,known.filter(x=>mean(x,1)!=null))}]})
   const calls=[...use.values()].reduce((n,u)=>n+u.calls[1]!,0)
   b.note(meaning[k]+shared+(total[1].n<calls?' Known for '+fmt(total[1].n)+' of '+fmt(calls)+' recent calls.':''))
   further(b,k);return
 }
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
 b.text(said.join(' ')+(size?sizes(size.written,size.returned):''))
 if(size)choose(b,'tools',k)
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
 further(b,k)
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
 const rate=pair('frequency'),failure=pair('failure'),time=pair('toolTime'),k=metricOf(p)
 const size=sized(p)?{written:pair('written'),returned:pair('returned')}:null
 b.title(name?short:'All tool calls')
 if(server)b.note('An MCP tool, recorded as '+name+'.')
 const calls=selected.flatMap((rows,i)=>rows.flatMap(r=>named(r,name).map(t=>({r,t,i})))).reverse()
 if(!calls.length){
   b.text(name?'This selection has no recorded '+short+' calls.':'No tool calls are recorded in this selection.')
   b.go('All tools','tools',{tool:''},{tone:'secondary'});return
 }
 const recent=failure[1]
 b.text((name?'Claude called '+short+' '+one(rate[1].value)+' times':'Claude requested '+one(rate[1].value)+' tool calls')+' per 100 model requests'+
   (compare?since(rate[0].value,rate[1].value):'')+'.'+(size?sizes(size.written,size.returned):'')+(often(recent.total??0,recent.n)?' Of '+fmt(recent.n)+' recent calls, '+fmt(recent.total)+' failed.':''))
 const points=(a:number|null,c:number|null)=>a==null||c==null?'–':plus(c-a)+' pp'
 const using=selected.map(rows=>{const known=rows.filter(r=>r.complete);return known.length?100*known.filter(r=>named(r,name).length).length/known.length:null})
 const ms=time.map(m=>m.median==null?null:m.median*1000)
 const made=[0,1].map(i=>calls.filter(c=>c.i===i).length)
 const row=(label:string,a:string,c:string,d:string)=>compare?[label,a,c,d]:[label,c]
 b.table('Comparison',row('','Earlier','Recent','Change'),[
   row('Calls per 100 requests',one(rate[0].value),one(rate[1].value),moved(rate[0].value,rate[1].value)),
   row('Requests with a call',part(using[0]),part(using[1]),points(using[0]!,using[1]!)),
   ...(size?(['returned','written'] as const).map(m=>row(labels[m]!,whole(size[m][0].value),whole(size[m][1].value),moved(size[m][0].value,size[m][1].value))):[]),
   row('Calls that failed',part(failure[0].value),part(failure[1].value),points(failure[0].value,failure[1].value)),
   row('Median time per call',took(ms[0]),took(ms[1]),moved(ms[0],ms[1])),
   row('Calls in total',fmt(made[0]!),fmt(made[1]!),'')])
 const known=[['time',time] as const,...(size?[['tokens returned',size.returned] as const,['tokens written',size.written] as const]:[])]
   .map(([label,m])=>({label,n:m[0].n+m[1].n})).filter(x=>x.n<calls.length).map(x=>x.label+' for '+fmt(x.n))
 b.note(basis(p)+(known.length?' Of '+fmt(calls.length)+' calls, we know '+known.slice(0,-1).join(', ')+(known.length>1?' and ':'')+known.at(-1)+'.':''))
 b.gap()
 if(size)choose(b,'tool',k)
 const ranges=dates.earlier?[dates.earlier,dates.recent]:[dates.recent],byDay=group(selected.flat(),r=>r.day)
 // More than about two months of days would leave bars too thin to read.
 const weekly=ranges.some(r=>buckets(r,false).length>31)
 const drawn=size&&k!=='frequency'?size[k]:rate
 b.add('plot',labels[k]+', by '+(weekly?'week':'day'),{split:dates.recent.a,average:(compare?drawn:[drawn[1]]).map(m=>m.value),
   points:ranges.flatMap(r=>buckets(r,weekly).map(x=>{
     const m=measure([...byDay].flatMap(([d,v])=>d>=x.date&&d<=x.end?v:[]),k,name)
     return {...x,value:m.value,n:m.n}
   }))})
 if(k!=='frequency')b.note(meaning[k]+shared)
 if(size)versions(b,p,name)
 b.title('Latest calls')
 const when=new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone:q.zone})
 const kinds=results.map(([value,label,is])=>({value,label,rows:calls.flatMap((c,i)=>is(c.t)?[i]:[])})).filter(k=>k.rows.length)
 const everything={value:'all',label:'All results',rows:calls.map((_,i)=>i)}
 const largest=calls.flatMap((c,i)=>c.t.returned==null?[]:[i]).sort((x,y)=>calls[y]!.t.returned!-calls[x]!.t.returned!)
 const views=[everything,...(largest.length?[{value:'largest',label:'Largest results',rows:largest}]:[]),...(kinds.length>1?kinds:[])]
 const sent=[...new Set(views.flatMap(v=>v.rows.slice(0,listed)))].sort((x,y)=>x-y),at=new Map(sent.map((i,n)=>[i,n]))
 const rows=sent.map(i=>calls[i]!),open:Picked[]=rows.map(c=>({view:'request',id:String(c.r.id),page:'0',detail:''}))
 const stamp=(c:typeof calls[0])=>c.r.end==null?'Undated':when.format(c.r.end)
 b.table('Latest calls',[name?'When':'Tool','Result','Took',...(size?['Returned']:[])],rows.map(c=>[name?stamp(c):toolName(c.t.name).tool,
   results.find(([,,is])=>is(c.t))?.[1]??cap(c.t.outcome),took(c.t.ms),...(size?[whole(c.t.returned)]:[])]),{key:'calls',open,
   after:rows.map(c=>[name?'':stamp(c),c.r.project?.split(/[\\/]/).filter(Boolean).at(-1)].filter(Boolean).join(' · ')),
   views:views.map(v=>({value:v.value,label:v.label+' ('+fmt(v.rows.length)+')',rows:v.rows.slice(0,listed).map(i=>at.get(i)!)}))})
 if(views.some(v=>v.rows.length>listed))b.note('Each list holds '+listed+' calls at most.')
 further(b,k)
}
// The same measures for each version of Claude Code. Work differs between versions too, so this shows when, not why.
function versions(b:Builder,p:Population,name:string){
 const order=new Intl.Collator('en',{numeric:true})
 const rows=[...group(p.selected.flat().filter(r=>r.version&&named(r,name).length),r=>r.version!)].map(([version,rs])=>{
   const [returned,written]=[measure(rs,'returned',name),measure(rs,'written',name)]
   return {version,n:returned.n,cells:[version,fmt(rs.reduce((n,r)=>n+named(r,name).length,0)),whole(returned.value),whole(written.value)]}
 }).filter(v=>v.n>=5).sort((x,y)=>order.compare(y.version,x.version))
 if(rows.length<2)return
 b.title('By Claude Code version')
 b.table('By Claude Code version',['Version','Calls','Tokens returned','Tokens written'],rows.slice(0,8).map(v=>v.cells))
 b.note('Averages per call'+(rows.length>8?' for the latest 8 of '+rows.length+' versions':'')+'. The work differs between versions as well, so a step here is not proof of what caused it.')
}
