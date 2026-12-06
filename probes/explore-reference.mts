import {backup,DatabaseSync} from 'node:sqlite'
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {cpus,totalmem} from 'node:os'
import {openLedger,databasePath} from '../helper/ledger.mts'
import {explore,replay} from '../helper/explore.mts'
import {population} from '../helper/population.mts'
import {facts} from '../helper/facts.mts'
import {measure} from '../helper/measures.mts'
import {mix} from '../helper/project-analysis.mts'
import {unusual} from '../helper/timeline.mts'
import {importHistory} from '../helper/history-import.mts'
import assert from 'node:assert/strict'
const dir=resolve('.probe',process.argv[2]||'reference')
mkdirSync(dir,{recursive:true})
const live=openLedger(databasePath())
await backup(live,join(dir,'insights.sqlite'))
live.close()
process.env.CC_INSIGHTS_DATA_DIR=dir
const db=openLedger(databasePath())
const q={zone:'UTC',model:'claude-opus-5-5',level:'xhigh',period:'custom',start:'2026-11-07',end:'2026-12-06',view:'summary',date:'2026-12-05',metric:'output',title:'Windows Opus 5.5 Xhigh, December 2026'}
const all=facts(db),p=population(all,q,Date.parse('2026-12-06T12:00Z'))
const measures=Object.fromEntries(['output','reasoning','processed','calls','failure','duration'].map(k=>[k,p.selected.map(rs=>measure(rs,k))]))
const projects=mix(p.selected,'reasoning'),spike=p.selected[1].filter(r=>r.day===q.date).sort((a,b)=>b.output!-a.output!)
const top=spike.slice(0,3).reduce((n,r)=>n+r.output!,0)
assert.equal(top,58248);assert.equal(measure(spike,'output').total,75707)
assert.equal(spike[0]!.output,29105)
assert.ok(unusual(p).some(f=>f.date===q.date&&f.flagged))
const hardware={cpu:cpus()[0]?.model,memory:totalmem(),node:process.version,platform:process.platform}
const timings:Record<string,number>={}
for(const view of ['home','levels','trend','day','tools','projects','changes','session','settings','summary']){
 const start=performance.now(),page=explore(db,{...q,view})
 assert.ok(page.blocks.length)
 timings[view]=performance.now()-start
}
const saved=explore(db,{...q,operation:'save'})
const exported=explore(db,{...saved.selection,operation:'export'})
const path=exported.notice!.split(' saved at ')[1]+'.json'
const before=db.prepare('SELECT count(*) n FROM ledger_requests').get()!.n
const fixture=join(dir,'after-save.jsonl')
writeFileSync(fixture,JSON.stringify({type:'assistant',sessionId:'offline-replay-fixture',effort:'xhigh',
 timestamp:'2026-12-05T13:00:00Z',message:{id:'offline-replay-fixture',model:q.model,stop_reason:'end_turn',
 content:[],usage:{output_tokens:99999}}})+'\n')
importHistory(db,[fixture])
assert.equal(db.prepare('SELECT count(*) n FROM ledger_requests').get()!.n,Number(before)+1)
assert.notEqual(explore(db,{...q,view:'home'}).revision,saved.revision)
const reopened=explore(db,{open:saved.selection.snapshot!})
assert.equal(reopened.revision,saved.revision)
db.close()
const proof=replay(JSON.parse(readFileSync(path,'utf8')))
const report={hardware,timings,rss:process.resourceUsage().maxRSS,before,proof,path,top,shared:projects.shared.length,adjusted:projects.adjusted,
 means:Object.fromEntries(Object.entries(measures).map(([k,v])=>[k,v.map(x=>[x.value,x.n])]))}
writeFileSync(join(dir,'report.json'),JSON.stringify(report,null,2))
console.log(report)
