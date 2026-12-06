import {spawn,spawnSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,writeFileSync,appendFileSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as wait} from 'node:timers/promises';

const [exe,packagePath]=process.argv.slice(2);
const root=mkdtempSync(join(tmpdir(),'insights-first-use-'));
const cwd=join(root,'unrelated'),config=join(root,'profile'),data=join(root,'data');
const env={...process.env,CLAUDE_CONFIG_DIR:config,CC_INSIGHTS_DATA_DIR:data,CC_INSIGHTS_ROOTS:''};
mkdirSync(cwd);
function install(...args){
  const r=spawnSync(exe,['plugin',...args],{cwd,env,encoding:'utf8'});
  if(r.status!==0) throw Error(r.stderr||r.stdout);
}
function add(project,id,model){
  const folder=join(config,'projects',project);
  mkdirSync(folder,{recursive:true});
  appendFileSync(join(folder,project+'.jsonl'),JSON.stringify({type:'assistant',sessionId:project,cwd:project,
    timestamp:id===1?'2026-10-01T12:00:00Z':'2026-11-09T12:00:00Z',isSidechain:false,
    message:{id:'message'+id,model,stop_reason:'end_turn',usage:{output_tokens:id*100}}})+'\n');
}
add('one',1,'historical-model');
add('two',2,'other-model');
install('marketplace','add',resolve(packagePath));
install('install','cc-insights@cc-insights-dev','--scope','user');
const start=Date.now(),path=join(data,'insights.sqlite');
const children=[];
function launch(){
  const child=spawn(exe,['--print','--input-format','stream-json','--output-format','stream-json','--verbose',
    '--strict-mcp-config','--no-session-persistence'],{cwd,env});
  children.push(child);
  child.stdout.resume(); child.stderr.resume();
  child.stdin.write(JSON.stringify({type:'control_request',request_id:'init',request:{subtype:'initialize',hooks:{}}})+'\n');
}
async function until(n,timeout){
  const end=Date.now()+timeout;
  while(Date.now()<end){
    if(existsSync(path)){
      const db=new DatabaseSync(path,{readOnly:true,timeout:1000});
      try {
        if(db.prepare("SELECT 1 FROM sqlite_schema WHERE name='history_sources'").get()){
          const rows=db.prepare('SELECT reported_model,count(*) n,sum(output_tokens) tokens FROM ledger_requests GROUP BY reported_model').all();
          if(rows.reduce((sum,r)=>sum+r.n,0)===n){
            if(rows.reduce((sum,r)=>sum+r.tokens,0)!==50*n*(n+1)) throw Error('Incorrect token total');
            console.log(rows);return;
          }
        }
      } finally {db.close();}
    }
    await wait(250);
  }
  throw Error('Timed out waiting for '+n+' requests in '+root);
}
try {
  launch();launch();
  await until(2,25000);
  console.log('Startup to two historical models (ms)',Date.now()-start);
  const added=Date.now();
  add('one',3,'historical-model');add('three',4,'new-model');
  await until(4,140000);
  console.log('Append and new project lag (ms)',Date.now()-added);
} finally {for(const child of children){child.stdin.end();child.kill();}}
