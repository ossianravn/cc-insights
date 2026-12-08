import type {EngineInterface} from 'claude-code';
import {initialHistory,isoDay,type HistorySelection} from '../core/history';
import type {PaneState} from './pane-state';

const key='insights.history.v2';
export async function restoreHistory($:EngineInterface,state:PaneState) {
  const saved=await $.store.get(key).catch(()=>null) as HistorySelection|null;
  const legacy=state.trend;
  if (saved?.period) state.history.query={...initialHistory(),...saved};
  else {
    state.history.query.model=legacy.model;
    if (legacy.dates) Object.assign(state.history.query,{period:'custom',
      start:isoDay(Date.parse(legacy.dates.current.start)),end:isoDay(Date.parse(legacy.dates.current.end)-1)});
  }
}
async function run($:EngineInterface,state:PaneState,args:string[],stdin?:string) {
  const result=await $.process.run([state.node,`${$.plugin.root}/helper/main.mts`,...args],
    {stdin,timeoutMs:args[0]==='tick'?2500:30000});
  if (result.exitCode!==0) throw Error(result.stderr.trim()||'History helper failed');
  return JSON.parse(result.stdout);
}
export async function loadHistory($:EngineInterface,state:PaneState) {
  const h=state.history, revision=++state.revision;
  h.loading=true;
  $.ui.invalidate('ui.render');
  try {
    const data=await run($,state,['history','-'],JSON.stringify(h.query));
    if (revision!==state.revision) return;
    if (data.version!==2 || !Array.isArray(data.groups)) throw Error('Unexpected history response');
    h.data=data; h.at=Date.now(); h.error=undefined;
  } catch(error) {
    if (revision===state.revision) h.error=String(error).slice(0,240);
  } finally {
    if (revision===state.revision) h.loading=false;
    $.ui.invalidate('ui.render');
  }
}

export function scheduleHistory($:EngineInterface,state:PaneState,delay=0,force=false,extra?:string) {
  const h=state.history;
  h.timer?.cancel();
  h.timer=$.clock.after(delay,async()=>{
    h.timer=undefined;
    let busy=false, locked=false;
    try {
      const result=await run($,state,['tick',force?'now':'due',h.active??'',...(extra?[extra]:[])]);
      // Another session's helper held the ledger. Retry soon and keep any earlier result on screen.
      locked=result.locked===true;
      if (locked) {
        busy=true;
        h.lockedSince??=Date.now();
        if (Date.now()-h.lockedSince>60_000) h.scanError='Local history has been locked by another process for over a minute.';
      } else {
        h.lockedSince=undefined;
        busy=result.busy;
        h.scanError=undefined;
      }
    } catch(error) { h.lockedSince=undefined; h.scanError=String(error).slice(0,200); }
    if (!h.timer) scheduleHistory($,state,locked?1000:busy?180:h.scanError?5000:60000);
    if(state.shown&&state.refreshExplore&&(!busy||Date.now()-(state.explore?.page?.at??0)>15000))
      await state.refreshExplore();
    if (state.shown && h.open && !h.loading && (!busy || Date.now()-(h.at??0)>4000)) await loadHistory($,state);
    else if (state.shown && h.open) $.ui.invalidate('ui.render');
  });
}

export async function historyAction($:EngineInterface,state:PaneState,action:string) {
  const h=state.history,q=h.query;
  const [keyPart,...tail]=action.slice(2).split(':');
  const value=tail.join(':')==='*'?'':tail.join(':');
  state.notice=null;
  h.open=true;
  if (keyPart==='panel') {
    h.panel=h.panel===value?'':value;
    if (value==='records' && !h.panel) {
      q.group=q.date=undefined; q.page=0;
      await loadHistory($,state); return;
    }
    $.ui.invalidate('ui.render'); return;
  }
  if (keyPart==='scan'||keyPart==='add') {
    if (keyPart==='add'&&!h.root) {
      state.notice='Enter an absolute transcript folder first.'; $.ui.invalidate('ui.render'); return;
    }
    scheduleHistory($,state,0,true,keyPart==='add'?h.root:undefined);
    state.notice='Scan requested'; $.ui.invalidate('ui.render'); return;
  }
  if (keyPart==='export') {
    try {
      if (h.loading||h.error||!h.data) throw Error('Refresh history before exporting.');
      const result=await run($,state,['export-history','-'],JSON.stringify({...h.data.selection,fingerprint:h.data.fingerprint}));
      state.notice='Saved '+result.requests+' requests to '+result.path;
    } catch(error) { state.notice=String(error); }
    $.ui.invalidate('ui.render'); return;
  }
  if (keyPart==='page') q.page=Number(value);
  else if (keyPart==='group'||keyPart==='date') {
    q[keyPart]=value||undefined; q.page=0;
  } else if (keyPart==='compare'||keyPart==='boundary') {
    q.compare=keyPart==='boundary'||!q.compare;
    q.boundary=value?Number(value.split(':')[0]):undefined;
    h.panel='';
  } else if (keyPart!=='open') {
    q.group=q.date=q.boundary=undefined; q.page=0;
    if (keyPart==='period' && value==='custom') {
      h.panel='dates'; $.ui.invalidate('ui.render'); return;
    }
    if (keyPart==='apply') {
      q.period='custom'; q.start=state.customStart; q.end=state.customEnd; h.panel='';
    } else if (keyPart==='reset') { h.query=initialHistory(); h.panel=''; }
    else if (keyPart) Object.assign(q,{[keyPart]:value||undefined});
    const saved={...h.query,group:undefined,date:undefined,page:undefined,compare:undefined,boundary:undefined};
    await $.store.set(key,saved).catch(()=>{state.notice='Could not save history preferences';});
  }
  await loadHistory($,state);
}
