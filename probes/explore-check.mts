import {databasePath,openLedger} from '../helper/ledger.mts'
import {facts} from '../helper/facts.mts'
import {population} from '../helper/population.mts'
import {measure} from '../helper/measures.mts'
const db=openLedger(databasePath())
console.log(db.prepare('select issue,count(*) n from history_files where issue is not null group by issue').all())
console.time('facts')
const all=facts(db)
console.timeEnd('facts')
const p=population(all,{zone:'UTC',model:'claude-opus-5-5'},Date.parse('2026-12-06T12:00Z'))
console.log(all.length,p.q,p.both.map(r=>r.length))
for(const k of ['output','reasoning','processed','calls','failure'])console.log(k,p.selected.map(rows=>{const m=measure(rows,k);return [m.value,m.n,m.selected]}))
db.close()
