import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdirSync,mkdtempSync,writeFileSync,appendFileSync,readFileSync,readdirSync,rmSync,unlinkSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {calendar,periods,buckets} from '../helper/calendar.mts'
import {classify,facts,outcome,type Fact} from '../helper/facts.mts'
import {distribution,measure,turns,components,paired,change} from '../helper/measures.mts'
import {population,settle} from '../helper/population.mts'
import {mix} from '../helper/project-analysis.mts'
import {unusual,events} from '../helper/timeline.mts'
import {appendBatch,openLedger} from '../helper/ledger.mts'
import {scan} from '../helper/discovery.mts'
import {importHistory} from '../helper/history-import.mts'
import {explore,replay} from '../helper/explore.mts'
import {gunzipSync} from 'node:zlib'
import {render} from '../helper/explore-page.mts'
import {brief,type Picked} from '../core/explore.ts'
import {loadHook} from './hook-harness.mts'
const now=Date.parse('2026-12-06T12:00Z'),day=86400000
test('coverage-only discovery survives restart without replacing native identities or certifying missing files',t=>{
 const root=mkdtempSync(join(tmpdir(),'coverage-upgrade-')),dir=join(root,'projects'),path=join(root,'ledger.sqlite')
 const original=process.env.CLAUDE_CONFIG_DIR,extra=process.env.CC_INSIGHTS_ROOTS
 process.env.CLAUDE_CONFIG_DIR=root;delete process.env.CC_INSIGHTS_ROOTS
 mkdirSync(dir)
 let db=openLedger(path)
 t.after(()=>{
   db.close();rmSync(root,{recursive:true,force:true})
   if(original===undefined)delete process.env.CLAUDE_CONFIG_DIR;else process.env.CLAUDE_CONFIG_DIR=original
   if(extra!==undefined)process.env.CC_INSIGHTS_ROOTS=extra
 })
 appendBatch(db,{version:1,sessionId:'native',entrypoint:'cli',observations:[{
   kind:'step',agentId:null,index:0,turnId:'t',requestedModel:'m',reportedModel:'m',effort:null,
   startedAt:now-1,endedAt:now,stopReason:'end_turn',proposedTools:[],
   usage:{input:null,cacheRead:null,cacheWrite:null,output:10,reasoning:null}
 }]})
 for(const id of ['native','empty','gone','malformed']){
   const file=join(dir,id+'.jsonl')
   writeFileSync(file,JSON.stringify({type:'assistant',sessionId:id,isSidechain:false,timestamp:new Date(now).toISOString(),
     message:{id,model:'m',stop_reason:'end_turn',content:id==='malformed'?[{type:'tool_use'}]:[],usage:{output_tokens:10}}})+'\n')
   importHistory(db,[file],false)
 }
 db.exec("UPDATE session_accounting SET source='native' WHERE session_id='native'")
 const ids=facts(db).map(r=>r.id)
 db.exec('DROP TABLE coverage_backfill; DELETE FROM ledger_migrations WHERE version=13; DELETE FROM proposal_coverage; UPDATE ingestion_cursors SET parser_version=2')
 unlinkSync(join(dir,'gone.jsonl'))
 db.close();db=openLedger(path)
 assert.ok(scan(db,[],true,0).busy)
 db.close();db=openLedger(path)
 while(scan(db).busy){}
 const rows=facts(db)
 assert.deepEqual(rows.map(r=>r.id),ids)
 assert.deepEqual(rows.filter(r=>r.complete).map(r=>r.session),['empty'])
 assert.equal(measure(rows,'calls').mean,0)
 assert.equal(measure(rows,'output').total,40)
})
const inventory={platform:'win32',sources:[],issues:[],saved:[],unfinished:0,write:0}
const row=(id:number,extra:Partial<Fact>={})=>({id,model:'m',level:'high',evidence:'observed',scope:'main',
 session:'s',project:'p',entry:'cli',roots:[],end:now,output:100,tools:[],complete:true,...extra} as Fact)
