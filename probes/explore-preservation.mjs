import {DatabaseSync} from 'node:sqlite'
const db=new DatabaseSync(process.argv[2],{readOnly:true})
db.prepare('ATTACH DATABASE ? AS old').run(process.argv[3])
const changes=db.prepare(`SELECT a.id,b.id retained,a.session_id IS b.session_id sameOwner,
 a.output_tokens oldOutput,b.output_tokens newOutput,a.reasoning_tokens oldReasoning,b.reasoning_tokens newReasoning,
 a.processed_tokens oldProcessed,b.processed_tokens newProcessed,a.transcript_row_id oldRow,b.transcript_row_id newRow,
 a.identity_source oldSource,b.identity_source newSource
 FROM old.ledger_requests a LEFT JOIN main.ledger_requests b ON a.id=b.id WHERE b.id IS NULL OR
 a.session_id IS NOT b.session_id OR a.output_tokens IS NOT b.output_tokens OR a.reasoning_tokens IS NOT b.reasoning_tokens OR
 a.processed_tokens IS NOT b.processed_tokens`).all()
console.log(changes)
for(const c of changes)console.log(db.prepare(`SELECT k.id,n.output_tokens,n.processed_tokens,s.source,
 (SELECT count(*) FROM ledger_requests r WHERE r.session_id=n.session_id AND r.output_tokens=n.output_tokens
 AND r.processed_tokens=n.processed_tokens) equalUsageInSession FROM ledger_request_ids k JOIN requests n ON n.id=k.native_id
 JOIN session_accounting s ON s.session_id=n.session_id WHERE k.id=?`).get(c.id))
console.log('Missing original durable keys',db.prepare('SELECT count(*) n FROM (SELECT * FROM old.ledger_request_ids EXCEPT SELECT * FROM main.ledger_request_ids)').get())
console.log('Missing original native steps',db.prepare('SELECT count(*) n FROM (SELECT * FROM old.model_steps EXCEPT SELECT * FROM main.model_steps)').get())
console.log('Changed accounting',db.prepare(`SELECT
 (SELECT count(*) FROM old.ledger_requests r WHERE r.session_id=s.session_id) original,
 (SELECT count(*) FROM ledger_requests r WHERE r.session_id=s.session_id) currentCount,
 (SELECT count(*) FROM old.transcript_responses r WHERE r.owner_session_id=s.session_id) oldArchive,
 (SELECT count(*) FROM transcript_responses r WHERE r.owner_session_id=s.session_id) newArchive,
 (SELECT count(*) FROM model_steps r WHERE r.session_id=s.session_id) steps
 FROM session_accounting s JOIN old.session_accounting o USING(session_id) WHERE s.source<>o.source`).all())
db.close()
