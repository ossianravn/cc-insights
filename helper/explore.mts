import {createHash,randomUUID} from 'node:crypto'
import {gzipSync,gunzipSync} from 'node:zlib'
import {readFileSync,writeFileSync,renameSync,mkdirSync,openSync,readSync,closeSync} from 'node:fs'
import {dirname,join} from 'node:path'
import type {DatabaseSync} from 'node:sqlite'
import type {Picked,Page} from '../core/explore.ts'
import {transaction,databasePath} from './ledger.mts'
import {sources} from './discovery.mts'
import {facts,turnSupport,type Fact} from './facts.mts'
import {population,settle} from './population.mts'
import {render,type Inventory} from './explore-page.mts'
import {calendar} from './calendar.mts'
import {explainFailures} from './failure-reasons.mts'
type Data={revision:string,at:number,all:Fact[],support:Fact[],inventory:Inventory}
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
const live=(db:DatabaseSync)=>String(db.prepare("SELECT id||'-'||n rev FROM explore_revision").get()!.rev)
const cacheFile=(db:DatabaseSync)=>{const file=db.location?.();return file?join(dirname(file),'explore-v4.cache'):null}
// First line of the facts cache: format, ledger revision, and when the ledger was read.
const format='7'
function header(line:string){
 const [kind,revision,at]=line.split(' ')
 return kind===format&&revision&&Number(at)?{revision,at:Number(at)}:null
}
function peek(db:DatabaseSync){
 const cache=cacheFile(db)
 if(!cache)return null
 let fd:number|undefined
 try{
   fd=openSync(cache,'r')
   const buf=Buffer.alloc(128),n=readSync(fd,buf,0,128,0)
   return header(buf.subarray(0,n).toString().split('\n')[0]!)
 }catch{return null}finally{if(fd!==undefined)closeSync(fd)}
}
// Every write to the ledger moves its revision, and reading all facts again takes seconds. A pane that
// already shows revision `held` can keep using cached facts at least that new while the user moves between pages.
function usable(cached:string,current:string,held=''){
 if(cached===current)return true
 const [[id,n],[ledger,latest],[shown,least]]=[cached,current,held].map(r=>r.split('-')) as [string[],string[],string[]]
 return id===ledger&&id===shown&&Number(n)>=Number(least)&&Number(n)<=Number(latest)
}
function read(db:DatabaseSync,held?:string):Data{
 const cache=cacheFile(db)
 let dirty=false
 const data=transaction(db,()=>{
   const current=live(db)
   let revision=current,at=Date.now(),all:Fact[]|undefined,support:Fact[]|undefined
   if(cache)try{
     const buf=readFileSync(cache),i=buf.indexOf(10),saved=header(buf.subarray(0,i).toString())
     if(saved&&usable(saved.revision,current,held)){
       const body=buf.subarray(i+1),chunks:Fact[][]=[]
       for(let pos=0;pos<body.length;){
         const size=body.readUInt32LE(pos)
         chunks.push(JSON.parse(gunzipSync(body.subarray(pos+4,pos+4+size)).toString()))
         pos+=4+size
       }
       // Turn support is derived from the same facts, so it is cached with them.
       support=chunks.shift()!
       all=chunks.flat()
       if(saved.revision!==current){revision=saved.revision;at=saved.at}
     }
   }catch{all=undefined}
   if(!all||!support){all=facts(db);support=turnSupport(db,all);dirty=true}
   const inventory={sources:sources(db).map(s=>({...s,processed:db.prepare(`SELECT count(*) n FROM history_files f
     JOIN ingestion_cursors c ON c.path=f.path JOIN history_sources h ON h.root=f.root AND h.pass=f.pass
     WHERE f.root=? AND c.status IN ('complete','partial')`).get(s.root!)!.n})),platform:process.platform,
    write:Number(db.prepare('SELECT max(last_write_at) t FROM capture_state').get()!.t),
    issues:db.prepare('SELECT root,path,issue FROM history_files WHERE issue IS NOT NULL ORDER BY path').all(),
    saved:db.prepare('SELECT id,title,created,parent FROM investigations ORDER BY created DESC').all(),
    unfinished:Number(db.prepare('SELECT count(*) n FROM transcript_responses WHERE stop_reason IS NULL').get()!.n)}
   return {revision,at,all,support,inventory}
 },'read')
 if(cache&&dirty)try{
   const tmp=cache+'.'+randomUUID()
   const chunks=[Buffer.from([format,data.revision,data.at].join(' ')+'\n')]
   const put=(rows:Fact[])=>{
     const bytes=gzipSync(JSON.stringify(rows),{level:1})
     const size=Buffer.alloc(4);size.writeUInt32LE(bytes.length)
     chunks.push(size,bytes)
   }
   put(data.support)
   for(let i=0;i<data.all.length;i+=1000)put(data.all.slice(i,i+1000))
   writeFileSync(tmp,Buffer.concat(chunks),{mode:0o600})
   renameSync(tmp,cache)
 }catch{/* Optional acceleration only. */}
 return data
}
function compute(data:Data,selection:Picked){
 const p=population(data.all,selection,data.at,data.support)
 const {blocks,audit}=render(p,data.inventory)
 return {selection:p.q,blocks,audit,dates:p.dates,members:p.selected.map(rs=>rs.map(r=>r.id))}
}
export function snapshot(data:Data,q:Picked){
 const result=compute(data,q)
 const evidence=analyses(data,result.selection)
 const body={method:'explore/1',data,result,evidence}
 return {...body,fingerprint:hash(body)}
}
function analyses(data:Data,q:Picked){
 const views=['levels','trend','tokens','tools','outcomes','timing','projects','origins','changes',...(q.date?['day']:[])]
 return Object.fromEntries(views.map(view=>{
   const r=compute(data,{...q,view,detail:'',page:'0'})
   return [view,r.audit]
 }))
}
type Saved=ReturnType<typeof snapshot>
// The fingerprint covers the whole saved file. The comparison leaves out `blocks`, the wording and layout of the
// page, so an investigation exported before a page was redesigned still replays.
const figures=({blocks,...result}:Saved['result'])=>result
export function replay(s:Saved){
 const {fingerprint,...body}=s
 if(hash(body)!==fingerprint)throw Error('The saved evidence fingerprint does not match.')
 const actual=compute(s.data,s.result.selection)
 if(hash(figures(actual))!==hash(figures(s.result)))throw Error('The replay differs from the saved result.')
 if(hash(analyses(s.data,s.result.selection))!==hash(s.evidence))throw Error('Supporting analyses differ.')
 return {matches:true,fingerprint,revision:s.data.revision,counts:actual.members.map(x=>x.length)}
}
function calculate(db:DatabaseSync,input:Picked):Page{
 let {operation,expected,open,reuse,...q}=input
 let id=open||q.snapshot||'',notice=''
 const load=(key:string)=>{
   const row=db.prepare('SELECT payload FROM investigations WHERE id=?').get(key)
   if(!row)throw Error('Saved investigation unavailable.')
   return JSON.parse(gunzipSync(row.payload as Uint8Array).toString()) as Saved
 }
 let saved=id?load(id):undefined
 if(open&&saved)q={...saved.result.selection,snapshot:id}
 if(operation==='update'){q={...q,parent:id,snapshot:''};id='';saved=undefined}
 // Updating a saved investigation asks for current history, so it never reuses older facts.
 const data=saved?.data??read(db,reuse&&operation!=='update'?expected:'')
 // A saved investigation opens exactly as it was saved.
 if(!open)q=settle(data.all,q,data.at)
 if(operation==='save'||operation==='update'){
   if(operation==='save'&&expected&&expected!==data.revision)throw Error('History changed. Refresh and review before saving.')
   const title=q.title?.trim()||'Investigation'
   const s=snapshot(data,{...q,snapshot:'',title})
   id=randomUUID()
   db.prepare('INSERT INTO investigations VALUES(?,?,?,?,?)').run(id,title,Date.now(),q.parent||null,gzipSync(JSON.stringify(s),{level:1}))
   notice='Saved '+title
 }
 if(operation==='export'){
   if(!saved)throw Error('Save an investigation first.')
   const dir=join(dirname(databasePath()),'exports')
   mkdirSync(dir,{recursive:true})
   const base=join(dir,'investigation-'+randomUUID())
   writeFileSync(base+'.json',JSON.stringify(saved),{flag:'wx',mode:0o600})
   writeFileSync(base+'.txt',[saved.result.selection.title,saved.fingerprint,...saved.result.blocks.map(b=>
     [b.label,...b.cells??[],b.value??'',...(b.rows??[]).map(r=>'\n'+r.join('  '))].join('  '))].join('\n'),{flag:'wx',mode:0o600})
   notice='Local JSON and text saved at '+base
 }
 const result=compute(data,{...q,snapshot:id})
 return {selection:result.selection,blocks:result.blocks,revision:data.revision,at:data.at,notice}
}

