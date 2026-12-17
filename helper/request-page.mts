import {existsSync} from 'node:fs'
import {labels,type Picked} from '../core/explore.ts'
import {cap,fmt,type Builder} from './blocks.mts'
import {span} from './explore-page.mts'
import type {Fact} from './facts.mts'
import {distribution,error,sum,value} from './measures.mts'
import {friendly,inside,type Population} from './population.mts'
import {results,took,toolName} from './tool-pages.mts'
const find=(p:Population)=>p.turnRows.find(r=>String(r.id)===p.q.id)
const folder=(path:string)=>path.split(/[\\/]/).filter(Boolean).at(-1)??path
const list=(parts:string[])=>parts.length<2?parts.join(''):parts.slice(0,-1).join(', ')+' and '+parts.at(-1)
const ended:Record<string,string>={refusal:'It ended in a refusal.',max_tokens:'It was cut off at its output limit.'}
// How the request ended: the tools it asked for and what became of them.
function ending(r:Fact){
 const n=r.tools.length,stop=ended[r.completion??'']
 if(!n)return !r.complete?'Its tool calls were not recorded.':stop??'It asked for no tools'+(r.completion==='end_turn'?' and ended the turn':'')+'.'
 const asked=n===1?'It asked for one call to '+toolName(r.tools[0]!.name).tool:'It asked for '+(r.complete?'':'at least ')+fmt(n)+' tool calls'
 const said:Record<string,[string,string]>={failed:['which failed','failed'],succeeded:['which succeeded','succeeded'],
   denied:['which was denied','denied'],unresolved:['which has no recorded result','without a recorded result'],conflict:['with an unclear result','unclear']}
 const kinds=results.map(([id,,is])=>({id,n:r.tools.filter(is).length})).filter(k=>k.n)
 return (n===1?asked+', '+said[kinds[0]!.id]![0]
   :kinds.length===1?asked+', '+(kinds[0]!.id==='succeeded'?'and all succeeded':'all '+said[kinds[0]!.id]![1])
   :asked+': '+list(kinds.map(k=>fmt(k.n)+' '+said[k.id]![1])))+'.'+(stop?' '+stop:'')
}
// One request: what it read and wrote, what it asked for, and how that compares with others like it.
export function request(b:Builder,p:Population){
 const {q}=p,r=find(p)
 if(!r){b.title('Request');b.text('This request is not in the history shown here.');return}
 const at=new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',year:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone:q.zone,timeZoneName:'short'})
 b.title(r.end==null?'Undated request':'Request on '+at.format(r.end))
 // Right under the title, so the buttons stay in place while the user steps through a conversation.
 const talk=r.session?p.all.filter(x=>x.session===r.session):[],mine=talk.filter(x=>x.agent===r.agent),i=mine.indexOf(r)
 if(i>=0&&mine.length>1){
   for(const [label,x] of [['Previous',mine[i-1]],['Next',mine[i+1]]] as const)if(x)b.go(label,'request',{id:String(x.id)},{tone:'secondary',line:'step'})
   b.note('Request '+fmt(i+1)+' of '+fmt(mine.length)+(mine.length===talk.length?' in this conversation':r.agent?' by this subagent':' by the main agent in this conversation'),{line:'step'})
 }
 // Others of the same model, level and kind of agent, from the period this request belongs to. A subagent starts with
 // little context, so the main agent's requests would say nothing about it.
 const period=[p.dates.recent,p.dates.earlier].find(d=>inside(r,d))
 const others=p.all.filter(x=>x.id!==r.id&&x.model===r.model&&x.level===r.level&&x.scope===r.scope&&(!period||inside(x,period)))
 const typical=(k:string)=>distribution(others.flatMap(x=>value(x,k)??[])).median
 const compared=others.length>=20
 const parts=[r.input,r.write,r.read],context=parts.every(v=>v!=null)?parts.reduce<number>((n,v)=>n+v!,0):null
 const reasoning=value(r,'reasoning'),wrote=r.output==null?'':'wrote '+fmt(r.output)+(context==null?' tokens':'')+(reasoning?', of which '+fmt(reasoning)+(reasoning===1?' was':' were')+' reasoning':'')
 const said=[context==null&&!wrote?'The tokens of this request were not recorded.'
   :'Claude '+[context!=null&&'read '+fmt(context)+' tokens of context',wrote].filter(Boolean).join(' and ')+'.']
 const usual=compared?typical('output'):null
 if(usual&&r.output!=null&&r.output/usual>=3)said.push('That is '+fmt(r.output/usual,0)+' times the output of a typical request like it.')
 const cached=context&&context>=20000?100*r.read!/context:null
 if(cached!=null&&cached<50)said.push((cached<1?'Almost none':'Only '+fmt(cached,0)+'%')+' of the context came from the cache.')
 const added=r.tools.flatMap(t=>t.returned??[])
 const back=added.length?(added.length===1?'Its result':'Together, the results')+' added '+fmt(sum(added))+' tokens to the context.':''
 b.text([...said,ending(r),back].filter(Boolean).join(' '))
 const turn=r.turn?p.turnRows.filter(x=>x.session===r.session&&x.agent===r.agent&&x.turn===r.turn):[]
 const source:Record<string,string>={verified:', confirmed',observed:', from recorded settings'}
 b.gap()
 b.field('Model',friendly(r.model))
 b.field('Thinking',cap(r.level)+(source[r.evidence]??''))
 b.field('Project',r.project?folder(r.project):'Not recorded')
 b.field('Agent',({main:'Main agent',subagent:'Subagent',auxiliary:'Auxiliary'} as Picked)[r.scope]??'Not recorded')
 if(r.step!=null&&turn.length)b.field('Turn','Step '+fmt(r.step+1)+' of '+fmt(Math.max(turn.length,r.step+1))+(r.turnMs==null?'':', '+took(r.turnMs)+' in all'))
 if(r.version)b.field('Client','Claude Code '+r.version)
 if(r.tools.length){
   b.title('Tool calls')
   const sizes=r.tools.some(t=>t.written!=null||t.returned!=null)
   b.table('Tool calls',['Tool','Result','Took',...(sizes?['Written','Returned']:[])],r.tools.map(t=>[toolName(t.name).tool,
     results.find(([,,is])=>is(t))?.[1]??cap(t.outcome),took(t.ms),...(sizes?[t.written,t.returned].map(v=>v==null?'–':fmt(v)):[])]),
     {key:'asked',after:r.tools.map(t=>toolName(t.name).server),open:r.tools.map(t=>({view:'tool',tool:t.name,page:'0'})),
       views:[{value:'all',label:'All',rows:r.tools.map((_,n)=>n)}]})
   const failed=r.tools.filter(error)
   if(r.path&&failed.length)b.note('Only the transcript says why a call failed.',{failures:{path:r.path,calls:failed.map(t=>({id:t.id,name:t.name})),alone:r.tools.length===1}})
 }
 const show=(k:string,v:number|null)=>v==null?'–':k==='duration'?took(v*1000):fmt(v,0)
 const rows=['read','write','input','output','reasoning','other','processed','duration'].filter(k=>value(r,k)!=null)
   .map(k=>[k==='duration'?'Time':labels[k]!,show(k,value(r,k)),...(compared?[show(k,typical(k))]:[])])
 if(rows.length){
   b.gap()
   b.table('Tokens',[value(r,'duration')==null?'Tokens':'Tokens and time','This request',...(compared?['Typical']:[])],rows)
   const kind=({main:'main agent ',subagent:'subagent '} as Picked)[r.scope]??''
   if(compared)b.note('Typical is the median of '+fmt(others.length)+' other '+kind+'requests by '+friendly(r.model)+' at '+cap(r.level)+(period?', '+span(period.a,period.b):'')+'.')
 }
 b.gap()
 const looks:[string,string,Picked][]=[]
 if(r.session)looks.push(['The whole conversation','conversation',{session:r.session}])
 if(turn.length>1)looks.push(['Every step of this turn','turn',{turnKey:JSON.stringify([r.session,r.agent,r.turn])}])
 if(r.project)looks.push(['All work in '+folder(r.project),'home',{paths:JSON.stringify([r.project])}])
 if(r.scope==='main'||r.scope==='subagent')looks.push([r.scope==='main'?'All main agent work':'All subagent work','home',{origin:r.scope}])
 looks.push(['Original record','record',{}])
 const options=looks.map(([label,view,set])=>[JSON.stringify({page:'0',view,...set}),label])
 b.pick('Look further','look',options,options[0]![0],{hold:true,line:'further'})
 b.go('Open','request',{submit:'1'},{tone:'secondary',line:'further'})
}
// Everything the history holds about a request, under its recorded names and values.
export function record(b:Builder,p:Population){
 const r=find(p)
 b.title('Original record')
 if(!r){b.text('This request is not in the history shown here.');return}
 const missing:string[]=[],absent=(v:unknown)=>v==null||v===''||Array.isArray(v)&&!v.length
 const part=(title:string,fields:[string,unknown][])=>{
   const known=fields.filter(([,v])=>!absent(v))
   missing.push(...fields.filter(([,v])=>absent(v)).map(([label])=>label.replace(/^[A-Z](?=[a-z])/,c=>c.toLowerCase())))
   if(known.length&&title)b.title(title)
   for(const [label,v] of known)b.field(label,Array.isArray(v)?v.join(', '):String(v))
 }
 const when=(t:number|null|undefined)=>t==null?null:p.cal.instant(t),held=(v:string|null|undefined):Picked=>{try{return JSON.parse(v||'{}')??{}}catch{return {}}}
 const kept=!!r.path&&existsSync(r.path)
 part('',[['Transcript',r.path&&r.path+(kept?'':' (this file is gone)')],['Session',r.session],['Message',r.message],['Provider ID',r.provider],['Record',r.record],['Request',r.id],
   ['Agent',r.agent??(r.scope==='main'?'main':null)],['Turn',r.turn],['Step',r.step],['Started',when(r.start)],['Ended',when(r.end)],['Stopped by',r.completion],
   ['Project',r.project],['Source',r.roots]])
 if(r.tools.length){
   b.title('Tool calls')
   r.tools.forEach((t,i)=>{
     const seen=t.native===t.reported?t.native:[t.native&&t.native+' when it ran',t.reported&&t.reported+' in the transcript'].filter(Boolean).join(', ')
     b.text(t.name,{line:'call-'+i})
     b.note([t.id,seen||'no recorded result',t.ms==null?'':fmt(t.ms)+' ms'].filter(Boolean).join(' · '),{line:'call-'+i})
   })
   if(kept)b.note('Search the transcript for a call’s ID to read its result.')
 }
 const conflicts=held(r.conflicts) as unknown,problems:[string,unknown][]=[['Issue',r.issue],['Conflicts',conflicts]]
 part('Model and measurements',[['Model',r.model],['Requested',r.requested],['Thinking',r.effort??r.observed],['Evidence',r.evidence+' / '+r.state],
   ['Tokens from',r.identity+(r.reasoningSource?' / '+r.reasoningSource:'')],...problems.filter(([,v])=>Array.isArray(v)?v.length:typeof v==='string'&&v)])
 const settings=Object.entries(held(r.settings)).filter(([,v])=>v!=null).map(([k,v])=>k+' '+v)
 part('Configuration',[['Version',r.version],['Entry point',r.entry],['Settings',settings],['Observed',when(r.configuration)]])
 if(r.assignment!=null)part('Assignment',[['Marker',r.marker],['State',r.assignmentState],['Link',r.association],['Match',r.match],['From',r.source],
   ['Observed',when(r.assignment)],['Cached',when(r.cache)]])
 if(missing.length){b.gap();b.note('Not recorded: '+list([...new Set(missing)])+'.')}
}
