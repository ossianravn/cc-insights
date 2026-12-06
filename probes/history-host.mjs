import {mkdirSync,writeFileSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
const [exe,debug,checkout]=process.argv.slice(2);
const surface='desktop';
const child=spawn(exe,['--print','--input-format','stream-json','--output-format','stream-json','--verbose',
 '--no-session-persistence','--strict-mcp-config',...(checkout?['--setting-sources','project','--plugin-dir',checkout]:[]),
 ...(debug?['--debug-file',debug]:[])],{env:{...process.env,CLAUDE_CODE_ENTRYPOINT:'claude-desktop'}});
const inFlight = new Map();
let sequence = 0;
const lines = createInterface({ input: child.stdout });
const send = value => child.stdin.write(JSON.stringify(value) + '\n');
const response = (tag, fields = {}) => new Promise(resolve => {
  const id = 'insights-probe-' + ++sequence;
  inFlight.set(id, resolve);
  send({ type: 'control_request', request_id: id, request: { subtype: tag, ...fields } });
});
let finishSlash = () => undefined;
for await (const line of setup()) process.stdout.write(line + '\n');

async function* setup() {
  lines.on('line', line => {
    let packet;
    try { packet = JSON.parse(line); } catch { return; }
    if (packet.type === 'control_response') {
      const { request_id: id } = packet.response;
      const complete = inFlight.get(id);
      if (complete) { inFlight.delete(id); complete(packet.response); }
    } else if (packet.type === 'result') {
      finishSlash({ subtype: packet.subtype, is_error: packet.is_error });
    }
  });
  const deadline = setTimeout(() => child.kill(), 360000);
  child.stderr.resume();
  const interrupted = new Promise((_, reject) => child.once('exit', () => reject(new Error('Engine exited before replying.'))));
  const ask = (...args) => Promise.race([response(...args), interrupted]);
  try {

    const initialized = await ask('initialize', { hooks: {} });
    yield JSON.stringify({ initialize: initialized.subtype, error: initialized.error, available: initialized.response?.commands
      ?.filter?.(command => /insights/.test(typeof command === 'string' ? command : command.name ?? '')) });
    const attached = await ask('ui_attach', {
      surface, client_id: 'insights-probe', draws: ['Box', 'Button', 'Text', 'Svg', 'Select', 'Input'],
      viewport: { columns: 45, rows: 35, isFullscreen: true },
    });
    yield JSON.stringify({ attachment: attached.subtype, payload: attached.response, error: attached.error });
    for (const [view,headings] of [['history',['Explore','Settings']]]) {
      const slash = new Promise(resolve => { finishSlash = resolve; });
      send({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: '/cc-insights ' + view }] }, parent_tool_use_id: null });
      const result = await Promise.race([slash, interrupted]);
      if (result.is_error) throw Error(view + ' command failed: ' + result.subtype);
      const journey=[
        ['Filters','What changed?'],['Next','Find project'],['Back','Page 2 of'],
        ['Compare thinking levels','What changed?'],['Inspect Xhigh','View evidence'],
        ['Investigate this day','Median is the middle'],['~cumulative','Largest contributors'],
        ['Open historical conversation','Original identifiers'],['Back','Full conversation'],['Back','Original identifiers'],
        ['Compare without this day','Largest contributors'],['Back','Excluded days'],['Explore','Largest contributors'],
        ['Token consumption','What changed?'],['~measured  >','Contributions to the change'],['Back','Contributing'],['Explore','Recorded totals'],
        ['Tools and working behaviour','What changed?'],['Inspect Read','Show all tools'],['Tool outcomes','Daily frequency'],
        ['Explore','Recorded failures'],['Changes and updates','What changed?'],['~Inspect observation (','Latest recorded assignment'],
        ['Explore','Observation evidence'],
        ['Differences across projects','What changed?'],['Explore','Same recent project mix'],['This conversation','Explore'],
        ['Settings','No active turn'],['Explore','Scan now or retry'],['Summary and save','Explore'],
        ['Save investigation','What affects the comparison?'],['Export saved JSON and text','Saved evidence'],
        ['Saved investigations','Local JSON and text'],['~Investigation /','Saved investigations'],[null,'Saved evidence']
      ];
      const dir='.probe/native-'+(process.env.PROBE_WIDTH||45);
      mkdirSync(dir,{recursive:true});
      for (const [index,[press,expected]] of journey.entries()) {
        const columns=Number(process.env.PROBE_WIDTH||45);
        const rendered = await ask('ui_render', {
          surface, client_id: 'insights-probe', component: 'Pane', instance_id: 'insights-usage',
          plugin: 'cc-insights', viewport: { columns, rows: 35, isFullscreen: true },
          props: { title: 'Insights', isFocused: true, bodyColumns: columns, placement: 'dock' },
        });
        const tree = JSON.stringify(rendered.response?.tree ?? null);
        writeFileSync(dir+'/'+index+'.json',tree);
        const missing = headings.filter(heading => !tree.includes(heading));
        if(!tree.includes(expected)) missing.push(expected);

        if (index===5 && surface === 'desktop' && !tree.includes('<svg')) missing.push('SVG trend chart');
        yield JSON.stringify({ opus:tree.includes("claude-opus-5-5"), view, columns, render: rendered.subtype, missing, productTree: rendered.response?.tree?.type });
        if (missing.length) {
          if (tree.length < 450) yield JSON.stringify(rendered).slice(0,450);
          else yield JSON.stringify(tree.match(/.{0,50}(?:thinking|chart|Recorded|sample|Unavailable).{0,55}/gi)?.slice(0, 15));
          process.exitCode = 1;
        }
        if(press) {
          const nodes=[];
          function visit(x){if(x&&typeof x==='object'){if(x.press?.handle)nodes.push(x);for(const v of Object.values(x))visit(v)}}
          visit(rendered.response?.tree);
          const handle=nodes.find(x=>press.startsWith('~')?JSON.stringify(x).includes(press.slice(1)):JSON.stringify(x).includes('"label":"'+press+'"'))?.press.handle;
          if(!handle) throw Error('Missing button '+press);
          const clicked=await ask('ui_press',{surface,client_id:'insights-probe',plugin:'cc-insights',handle});
          if(!clicked.response?.handled) throw Error('Press failed '+press);
          yield 'Pressed '+press+' '+clicked.response.element;
          await new Promise(resolve=>setTimeout(resolve,400));
        }
      }
    }
  } finally {
    clearTimeout(deadline);
    child.stdin.end();
    child.kill();
  }
}