// `stale` tells the pane that the ledger holds newer history than this page, so it can refresh in the background.
// `look` carries a choice whose options each set their own values, such as a project for one and an agent for another.
export function explore(db:DatabaseSync,{look,...input}:Picked):Page{
 const page=cachedPage(db,look?{...input,...JSON.parse(look)}:input)
 page.blocks=page.blocks.flatMap(b=>b.failures?explainFailures(b.failures):b)
 return !page.selection.snapshot&&page.revision!==live(db)?{...page,stale:true}:page
}
// Only cache read-only pages within the same data revision and calendar day.
function cachedPage(db:DatabaseSync,input:Picked):Page{
 if(input.operation||input.open||input.snapshot||['settings','saved','changes'].includes(input.view||''))return calculate(db,input)
 const zone=input.zone||Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC'
 const {expected,reuse,...selection}=input
 const stamp=transaction(db,()=>{
   const current=live(db),saved=reuse?peek(db):null
   const older=saved&&saved.revision!==current&&usable(saved.revision,current,expected)?saved:null
   return {version:'0.8.5',rev:older?.revision??current,
     status:sources(db).map(s=>[!!s.pending,!!s.requested,s.issues]),
     today:calendar(zone).day(older?.at??Date.now()),selection}
 },'read')
 const key=hash(stamp)
 const hit=db.prepare('SELECT payload FROM explore_pages WHERE key=?').get(key)
 if(hit)return JSON.parse(String(hit.payload))
 const page=calculate(db,input)
 if(page.revision===stamp.rev){
   try{transaction(db,()=>{
     db.prepare('INSERT OR REPLACE INTO explore_pages VALUES(?,?)').run(key,JSON.stringify(page))
     db.exec('DELETE FROM explore_pages WHERE rowid NOT IN (SELECT rowid FROM explore_pages ORDER BY rowid DESC LIMIT 32)')
   })}catch{/* A busy writer must not hide a valid result. */}
 }
 return page
}
