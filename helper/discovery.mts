import { randomUUID } from 'node:crypto';
import { lstatSync, readdirSync, realpathSync } from 'node:fs';
import { basename, delimiter, dirname, isAbsolute, join, normalize } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { claudeProjectsPath, importFile, requireLocalSource } from './history-import.mts';
import { historyWriter } from './history-writer.mts';
import { reconcileImportedTranscripts } from './history-lifecycle.mts';
import { transcriptParserVersion } from './history-parser.mts';
import { transaction } from './ledger.mts';

type DB = DatabaseSync;
const interval = 60_000;
export function sources(db: DB) {
  return db.prepare(`SELECT root,completed,requested,
    (SELECT count(*) FROM history_work w WHERE w.root=s.root) pending,
    (SELECT count(*) FROM history_files f WHERE f.root=s.root AND is_file AND f.pass=s.pass) files,
    (SELECT count(*) FROM history_files f WHERE f.root=s.root AND issue IS NOT NULL) issues
    FROM history_sources s ORDER BY root`).all();
}

function schedule(db: DB, roots: string[], force: boolean) {
  const add = db.prepare('INSERT OR IGNORE INTO history_sources(root) VALUES(?)');
  for (const input of roots) {
    if (!isAbsolute(input)) throw Error('Use absolute transcript paths');
    let root = normalize(input);
    requireLocalSource(root);
    try { root = realpathSync.native(root); } catch { /* Report inaccessible roots in inventory. */ }
    requireLocalSource(root);
    add.run(root);
  }
  if (force) db.exec('UPDATE history_sources SET requested=1');
  for (const {root} of db.prepare(`SELECT root FROM history_sources s
    WHERE (requested OR completed IS NULL OR completed<=?)
    AND NOT EXISTS(SELECT 1 FROM history_work WHERE root=s.root)`).all(Date.now()-interval)) {
    db.prepare('UPDATE history_sources SET pass=pass+1,requested=0 WHERE root=?').run(root!);
    db.prepare('INSERT INTO history_work(root,path) VALUES(?,?)').run(root!,root!);
  }
}

