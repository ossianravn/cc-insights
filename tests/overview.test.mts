import assert from 'node:assert/strict';
import test from 'node:test';
import {appendFileSync,mkdirSync,mkdtempSync,renameSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {openLedger} from '../helper/ledger.mts';
import {scan} from '../helper/discovery.mts';
import {requireLocalSource} from '../helper/history-import.mts';
import {history,replayHistory} from '../helper/history-view.mts';
import {initialHistory} from '../core/history.ts';
import {loadHook} from './hook-harness.mts';
import type {historyChart} from '../hooks/history-chart.ts';

test('reject cross-OS transcript paths before opening them',()=>{
  for(const path of ['//wsl.localhost/Ubuntu/home/me','\\\\wsl$\\Ubuntu\\home','//?/UNC/wsl.localhost/Ubuntu'])
    assert.throws(()=>requireLocalSource(path,'win32'),/separate/);
  assert.throws(()=>requireLocalSource('/mnt/c/Users/me/.claude/projects','linux'),/separate/);
  requireLocalSource('C:\\Users\\me\\.claude\\projects','win32');
  requireLocalSource('/home/me/.claude/projects','linux');
});

test('large project lists stay within the host limit and search reaches the final project',()=>{
  const {pagedSelect}=loadHook<typeof import('../hooks/pane-ui.tsx')>('hooks/pane-ui.tsx');
  const {newPaneState}=loadHook<typeof import('../hooks/pane-state.ts')>('hooks/pane-state.ts');
  const state=newPaneState(),actions:string[]=[];
  const kit={Box:'Box',Text:'Text',Button:'Button',Input:'Input',Select:'Select'} as unknown as Parameters<typeof pagedSelect>[1];
  const options=Array.from({length:535},(_,i)=>({value:'C:/project-'+i,label:'Project '+i}));
  type Node={type:string;props:{children:Node[];options:typeof options;onInput:(s:string)=>void;onSelect:(s:string)=>void}};
  const render=()=> (pagedSelect(state,kit,async a=>{actions.push(a);},'h:project','Project',options,options[1]!.value) as unknown as Node).props.children;
  const first=render();
  assert.ok(first[1]!.props.options.length<=64);
  first[0]!.props.onInput('PROJECT 534');
  const filtered=render()[1]!.props;
  assert.deepEqual(filtered.options,[options[0],options[1],options[534]]);
  filtered.onSelect(filtered.options.at(-1)!.value);
  assert.equal(actions.at(-1),'h:project:C:/project-534');
});

function receipt(id:number,output:number|null,effort:string|null,verified=false,model='claude-sonnet-5-5') {
  return JSON.stringify({type:'assistant',sessionId:'a',requestId:'r'+id,isSidechain:false,effort,
    version:'2.1.337',entrypoint:verified?'sdk-cli':'desktop',cwd:'project',
    timestamp:'2026-10-0'+(id%3+1)+'T12:00:00Z',message:{id:'m'+id,model,stop_reason:'end_turn',
      content:[],usage:{output_tokens:output,output_tokens_details:id===1?{thinking_tokens:0}:undefined}}})+'\n';
}
test('resumed discovery partitions all evidence, retains removed history and finds another project',t=>{
  const root=mkdtempSync(join(tmpdir(),'insights-reset-'));
  const original=process.env.CLAUDE_CONFIG_DIR,extra=process.env.CC_INSIGHTS_ROOTS;
  process.env.CLAUDE_CONFIG_DIR=root;
  delete process.env.CC_INSIGHTS_ROOTS;
  t.after(()=>{
    if (original===undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR=original;
    if (extra!==undefined) process.env.CC_INSIGHTS_ROOTS=extra;
  });
  const dir=join(root,'projects','one'),file=join(dir,'a.jsonl');
  mkdirSync(dir,{recursive:true});
  const content=receipt(1,100,'high',true)+receipt(2,200,'high',true)+receipt(3,300,'high')+
    receipt(4,null,'high')+receipt(5,500,'low')+receipt(5,500,'high')+receipt(6,400,null);
  writeFileSync(file,content);
  const path=join(root,'db');
  let db=openLedger(path);
  assert.ok(scan(db,[join(root,'absent')],false,0).busy);
  db.close();
  db=openLedger(path);
  t.after(()=>db.close());
  db.prepare('INSERT OR REPLACE INTO history_lock VALUES(1,?,?)').run('other',Date.now()+60000);
  assert.equal(scan(db).steps,0);
  db.exec('UPDATE history_lock SET expires=0');
  while(scan(db).busy) {}
  const q={...initialHistory(),period:'all' as const};
  const h=history(db,q,true);
  assert.equal(h.count,6);
  const chart=loadHook<{historyChart:typeof historyChart}>('hooks/history-chart.ts').historyChart(h,45);
  assert.equal(chart.series[1]?.bars.length,3);
  assert.equal(chart.series[1]?.bars.trim().length,2);
  assert.match(chart.svg,/<circle/);
  const {newPaneState}=loadHook<typeof import('../hooks/pane-state.ts')>('hooks/pane-state.ts');
  const {insightsPane}=loadHook<typeof import('../hooks/pane.tsx')>('hooks/pane.tsx');
  const state=newPaneState();
  Object.assign(state.history,{open:true,data:h,query:q});
  const kit=Object.fromEntries(['Box','Text','Button','Select','Input','Svg'].map(k=>[k,k])) as unknown as Parameters<typeof insightsPane>[0];
  for (const terminal of [true,false]) {
    state.terminal=terminal;
    const tree=JSON.stringify(insightsPane(kit,state,async()=>{},{columns:terminal?42:80}));
    assert.match(tree,/View requests/);
    assert.match(tree,terminal?/[▁-█]/:/<svg/);
  }
  const saved=history(db,{...q,compare:true,boundary:Date.parse('2026-10-02')},true);
  assert.ok(replayHistory(JSON.parse(JSON.stringify(saved))).matchesExport);
  saved.comparisonRows![0]!.output_tokens=999;
  assert.equal(replayHistory(saved).matchesExport,false);
  assert.equal(h.issues.length,1);
  assert.deepEqual(h.groups.map(g=>[g.label,g.summary.value,g.summary.covered,g.summary.requests]),[
    ['Conflicting',500,1,1],['High · effective',150,2,2],['High · observed',300,1,2],['Unknown',400,1,1]]);
  assert.equal(h.groups.reduce((n,g)=>n+Number(g.summary.sum),0),1500);
  const ids=h.groups.flatMap(g=>history(db,{...q,group:g.label}).records.map(r=>r.id));
  assert.deepEqual(new Set(ids),new Set(h.rows!.map(r=>r.id)));
  assert.equal(history(db,{...q,thinking:'effective'}).excluded,4);
  const reasoning=history(db,{...q,metric:'reasoning'});
  assert.equal(reasoning.groups[1]?.summary.value,0);
  assert.equal(reasoning.groups[2]?.summary.value,null);
  assert.equal(history(db,initialHistory(),false,Date.parse('2026-12-05')).models[0]?.count,0);
  const other=join(root,'projects','two');
  mkdirSync(other);
  writeFileSync(join(other,'copy.jsonl'),content+receipt(7,10,null,false,'another-model'));
  appendFileSync(file,receipt(8,20,null).trimEnd());
  db.exec('UPDATE history_sources SET completed=0');
  while(scan(db).busy) {}
  assert.equal(history(db,q).count,6);
  assert.equal(history(db,q).models.length,2);
  appendFileSync(file,'\n');
  while(scan(db,[],false).busy) {}
  scan(db,[],true);
  while(scan(db).busy) {}
  assert.equal(history(db,q).count,7);
  renameSync(file,file+'.removed');
  scan(db,[],true);
  while(scan(db).busy) {}
  assert.equal(history(db,q).count,7);
  assert.ok(history(db,q).issues.some(i=>String(i.issue).includes('retained')));
  const mix=Array.from({length:20},(_,i)=>{
    const high=i<9||i===10;
    const row=JSON.parse(receipt(100+i,high?100:10,high?'high':'low',false,'mix'));
    row.timestamp=i<10?'2026-10-01T12:00:00Z':'2026-10-02T12:00:00Z';
    return JSON.stringify(row)+'\n';
  }).join('');
  writeFileSync(join(other,'mix.jsonl'),mix);
  scan(db,[],true);
  while(scan(db).busy) {}
  const shifted=history(db,{...q,model:'mix',compare:true,boundary:Date.parse('2026-10-02')},true);
  assert.deepEqual(shifted.groups.map(g=>[g.baseline?.requests,g.current?.requests,g.baseline?.value,g.current?.value]),
    [[9,1,100,100],[1,9,10,10]]);
  assert.ok(replayHistory(JSON.parse(JSON.stringify(shifted))).matchesExport);
});