test('calendar boundaries, repeated clock hours, custom overlap and date exclusions',()=>{
 const c=calendar('Europe/Copenhagen')
 for(const [d,h] of [['2026-03-29',23],['2026-10-25',25]] as const){
   const r=c.range(d,d);assert.equal(r.end-r.start,h*3600000)
 }
 assert.notEqual(c.instant(Date.parse('2026-10-25T00:30Z')),c.instant(Date.parse('2026-10-25T01:30Z')))
 assert.throws(()=>periods({zone:'UTC',compare:'custom',from:'2026-11-01',through:'2026-11-07'},now,now,now),/before/)
 assert.notEqual(periods({zone:'UTC',exclude:'2026-03-29'},now,now,now).excluded[0]!.start,
 periods({zone:'Europe/Copenhagen',exclude:'2026-03-29'},now,now,now).excluded[0]!.start)
})
test('landing states the comparison in one computed sentence and one table',()=>{
 const rows=[row(1,{end:now-40*day,output:200,reasoning:100}),row(2,{end:now-day,output:150,reasoning:50})]
 const blocks=render(population(rows,{zone:'UTC',view:'home',period:'30',compare:'equal'},now),inventory).blocks
 const table=blocks.find(b=>b.kind==='table')!
 assert.deepEqual(table.head,['Per model request','Earlier','Recent','Change'])
 assert.deepEqual(table.rows![0],['Output tokens','200','150','-25%'])
 assert.match(blocks.find(b=>b.kind==='text')!.label,
   /^Compared with the previous 30 days, Claude reported 50% fewer reasoning tokens and generated 25% fewer output tokens per model request\./)
})
test('any choice of dates leaves two periods that can be compared, or none',()=>{
 const rows=[row(1,{end:now-40*day}),row(2,{end:now-day})],pick=(q:Picked)=>settle(rows,{zone:'UTC',view:'home',...q},now)
 const header=(q:Picked)=>render(population(rows,pick(q),now),inventory).blocks,select=(q:Picked,key:string)=>header(q).find(b=>b.key===key)
 const all=pick({period:'all'})
 assert.deepEqual([all.compare,all.alone],['off','1'])
 assert.equal(select({period:'all'},'compare'),undefined)
 const back=pick({...all,period:'7'})
 assert.deepEqual([back.compare,back.alone],['equal',undefined])
 assert.equal(pick({...pick({compare:'off'}),period:'7'}).compare,'off')
 const own={compare:'custom',from:'2026-11-01',through:'2026-11-07'}
 assert.equal(pick({...own,period:'7'}).compare,'custom')
 assert.equal(pick({...own,period:'30',through:'2026-11-07'}).compare,'equal')
 assert.equal(pick({view:'day',date:'2026-12-01',period:'7'}).view,'day')
 assert.equal(pick({view:'day',date:'2026-11-01',period:'7'}).view,'trend')
 assert.match(header({period:'1'}).find(b=>b.key==='dates')!.label,/^Recent: Dec 6 \(so far\) · Earlier: Dec 5/)
 assert.equal(select({period:'1'},'compare')!.options![0]!.label,'Yesterday')
 // History is 41 days long, so 90 days would show nothing that All history does not.
 assert.ok(!select({period:'7'},'period')!.options!.some(o=>o.value==='90'))
 assert.deepEqual([brief('2026-12-03','2026-12-16','2026-12-17'),brief('2025-12-20','2026-01-05','2026-12-17'),brief('2025-12-03','2025-12-03','2026-12-17')],
   ['Dec 3 – 16','Dec 20, 2025 – Jan 5, 2026','Dec 3, 2025'])
})
test('dates are picked in a calendar in the pane, and the helper is asked once, on Apply',async()=>{
 const {explorePane}=loadHook<{explorePane:(...args:unknown[])=>unknown}>('hooks/explore-pane.tsx'),{fresh}=loadHook<{fresh:()=>Record<string,unknown>}>('hooks/explore-runtime.ts')
 type Node={type:string,key?:string,props:{label?:string,value?:string,children?:unknown,onPress:()=>unknown,onSelect:(v:string)=>unknown}}
 const rows=[row(1,{end:now-40*day}),row(2,{end:now-2*day})],asked:Picked[]=[]
 const reply=(q:Picked)=>{const p=population(rows,settle(rows,{zone:'UTC',view:'home',...q},now),now);return {selection:p.q,blocks:render(p,inventory).blocks,revision:'x-1',at:now}}
 const $={plugin:{root:'.'},store:{set:async()=>{}},ui:{invalidate(){},scroll:async()=>({})},clock:{sleep:async()=>{}},
   process:{run:async(_:unknown,{stdin}:{stdin:string})=>{asked.push(JSON.parse(stdin));return {exitCode:0,stderr:'',stdout:JSON.stringify(reply(asked.at(-1)!))}}}}
 const explore={...fresh(),page:reply({period:'7'})},s={explore,revision:0,shown:true,pickers:{},history:{query:{}}}
 const nodes=()=>{
   const out:Node[]=[],walk=(n:unknown):void=>{if(Array.isArray(n)){n.forEach(walk);return}if(n&&typeof n==='object'){out.push(n as Node);walk((n as Node).props?.children)}}
   walk(explorePane($,Object.fromEntries(['Box','Text','Input','Button','Select','Svg'].map(k=>[k,k])),s,70,''));return out
 }
 const button=(key:string)=>nodes().find(n=>n.type==='Button'&&n.key===key),select=(key:string)=>nodes().find(n=>n.type==='Select'&&n.key===key)!
 await select('period').props.onSelect('choose')
 assert.ok(!button('day-2026-12-07')&&button('day-2026-12-06'))
 button('day-2026-12-04')!.props.onPress();button('day-2026-12-02')!.props.onPress()
 assert.equal(asked.length,0)
 button('calendar-apply')!.props.onPress()
 await new Promise(r=>setTimeout(r,10))
 assert.deepEqual(asked.map(q=>[q.period,q.start,q.end]),[['custom','2026-12-02','2026-12-04']])
 assert.equal(button('calendar-apply'),undefined)
 assert.equal(select('period').props.value,'custom')
 // An earlier period must end before the recent one starts.
 await select('compare').props.onSelect('choose')
 assert.ok(!button('day-2026-12-02')&&button('day-2026-12-01'))
})
test('recorded levels preserve conflicts, numeric settings, inferred groups and explicit empty focus',()=>{
 assert.equal(classify({state:'conflict',effort:2,observed:3}).level,'Conflicting')
 assert.equal(classify({state:'inferred',effort:null,observed:3}).level,'Inferred 3')
 assert.deepEqual(classify({state:'request_boundary',effort:2,observed:3}),{level:'2',evidence:'verified'})
 const p=population([row(1)],{level:'max'},now)
 assert.equal(p.selected[1].length,0);assert.equal(p.both[1].length,1)
})
test('every level is compared in one table, and the page says what its averages rest on',()=>{
 const before={end:now-8*day},rows=[row(1,{...before,reasoning:100}),row(2,{...before,reasoning:300}),row(3,{...before,level:'medium',reasoning:10}),
   ...Array.from({length:40},(_,i)=>row(10+i,{end:now-2*day,reasoning:50})),row(50,{end:now-day,reasoning:2090}),row(51,{end:now-2*day})]
 const draw=(list:Fact[],q={})=>render(population(list,{zone:'UTC',view:'levels',period:'7',...q},now),inventory).blocks
 const blocks=draw(rows),table=blocks.find(b=>b.kind==='table')!,said=(b=blocks)=>b.map(x=>x.label).join('\n')
 assert.match(said(),/Claude reported 100 reasoning tokens per request at High on average, down 50% from 200\. The median request had 50, down 75% from 200\./)
 assert.deepEqual(table.rows,[['All levels','137','100','-27.0%','50','42'],['Medium','10','–','–','–','0'],['High','200','100','-50.1%','50','42']])
 assert.deepEqual(table.after,['','','shown below']);assert.deepEqual(table.open!.map(o=>o.level),['*','medium','high'])
 assert.match(said(),/1 recent request has no reasoning count and is left out/);assert.match(said(),/The tallest bar, Dec 5, is the average of only 1 request\./)
 const plot=draw(rows,{chartStat:'median'}).find(b=>b.kind==='plot')!
 assert.deepEqual([plot.statistic,plot.average],['median',[200,50]])
 assert.match(said(draw(rows,{level:'medium'})),/Nothing was measured at Medium in the recent period\. Before that, Claude reported 10 reasoning tokens per request on average\./)
 // With one level there is nothing to choose.
 assert.ok(!draw(rows.filter(r=>r.level==='high')).find(b=>b.kind==='table')!.open)
})
test('the four parts of a request add up, per request and in total, and cache misses are found',()=>{
 const made=(id:number,[input,write,read,output]:number[],extra:Partial<Fact>={})=>row(id,{input,write,read,output,processed:input!+write!+read!+output!,...extra})
 const before={end:now-8*day},after={end:now-day}
 const rows=[made(1,[10,20,100,70],before),made(2,[20,40,200,140],before),row(3,{...before,write:50,read:300,output:200}),made(4,[8,16,80,56],after),made(5,[12,24,120,84],after)]
 const draw=(list:Fact[],q={})=>render(population(list,{zone:'UTC',view:'tokens',period:'7',...q},now),inventory).blocks
 const said=(b:ReturnType<typeof draw>)=>b.map(x=>x.label).join('\n'),table=(b:ReturnType<typeof draw>,name:string)=>b.find(x=>x.kind==='table'&&x.label===name)!
 const each=draw(rows),total=draw(rows,{tokenBasis:'total',tokenPart:'read'})
 assert.match(said(each),/Claude processed 200 tokens per request at High on average, down 33% from 300\. 77% of the context came from the cache\. Per request, cache reads fell by 50 tokens, output fell by 35, cache creation fell by 10 and uncached input fell by 5\./)
 assert.deepEqual(table(each,'Tokens').rows,[['All tokens','300','200','-33.3%','100%'],['Cache reads','150','100','-33.3%','50.0%'],['Cache creation','30','20','-33.3%','10.0%'],
   ['Output','105','70','-33.3%','35.0%'],['Uncached input','15','10','-33.3%','5.0%']])
 assert.match(said(each),/1 request lacks one of the counts and is left out/)
 assert.match(said(total),/Claude processed 400 tokens in 2 requests at High, down 33% from 600\. There were about as many requests, and each processed 33% fewer tokens\./)
 assert.deepEqual(table(total,'Tokens').rows![1],['Cache reads','300','200','-33.3%','50.0%']);assert.deepEqual(table(total,'Tokens').after,['','shown below','','',''])
 assert.deepEqual(table(total,'Recent conversations').rows!.map(r=>r.slice(1)),[['2','200','100.0%']])
 // A conversation's first request has nothing to read from the cache yet, so it is no miss.
 const cold=draw([...rows,made(6,[0,30000,0,0],after),made(7,[0,30000,0,0],{...after,session:'new'})]),list=table(cold,'Requests')
 assert.deepEqual(list.views!.find(v=>v.value==='missed')!.rows.map(i=>list.open![i]!.id),['6'])
 assert.ok(!table(each,'Requests').views!.some(v=>v.value==='missed'))
})
test('weekly values pool individual requests, zero is measured, percentiles interpolate',()=>{
 const rows=[row(1,{end:now-day,reasoning:0}),row(2,{end:now-day,reasoning:100}),row(3,{reasoning:200}),row(4)]
 const p=population(rows,{zone:'UTC',view:'trend',unit:'week',stat:'median'},now)
 const point=render(p,inventory).blocks.find(b=>b.kind==='plot')!.points!.at(-1)!
 assert.equal(point.value,100);assert.equal(point.n,3)
 assert.deepEqual(measure(rows,'reasoning').ids,[1,2,3])
 assert.equal(distribution([100,200]).median,150);assert.equal(distribution([100,200]).p90,190)
 assert.equal(change(0,1).percent,null)
 assert.equal(buckets(calendar('UTC').range('2026-12-05','2026-12-08'),true)[0]!.end,'2026-12-06')
})
test('components use a common population and paired output uses exact matching rows',()=>{
 const a=[row(1,{input:10,write:20,read:100,output:70,reasoning:20}),row(2,{input:20,write:40,read:200,output:140}),row(3,{input:null,write:50,read:300,output:200,reasoning:100})]
 const c=[row(4,{input:8,write:16,read:80,output:56,reasoning:16}),row(5,{input:12,write:24,read:120,output:84})]
 assert.deepEqual(['input','write','read','output'].map(k=>measure(c.filter(components),k).mean!-measure(a.filter(components),k).mean!),[-5,-10,-50,-35])
 assert.equal(measure(a,'output').mean,410/3)
 assert.deepEqual(a.filter(paired).map(r=>r.id),[1,3]);assert.equal(measure(a,'other').mean,75);assert.equal(measure(c,'other').mean,40)
})
test('every day opens from one table, an unusual one is marked, and its page shows what it was made of',()=>{
 const rows=[...Array.from({length:9},(_,i)=>row(i+1,{end:now-(i+2)*day,output:100,version:'2.1.1'})),
   row(20,{end:now-day,output:900,session:'long',version:'2.1.1'}),row(21,{end:now-day-1000,output:100,version:'2.1.1'}),row(22,{output:100})]
 const draw=(q={})=>render(population(rows,{zone:'UTC',view:'trend',metric:'output',period:'7',...q},now),inventory).blocks
 const said=(b:ReturnType<typeof draw>)=>b.map(x=>x.label).join('\n'),table=(b:ReturnType<typeof draw>,name:string)=>b.find(x=>x.kind==='table'&&x.label===name)!
 const all=draw(),days=table(all,'Days')
 assert.match(said(all),/Output tokens per request at High averaged 200 in the recent period, up 100% from 100\. The highest day was Dec 5, at 500 from only 2 requests\. Output was unusual on Dec 5\./)
 assert.deepEqual(days.rows!.slice(0,3),[['Sun, Dec 6','100','100','1','100'],['Sat, Dec 5','500','500','2','1,000'],['Fri, Dec 4','100','100','1','100']])
 assert.deepEqual(days.after!.slice(0,3),['today so far','unusual','']);assert.deepEqual(days.open![1],{view:'day',date:'2026-12-05',until:'',metric:'output',id:'',page:'0',detail:''})
 const weeks=table(draw({unit:'week'}),'Weeks')
 assert.deepEqual(weeks.rows![0],['Nov 30 – Dec 6','200','100','8','1,600']);assert.deepEqual(weeks.open![0]!.until,'2026-12-06')
 const one=draw(days.open![1])
 assert.match(said(one),/averaged 500 on this day, 400% more than the 100 of the other recent days\. That is unusual: of the 9 measured days before it, the middle one averaged 100\. The day had 2 requests in 2 conversations and 1 project, on Claude Code 2\.1\.1\./)
 assert.deepEqual(table(one,'Averages').rows!.find(r=>r[0]==='Output'),['Output','100','500','+400.0%'])
 assert.deepEqual(table(one,'Conversations').rows!.map(r=>r.slice(1)),[['1','900','90.0%'],['1','100','10.0%']]);assert.deepEqual(table(one,'Conversations').open!.map(o=>o.date),['2026-12-05','2026-12-05'])
 const list=table(one,'Requests');assert.deepEqual(list.views![0]!.rows.map(i=>list.open![i]!.id),['20','21'])
 const week=draw({...weeks.open![0],unit:'week'});assert.equal(table(week,'Days').rows!.length,7)
 assert.match(said(draw({view:'reference',date:'2026-12-05',referenceMetric:'output'})),/After these days, 75 to 125 counts as usual, so Dec 5 stands out\./)
 assert.match(said(draw({view:'day',date:'2026-11-24'})),/No requests were recorded at High on this day\./)
})
test('turn membership follows completion, includes prior steps and rejects partial exclusions',()=>{
 const rows=[0,1,2,3,4].map(i=>row(i,{turn:i<3?'a':'b',step:i%3,finish:now,day:i?'today':'prior',end:i?now:now-day}))
 const ids=new Set(rows.map(r=>r.id)),read=(d:string[])=>turns(rows,ids,now,now+1,new Set(d))
 assert.equal(read([]).counts.median,2.5);assert.equal(read([]).counts.p90,2.9)
 assert.deepEqual(read(['prior']).eligible.map(t=>t.count),[2])
})
test('strict unusual-day threshold, zero reference, provisional today and exclusion',()=>{
 for(const [baseline,n,candidate,expected] of [[100,7,125,false],[100,7,75,false],[100,7,126,true],[100,7,74,true],[100,6,126,null],[0,7,0,false],[0,7,1,true]] as const){
   const rows=Array.from({length:n+1},(_,i)=>row(i,{end:now-(n-i)*day,output:i===n?candidate:baseline}))
   const p=population(rows,{zone:'UTC',period:'7'},now)
   const f=unusual(p).find(x=>x.date===p.dates.today)!
   assert.equal(f.flagged,expected);assert.equal(f.provisional,true);assert.equal(f.reference.length,n)
   assert.equal(population([...rows,row(99)],{zone:'UTC',exclude:p.dates.today},now).rows.length,n)
 }
})
test('shared path weights reverse the pooled direction and versions stay contextual',()=>{
 const many=(n:number,project:string,output:number)=>Array.from({length:n},(_,i)=>row(i,{project,output}))
 const a=[...many(80,'A',100),...many(20,'B',300),row(101,{project:null})],c=[...many(20,'A',90),...many(80,'B',270)]
 const m=mix([a,c],'output');assert.deepEqual(m.adjusted,[260,234]);assert.equal(m.lower,2)
 assert.deepEqual(m.rows.map(rs=>measure(rs,'output').mean),[140,234])
 assert.equal(events(population([row(1,{version:'1'}),row(2,{version:'2',project:'other'}),row(3,{version:'1'})],{},now)).length,2)
})
test('page changes reuse history at least as new as the page shown; refresh and saved updates read current history',t=>{
 const dir=mkdtempSync(join(tmpdir(),'reuse-')),file=join(dir,'fixture.jsonl'),db=openLedger(join(dir,'ledger.sqlite'))
 t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})})
 const add=(id:number)=>{
   appendFileSync(file,JSON.stringify({type:'assistant',sessionId:'s',timestamp:new Date(now).toISOString(),
     message:{id:'m'+id,model:'m',stop_reason:'end_turn',content:[],usage:{output_tokens:10}}})+'\n')
   importHistory(db,[file])
 }
 const q={zone:'UTC',period:'all',view:'home'}
 const count=(p:{blocks:{label:string}[]})=>Number(/^(\d+) requests in local history/.exec(p.blocks.map(b=>b.label).find(l=>/in local history/.test(l))!)![1])
 add(1);const first=explore(db,q);assert.equal(count(first),1);assert.ok(!first.stale)
 add(2)
 const moved=explore(db,{...q,view:'coverage',reuse:'1',expected:first.revision})
 assert.deepEqual([count(moved),moved.revision,moved.at,moved.stale],[1,first.revision,first.at,true])
 // Without a page on screen there is nothing to stay consistent with.
 const refreshed=explore(db,{...q,expected:first.revision});assert.equal(count(refreshed),2)
 add(3)
 // Another pane's newer read may be reused, but never one older than the page shown.
 assert.equal(explore(db,{...q,reuse:'1',expected:first.revision}).revision,refreshed.revision)
 const saved=explore(db,{...q,view:'summary',operation:'save',reuse:'1',expected:refreshed.revision})
 assert.equal(saved.revision,refreshed.revision)
 const updated=explore(db,{...saved.selection,operation:'update',reuse:'1',expected:saved.revision})
 assert.notEqual(updated.revision,saved.revision)
 add(4)
 const [id,n]=updated.revision.split('-')
 assert.equal(count(explore(db,{...q,reuse:'1',expected:id+'-'+(Number(n)+1)})),4)
 assert.equal(count(explore(db,{...q,reuse:'1',expected:''})),4)
})
test('a request says what it cost and how its calls ended, and each further choice opens its own selection',t=>{
 const tools=[{id:'a',name:'Read',outcome:'succeeded'},{id:'b',name:'mcp__mail__send',outcome:'reported_error'}]
 const tokens={input:2,write:1000,read:99000,output:300,reasoning:40,processed:100302}
 const page=render(population([row(1,{...tokens,tools}),row(2,tokens)],{zone:'UTC',view:'request',id:'1'},now),inventory).blocks
 assert.equal(page.find(b=>b.kind==='text')!.label,'Claude read 100,002 tokens of context and wrote 300, of which 40 were reasoning. It asked for 2 tool calls: 1 failed and 1 succeeded.')
 const calls=page.find(b=>b.key==='asked')!
 assert.deepEqual([calls.rows,calls.open!.map(o=>o.tool)],[[['Read','Succeeded','–'],['send','Failed','–']],['Read','mcp__mail__send']])
 const dir=mkdtempSync(join(tmpdir(),'request-')),file=join(dir,'fixture.jsonl'),db=openLedger(join(dir,'ledger.sqlite'))
 t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})})
 writeFileSync(file,JSON.stringify({type:'assistant',sessionId:'s',timestamp:new Date(now).toISOString(),
   message:{id:'m1',model:'m',stop_reason:'end_turn',content:[],usage:{output_tokens:10}}})+'\n')
 importHistory(db,[file])
 const shown=explore(db,{zone:'UTC',period:'all',view:'request',id:String(facts(db)[0]!.id)}),further=shown.blocks.find(b=>b.key==='look')!
 const opened=explore(db,{...shown.selection,look:further.options!.find(o=>o.label==='The whole conversation')!.value})
 assert.deepEqual([opened.selection.view,opened.selection.session,opened.selection.look],['conversation','s',undefined])
})
test('a failed call is explained from its transcript, and that text is never stored',t=>{
 const dir=mkdtempSync(join(tmpdir(),'reason-')),file=join(dir,'fixture.jsonl'),path=join(dir,'ledger.sqlite'),db=openLedger(path)
 t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})})
 const stamp={sessionId:'s',timestamp:new Date(now).toISOString()},told='Exit code 1\n\u001b[31mquoted-from-transcript\u001b[0m\n'+'frame\n'.repeat(40)+'the last line says why'
 writeFileSync(file,[{...stamp,type:'assistant',message:{id:'m1',model:'m',stop_reason:'tool_use',content:['a','b','c'].map(id=>({type:'tool_use',id,name:id==='c'?'Read':'Bash'})),usage:{output_tokens:10}}},
   {...stamp,type:'progress',note:{tool_use_id:'a'}},
   {...stamp,type:'user',message:{content:[...['a','b'].map(id=>({type:'tool_result',tool_use_id:id,is_error:true,content:told})),
     {type:'tool_result',tool_use_id:'c',content:'fine'}]}}].map(x=>JSON.stringify(x)+'\n').join(''))
 importHistory(db,[file])
 const open=()=>explore(db,{zone:'UTC',period:'all',view:'request',id:String(facts(db)[0]!.id)}).blocks
 const labels=open().map(b=>b.label),quoted=open().filter(b=>b.mono).map(b=>b.label)
 assert.ok(labels.includes('Why 2 calls failed')&&labels.includes('Bash, 2 calls'))
 assert.equal(quoted.length,1);assert.match(quoted[0]!,/^Exit code 1\nquoted-from-transcript\n…\n(frame\n)+the last line says why$/)
 assert.equal(db.prepare('SELECT count(*) n FROM explore_pages').get()!.n,1)
 const saved=explore(db,{zone:'UTC',period:'all',view:'request',id:String(facts(db)[0]!.id),operation:'save'})
 assert.ok(saved.blocks.some(b=>b.mono))
 const kept=gunzipSync(db.prepare('SELECT payload FROM investigations').get()!.payload as Uint8Array).toString()
 assert.ok(kept.includes('"failures"')&&!kept.includes('quoted-from-transcript'))
 db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
 for(const name of readdirSync(dir).filter(f=>f!=='fixture.jsonl'))assert.ok(!readFileSync(join(dir,name)).includes('quoted-from-transcript'),name)
 unlinkSync(file)
 assert.ok(open().some(b=>/that file is gone/.test(b.label)))
})
test('each call carries the tokens it took to write and the tokens it returned, and the ledger keeps only lengths',t=>{
 const dir=mkdtempSync(join(tmpdir(),'sizes-')),file=join(dir,'fixture.jsonl'),path=join(dir,'ledger.sqlite'),db=openLedger(path)
 t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})})
 const text=(n:number)=>'kept-out '.repeat(n).slice(0,n)
 const ask=(id:number,context:number,output:number,content:unknown[],reasoning?:number)=>({type:'assistant',sessionId:'s',uuid:'u'+id,isSidechain:false,
   timestamp:new Date(now+id*1000).toISOString(),message:{id:'m'+id,model:'m',stop_reason:'tool_use',content,
   usage:{input_tokens:context,cache_read_input_tokens:0,cache_creation_input_tokens:0,output_tokens:output,...(reasoning==null?{}:{output_tokens_details:{thinking_tokens:reasoning}})}}})
 const call=(id:string,name:string,input={})=>({type:'tool_use',id,name,input})
 const back=(id:string,content:unknown)=>({type:'user',sessionId:'s',isSidechain:false,message:{content:[{type:'tool_result',tool_use_id:id,content}]}})
 writeFileSync(file,[
   // 240 tokens without reasoning, over two calls of 40 characters and 40 characters beside them. Each call has 60 more around it.
   ask(1,1000,340,[{type:'text',text:text(40)},call('a','Bash',{command:text(33)}),call('b','Read',{file_path:text(31)})],100),
   back('a',text(240)),back('b',[{type:'text',text:text(40)}]),
   ask(2,1740,10,[call('c','Skill')]),
   back('c','Launching'),{type:'user',sessionId:'s',isSidechain:false,isMeta:true,sourceToolUseID:'c',message:{content:[{type:'text',text:text(1000)}]}},
   // Nine thousand tokens after a short result came from somewhere else.
   ask(3,2250,10,[call('d','Read')]),back('d',text(5)),ask(4,11260,10,[call('e','Read')]),back('e',text(5)),
   // A shorter context was compacted.
   ask(5,3000,10,[])].map(x=>JSON.stringify(x)+'\n').join(''))
 importHistory(db,[file])
 const sizes=()=>Object.fromEntries(facts(db).flatMap(r=>r.tools.map(x=>[x.id,[x.written,x.returned]])))
 const expected={a:[100,300],b:[100,100],c:[undefined,500],d:[undefined,undefined],e:[undefined,undefined]}
 assert.deepEqual(sizes(),expected)
 assert.equal(db.prepare("SELECT size FROM transcript_tool_results WHERE tool_use_id='c'").get()!.size,1000)
 db.exec('UPDATE ingestion_cursors SET parser_version=3');importHistory(db,[file]);assert.deepEqual(sizes(),expected)
 const rows=facts(db)
 assert.equal(measure(rows,'returned').mean,300);assert.equal(measure(rows,'returned','Read').mean,100);assert.equal(measure(rows,'written').n,2)
 const open=(q:object)=>explore(db,{zone:'UTC',period:'all',...q}).blocks,table=open({view:'tools',toolMetric:'returned'}).find(b=>b.kind==='table')!
 assert.deepEqual(table.rows!.find(r=>r[0]==='Bash')!.filter(v=>v!=='–'),['Bash','300','33.3%'])
 assert.ok(open({view:'request',id:String(rows[0]!.id)}).some(b=>b.label.includes('the results added 400 tokens to the context')))
 db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
 for(const name of readdirSync(dir).filter(f=>f!=='fixture.jsonl'))assert.ok(!readFileSync(join(dir,name)).includes('kept-out'),name)
 // History saved before sizes were recorded shows the page it had.
 const old=rows.map(r=>({...r,tools:r.tools.map(({written,returned,...x})=>x)})),shown=render(population(old,{zone:'UTC',period:'all',view:'tools',toolMetric:'returned'},now+day),inventory)
 assert.deepEqual(Object.keys(shown.audit),['All tools','tools'])
 assert.ok(!shown.blocks.some(b=>/Tokens returned/.test(b.label)))
})
test('actual importer preserves partial evidence, outcomes, old identities, saved membership and offline replay',t=>{
 const dir=mkdtempSync(join(tmpdir(),'explore-')),file=join(dir,'fixture.jsonl'),db=openLedger(join(dir,'ledger.sqlite'))
 t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})})
 const tool=(id:string,name:string)=>({type:'tool_use',id,name})
 const response=(id:number,content?:unknown)=>JSON.stringify({type:'assistant',sessionId:'s',timestamp:new Date(now).toISOString(),effort:'high',
   message:{id:'m'+id,model:'m',stop_reason:'end_turn',content,usage:{output_tokens:10}}})
 const result=JSON.stringify({type:'user',sessionId:'s',message:{content:['a','b','c'].map(id=>({type:'tool_result',tool_use_id:id,is_error:id!=='a'}))}})
 writeFileSync(file,[response(1,[tool('a','Read'),tool('b','Bash')]),response(2,[tool('c','Read')]),response(3,[]),response(4),response(5,[tool('','Read')]),result,''].join('\n'))
 importHistory(db,[file])
 const before=facts(db);assert.deepEqual(before.map(r=>r.complete),[true,true,true,false,false])
 db.exec('DELETE FROM proposal_coverage; UPDATE ingestion_cursors SET parser_version=2')
 assert.equal(measure(facts(db),'calls').n,0)
 importHistory(db,[file]);const rows=facts(db)
 assert.deepEqual(rows.map(r=>r.id),before.map(r=>r.id))
 assert.equal(measure(rows,'frequency').value,100)
 assert.equal(measure(rows,'frequency','Read').total,2);assert.equal(measure(rows,'frequency','Bash').total,1)
 assert.equal(measure(rows,'failure').n,3);assert.equal(measure(rows,'failure').total,2)
 assert.equal(outcome('denied','reported_error'),'denied');assert.equal(outcome('execution_error','reported_error'),'execution_error')
 assert.equal(outcome('succeeded','reported_error'),'conflict');assert.equal(outcome(),'unresolved')
 const saved=explore(db,{operation:'save',zone:'UTC',period:'all',view:'summary'})
 appendFileSync(file,response(6,[])+'\n');importHistory(db,[file]);unlinkSync(file)
 assert.equal(facts(db).length,6)
 const reopened=explore(db,{open:saved.selection.snapshot!});assert.equal(reopened.revision,saved.revision)
 const bytes=db.prepare('SELECT payload FROM investigations').get()!.payload as Uint8Array
 const archive=JSON.parse(gunzipSync(bytes).toString())
 assert.deepEqual(replay(archive).counts,[0,5])
 archive.data.all[0].output=999;assert.throws(()=>replay(archive),/fingerprint/)
})
