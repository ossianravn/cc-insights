// Wire format shared by the native pane and the local analysis helper.
export type Picked=Record<string,string>
export type Point={date:string,end:string,value:number|null,n:number}
export type Block={
 kind:'heading'|'text'|'note'|'button'|'select'|'input'|'row'|'plot'|'table'|'field'|'gap'
 label:string; set?:Picked; key?:string; value?:string; options?:{label:string,value:string}[]
 cells?:string[]; points?:Point[]
 // Layout. A `gap` or a heading starts a new section. Consecutive blocks with the
 // same `line` share one wrapping row. A button without `tone` keeps the plain look.
 line?:string; tone?:'primary'|'secondary'
 // A select of dates. Its period can also be picked in a calendar, which the first of these selects carries.
 choose?:Side; calendar?:Calendar
 // A select that waits for a button whose `set` carries `submit`, instead of opening the choice at once.
 hold?:boolean
 // A table's header cells, then one array per row with its label first. `after` is dim text behind each label,
 // and `open` makes each row a button that opens its selection.
 head?:string[]; rows?:string[][]; after?:string[]; open?:Picked[]
 // Long tables are searched, ordered and lengthened in the pane, without a request. `views` lists row indexes in
 // order, the first `pinned` rows stay on top, and `find` labels the search field. Such a table needs a `key`.
 views?:{value:string,label:string,rows:number[]}[]; pinned?:number; find?:string
 // A plot draws one bar per point. `average` holds one value for each group of bars: an earlier group and, from the date `split` on, a recent one.
 // `statistic` names what `average` holds when it is another figure, such as a median.
 split?:string; average?:(number|null)[]; statistic?:string
 // Text quoted from a program, with its own line breaks.
 mono?:boolean
 // Failed calls whose reason the helper reads from the transcript as it sends the page. `alone` is a request's only call.
 failures?:{path:string,calls:{id:string,name:string}[],alone:boolean}
}
export type Side='recent'|'earlier'
export type Span=[string,string]
// The days that can be picked, the periods shown now, how the earlier one is chosen, and the matching requests on each day.
export type Calendar={first:string,today:string,recent:Span,earlier:Span|null,compare:string,counts:Record<string,number>}
const shortDay=new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',timeZone:'UTC'})
// "Dec 3", "Dec 3 – 16" or "Nov 18 – Dec 17" for calendar days given as YYYY-MM-DD. The year shows when it is not this year.
export function brief(a:string,b:string,today:string){
 const year=a.slice(0,4)!==today.slice(0,4)||b.slice(0,4)!==today.slice(0,4)
 const name=(d:string)=>shortDay.format(Date.parse(d+'T00:00Z')),full=(d:string)=>name(d)+(year?', '+d.slice(0,4):'')
 return a===b?full(a):a.slice(0,4)!==b.slice(0,4)?full(a)+' – '+full(b)
   :name(a)+' – '+(a.slice(0,7)===b.slice(0,7)?String(Number(b.slice(8))):name(b))+(year?', '+b.slice(0,4):'')
}
// The name of the earlier period that is as long as the recent one and ends where that starts.
export const previous=(days:number,today:boolean)=>days>1?'Previous '+days+' days':today?'Yesterday':'The day before'
export type Page={selection:Picked,blocks:Block[],revision:string,at:number,stale?:boolean,notice?:string}
export const routes:Record<string,string>={
 levels:'Reasoning and output',tokens:'Token consumption',tools:'Tool calls',
 changes:'Changes and updates',projects:'Differences across projects'
}
export const labels:Record<string,string>={
 output:'Output tokens',reasoning:'Reported reasoning tokens',processed:'Processed tokens',
 input:'Uncached input',write:'Cache creation',read:'Cache reads',other:'Other output',
 calls:'Requested calls',frequency:'Calls per 100 requests',completed:'Completed calls',
 failure:'Recorded failure rate (%)',duration:'Request seconds',turns:'Requests per recorded turn',turnTime:'Turn seconds',
 toolTime:'Tool seconds',count:'Model requests',returned:'Tokens returned per call',written:'Tokens written per call'
}
export const outcomes=['succeeded','reported_error','execution_error','denied','unresolved','conflict']
export const explain='Claude Code can call the model several times for one instruction. Each recorded final response counts as a model request, including steps that ask to use tools.'
