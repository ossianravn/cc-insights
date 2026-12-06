import {DatabaseSync} from 'node:sqlite';
import {databasePath} from '../helper/ledger.mts';
const db=new DatabaseSync(databasePath(),{readOnly:true});
for(const sql of [
 'SELECT reported_model,count(*) messages,count(stop_reason) finalized,sum(ownership_conflict) disputed FROM transcript_responses GROUP BY reported_model',
 'SELECT identity_source,count(*) n FROM ledger_requests GROUP BY identity_source',
 'SELECT count(*) n,sum(output_tokens IS NOT NULL) known FROM ledger_requests WHERE reported_model LIKE \'%opus%\'',
 'SELECT root,count(distinct o.transcript_id) direct FROM history_files f JOIN transcript_origins o USING(path) GROUP BY root',
 'PRAGMA quick_check'
]) console.log(db.prepare(sql).all());
if(process.argv[2]){
 db.prepare('ATTACH DATABASE ? AS old').run(process.argv[2]);
 console.log(db.prepare(`SELECT count(*) original,count(n.id) matched,
   sum(o.ended_at IS n.ended_at AND o.output_tokens IS n.output_tokens AND o.processed_tokens IS n.processed_tokens) unchanged
   FROM old.ledger_requests o LEFT JOIN main.ledger_requests n ON n.id=o.id`).get());
 console.log(db.prepare('SELECT identity_source,count(*) original_count FROM old.ledger_requests GROUP BY identity_source').all());
 console.log(db.prepare(`SELECT o.id,o.identity_source,n.identity_source AS current_source,
   o.output_tokens,n.output_tokens AS current_output,o.ended_at=n.ended_at same_time
   FROM old.ledger_requests o LEFT JOIN main.ledger_requests n ON n.id=o.id`).all());
 console.log(db.prepare('SELECT o.committed_bytes,n.committed_bytes AS current_bytes,o.generation,n.generation AS current_generation FROM old.ingestion_cursors o LEFT JOIN main.ingestion_cursors n USING(path)').all());
 for(const table of ['model_steps','transcript_responses','ingestion_cursors','ledger_requests']){
   console.log(table,db.prepare('SELECT count(*) missing FROM (SELECT * FROM old.'+table+' EXCEPT SELECT * FROM main.'+table+')').get());
 }
}
db.close();
