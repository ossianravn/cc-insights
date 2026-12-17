import {brief,previous,type Calendar,type Side,type Span} from '../core/explore'
import type {Kit} from './pane-ui'
// The days picked so far. `open` means the next day picked ends the period; otherwise it starts a new one.
export type Picking={side:Side,start:string,end:string,open:boolean,month:string}
const dayMs=86400000,at=(d:string)=>Date.parse(d+'T00:00Z')
const plus=(d:string,n:number)=>new Date(at(d)+n*dayMs).toISOString().slice(0,10)
const length=(a:string,b:string)=>Math.round((at(b)-at(a))/dayMs)+1
const monthOf=(d:string)=>d.slice(0,7)
const move=(m:string,n:number)=>new Date(Date.UTC(Number(m.slice(0,4)),Number(m.slice(5))-1+n,1)).toISOString().slice(0,7)
const monthName=new Intl.DateTimeFormat('en-US',{month:'long',year:'numeric',timeZone:'UTC'})
const dayName=new Intl.DateTimeFormat('en-US',{weekday:'long',month:'long',day:'numeric',timeZone:'UTC'})
// The earlier period that goes with a recent one, or nothing when the comparison is off or history had not begun.
function before(c:Calendar,[start,end]:Span):Span|null{
 if(c.compare==='custom'&&c.earlier&&c.earlier[1]<start)return c.earlier
 const span:Span=[plus(start,-length(start,end)),plus(start,-1)]
 return c.compare==='off'||span[1]<c.first?null:span
}
export function pick(c:Calendar,side:Side):Picking{
 const [start,end]=side==='recent'?c.recent:c.earlier??before({...c,compare:'equal'},c.recent)??c.recent
 return {side,start,end,open:false,month:monthOf(end)}
}
// What the comparison is called with the days picked so far.
export const beside=({start,end}:Picking,c:Calendar)=>previous(length(start,end),start===c.today)
// What the choice asks the helper for, or nothing when it is what the page shows already.
export function chosen(c:Calendar,{side,start,end}:Picking):Record<string,string>|null{
 const now=side==='recent'?c.recent:c.earlier
 if(now?.[0]===start&&now[1]===end)return null
 return side==='recent'?{period:'custom',start,end}:{compare:'custom',from:start,through:end}
}
const fills={recent:{edge:'#1b7f74',between:'rgba(36,158,145,0.3)'},earlier:{edge:'#6b6b6b',between:'rgba(128,128,128,0.3)'}}
export function calendarPanel(kit:Kit,c:Calendar,p:Picking,width:number,terminal:boolean,set:(next:Picking|undefined)=>void,apply:(patch:Record<string,string>)=>void){
 const {Box,Text,Button}=kit,size=terminal?4:width<38?4:5,wide=size*7
 const picked:Span=[p.start,p.end],recent=p.side==='recent'?picked:c.recent,earlier=p.side==='earlier'?picked:before(c,picked)
 const last=p.side==='recent'?c.today:plus(c.recent[0],-1),months=width>=wide*2+6&&move(p.month,-1)>=monthOf(c.first)?[move(p.month,-1),p.month]:[p.month]
 const choose=(d:string)=>set(!p.open?{...p,start:d,end:d,open:true}:{...p,start:d<p.start?d:p.start,end:d<p.start?p.start:d,open:false})
 const side=(d:string):Side|null=>d>=recent[0]&&d<=recent[1]?'recent':earlier&&d>=earlier[0]&&d<=earlier[1]?'earlier':null
 function day(d:string){
   const n=String(Number(d.slice(8))),of=side(d),edge=d===p.start||d===p.end,can=d>=c.first&&d<=last
   const fill=of?fills[of][edge?'edge':'between']:undefined
   if(terminal){
     const text=<Text inverse={edge} underline={!!of&&!edge} dimColor={!can}>{n.padStart(2)}</Text>
     return <Box key={d} width={size} justifyContent="flex-end">{can?<Button key={'day-'+d} plain label={dayName.format(at(d))} onPress={()=>choose(d)}>{text}</Button>:text}</Box>
   }
   const card=<Box key={'card-'+d} width={size} paddingY="xs" justifyContent="center" backgroundColor={fill}
     hover={can&&!edge?{backgroundColor:fills[p.side].between}:undefined}><Text tabular dimColor={!can} color={edge?'#ffffff':undefined}>{n}</Text></Box>
   return <Box key={d} width={size} flexShrink={0}>{can?<Button key={'day-'+d} plain label={dayName.format(at(d))} onPress={()=>choose(d)}>{card}</Button>:card}</Box>
 }
 function arrow(glyph:string,label:string,by:number,can:boolean){
   // An empty place of the same height keeps the names of two months on one line.
   if(!can)return <Box key={label} width={size} paddingY={terminal?0:'xs'} flexShrink={0}><Text size="title">{'\xa0'}</Text></Box>
   const go=()=>set({...p,month:move(p.month,by)})
   return <Box key={label} width={size} flexShrink={0} justifyContent="center">{terminal?<Button key={'month'+by} plain label={glyph} onPress={go}/>
     :<Button key={'month'+by} plain label={label} onPress={go}><Box key={'arrow'+by} width={size} paddingY="xs" justifyContent="center" hover={{backgroundColor:'rgba(128,128,128,0.16)'}}><Text size="title">{glyph}</Text></Box></Button>}</Box>
 }
 function month(m:string,i:number){
   const first=m+'-01',days=length(first,plus(move(m,1)+'-01',-1)),blank=(new Date(at(first)).getUTCDay()+6)%7
   const cells=[...Array<string>(blank).fill(''),...Array.from({length:days},(_,n)=>plus(first,n))]
   const weeks=Array.from({length:Math.ceil(cells.length/7)},(_,n)=>cells.slice(n*7,n*7+7))
   return <Box key={m} flexDirection="column" width={wide} flexShrink={0}>
     <Box flexDirection="row" alignItems="center" gap={0}>
       {arrow('‹','Previous month',-1,!i&&m>monthOf(c.first))}
       <Box flexGrow={1} justifyContent="center"><Text weight="semibold">{monthName.format(at(first))}</Text></Box>
       {arrow('›','Next month',1,i===months.length-1&&m<monthOf(last))}
     </Box>
     <Box flexDirection="row" gap={0}>{['Mo','Tu','We','Th','Fr','Sa','Su'].map(w=><Box key={w} width={size} flexShrink={0} justifyContent={terminal?'flex-end':'center'}>
       <Text dimColor size="footnote">{w}</Text></Box>)}</Box>
     {weeks.map((w,n)=><Box key={m+'-'+n} flexDirection="row" gap={0}>{w.map((d,j)=>d?day(d):<Box key={'blank-'+j} width={size} flexShrink={0}/>)}</Box>)}
   </Box>
 }
 const period=(of:Side,[a,b]:Span)=>{
   const n=length(a,b),found=Object.entries(c.counts).reduce((sum,[d,x])=>d>=a&&d<=b?sum+x:sum,0)
   return <Box key={of} flexDirection="row">
     <Box width={11} flexShrink={0}><Text><Text color={fills[of].edge}>■</Text>{of==='recent'?' Recent':' Earlier'}</Text></Box>
     <Box flexShrink={1}><Text tabular>{brief(a,b,c.today)}<Text dimColor>{' · '+n+(n===1?' day':' days')+' · '+(found?found.toLocaleString('en-US'):'no')+(found===1?' request':' requests')}</Text></Text></Box>
   </Box>
 }
 return <Box key="calendar" flexDirection="column" gap={terminal?0:'sm'} paddingX={terminal?0:1}>
   <Box flexDirection="row" gap={4}>{months.map(month)}</Box>
   <Box flexDirection="column">{period('recent',recent)}{earlier?period('earlier',earlier):null}</Box>
   <Box flexDirection="row" gap={terminal?1:'sm'}>
     <Button key="calendar-apply" label="Apply" variant="primary" onPress={()=>{const patch=chosen(c,p);if(patch)apply(patch);else set(undefined)}}/>
     <Button key="calendar-cancel" label="Cancel" variant="secondary" onPress={()=>set(undefined)}/>
   </Box>
 </Box>
}
