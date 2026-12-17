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
// A leading ASCII hyphen becomes a minus sign so signed figures line up with unsigned ones.
const minus=(v:string)=>v.replace(/^-(?=\d)/,'−')
export function explorePane($:EngineInterface,kit:Kit,s:PaneState,width:number,delivery:string){
 const {Box,Text,Input,Button}=kit,e=s.explore!,q=e.page?.selection||{},term=s.terminal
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
 function button(id:string,label:string,tone?:Block['tone'],hint?:string){
   if(!tone)return action(kit,dispatch,id,label)
   const variant=tone==='primary'?'primary':'secondary'
   // Desktop cuts a button's text at its edge, so a hint only fits a wide pane.
   if(hint&&width>=72)return <Button key={id} variant={variant} onPress={()=>dispatch(id)}>{label+'  '}<Text dimColor>{hint}</Text></Button>
   return <Button key={id} label={label} variant={variant} onPress={()=>dispatch(id)}/>
 }
 function table(b:Block,id:string){
   const head=b.head!,rows=b.rows!
   if(width<50)return <Box key={id} flexDirection="column" gap={term?0:'xs'}>
     {rows.map(r=><Box key={id+r[0]} flexDirection="column">
       <Text>{r[0]}</Text>
       {head[3]==='Change'?<Text tabular dimColor>{r[1]+' → '+r[2]+'   '+minus(r[3]!)}</Text>
         // Each figure stays whole: when two do not fit side by side, the second moves to its own line.
         :<Box flexDirection="row" flexWrap="wrap" columnGap={2}>
           {r.slice(1).map((c,i)=><Box key={id+r[0]+i} flexShrink={0}><Text tabular dimColor>{(head.length>2?head[i+1]+' ':'')+minus(c)}</Text></Box>)}
         </Box>}
     </Box>)}
   </Box>
   // Value columns are sized to their longest entry; the table hugs its content instead of spanning the pane.
   const widths=head.slice(1).map((h,i)=>Math.max(h.length,...rows.map(r=>(r[i+1]??'').length))+3)
   const line=(cells:string[],top:boolean)=><Box key={id+cells[0]} flexDirection="row">
     <Box flexGrow={1} paddingRight={2}><Text dimColor={top} size={top?'footnote':undefined}>{cells[0]}</Text></Box>
     {cells.slice(1).map((c,i)=><Box key={id+cells[0]+i} width={widths[i]} flexShrink={0} justifyContent="flex-end">
       <Text tabular dimColor={top} size={top?'footnote':undefined}>{top?c:minus(c)}</Text>
     </Box>)}
   </Box>
   return <Box key={id} flexDirection="row">
     <Box flexDirection="column" gap={term?0:'xs'}>{line(head,true)}{rows.map(r=>line(r,false))}</Box>
   </Box>
 }
 function draw(b:Block,i:number){
   const id='b-'+i,k=b.key!
   if(b.kind==='button')return button(id,b.label,b.tone,b.hint)
   if(b.kind==='table')return table(b,id)
   if(b.kind==='field')return <Box key={id} flexDirection="row">
     <Box width={12} flexShrink={0}><Text dimColor>{b.label}</Text></Box>
     <Box flexShrink={1}><Text>{b.value}</Text></Box>
   </Box>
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
   const prose=<Text key={id} weight={b.kind==='heading'?'semibold':undefined} size={b.kind==='heading'?'heading':b.kind==='note'?'footnote':undefined}
     dimColor={b.kind==='note'}>{b.label}</Text>
   // A paragraph keeps a readable line length in a wide pane: 64 columns hold about 75 characters in Desktop's font.
   return width>72&&b.label.length>90?<Box key={id} width={64} flexShrink={1}>{prose}</Box>:prose
 }
 // A gap or a heading starts a section; blocks sharing a `line` id sit in one wrapping row.
 function layout(blocks:Block[]){
   const sections:JSX.Element[][]=[[]]
   let row:{id:string,items:JSX.Element[]}|null=null
   const flush=()=>{
     if(row)sections.at(-1)!.push(<Box key={'line-'+sections.length+'-'+row.id} flexDirection="row" flexWrap="wrap"
       gap={term?1:'sm'} alignItems="center">{row.items}</Box>)
     row=null
   }
   blocks.forEach((b,i)=>{
     if(b.kind==='gap'||b.kind==='heading'){
       flush()
       if(sections.at(-1)!.length)sections.push([])
       if(b.kind==='gap')return
     }
     const node=draw(b,i)
     if(!node)return
     if(!b.line){flush();sections.at(-1)!.push(node);return}
     if(row?.id!==b.line){flush();row={id:b.line,items:[]}}
     row.items.push(node)
   })
   flush()
   return sections.filter(x=>x.length).map((x,i)=><Box key={'section-'+i} flexDirection="column" gap={term?0:'sm'}>{x}</Box>)
 }
 const active=q.view==='session'?'tab-session':q.view==='settings'?'tab-settings':'tab-home'
 const tab=(id:string,label:string)=><Button key={id} label={label} variant={id===active?'primary':'secondary'} onPress={()=>dispatch(id)}/>
 return <Box flexDirection="column" paddingX={term?0:1} gap={term?1:'lg'}>
   <Box flexDirection="column" gap={term?0:'sm'}>
     <Box flexDirection="row" flexWrap="wrap" justifyContent="space-between" gap={term?1:'sm'}>
       <Box flexDirection="row" flexWrap="wrap" gap={term?1:'xs'}>
         {tab('tab-home','Explore')}{tab('tab-session','This conversation')}{tab('tab-settings','Settings')}
       </Box>
       <Box flexDirection="row" gap={term?1:'xs'} alignItems="center">
         {e.busy||e.reading?<Text dimColor size="footnote">Reading local history…</Text>:null}
         {e.stack.length?<Button key="back" label="Back" variant="secondary" onPress={()=>dispatch('back')}/>:null}
         <Button key="refresh" label={e.error?'Retry':'Refresh'} variant="secondary" onPress={()=>dispatch('refresh')}/>
       </Box>
     </Box>
     {e.error?<Text color="error">{e.error+(e.page?' Showing the last result from '+new Date(e.page.at).toISOString():'')}</Text>:null}
     {e.notice?<Text>{e.notice}</Text>:null}
     {s.history.scanError?<Text color="warning">{s.history.scanError}</Text>:null}
     {q.snapshot?<Text>Saved evidence. Return to Explore for live history.</Text>:null}
     {q.view==='session'?<Text>{s.runningTurn?'Working since '+new Date(s.runningSince!).toISOString():'No active turn reported'}</Text>:null}
     {q.view==='session'||q.view==='settings'?<Text dimColor>{delivery}</Text>:null}
   </Box>
   {e.page?layout(e.page.blocks):<Text>Reading local Claude Code history…</Text>}
 </Box>
}
