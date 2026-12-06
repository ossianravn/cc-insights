import {databasePath,openLedger} from '../helper/ledger.mts'
import {facts,turnSupport} from '../helper/facts.mts'
import {turns} from '../helper/measures.mts'
import {population} from '../helper/population.mts'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {homedir} from 'node:os'
const db=openLedger(databasePath()),session=process.argv[2]!
const all=facts(db),rows=all.filter(r=>r.session===session)
const p=population(rows,{zone:'UTC',level:'*'},Date.now(),turnSupport(db,all).filter(r=>r.session===session))
console.log('Turn distribution',turns(p.turnRows,p.turnIds,0,Date.now()+86400000,p.excluded).counts)
console.log('Outcomes',rows.flatMap(r=>r.tools.map(t=>[t.name,t.outcome,t.native,t.reported])))
console.log(rows.map(r=>({step:r.step,model:r.model,scope:r.scope,elapsed:r.end!-(r.start??NaN),finish:!!r.finish,turnMs:r.turnMs,complete:r.complete,
 tools:r.tools.map(({id,...t})=>t),association:r.association})))
console.log(db.prepare('SELECT model,entrypoint,state,match,marker IS NOT NULL marker,observed_at-cache_at age FROM assignment_observations WHERE session_id=?').all(session))
const config=JSON.parse(readFileSync(join(homedir(),'.claude.json'),'utf8'))
console.log('Cache slots (metadata only)',Object.values(config.clientDataCacheSlots||{}).map((s:any)=>({model:s.model,entry:s.entrypoint,orgMatch:s.org===config.oauthAccount?.organizationUuid,at:!!s.at,marker:!!s.data?.atis})).slice(0,25))
console.log('Native outcomes',db.prepare('SELECT name,outcome FROM tool_calls WHERE session_id=?').all(session))
db.close()