function advance(db: DB, write: ReturnType<typeof historyWriter>, deadline: number, owner: string) {
  const job = db.prepare('SELECT * FROM history_work ORDER BY id LIMIT 1').get();
  if (!job) return false;
  const root=String(job.root), path=String(job.path);
  let issue: string|null=null, file=false, more=false, after: string|null=null;
  const children: string[]=[];
  try {
    requireLocalSource(path);
    const stat=lstatSync(path,{bigint:true});
    if (stat.isSymbolicLink()) throw Error('Choose the real source path');
    if (stat.isDirectory()) {
      const entries=readdirSync(path,{withFileTypes:true})
        .filter(e=>!e.isSymbolicLink() && (e.isDirectory() || /\.jsonl$/i.test(e.name)))
        .map(e=>e.name).sort().filter(name=>!job.after_name || name>String(job.after_name));
      for (const name of entries.slice(0,128)) children.push(join(path,name));
      more=entries.length>128;
      if (more) after=entries[127]!;
    } else {
      if (!stat.isFile() || !/\.jsonl$/i.test(path)) throw Error('Expected JSONL or a directory');
      file=true;
      const cursor=db.prepare('SELECT * FROM ingestion_cursors WHERE path=?').get(path);
      if (!cursor || cursor.file_identity!==`${stat.dev}:${stat.ino}:${stat.birthtimeNs}` ||
          cursor.modified_ns!==String(stat.mtimeNs) || cursor.observed_size!==Number(stat.size) ||
          cursor.parser_version!==transcriptParserVersion || !['complete','partial'].includes(String(cursor.status))) {
        db.prepare("UPDATE history_files SET issue='Indexing' WHERE root=? AND path=?").run(root,path);
        const result=importFile(db,path,write,Math.min(deadline,Date.now()+90));
        more=result.status==='pending';
        if (result.status==='changed') issue='Changed while reading. Will retry.';
      }
      if (!more) {
        const current=db.prepare('SELECT status,invalid_rows FROM ingestion_cursors WHERE path=?').get(path);
        const prior=db.prepare('SELECT issue FROM history_files WHERE root=? AND path=?').get(root,path);
        const coverageOnly=db.prepare(`SELECT 1 FROM coverage_backfill WHERE path=? AND file_identity=?
          AND observed_size=? AND modified_ns=?`).get(path,`${stat.dev}:${stat.ino}:${stat.birthtimeNs}`,Number(stat.size),String(stat.mtimeNs));
        if (!coverageOnly && current?.status==='complete' && (!cursor || cursor.status!=='complete' ||
            cursor.modified_ns!==String(stat.mtimeNs) || !prior || prior.issue)) {
          reconcileImportedTranscripts(db,[path]);
        }
        if (current?.status==='partial') issue='Waiting for a complete final line';
        if (current?.invalid_rows) issue=String(current.invalid_rows)+' invalid or oversized lines';
      }
    }
  } catch (error) { issue=String(error).slice(0,400); more=false; }
  return transaction(db,()=>{
    if (!db.prepare('SELECT 1 FROM history_lock WHERE owner=?').get(owner)) return false;
    db.prepare('DELETE FROM history_work WHERE id=?').run(job.id!);
    if(file&&!more&&!issue)db.prepare('DELETE FROM coverage_backfill WHERE path=?').run(path);
    const queue=db.prepare('INSERT OR IGNORE INTO history_work(root,path,after_name) VALUES(?,?,?)');
    for (const child of children) queue.run(root,child,null);
    if (more) queue.run(root,path,after);
    db.prepare(`INSERT OR REPLACE INTO history_files(root,path,pass,issue,is_file)
      SELECT root,?,pass,?,? FROM history_sources WHERE root=?`).run(path,issue,+file,root);
    if (!db.prepare('SELECT 1 FROM history_work WHERE root=? LIMIT 1').get(root)) {
      db.prepare(`UPDATE history_files SET issue='No longer found. Saved history retained.'
        WHERE root=? AND pass<>(SELECT pass FROM history_sources WHERE root=?)`).run(root,root);
      db.prepare('UPDATE history_sources SET completed=? WHERE root=?').run(Date.now(),root);
    }
    return true;
  });
}

export function scan(db: DB, extra:string[]=[], force=false, budget=430, active?:string) {
  const start=Date.now(), owner=randomUUID();
  // Every open session ticks. While another session holds the scan lease, a due tick only reads, so it
  // never queues for the write lock that the lease holder and live captures need.
  if (!force && db.prepare('SELECT 1 FROM history_lock WHERE expires>?').get(start)) {
    const inventory=sources(db);
    return {steps:0,elapsed:Date.now()-start,busy:inventory.some(s=>s.pending || s.requested),sources:inventory};
  }
  const roots=[claudeProjectsPath(),...(process.env.CC_INSIGHTS_ROOTS||'').split(delimiter).filter(Boolean),...extra];
  if (active && isAbsolute(active)) {
    const parent=dirname(dirname(active));
    roots.push(basename(parent)==='projects' ? parent : active);
  }
  const acquired=transaction(db,()=>{
    schedule(db,roots,force);
    return db.prepare(`INSERT INTO history_lock VALUES(1,?,?) ON CONFLICT(id)
      DO UPDATE SET owner=excluded.owner,expires=excluded.expires WHERE expires<=?`)
      .run(owner,start+5000,start).changes;
  });
  let steps=0;
  if (acquired) try {
    const write=historyWriter(db);
    do {
      if (!advance(db,write,start+budget,owner)) break;
      steps++;
    } while(Date.now()<start+budget);
  } finally { db.prepare('DELETE FROM history_lock WHERE owner=?').run(owner); }
  const inventory=sources(db);
  return {steps,elapsed:Date.now()-start,busy:inventory.some(s=>s.pending || s.requested),sources:inventory};
}
