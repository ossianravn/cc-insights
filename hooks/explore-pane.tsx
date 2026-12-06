import type {EngineInterface} from 'claude-code'
import type {Block,Picked} from '../core/explore'
import {action,pagedSelect,type Kit} from './pane-ui'
import {update} from './explore-runtime'
import type {PaneState} from './pane-state'
function plot(kit:Kit,b:Block,terminal:boolean){
 const {Box,Text,Svg}=kit,pts=b.points!,max=Math.max(1,...pts.map(p=>p.value??0))
 const fmt=(n:number)=>n.toLocaleString('en-US',{maximumFractionDigits:2})
 const i=pts.findIndex(p=>p.date===b.selected)
 if(terminal||!Svg)return <Box flexDirection="column">
   <Text>{b.label+' / each bar is one interval'}</Text>
   {pts.slice(Math.max(0,i-4),i+5).map(p=><Text key={p.date}>{(p.date===b.selected?'>':' ')+p.date.slice(5)+
    (p.date===p.end?'':'-'+p.end.slice(5))+' '+(p.value==null?'gap':'#'.repeat(Math.round(p.value/max*10))+' '+fmt(p.value))}</Text>)}
 </Box>
 const x=(j:number)=>74+382*j/Math.max(1,pts.length-1),y=(v:number)=>166-135*v/max
 let svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 490 205" width="490" height="205">'
 for(const v of [0,max/2,max])svg+='<path stroke="#858585" d="M74 '+y(v)+' H456"/><text fill="#969696" x="70" text-anchor="end" y="'+(y(v)+4)+'">'+fmt(v)+'</text>'
 svg+='<path stroke="#e29e46" d="M'+x(i)+' 18 V171"/>'
 pts.forEach((p,j)=>{
   if(p.value==null)return
   const prev=pts[j-1]
   if(prev?.value!=null&&Date.parse(p.date)-Date.parse(prev.end)===86400000)
    svg+='<path stroke="#249e91" stroke-width="2" d="M'+x(j-1)+' '+y(prev.value)+' L'+x(j)+' '+y(p.value)+'"/>'
   svg+='<circle cx="'+x(j)+'" cy="'+y(p.value)+'" r="'+(j===i?5:3)+'" fill="'+(j===i?'#e29e46':'#249e91')+'"/>'
 })
 for(const j of new Set([0,Math.floor(pts.length/2),pts.length-1]))svg+='<text fill="#969696" text-anchor="middle" x="'+x(j)+'" y="192">'+pts[j]!.date.slice(5)+'</text>'
 return <Svg source={svg+'</svg>'} alt={b.label+' by interval. Inspect each value below.'}/>
}
export function explorePane($:EngineInterface,kit:Kit,s:PaneState,width:number,delivery:string){
 const {Box,Text,Input}=kit,e=s.explore!,q=e.page?.selection||{}
 const go=(patch:Picked)=>update($,s,patch,'navigate')
 const dispatch=async(key:string)=>{
   if(key==='picker-refresh'){$.ui.invalidate('ui.render');return}
   if(key==='back'){await update($,s,e.stack.at(-1)!,'back');return}
   if(key==='refresh'){await update($,s);return}
   if(key.startsWith('b-')){await go(e.page!.blocks[Number(key.slice(2))]!.set!);return}
   if(key.startsWith('tab-')){await go({view:key.slice(4),tab:'1',detail:'',page:'0',snapshot:''});return}
   const [k,...v]=key.split(':')
   await go({[k!]:v.join(':'),page:'0'})
 }
 function draw(b:Block,i:number){
   const id='b-'+i,k=b.key!
   if(b.kind==='button')return action(kit,dispatch,id,b.label)
   if(b.kind==='select')return pagedSelect(s,kit,dispatch,k,b.label,b.options!,b.value)
   if(b.kind==='input'){
     const set=(v:string)=>{e.draft[k]=v}
     return <Input key={k} label={b.label} value={e.draft[k]??b.value??''} onInput={set} onSubmit={set}/>
   }
   if(b.kind==='plot')return plot(kit,b,s.terminal)
   if(b.kind==='row'){
     const cells=b.cells!
     if(width>=72&&b.label.length<25)return <Box key={id} flexDirection="row" justifyContent="space-between">
       <Text weight="semibold">{b.label}</Text>{cells.map(c=><Text key={c}>{c}</Text>)}</Box>
     return <Box key={id} flexDirection="column"><Text weight="semibold">{b.label}</Text>
       <Box flexDirection={width<48?'column':'row'} justifyContent="space-between" flexWrap="wrap">
         {cells.map(c=><Text key={c}>{c}</Text>)}
       </Box></Box>
   }
   return <Text key={id} weight={b.kind==='heading'?'semibold':undefined} size={b.kind==='heading'?'heading':b.kind==='note'?'footnote':undefined}
     dimColor={b.kind==='note'}>{b.label}</Text>
 }
 return <Box flexDirection="column" paddingX={s.terminal?0:1} gap={s.terminal?0:0.5}>
   <Box flexDirection="row" flexWrap="wrap" gap={1}>
    {action(kit,dispatch,'tab-home','Explore')}{action(kit,dispatch,'tab-session','This conversation')}{action(kit,dispatch,'tab-settings','Settings')}
   </Box>
   <Box flexDirection="row" gap={1}>
    {e.stack.length?action(kit,dispatch,'back','Back'):null}
    {action(kit,dispatch,'refresh',e.error?'Retry':'Refresh')}
    {e.busy?<Text>Reading local history...</Text>:null}
   </Box>
   {e.error?<Text>{e.error+(e.page?' Showing the last result from '+new Date(e.page.at).toISOString():'')}</Text>:null}
   {e.notice?<Text>{e.notice}</Text>:null}
   {s.history.scanError?<Text>{s.history.scanError}</Text>:null}
   {q.snapshot?<Text>Saved evidence. Return to Explore for live history.</Text>:null}
   {q.view==='session'?<Text>{s.runningTurn?'Working since '+new Date(s.runningSince!).toISOString():'No active turn reported'}</Text>:null}
   {q.view==='session'||q.view==='settings'?<Text>{delivery}</Text>:null}
   {e.page?e.page.blocks.map(draw):<Text>Reading local Claude Code history...</Text>}
 </Box>
}
