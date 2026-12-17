// Wire format shared by the native pane and the local analysis helper.
export type Picked=Record<string,string>
export type Point={date:string,end:string,value:number|null,n:number}
export type Block={
 kind:'heading'|'text'|'note'|'button'|'select'|'input'|'row'|'plot'|'table'|'field'|'gap'
 label:string; set?:Picked; key?:string; value?:string; options?:{label:string,value:string}[]
 cells?:string[]; points?:Point[]; selected?:string
 // Layout. A `gap` or a heading starts a new section. Consecutive blocks with the
 // same `line` share one wrapping row. A button without `tone` keeps the plain look.
 line?:string; tone?:'primary'|'secondary'; hint?:string
 // A table's header cells, then one array per row with its label first.
 head?:string[]; rows?:string[][]
}
export type Page={selection:Picked,blocks:Block[],revision:string,at:number,stale?:boolean,notice?:string}
export const routes:Record<string,string>={
 levels:'Reasoning and output',tokens:'Token consumption',tools:'Tools and working behaviour',
 changes:'Changes and updates',projects:'Differences across projects'
}
export const questions:Record<string,string>={
 levels:'Compare thinking levels, then the daily trend',tokens:'Which token types explain the change',
 tools:'Which tools were requested and how they ended',changes:'Versions, settings and unusual days',
 projects:'Whether every project moved, or only the mix'
}
export const labels:Record<string,string>={
 output:'Output tokens',reasoning:'Reported reasoning tokens',processed:'Processed tokens',
 input:'Uncached input',write:'Cache creation',read:'Cache reads',other:'Other output',
 calls:'Requested calls',frequency:'Calls per 100 requests',completed:'Completed calls',
 failure:'Recorded failure rate (%)',duration:'Request seconds',turns:'Requests per recorded turn',turnTime:'Turn seconds',
 toolTime:'Tool seconds',count:'Model requests'
}
export const outcomes=['succeeded','reported_error','execution_error','denied','unresolved','conflict']
export const explain='Claude Code can call the model several times for one instruction. Each recorded final response counts as a model request, including steps that ask to use tools.'
