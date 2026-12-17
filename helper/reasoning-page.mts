import {cap,fmt,grew,since,whole,type Builder} from './blocks.mts'
import {change,measure,value} from './measures.mts'
import {byLevel,type Population} from './population.mts'
import type {Fact} from './facts.mts'
import {atLevel,follow,reasoned,top} from './sections.mts'
type Measured=ReturnType<typeof measure>
const metrics=[['reasoning','Reasoning'],['output','Output']] as const
const noun={reasoning:'reasoning tokens',output:'output tokens'}
function none(rows:Fact[]){
 const v=rows.flatMap(r=>value(r,'reasoning')??[])
 return v.length?100*v.filter(x=>!x).length/v.length:null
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
 const {q,selected,both,dates}=p,compare=!!dates.earlier,k=metrics.find(([m])=>m===q.response)?.[0]??'reasoning',at=atLevel(q.level)
 const pair=(rows:readonly [Fact[],Fact[]])=>[measure(rows[0],k),measure(rows[1],k)] as const
 const levels=[...p.levels].sort(([x],[y])=>byLevel(x,y)).map(([level,rows])=>({level,m:pair(p.pair(rows))}))
 for(const {level,m:[earlier,recent]} of levels)b.audit[cap(level)]={earlier,recent,change:change(earlier.value,recent.value)}
 const now=pair(selected)
 b.title('Reasoning and output')
 b.text(headline(p,k,at,now))
 for(const [response,label] of metrics)b.go(label,'levels',{response},{tone:response===k?'primary':'secondary',line:'measure'})
 const list=[...(levels.length>1?[{level:'*',m:pair(both)}]:[]),...levels],shown=(level:string)=>level===(q.level||'*')
 if(list.length)b.table('Thinking levels',['Average '+noun[k],...(compare?['Earlier','Recent','Change']:['Recent']),'Median','Requests'],
   list.map(({level,m:[x,y]})=>[level==='*'?'All levels':cap(level),...(compare?[whole(x.value),whole(y.value),grew(x.value,y.value)]:[whole(y.value)]),whole(y.median),fmt(y.selected)]),
   list.every(x=>shown(x.level))?{}:{key:'levels',after:list.map(x=>shown(x.level)?'shown below':''),open:list.map(({level})=>({view:'levels',level,auto:'',page:'0'})),
     views:[{value:'level',label:'By level',rows:list.map((_,i)=>i)}]})
 const confirmed=both[1].filter(r=>r.evidence==='verified').length,left=both[1].length-measure(both[1],k).n
 if(list.length)b.note((compare?'Median and Requests are for the recent period. ':'')+
   (left?fmt(left)+(left===1?' recent request has no '+k+' count and is':' recent requests have no '+k+' count and are')+' left out of the averages. ':'')+
   'Levels are the recorded settings'+(confirmed?', confirmed for '+fmt(confirmed)+' of '+fmt(both[1].length)+' recent requests':'')+'.')
 if(now[0].n+now[1].n)follow(b,p,{view:'levels',k,pair:selected,label:(k==='reasoning'?'Reasoning':'Output')+' tokens per request',at,
   shares:[k==='reasoning'?['Requests without reasoning',none]:['Reasoning’s share of output',reasoned]],
   head:['Reasoning','Output','Calls'],cells:r=>[whole(value(r,'reasoning')),whole(r.output),r.complete?fmt(r.tools.length):'–'],most:k==='reasoning'?'Most reasoning':'Most output'})
 b.gap()
 b.pick('Look further','view',[['projects','By project'],['trend','Day by day'],['origins','Main agent and subagents'],['evidence','Where levels came from'],
   ['records','Every request'],['summary','Summary and save']],'projects',{hold:true,line:'further'})
 b.go('Open','projects',{submit:'1',question:'levels',projectMetric:k,metric:k,point:'',['stat_'+k]:q.chartStat==='median'?'median':'mean'},{tone:'secondary',line:'further'})
}
