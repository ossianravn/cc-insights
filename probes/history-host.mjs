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
  const deadline = setTimeout(() => child.kill(), 45000);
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
    for (const [view,headings] of [['history',['View requests','Sources','Daily mean']]]) {
      const slash = new Promise(resolve => { finishSlash = resolve; });
      send({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: '/cc-insights ' + view }] }, parent_tool_use_id: null });
      const result = await Promise.race([slash, interrupted]);
      if (result.is_error) throw Error(view + ' command failed: ' + result.subtype);
      for (const [columns,press,expected] of [[45,'Filters','Daily mean'],[45,'Next','Find project'],
          [80,'Previous','Page 2 of'],[80,'Close Filters','Page 1 of'],[45,null,'Daily mean']]) {
        const rendered = await ask('ui_render', {
          surface, client_id: 'insights-probe', component: 'Pane', instance_id: 'insights-usage',
          plugin: 'cc-insights', viewport: { columns, rows: 35, isFullscreen: true },
          props: { title: 'Insights', isFocused: true, bodyColumns: columns, placement: 'dock' },
        });
        const tree = JSON.stringify(rendered.response?.tree ?? null);
        yield JSON.stringify({page:tree.match(/Page \d+ of \d+/)?.[0]});
        const missing = headings.filter(heading => !tree.includes(heading));
        if(!tree.includes(expected)) missing.push(expected);
        if(!press&&tree.includes('Find project')) missing.push('closed filters');
        if (surface === 'desktop' && !tree.includes('<svg')) missing.push('SVG trend chart');
        yield JSON.stringify({ opus:tree.includes("claude-opus-5-5"), view, columns, render: rendered.subtype, missing, productTree: rendered.response?.tree?.type });
        if (missing.length) {
          if (tree.length < 450) yield JSON.stringify(rendered).slice(0,450);
          else yield JSON.stringify(tree.match(/.{0,50}(?:thinking|chart|Recorded|sample|Unavailable).{0,55}/gi)?.slice(0, 15));
          process.exitCode = 1;
        }
        if(press) {
          const handle=Number(tree.match(new RegExp('"label":"'+press+'"[^}]*},"press":\\{[^}]*"handle":(\\d+)'))?.[1]);
          if(!handle) throw Error('Missing button '+press);
          const clicked=await ask('ui_press',{surface,client_id:'insights-probe',plugin:'cc-insights',handle});
          if(!clicked.response?.handled) throw Error('Press failed '+press);
          yield 'Pressed '+press+' '+clicked.response.element;
          await new Promise(resolve=>setTimeout(resolve,200));
        }
      }
    }
  } finally {
    clearTimeout(deadline);
    child.stdin.end();
    child.kill();
  }
}
