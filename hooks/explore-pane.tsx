import type {EngineInterface} from 'claude-code'
import type {Block,Picked} from '../core/explore'
import {action,pagedSelect,select,type Kit} from './pane-ui'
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
const day=new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',timeZone:'UTC'})
// One bar per day or week, the earlier period to the left of the recent one, each under its own average.
function bars(kit:Kit,b:Block,terminal:boolean,width:number){
 const {Box,Text,Svg}=kit,pts=b.points!,max=Math.max(...pts.map(p=>p.value??0))||1
 // Rates are read to a tenth, token counts as whole numbers.
 const digits=max>=1000||/tokens/i.test(b.label)?0:1
 const fmt=(n:number|null|undefined)=>n==null?'no data':n>=1e9?(n/1e9).toFixed(2)+'B':n>=1e6?(n/1e6).toFixed(1)+'M'
   :n.toLocaleString('en-US',{minimumFractionDigits:digits,maximumFractionDigits:digits})
 const on=(d:string)=>day.format(Date.parse(d+'T00:00Z'))
 const groups=b.average!.length>1?[pts.filter(p=>p.date<b.split!),pts.filter(p=>p.date>=b.split!)]:[pts]
 const titles=groups.map((_,i)=>(groups.length>1&&!i?'Earlier':'Recent')+' '+(b.statistic??'average')+' '+fmt(b.average![i]))
 const heading=<Text dimColor size="footnote">{b.label}</Text>
 if(terminal||!Svg)return <Box flexDirection="column">{heading}
   {pts.slice(-14).map(p=><Text key={p.date}>{on(p.date).padEnd(7)+(p.value==null?'no data':'#'.repeat(Math.round(p.value/max*20))+' '+fmt(p.value))}</Text>)}
 </Box>
 // Drawn at a fixed size for the room there is. Without one, Desktop stretches the drawing, and its labels with it.
 const full=Math.round(Math.max(250,Math.min(476,(width-2)*7.4))),space=groups.length>1?20:0,floor=122,height=90,peak=pts.findIndex(p=>p.value===max)
 // A group keeps room for its caption even when its period is much shorter than the other.
 const least=Math.min(150,(full-space)/2),first=groups.length>1?Math.min(full-space-least,Math.max(least,(full-space)*groups[0]!.length/pts.length)):full
 let svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+full+' 142" width="'+full+'" height="142" font-family="system-ui,sans-serif" font-size="12" fill="#858585">'
 groups.forEach((group,i)=>{
   const left=i?first+space:0,size=i?full-space-first:first,slot=size/Math.max(1,group.length),w=Math.min(24,slot-2)
   svg+='<text x="'+left+'" y="10">'+titles[i]+'</text><path stroke="#858585" stroke-opacity=".5" d="M'+left+' '+(floor+.5)+' h'+size+'"/>'
   group.forEach((p,j)=>{
     if(p.value==null)return
     const x=left+slot*j+(slot-w)/2,h=Math.max(1.5,p.value/max*height),r=Math.min(4,w/2,h)
     svg+='<path fill="#249e91" d="M'+x+' '+floor+' v'+-(h-r)+' q0 '+-r+' '+r+' '+-r+' h'+(w-2*r)+' q'+r+' 0 '+r+' '+r+' v'+(h-r)+' z"/>'
     if(pts[peak]===p)svg+='<text text-anchor="middle" x="'+Math.min(full-14,Math.max(14,x+w/2))+'" y="'+(floor-h-4)+'">'+fmt(p.value)+'</text>'
   })
   if(group.length)svg+='<text x="'+left+'" y="138">'+on(group[0]!.date)+'</text>'
   if(group.length>1)svg+='<text x="'+(left+size)+'" y="138" text-anchor="end">'+on(group.at(-1)!.end)+'</text>'
 })
 return <Box flexDirection="column" gap="xs">{heading}
   <Box flexDirection="row"><Svg width={full} height={142} source={svg+'</svg>'} alt={b.label+'. '+titles.join('. ')+'.'}/></Box>
 </Box>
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
 function button(id:string,label:string,tone?:Block['tone']){
   if(!tone)return action(kit,dispatch,id,label)
   return <Button key={id} label={label} variant={tone==='primary'?'primary':'secondary'} onPress={()=>dispatch(id)}/>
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
 // A long table whose rows open something. Searching, ordering and showing more happen here, so they are immediate.
 function browse(b:Block,id:string){
   const head=b.head!,rows=b.rows!,k=b.key!,views=b.views!,d=e.draft
   // Rows reach one column past the text around them, so the highlight under the pointer frames the words.
   const inset=term?0:1,room=Math.min(width,72),wide=width>=56
   const set=(name:string,v:string)=>{if(name!=='more')delete d[k+'.more'];d[k+'.'+name]=v;$.ui.invalidate('ui.render')}
   const view=views.find(v=>v.value===d[k+'.view'])??views[0]!,typed=(d[k+'.find']??'').trim()
   const found=view.rows.filter(i=>(rows[i]![0]+' '+(b.after?.[i]??'')).toLowerCase().includes(typed.toLowerCase()))
   const shown=found.slice(0,10+20*Number(d[k+'.more']||0)),top=typed?[]:rows.slice(0,b.pinned||0).map((_,i)=>i)
   const widths=head.slice(1).map((h,i)=>Math.max(h.length,...rows.map(r=>r[i+1]!.length))+2)
   const figures=(r:string[],heads:boolean)=>r.slice(1).map((c,i)=><Box key={'c'+i} width={widths[i]} flexShrink={0} justifyContent="flex-end">
     <Text tabular dimColor={heads} size={heads?'footnote':undefined}>{heads?c:minus(c)}</Text></Box>)
   const line=(i:number)=>{
     const r=rows[i]!,after=b.after?.[i],change=head[3]==='Change'
     const name=<Box key="name" flexDirection="row" flexWrap="wrap" columnGap={1} flexGrow={1} flexShrink={1} alignItems="center">
       <Text>{r[0]}</Text>{after?<Text dimColor size="footnote">{after}</Text>:null}</Box>
     // Stacked figures need their column's name; words such as "Failed" or "12 ms" explain themselves.
     const rest=r.slice(change?4:1).map((c,j)=>/[a-z]/i.test(c)?c:head[j+(change?4:1)]+' '+c)
     const key=k+'-row-'+i
     return <Button key={key} plain label={[r[0],after,...r.slice(1)].filter(Boolean).join(' ')} onPress={()=>{d[k+'.from']=key;return go(b.open![i]!)}}>
       <Box key={id+'-card-'+i} width={room} paddingX={inset} paddingY={term?0:'xs'} flexDirection="row" alignItems="center"
         hover={term?undefined:{backgroundColor:'rgba(128,128,128,0.16)'}}>
         {wide?name:<Box key="stack" flexDirection="column" flexGrow={1} flexShrink={1}>{name}
           <Text tabular dimColor size="footnote">{[...(change?[r[1]+' → '+r[2],minus(r[3]!)]:[]),...rest].join(' · ')}</Text></Box>}
         {wide?figures(r,false):null}
         <Box key="go" width={2} flexShrink={0} justifyContent="flex-end"><Text dimColor>›</Text></Box>
       </Box>
     </Button>
   }
   const left=found.length-shown.length
   return <Box key={id} flexDirection="column" gap={term?0:'sm'}>
     {b.find||views.length>1?<Box flexDirection="row" flexWrap="wrap" paddingX={inset} gap={term?1:'sm'} alignItems="center">
       {b.find?<Input key={k+'-find'} label={b.find} value={d[k+'.find']??''} onInput={v=>set('find',v)} onSubmit={v=>set('find',v)}/>:null}
       {views.length>1?select(kit,async v=>set('view',v.slice(v.indexOf(':')+1)),k+'-view','Show',views,view.value):null}
     </Box>:null}
     {found.length?<Box flexDirection="column">
       <Box key={id+'-head'} width={room} paddingX={inset} flexDirection="row">
         <Box flexGrow={1} flexShrink={1}><Text dimColor size="footnote">{head[0]}</Text></Box>
         {wide?figures(head,true):null}<Box width={2} flexShrink={0}/>
       </Box>
       {top.map(line)}{shown.map(line)}
     </Box>:<Box paddingX={inset}><Text>{typed?'Nothing matches “'+typed+'”.':'Nothing to list.'}</Text></Box>}
     {left?<Box flexDirection="row" paddingX={inset} gap={term?1:'sm'} alignItems="center">
       <Button key={id+'-more'} label="Show more" variant="secondary" onPress={()=>set('more',String(Number(d[k+'.more']||0)+1))}/>
       <Text dimColor size="footnote">{shown.length+' of '+found.length.toLocaleString('en-US')}</Text>
     </Box>:null}
   </Box>
 }
 function draw(b:Block,i:number){
   const id='b-'+i,k=b.key!
   if(b.kind==='button')return button(id,b.label,b.tone)
   if(b.kind==='table')return b.open?browse(b,id):table(b,id)
   if(b.kind==='field')return <Box key={id} flexDirection="row">
     <Box width={12} flexShrink={0}><Text dimColor>{b.label}</Text></Box>
     <Box flexShrink={1}><Text>{b.value}</Text></Box>
   </Box>
   if(b.kind==='select'){
     const hold=async(picked:string)=>{e.draft[k]=picked.slice(k.length+1);$.ui.invalidate('ui.render')}
     return pagedSelect(s,kit,b.hold?hold:dispatch,k,b.label,b.options!,b.hold?e.draft[k]??b.value:b.value)
   }
   if(b.kind==='input'){
     const set=(v:string)=>{e.draft[k]=v}
     return <Input key={k} label={b.label} value={e.draft[k]??b.value??''} onInput={set} onSubmit={set}/>
   }
   if(b.kind==='plot')return b.average?bars(kit,b,term,width):plot(kit,b,term)
   if(b.kind==='row'){
     const cells=b.cells!
     if(width>=72&&b.label.length<25)return <Box key={id} flexDirection="row" justifyContent="space-between">
       <Text weight="semibold">{b.label}</Text>{cells.map(c=><Text key={c}>{c}</Text>)}</Box>
     return <Box key={id} flexDirection="column"><Text weight="semibold">{b.label}</Text>
       <Box flexDirection={width<48?'column':'row'} justifyContent="space-between" flexWrap="wrap">
         {cells.map(c=><Text key={c}>{c}</Text>)}
       </Box></Box>
   }
   if(b.mono)return <Box key={id} flexDirection="row">
     <Box flexDirection="column" width={term?undefined:Math.min(width-2,72)} flexShrink={1} paddingX={term?0:1} paddingY={term?0:'xs'}
       backgroundColor={term?undefined:'rgba(128,128,128,0.12)'}>
       {b.label.split('\n').map((line,n)=><Text key={id+'-'+n} mono dimColor={term} size="footnote">{line.replace(/^ +/,s=>'\xa0'.repeat(s.length))||'\xa0'}</Text>)}
     </Box>
   </Box>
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
     if(row)sections.at(-1)!.push(<Box key={'line-'+sections.length+'-'+row.id} flexDirection="row" flexWrap="wrap" paddingX={term?0:1}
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
     if(!b.line){
       flush()
       sections.at(-1)!.push(b.open||term?node:<Box key={'pad-'+i} flexDirection="column" paddingX={1}>{node}</Box>)
       return
     }
     if(row?.id!==b.line){flush();row={id:b.line,items:[]}}
     row.items.push(node)
   })
   flush()
   return sections.filter(x=>x.length).map((x,i)=><Box key={'section-'+i} flexDirection="column" gap={term?0:'sm'}>{x}</Box>)
 }
 const active=q.view==='session'?'tab-session':q.view==='settings'?'tab-settings':'tab-home'
 const tab=(id:string,label:string)=><Button key={id} label={label} variant={id===active?'primary':'secondary'} onPress={()=>dispatch(id)}/>
 return <Box flexDirection="column" gap={term?1:'lg'}>
   <Box flexDirection="column" paddingX={term?0:1} gap={term?0:'sm'}>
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
   {e.page?layout(e.page.blocks):<Box paddingX={term?0:1}><Text>Reading local Claude Code history…</Text></Box>}
 </Box>
}
