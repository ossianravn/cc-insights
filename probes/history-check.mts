import {databasePath,openLedger} from '../helper/ledger.mts';
import {history} from '../helper/history-view.mts';
import {initialHistory} from '../core/history.ts';
const db=openLedger(databasePath());
console.log(db.prepare('SELECT status,count(*) n,sum(invalid_rows) invalid FROM ingestion_cursors GROUP BY status').all());
console.log(db.prepare('SELECT source,count(*) n FROM session_accounting GROUP BY source').all());
for(const metric of ['output','calls'] as const){
 const start=Date.now();
 const h=history(db,{...initialHistory(),period:'all',metric});
 console.log({ms:Date.now()-start,bytes:JSON.stringify(h).length,metric,models:h.models,requests:h.requests,
  projects:h.projects.length,sessions:h.conversations,first:new Date(h.first!),last:new Date(h.last!),
  groups:h.groups.map(g=>[g.label,g.summary.requests,g.summary.value]),sources:h.inventory,
  issues:h.issues.map(i=>i.issue).slice(0,10)});
}
db.close();
