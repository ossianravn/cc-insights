import {readFileSync} from 'node:fs'
import type {Block} from '../core/explore.ts'
import {builder,fmt} from './blocks.mts'
import {toolName} from './tool-pages.mts'
// The result Claude got for a call. A transcript can repeat a call's ID in other lines, so each match is checked.
function result(file:Buffer,id:string){
 const key='"tool_use_id":'+JSON.stringify(id)
 for(let i=file.indexOf(key);i>=0;i=file.indexOf(key,i+1)){
   const end=file.indexOf(10,i)
   try{
     const content=JSON.parse(file.toString('utf8',file.lastIndexOf(10,i)+1,end<0?undefined:end)).message?.content
     const own=Array.isArray(content)?content.find(x=>x?.type==='tool_result'&&x.tool_use_id===id)?.content:undefined
     if(own!==undefined)return typeof own==='string'?own:Array.isArray(own)?own.map(x=>x?.text??'').join('\n'):''
   }catch{/* Claude Code may still be writing this line. */}
 }
 return ''
}
const clean=(s:string)=>s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g,'').replace(/\r\n?/g,'\n').replace(/[\x00-\x08\x0b-\x1f\x7f]/g,'').trim()
 .replace(/^<tool_use_error>([\s\S]*)<\/tool_use_error>$/,'$1').trim()
// A long result keeps its start, which names the error or the exit code, and its end, where a command usually says why.
function shorten(s:string){
 const lines=s.split('\n')
 if(s.length<=700&&lines.length<=12)return {text:s,cut:false}
 const start=lines.slice(0,2).join('\n').slice(0,200).trimEnd(),rest=lines.slice(2).slice(-8)
 // Whole lines from the end, unless the last line alone is too long.
 while(rest.length>1&&rest.join('\n').length>450)rest.shift()
 return {text:start+'\n…\n'+(rest.join('\n')||s).slice(-450).replace(/^\n+/,''),cut:true}
}
// Replaces a request's `failures` with what its transcript says. This runs as a page is sent, after it was cached,
// so the text of a call never reaches the ledger, the page cache or a saved investigation.
export function explainFailures({path,calls,alone}:NonNullable<Block['failures']>):Block[]{
 const b=builder({})
 let file:Buffer
 try{file=readFileSync(path)}catch(error){
   b.note((error as NodeJS.ErrnoException).code==='ENOENT'?'Why a call failed was only in the transcript, and that file is gone.'
     :'Why a call failed is in the transcript, which could not be read.')
   return b.blocks
 }
 const told=new Map<string,{name:string,text:string,n:number}>()
 for(const {id,name} of calls){
   const text=clean(result(file,id)),key=JSON.stringify([name,text]),same=told.get(key)
   if(same)same.n++;else told.set(key,{name,text,n:1})
 }
 const groups=[...told.values()],shown=groups.slice(0,5)
 b.title(calls.length===1?'Why it failed':'Why '+fmt(calls.length)+' calls failed')
 let cut=groups.length>shown.length
 for(const g of shown){
   if(!alone)b.text(toolName(g.name).tool+(g.n>1?', '+fmt(g.n)+' calls':''))
   if(!g.text){b.note('The transcript gives no reason.');continue}
   const short=shorten(g.text)
   cut||=short.cut
   b.text(short.text,{mono:true})
 }
 b.note((cut?'Shortened from':'From')+' the transcript. Insights does not store this text.',{line:'why'})
 b.go('Find the transcript','record',{},{tone:'secondary',line:'why'})
 return b.blocks
}
