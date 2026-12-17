import type {EngineInterface} from 'claude-code'
import type {Page,Picked} from '../core/explore'
import type {PaneState} from './pane-state'
import {scheduleHistory} from './history-runtime'
const key='insights.explore.v1'
// `busy` covers the request the user waits for; `reading` covers a background read, which outlives a page change.
export type Explorer={page?:Page,stack:Picked[],draft:Picked,session:string,busy?:boolean,reading?:boolean,error?:string,notice?:string,initial:Picked}
export const fresh=():Explorer=>({stack:[],draft:{},session:'',initial:{}})
export async function restore($:EngineInterface,s:PaneState){
 const e=s.explore!
 const saved=await $.store.get(key).catch(()=>null) as Picked|null
 if(saved){e.initial=saved;return}
 const old=await $.store.get('insights.history.v2').catch(()=>null)
 const q=s.history.query
 if(old||q.model||q.start)e.initial={zone:'UTC',model:q.model||'',period:q.period,start:q.start||'',end:q.end||'',
   paths:q.project?JSON.stringify([q.project]):'',source:q.source||''}
}
// Page changes reuse the history already read, so they stay quick while sessions keep writing. `refresh` and
// `open` read current history. `latest` redraws the page from what a background read has just cached.
const reusing=['navigate','back','latest']
const tooOld=15000
export async function update($:EngineInterface,s:PaneState,patch:Picked={},mode='refresh'){
 if(!s.explore)return
 const e=s.explore,old=e.page?.selection??e.initial
 if(mode==='refresh'&&(e.busy||e.reading))return
 const rev=++s.revision
 const q:Picked={...old,...patch,active:e.session,expected:e.page?.revision||''}
 if(reusing.includes(mode))q.reuse='1'
 if(old.view==='trend'&&old.metric&&mode==='navigate'){
   q['point_'+old.metric]=old.point||''
   q['unit_'+old.metric]=old.unit||'day'
   q['stat_'+old.metric]=old.stat||'mean'
 }
 if(patch.view==='trend'&&patch.metric&&mode==='navigate'){
   q.unit=q['unit_'+patch.metric]||'day'
   q.stat=q['stat_'+patch.metric]||'mean'
 }
 if(mode==='back')for(const k of Object.keys(q))if(!(k in patch)&&!['active','expected','reuse'].includes(k))delete q[k]
 if(q.submit){
   for(const b of e.page?.blocks??[])if((b.kind==='input'||b.hold)&&b.key)q[b.key]=e.draft[b.key]??b.value??''
   delete q.submit
 }
 if(patch.level!==undefined&&mode!=='back')q.auto=''
 if(patch.path!==undefined&&mode!=='back'){q.paths=patch.path==='*'?'':patch.path;delete q.path}
 if(patch.model!==undefined&&patch.level===undefined&&mode!=='back'&&patch.model!==old.model){q.level='';q.auto=''}
 if(mode==='navigate'&&['filters','dates'].includes(patch.view||'')&&!['filters','dates'].includes(old.view||''))q.returnView=old.view||'home'
 if(mode==='navigate'&&patch.view==='home'&&['filters','dates'].includes(old.view||'')&&q.returnView&&!patch.tab){
   q.view=q.returnView;delete q.returnView
 }
 delete q.tab
 e.busy=true;e.error=undefined
 $.ui.invalidate('ui.render')
 try{
   if(q.operation==='scan'||q.operation==='add'){
     if(q.operation==='add'&&!q.root)throw Error('Enter an absolute local folder.')
     scheduleHistory($,s,0,true,q.operation==='add'?q.root:undefined);delete q.operation
   }
   const backup=q.operation==='backup'
   if(mode==='refresh')e.reading=true
   const result=await $.process.run([s.node,$.plugin.root+'/helper/main.mts',...(backup?['backup',q.destination||'']:['explore','-'])],
     {stdin:JSON.stringify(q),timeoutMs:90000}).finally(()=>{if(mode==='refresh')e.reading=false})
   if(rev!==s.revision){
     // The user moved on while this read ran. Its history is cached now, so bring the current page up to date.
     if(mode==='refresh'&&s.shown&&!e.busy)void update($,s,{},'latest')
     return
   }
   if(result.exitCode!==0)throw Error(result.stderr.trim()||'Could not read local history.')
   if(backup){e.notice='Backup saved to '+JSON.parse(result.stdout).path;return}
   const page=JSON.parse(result.stdout) as Page
   if(!Array.isArray(page.blocks))throw Error('Incomplete response from Insights.')
   if(mode==='back')e.stack.pop()
   else if(mode==='navigate')e.stack.push({...old})
   if(mode!=='refresh'&&mode!=='latest'){e.draft={};s.pickers={};e.notice=page.notice}
   e.page=page
   if(!page.selection.snapshot){
     const {detail,id,session,active,page:offset,view,point,date,until,...prefs}=page.selection
     await $.store.set(key,prefs).catch(()=>{e.notice='Could not save preferences.'})
   }
 }catch(error){if(rev===s.revision)e.error=String(error).slice(0,400)}
 finally{if(rev===s.revision){e.busy=false;$.ui.invalidate('ui.render')}}
 if(rev===s.revision&&(mode==='navigate'||mode==='back')&&s.shown&&!e.error&&e.page?.stale&&Date.now()-e.page.at>tooOld)void update($,s)
}
export async function openExplore($:EngineInterface,s:PaneState,args:string){
 const views:Picked={now:'session',session:'session',changes:'changes',requests:'records',settings:'settings',history:'home',trends:'home',compare:'home'}
 const e=s.explore!
 e.stack=[];e.draft={}
 await update($,s,{view:views[args]||'home',detail:'',page:'0',snapshot:''},'open')
 const opened=await $.ui.open({id:'insights-usage',title:'Insights',focus:true,closeOnEscape:true,
   ...(s.terminal?{placement:'full'}:{rows:30,columns:70})})
 s.shown=opened.isPlaced
 return {text:s.shown?'':e.error||e.page?.blocks.map(b=>[[b.label,...b.cells??[],b.value??''].join(' '),...(b.rows??[]).map(r=>r.join(' '))].join('\n')).join('\n')||'Insights unavailable'}
}
