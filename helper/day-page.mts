import {labels,type Picked} from '../core/explore.ts'
import {fmt,grew,one,part,short,since,tokens,whole,type Builder} from './blocks.mts'
import {buckets,shift} from './calendar.mts'
import {span} from './explore-page.mts'
import type {Fact} from './facts.mts'
import {change,group,measure,named,ofTool,sum,value} from './measures.mts'
import type {Population} from './population.mts'
import {atLevel,chart,conversations,folder,listing,monthDay,opened,stamps,type Figure} from './sections.mts'
import {unusual} from './timeline.mts'
import {took,toolName} from './tool-pages.mts'
const at=(d:string)=>Date.parse(d+'T00:00Z')
const weekday=new Intl.DateTimeFormat('en-US',{weekday:'short',month:'short',day:'numeric',timeZone:'UTC'})
const full=new Intl.DateTimeFormat('en-US',{weekday:'long',month:'long',day:'numeric',year:'numeric',timeZone:'UTC'})
const list=(said:string[])=>said.length<2?said.join(''):said.slice(0,-1).join(', ')+' and '+said.at(-1)
const count=(n:number,noun:string)=>fmt(n)+' '+noun+(n===1?'':'s')
const seconds:Figure=v=>took(v==null?null:v*1000)
// How each measure is named: `label` in a list, `series` over a chart, `said` at the start of a sentence, and `head`
// above a column. `show` writes one value, and `all` writes a total.
type Shown={k:string,label:string,series:string,said:string,head:string,show:Figure,all:Figure}
const plain:Record<string,[label:string,series:string,head:string]>={
 processed:['All tokens','Tokens per request','Tokens'],read:['Cache reads','Cache reads per request','Cache reads'],
 write:['Cache creation','Cache creation per request','Creation'],output:['Output','Output tokens per request','Output'],
 reasoning:['Reasoning','Reasoning tokens per request','Reasoning'],input:['Uncached input','Uncached input per request','Uncached']
}
function shown(k:string,tool=''):Shown{
 const name=tool?toolName(tool).tool:''
 if(plain[k]){const [label,series,head]=plain[k];return {k,label,series,said:series,head,show:tokens,all:short}}
 if(k==='frequency'){const series=(name||'Tool')+' calls per 100 requests';return {k,label:series,series,said:series,head:'Calls',show:one,all:whole}}
 if(k==='returned'||k==='written'){
   const series='Tokens '+k+' per '+(name||'tool')+' call'
   return {k,label:series,series,said:series,head:k==='returned'?'Returned':'Written',show:tokens,all:short}
 }
 if(k==='duration')return {k,label:'Response time',series:'Seconds per request',said:'Response time',head:'Time',show:seconds,all:seconds}
 return {k,label:labels[k]??k,series:labels[k]??k,said:labels[k]??k,head:'Value',show:one,all:one}
}
const usual=['processed','read','write','output','reasoning','input','frequency','duration']
// What one request added to the measure, so that the parts of a day add up.
const amount=(r:Fact,k:string,name:string)=>k==='returned'||k==='written'?sum(named(r,name).flatMap(t=>t[k]??[])):value(r,k,name)
const flagged=(p:Population,k:string)=>unusual(p).filter(f=>f.k===k)
// One row per day or week that has requests. Choosing a row opens it.
function dates(b:Builder,p:Population,spans:{date:string,end:string}[],m:Shown,name:string,weekly:boolean,odd:Set<string>){
 const byDay=group(p.selected.flat(),r=>r.day),{k}=m,today=p.dates.today
 const items=spans.flatMap(s=>{
   const rows=[...byDay].flatMap(([d,v])=>d>=s.date&&d<=s.end?v:[])
   return rows.length?[{...s,rows:rows.length,m:measure(rows,k,name)}]:[]
 }).reverse()
 const order=(rank:(x:typeof items[0])=>number)=>items.map((_,i)=>i).sort((x,y)=>rank(items[y]!)-rank(items[x]!)||x-y)
 const calls=k==='returned'||k==='written'
 listing(b,weekly?'Weeks':'Days',k==='frequency'?[weekly?'Week':'Day','Per 100','Calls','Requests']:[weekly?'Week':'Day','Average','Median',calls?'Calls':'Requests','Total'],items,[
   {value:'latest',label:'Latest',rows:items.map((_,i)=>i)},{value:'highest',label:'Highest',rows:order(x=>x.m.value??-1)},
   {value:'most',label:'Most requests',rows:order(x=>x.rows)}],{
   cells:x=>[weekly?stretch(x.date,x.end):weekday.format(at(x.date)),m.show(x.m.value),...(k==='frequency'?[whole(x.m.total),fmt(x.m.n)]:[m.show(x.m.median),fmt(x.m.n),m.all(x.m.total)])],
   after:x=>[odd.has(x.date)&&'unusual',x.end>=today&&x.date<=today?(weekly?'so far':'today so far'):weekly&&at(x.end)-at(x.date)<6*864e5&&'partial week'].filter(Boolean).join(', '),
   open:x=>({view:weekly?'week':'day',date:x.date,until:weekly?x.end:'',metric:k,id:'',page:'0',detail:''})},weekly?'weeks':'days',weekly?'weeks':'days')
 return items
}
const stretch=(a:string,z:string)=>monthDay(a)+(a===z?'':' – '+(a.slice(0,7)===z.slice(0,7)?String(Number(z.slice(8))):monthDay(z)))
const rule='An unusual day has an average more than a quarter above or below the middle day of the 28 days before it, and outside their usual spread.'
// One measure over time: a chart of both periods, and every day or week in a table.
export function dayByDay(b:Builder,p:Population){
 const {q,selected}=p,k=q.metric||'reasoning',name=ofTool(k)?q.tool||'':'',weekly=q.unit==='week',median=q.stat==='median'&&k!=='frequency'
 const ranges=p.dates.earlier?[p.dates.earlier,p.dates.recent]:[p.dates.recent],byDay=group(selected.flat(),r=>r.day)
 const read=(m:ReturnType<typeof measure>)=>median?m.median:m.value,spans=ranges.flatMap(r=>buckets(r,weekly))
 // A saved investigation compares these figures and the date in focus when it is replayed, so both stay as they were.
 const audited=spans.map(s=>{
   const m=measure([...byDay].flatMap(([d,v])=>d>=s.date&&d<=s.end?v:[]),k,name)
   return {...s,ids:m.ids,value:read(m),n:m.n}
 })
 q.point=audited[Math.max(0,audited.findIndex(d=>d.date===(q.point||audited.filter(d=>d.n).at(-1)?.date)))]!.date
 b.audit.buckets=audited
 const [a,c]=selected.map(rows=>measure(rows,k,name)) as [ReturnType<typeof measure>,ReturnType<typeof measure>]
 b.audit[labels[k]!]={earlier:a,recent:c,change:change(a.value,c.value)}
 const m=shown(k,name),level=atLevel(q.level),flags=weekly?[]:flagged(p,k),odd=flags.filter(f=>f.flagged).map(f=>f.date)
 const says=median?' had a median of ':k==='frequency'?' came to ':' averaged ',known=audited.filter(d=>d.value!=null),top=[...known].sort((x,y)=>y.value!-x.value!)[0]
 const said=[c.value==null?a.value==null?'Nothing was measured'+level+' in these dates.':'Nothing was measured'+level+' in the recent period. Before that, '+m.said.charAt(0).toLowerCase()+m.said.slice(1)+says+m.show(read(a))+'.'
   :m.said+level+says+m.show(read(c))+(p.dates.earlier?' in the recent period':'')+since(read(a),read(c),m.show)+'.']
 if(top&&known.length>1)said.push('The highest '+(weekly?'week was ':'day was ')+stretch(top.date,top.end)+', at '+m.show(top.value)+(top.n<30?' from only '+count(top.n,a.denominatorUnit==='invocations'?'call':'request'):'')+'.')
 if(odd.length)said.push((k==='processed'?'The token count':m.label)+' was unusual on '+(odd.length<4?list(odd.map(monthDay)):fmt(odd.length)+' days')+'.')
 b.title('Day by day')
 b.text(said.join(' '))
 const options=[...new Set([...usual,...(name?['returned','written']:[]),k])].map(x=>[x,shown(x,ofTool(x)?q.tool:'').label])
 b.pick('Measure','metric',options,k,{line:'measure'})
 for(const [unit,word] of [['day','Daily'],['week','Weekly']] as const)b.go(word,'trend',{unit},{tone:(unit==='week')===weekly?'primary':'secondary',line:'measure'})
 if(known.length){
   b.gap()
   if(k!=='frequency')for(const [stat,word] of [['mean','Average'],['median','Median']] as const)b.go(word,'trend',{stat},{tone:(stat==='median')===median?'primary':'secondary',line:'stat'})
   chart(b,p,m.series+level,rows=>{const x=measure(rows,k,name);return {value:read(x),n:x.n}},[read(a),read(c)],median?'median':undefined,weekly)
   b.title(weekly?'Weeks':'Days')
   dates(b,p,spans,m,name,weekly,new Set(odd))
   if(odd.length)b.note(rule)
   else if(flags.length&&flags.every(f=>f.flagged==null))b.note('Too few earlier days are measured to tell which days are unusual.')
 }
 b.gap()
 b.pick('Look further','view',[['projects','By project'],['origins','Main agent and subagents'],['levels','Reasoning and output'],['tokens','Token consumption'],
   ['tools','Tool calls'],['changes','Changes and updates'],['records','Every request'],['summary','Summary and save']],'projects',{hold:true,line:'further'})
 b.go('Open','projects',{submit:'1',question:'trend',projectMetric:k,near:''},{tone:'secondary',line:'further'})
}
// The figures a saved investigation keeps about a day. They cover the measure in focus and the three main ones.
function audit(b:Builder,p:Population,rest:Fact[],rows:Fact[],k:string){
 for(const key of new Set([k,'output','reasoning','processed'])){
   const [earlier,recent]=[rest,rows].map(rs=>measure(rs,key,ofTool(key)?p.q.tool:'')) as [ReturnType<typeof measure>,ReturnType<typeof measure>]
   b.audit[labels[key]!]={earlier,recent,change:change(earlier.value,recent.value)}
 }
 const ranked=rows.flatMap(r=>{const v=value(r,k,p.q.tool);return v==null?[]:[{id:r.id,v}]}).sort((x,y)=>y.v-x.v||x.id-y.id)
 b.audit.concentration={total:sum(ranked.map(x=>x.v)),top:sum(ranked.slice(0,3).map(x=>x.v)),ids:ranked.map(x=>x.id)}
}
// One day, or the days of one week, against the other days of the same period: what differed, and what it was made of.
export function slice(b:Builder,p:Population){
 const {q,selected}=p,weekly=q.view!=='day',from=q.date!,to=weekly?q.until||from:from,k=q.metric||'output',name=ofTool(k)?q.tool||'':''
 const recent=from>=p.dates.recent.a,period=selected[recent?1:0],inside=(r:Fact)=>r.day>=from&&r.day<=to
 const rows=period.filter(inside),rest=period.filter(r=>!inside(r)),level=atLevel(q.level),when=weekly?'this week':'this day'
 if(!weekly)audit(b,p,rest,rows,k)
 const m=shown(k,name),[other,here]=[rest,rows].map(rs=>measure(rs,k,name)) as [ReturnType<typeof measure>,ReturnType<typeof measure>]
 const flags=weekly?[]:unusual(p).filter(f=>f.date===from),flag=flags.find(f=>f.k===k&&f.flagged)
 b.title(from===to?full.format(at(from)):span(from,to))
 const said:string[]=[]
 if(!rows.length)said.push('No requests were recorded'+level+' '+(weekly?'in this week.':'on this day.'))
 else{
   const days=p.dates.earlier?'the other '+(recent?'recent':'earlier')+' days':'the other days'
   if(here.value==null)said.push('None of the requests recorded this measure.')
   else{
     const percent=other.value?100*(here.value-other.value)/other.value:null
     said.push(m.said+level+(k==='frequency'?' came to ':' averaged ')+m.show(here.value)+(weekly?' in ':' on ')+when+
       (percent==null?'':Math.abs(percent)<.5?', about the same as on '+days:', '+fmt(Math.abs(percent),0)+'% '+(percent>0?'more':'less')+' than the '+m.show(other.value)+' of '+days)+'.')
   }
   if(flag)said.push('That is unusual: of the '+flag.reference.length+' measured days before it, the middle one averaged '+m.show(flag.median)+'.')
   const known=(key:'session'|'project'|'version')=>[...new Set(rows.flatMap(r=>r[key]??[]))],versions=known('version'),loose=rows.filter(r=>!r.session).length
   said.push((weekly?'The week had ':'The day had ')+count(rows.length,'request')+' in '+count(known('session').length,'conversation')+' and '+count(known('project').length,'project')+
     (!versions.length?'':versions.length<4?', on Claude Code '+list(versions):', on '+versions.length+' versions of Claude Code')+'.')
   if(loose)said.push(count(loose,'request')+(loose===1?' has':' have')+' no recorded conversation.')
 }
 b.text(said.join(' '))
 if(!weekly){
   const days=[...new Set(selected.flat().map(r=>r.day))].sort(),before=days.filter(d=>d<from).at(-1),after=days.find(d=>d>from)
   for(const [word,date] of [['Previous day',before],['Next day',after]])if(date)b.go(word!,'day',{date},{tone:'secondary',line:'step'})
 }
 if(rows.length){
   const shows=[...new Set([...usual.filter(x=>x!=='input'),k])].map(x=>shown(x,x===k?name:'')),odd=new Set(flags.filter(f=>f.flagged).map(f=>f.k))
   b.gap()
   b.table('Averages',['Average per request','Other days',weekly?'This week':'This day','Change'],shows.map(x=>{
     const [y,z]=[rest,rows].map(rs=>measure(rs,x.k,x.k===k?name:'').value) as [number|null,number|null]
     return [x.label,x.show(y),x.show(z),grew(y,z)]
   }),{key:'averages',after:shows.map(x=>[x.k===k&&'shown below',odd.has(x.k)&&'unusual'].filter(Boolean).join(', ')),
     open:shows.map(x=>({view:q.view!,metric:x.k,page:'0'})),views:[{value:'all',label:'All',rows:shows.map((_,i)=>i)}]})
   if(weekly){
     const spans=buckets({a:from,b:to} as Parameters<typeof buckets>[0],false)
     b.title('Days')
     dates(b,p,spans,m,name,false,new Set(flagged(p,k).filter(f=>f.flagged).map(f=>f.date)))
   }
   const of=(r:Fact)=>amount(r,k,name),measured=rows.filter(r=>value(r,k,name)!=null)
   const clock=new Intl.DateTimeFormat('en-US',{hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone:q.zone}),stamp=weekly?stamps(q.zone!):(r:Fact)=>clock.format(r.end!)
   if(measured.length){
     conversations(b,measured,{label:'Conversations',most:'Largest share',head:m.head,of,show:m.all,stamp,date:weekly?'':from})
     const ordered=[...measured].reverse(),total=sum(measured.map(r=>of(r)!)),largest=ordered.map((_,i)=>i).sort((x,y)=>of(ordered[y]!)!-of(ordered[x]!)!||x-y)
     const extra=(k==='read'||k==='write'||k==='input'?['processed','output']:k==='output'?['reasoning','processed']:['output','processed']).filter(x=>x!==k).map(x=>shown(x))
     b.title('Requests')
     listing(b,'Requests',['When',m.head,...extra.map(x=>x.head),...(k==='frequency'?[]:['Calls'])],ordered,[{value:'largest',label:'Largest',rows:largest},{value:'latest',label:'Latest',rows:ordered.map((_,i)=>i)}],{
       cells:r=>[stamp(r),m.all(of(r)),...extra.map(x=>whole(value(r,x.k))),...(k==='frequency'?[]:[r.complete?fmt(r.tools.length):'–'])],after:r=>r.project?folder(r.project):'',open:opened},'requests','requests')
     if(total&&measured.length>3)b.note('The three largest requests hold '+part(100*sum(largest.slice(0,3).map(i=>of(ordered[i]!)!))/total)+' of '+when+'’s total.')
   }
 }
 const looks:[string,Picked][]=[]
 if(rows.length&&!weekly)looks.push(['The comparison without this day',{view:'home',exclude:[...p.excluded,from].join(',')}])
 looks.push(['Changes near this date',{view:'changes',near:from}])
 for(const f of flags.filter(f=>f.reference.length&&f.k===k))looks.push(['The days it is compared with',{view:'reference',referenceMetric:f.k}])
 looks.push(['Summary and save',{view:'summary',question:weekly?'trend':'day'}])
 const options=looks.map(([word,set])=>[JSON.stringify({page:'0',...set}),word])
 b.gap()
 b.pick('Look further','look',options,options[0]![0],{hold:true,line:'further'})
 b.go('Open',q.view!,{submit:'1'},{tone:'secondary',line:'further'})
}
// The days that decide whether one day counts as unusual. They can lie before the dates on display.
export function reference(b:Builder,p:Population){
 const f=unusual(p).find(x=>x.date===p.q.date&&x.k===p.q.referenceMetric)
 b.title('The days before '+monthDay(p.q.date!))
 if(!f||f.median==null){b.text('No earlier days are measured.');return}
 const m=shown(f.k),low=Math.max(0,f.median-f.threshold!),high=f.median+f.threshold!
 b.text(m.series+atLevel(p.q.level)+' averaged '+m.show(f.candidate.mean)+' on '+monthDay(f.date)+'. '+
   (f.flagged==null?'It takes seven measured days to tell whether that is unusual, and only '+fmt(f.reference.length)+(f.reference.length===1?' is':' are')+' measured here.'
     :'After these days, '+m.show(low)+' to '+m.show(high)+' counts as usual, so '+monthDay(f.date)+(f.flagged?' stands out.':' does not stand out.')))
 b.table('Days before',['Day','Average','Requests'],[...f.reference].reverse().map(x=>[weekday.format(at(x.date)),m.show(x.mean),fmt(x.ids.length)]))
 b.note('The usual range lies around the middle of these daily averages. It reaches at least a quarter to each side, and further when the days vary a lot. Days from '+monthDay(f.start)+' to '+monthDay(shift(f.date,-1))+' count when they are measured.')
}
