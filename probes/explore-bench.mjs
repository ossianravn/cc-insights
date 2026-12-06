import fs from 'node:fs'
import {syncBuiltinESMExports} from 'node:module'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {DatabaseSync,backup} from 'node:sqlite'
const [root,source,dir]=process.argv.slice(2)
fs.mkdirSync(dir,{recursive:true})
const target=join(dir,'insights.sqlite')
const original=new DatabaseSync(source,{readOnly:true})
await backup(original,target);original.close()
const load=path=>import(pathToFileURL(resolve(root,path)).href)
let bytes=0
const files=new Set(),{openSync,readSync,closeSync}=fs
fs.openSync=(p,...args)=>{const fd=openSync(p,...args);if(String(p).endsWith('.jsonl'))files.add(fd);return fd}
fs.readSync=(fd,...args)=>{const n=readSync(fd,...args);if(files.has(fd))bytes+=n;return n}
fs.closeSync=fd=>{files.delete(fd);return closeSync(fd)}
syncBuiltinESMExports()
const {openLedger}=await load('helper/ledger.mts'),{scan}=await load('helper/discovery.mts')
const db=openLedger(target)
const totals=()=>db.prepare('SELECT count(*) n,sum(output_tokens) output,sum(reasoning_tokens) reasoning,sum(processed_tokens) processed,sum(id) ids FROM ledger_requests').get()
const before=totals(),archive=db.prepare('SELECT count(*) files,sum(observed_size) bytes FROM ingestion_cursors').get()
function pass(){
 bytes=0
 const start=performance.now(),cpu=process.cpuUsage()
 let r=scan(db,[],true),peak=r.elapsed
 while(r.busy){r=scan(db);peak=Math.max(peak,r.elapsed)}
 return {ms:performance.now()-start,peak,bytes,cpu:process.cpuUsage(cpu)}
}
const scan1=pass(),scan2=pass(),scan3=pass(),times=[]
const query=fs.existsSync(resolve(root,'helper/explore.mts'))?(await load('helper/explore.mts')).explore:(await load('helper/history-view.mts')).history
for(let i=0;i<3;i++){
 const start=performance.now()
 query(db,{zone:'UTC',model:'claude-opus-5-5',period:'30',thinking:'all',metric:'output'})
 times.push(performance.now()-start)
}
db.prepare('ATTACH DATABASE ? AS old').run(source)
const lost=db.prepare(`SELECT count(*) n FROM (SELECT id,session_id,output_tokens,reasoning_tokens,processed_tokens
 FROM old.ledger_requests EXCEPT SELECT id,session_id,output_tokens,reasoning_tokens,processed_tokens FROM main.ledger_requests)`).get().n
const report={archive,before,after:totals(),lost,scan1,scan2,scan3,times,peakKiB:process.resourceUsage().maxRSS}
fs.writeFileSync(join(dir,'benchmark.json'),JSON.stringify(report,null,2))
console.log(report);db.close()
