import {cap,fmt,moved,part,points,since,whole,type Builder} from './blocks.mts'
import {change,measure,paired,sum,value} from './measures.mts'
import {byLevel,namedLevel,type Population} from './population.mts'
import type {Fact} from './facts.mts'
import {chart,folder,listing,opened,stamps,thin,versions} from './sections.mts'
type Measured=ReturnType<typeof measure>
const metrics=[['reasoning','Reasoning'],['output','Output']] as const
const noun={reasoning:'reasoning tokens',output:'output tokens'}
// What share of all tokens the largest twentieth of the requests holds.
function top(rows:Fact[],k:string){
 const v=rows.flatMap(r=>value(r,k)??[]).sort((x,y)=>y-x),total=sum(v)
 return v.length<100||!total?null:100*sum(v.slice(0,Math.round(v.length/20)))/total
}
// Reasoning as a share of output, over requests that recorded both.
function share(rows:Fact[]){
 const both=rows.filter(paired),output=sum(both.map(r=>r.output!))
 return output?100*sum(both.map(r=>r.reasoning!))/output:null
}
function headline(p:Population,k:keyof typeof noun,at:string,[a,c]:readonly [Measured,Measured]){
 const verb=k==='reasoning'?'reported ':'generated '
 if(c.value==null)return a.value==null?(p.selected.flat().length?'No '+noun[k]+' were recorded'+at+'.':'No requests were recorded'+at+' in these dates.')
   :'Nothing was measured'+at+' in the recent period. Before that, Claude '+verb+whole(a.value)+' '+noun[k]+' per request on average.'
 const said=['Claude '+verb+whole(c.value)+' '+noun[k]+' per request'+at+' on average'+since(a.value,c.value,whole)+'.']
 said.push(!c.median?'More than half of the requests had none.':'The median request had '+whole(c.median)+(a.median?since(a.median,c.median,whole):'')+'.')
 const held=top(p.selected[1],k)
 if(held!=null&&held>=100/3)said.push('A few long requests weigh heavily: the largest 5% hold '+fmt(held,0)+'% of the tokens.')
 return said.join(' ')
}
// How much Claude thinks and writes in each request. Every level is compared in one table, and the rest of the page
// follows the level in focus. Choosing a row moves the focus.
export function reasoning(b:Builder,p:Population){
 const {q,selected,both,dates}=p,compare=!!dates.earlier,k=metrics.find(([m])=>m===q.response)?.[0]??'reasoning'
 const focus=q.level&&q.level!=='*'?q.level:'',name=cap(focus),at=focus?' at '+(namedLevel(focus)?name:'level '+name):''
 const pair=(rows:readonly [Fact[],Fact[]],m:string=k)=>[measure(rows[0],m),measure(rows[1],m)] as const
 const levels=[...p.levels].sort(([x],[y])=>byLevel(x,y)).map(([level,rows])=>({level,m:pair(p.pair(rows))}))
 for(const {level,m:[earlier,recent]} of levels)b.audit[cap(level)]={earlier,recent,change:change(earlier.value,recent.value)}
 const now=pair(selected),[a,c]=now
 b.title('Reasoning and output')
 b.text(headline(p,k,at,now))
 for(const [response,label] of metrics)b.go(label,'levels',{response},{tone:response===k?'primary':'secondary',line:'measure'})
 const list=[...(levels.length>1?[{level:'*',m:pair(both)}]:[]),...levels],shown=(level:string)=>level===(focus||'*')
 // A change from zero has no percentage.
 const grew=(x:number|null,y:number|null)=>x?moved(x,y):'–'
 if(list.length)b.table('Thinking levels',['Average '+noun[k],...(compare?['Earlier','Recent','Change']:['Recent']),'Median','Requests'],
   list.map(({level,m:[x,y]})=>[level==='*'?'All levels':cap(level),...(compare?[whole(x.value),whole(y.value),grew(x.value,y.value)]:[whole(y.value)]),whole(y.median),fmt(y.selected)]),
   list.every(x=>shown(x.level))?{}:{key:'levels',after:list.map(x=>shown(x.level)?'shown below':''),open:list.map(({level})=>({view:'levels',level,auto:'',page:'0'})),
     views:[{value:'level',label:'By level',rows:list.map((_,i)=>i)}]})
 const confirmed=both[1].filter(r=>r.evidence==='verified').length,left=both[1].length-measure(both[1],k).n
 if(list.length)b.note((compare?'Median and Requests are for the recent period. ':'')+
   (left?fmt(left)+(left===1?' recent request has no '+k+' count and is':' recent requests have no '+k+' count and are')+' left out of the averages. ':'')+
   'Levels are the recorded settings'+(confirmed?', confirmed for '+fmt(confirmed)+' of '+fmt(both[1].length)+' recent requests':'')+'.')
 const median=q.chartStat==='median'
 if(a.n+c.n){
   b.gap()
   const label=k==='reasoning'?'Reasoning':'Output'
   for(const [chartStat,word] of [['','Average'],['median','Median']] as const)b.go(word,'levels',{chartStat},{tone:(chartStat==='median')===median?'primary':'secondary',line:'stat'})
   const read=(m:Measured)=>median?m.median:m.value
   thin(b,chart(b,p,label+' tokens per request'+at,rows=>{const m=measure(rows,k);return {value:read(m),n:m.n}},now.map(read),median?'median':undefined))
   const row=(title:string,x:string,y:string,d:string)=>compare?[title,x,y,d]:[title,y]
   const tokens=(title:string,m:'median'|'p90')=>row(title,whole(a[m]),whole(c[m]),grew(a[m],c[m]))
   const percent=(title:string,read:(rows:Fact[])=>number|null)=>{const [x,y]=selected.map(read);return row(title,part(x),part(y),points(x,y))}
   const none=(rows:Fact[])=>{const v=rows.flatMap(r=>value(r,'reasoning')??[]);return v.length?100*v.filter(x=>!x).length/v.length:null}
   b.title('How much requests differ'+at)
   b.table('How much requests differ',row('','Earlier','Recent','Change'),[tokens('Median request','median'),tokens('Nine in ten stay below','p90'),
     percent('Share held by the largest 5%',rows=>top(rows,k)),k==='reasoning'?percent('Requests without reasoning',none):percent('Reasoning’s share of output',share),
     row('Requests measured',fmt(a.n),fmt(c.n),'')])
   versions(b,selected.flat(),['Requests','Average','Median'],rows=>{const m=measure(rows,k);return m.n<20?null:[fmt(m.n),whole(m.value),whole(m.median)]},
     label+' tokens per request'+at)
   const rows=selected.flat().filter(r=>value(r,k)!=null).reverse(),stamp=stamps(q.zone!)
   b.title('Requests'+at)
   listing(b,'Requests',['When','Reasoning','Output','Calls'],rows,[
     {value:'largest',label:k==='reasoning'?'Most reasoning':'Most output',rows:rows.map((_,i)=>i).sort((x,y)=>value(rows[y]!,k)!-value(rows[x]!,k)!||x-y)},
     {value:'latest',label:'Latest',rows:rows.map((_,i)=>i)}],{
     cells:r=>[stamp(r),whole(value(r,'reasoning')),whole(r.output),r.complete?fmt(r.tools.length):'–'],after:r=>r.project?folder(r.project):'',open:opened},'requests','requests')
 }
 b.gap()
 b.pick('Look further','view',[['projects','By project'],['trend','Day by day'],['origins','Main agent and subagents'],['evidence','Where levels came from'],
   ['records','Every request'],['summary','Summary and save']],'projects',{hold:true,line:'further'})
 b.go('Open','projects',{submit:'1',question:'levels',projectMetric:k,metric:k,point:'',['stat_'+k]:median?'median':'mean'},{tone:'secondary',line:'further'})
}
