import type {
  EngineInterface,
  Register,
  TurnStepChunk,
  TurnStepResult,
} from 'claude-code';
import type { ToolObservation } from '../core/observations';
import type { TranscriptTarget } from '../core/delivery';
import { evidenceCount, evidenceText, type ConfigurationSample } from '../core/evidence';
import { captureError, collectorHost, newCollector } from './capture';
import { collectConfiguration } from './configuration';
import { explorePane } from './explore-pane';
import { fresh,restore,update,openExplore } from './explore-runtime';
import { newPaneState, type PaneState } from './pane-state';
import {restoreHistory,scheduleHistory} from './history-runtime';
import { openInsights, readPanePreferences, refreshVisible } from './view-runtime';

const command = 'insights-probe';
const pane = 'insights-data-status';

async function* observeProposals(
  stream: AsyncIterator<TurnStepChunk, TurnStepResult>,
  toolIds: string[],
  names: string[],
): AsyncGenerator<TurnStepChunk, TurnStepResult> {
  let completed = false;
  try {
    let packet = await stream.next();
    while (!packet.done) {
      if (packet.value.kind === 'tool') {
        toolIds.push(packet.value.id);
        names.push(packet.value.name||'Unknown tool');
      }
      yield packet.value;
      packet = await stream.next();
    }
    completed = true;
    return packet.value;
  } finally {
    if (!completed) await stream.return?.().catch(() => undefined);
  }
}

async function transcriptTarget($: EngineInterface, sessionId: string): Promise<TranscriptTarget> {
  const info = await $.session.info().catch(() => null);
  return { sessionId, path: evidenceText(info?.transcriptPath) };
}

// The engine loads a module only when every function that is passed `$` is declared at the top level of a file.
async function registerCommands($: EngineInterface) {
  try {
    await $.command.register({
      name: 'cc-insights', description: 'Open recorded token usage and response history',
      argumentHint: '[session | settings | requests | changes | enrich]', immediate: true,
    });
    await $.command.register({
      name: command,
      description: 'Check the Insights collector and SQLite helper',
      argumentHint: '[pane]',
    });
  } catch (error) {
    $.ui.log(`Insights could not register its commands: ${captureError(error)}`, { to: 'debug' });
  }
}

async function prepare($: EngineInterface, surface: string | null, insights: PaneState,
  collector: ReturnType<typeof newCollector>) {
  const { status } = collector;
  status.entrypoint = await $.env.get('CLAUDE_CODE_ENTRYPOINT').catch(() => undefined) ?? surface;
  status.node = await $.env.get('CC_INSIGHTS_NODE').catch(() => undefined) || 'node';
  status.database = await $.env.get('CC_INSIGHTS_DATA_DIR').catch(() => undefined) || null;
  insights.node = status.node;
  insights.terminal = surface === 'terminal';
  await readPanePreferences($, insights);
  await restoreHistory($,insights);
  await restore($,insights);
  insights.refreshExplore=()=>update($,insights);
  const identity = await $.session.id().catch(() => null);
  if (identity) {
    insights.explore!.session=identity;
    const target=await transcriptTarget($,identity);
    collector.setTarget(target);
    insights.history.active=target.path??undefined;
  }
  return identity;
}

export const register: Register = on => {
  const insights = newPaneState();
  insights.explore=fresh();
  const activeTurns = new Map<string, {
    sessionId: string; turnId: string; configuration: ConfigurationSample | null;
    priorContextTokens: number | null; transcript: TranscriptTarget | null;
  }>();
  const collectorEvents = new Set<string>();
  const collector = newCollector();
  const status = collector.status;
  let resultFields: string[] = [];
  let usageFields: string[] = [];
  let latestConfiguration: ConfigurationSample | null = null;
  let client = { clientVersion: null as string | null, builtAt: null as string | null };

  // Settles once the saved selection and this session's identity are known. A command that ran earlier would open
  // the defaults and save them over the user's selection.
  let ready: Promise<string | null> = Promise.resolve(null);

  on('session.start', async ($, event, next) => {
    // The engine waits for this hook at startup but not after a fresh load, which Desktop often does just before the
    // first prompt. A command registered after the database work below was unknown when it was the first thing typed.
    const commands = registerCommands($);
    ready = prepare($, event.surface, insights, collector);
    await commands;
    const identity = await ready;
    const version = await $.session.version().catch(() => null);
    client = { clientVersion: evidenceText(version?.version), builtAt: evidenceText(version?.builtAt) };
    scheduleHistory($,insights);
    latestConfiguration = await collectConfiguration($, client);
    const host = collectorHost($, insights);
    await collector.save(host, { kind: 'configuration', sample: latestConfiguration }, identity ?? undefined);
    await collector.boundary(host);
    return next(event);
  });

  on('turn.start', async ($, event, next) => {
    if (event.agentId === undefined) {
      insights.runningTurn = event.turnId;
      insights.runningSince = Date.now();
    }
    try {
      const main = event.agentId === undefined;
      const [sessionId, configuration, usage] = await Promise.all([
        $.session.id(),
        main ? collectConfiguration($, client) : latestConfiguration,
        main ? $.session.usage().catch(() => null) : null,
      ]);
      const transcript = main ? await transcriptTarget($, sessionId) : null;
      if (main) {
        latestConfiguration = configuration;
        collector.setTarget(transcript);
      }
      activeTurns.set(event.agentId ?? '', {
        sessionId, turnId: event.turnId, configuration, priorContextTokens: evidenceCount(usage?.context.tokens), transcript,
      });
    } catch (error) {
      $.ui.log(`Insights could not read the conversation identity: ${captureError(error)}`, { to: 'debug' });
    }
    const result = await next(event);
    if (event.agentId === undefined) await refreshVisible($, insights);
    return result;
  });

  on('turn.step', async function* ($, event, next) {
    const startedAt = Date.now();
    const active = activeTurns.get(event.agentId ?? '');
    const turn = active?.turnId === event.turnId ? active : null;
    const proposedTools: string[] = [];
    const proposalNames:string[]=[];
    const result = yield* observeProposals(next(event), proposedTools,proposalNames);
    const endedAt = Date.now();
    const usage = result.usage;
    resultFields = Object.keys(result).sort();
    if (usage) usageFields = Object.keys(usage).sort();
    await collector.save(collectorHost($, insights), {
      kind: 'step',
      turnId: event.turnId,
      agentId: event.agentId ?? null,
      index: event.index,
      requestedModel: event.model,
      reportedModel: usage?.model ?? null,
      effort: null,
      observedEffort: event.effort ?? null,
      startedAt,
      endedAt,
      stopReason: result.stopReason,
      usage: usage && {
        input: usage.input_tokens ?? null,
        cacheRead: usage.cache_read_input_tokens ?? null,
        cacheWrite: usage.cache_creation_input_tokens ?? null,
        output: usage.output_tokens ?? null,
        reasoning: null,
      },
      proposedTools,
      proposalNames,
      proposalsComplete:!!result.toolUses&&result.toolUses.length===new Set(proposedTools).size,
      diagnostics: {
        configuration: turn?.configuration ?? null,
        priorContextTokens: turn?.priorContextTokens ?? null,
        messageCount: evidenceCount(event.messageCount),
        serverToolCount: evidenceCount(result.serverToolUses?.length),
      },
    }, turn?.sessionId);
    return result;
  });

  const stages=new Map<string,{denied:boolean,start?:number,end?:number}>();
  on('tool.check', async ($,event,next)=>{
    const verdict=await next(event);
    const stage=stages.get(event.tool_use_id??'');
    if(stage&&verdict.decision==='deny')stage.denied=true;
    return verdict;
  });
  on('tool.judge',async ($,event,next)=>{
    const verdict=await next(event);
    const stage=stages.get(event.tool_use_id);
    if(stage&&verdict.decision==='deny')stage.denied=true;
    return verdict;
  });
  on('tool.run',async ($,event,next)=>{
    const stage=stages.get(event.tool_use_id);
    if(stage)stage.start=Date.now();
    try{return await next(event)}finally{if(stage)stage.end=Date.now()}
  });

  on('tool.call', async ($, event, next) => {
    const startedAt = Date.now();
    const turn = activeTurns.get(event.agentId ?? '');
    let outcome: ToolObservation['outcome'] = 'unresolved';
    const stage:{denied:boolean,start?:number,end?:number}={denied:false};
    stages.set(event.tool_use_id,stage);
    try {
      const result = await next(event);
      outcome = result.deny !== undefined || (stage.denied&&stage.start==null&&result.isError) ? 'denied' : result.isError ? 'execution_error' : 'succeeded';
      return result;
    } finally {
      stages.delete(event.tool_use_id);
      await collector.save(collectorHost($, insights), {
        kind: 'tool',ran:stage.start!=null,
        turnId: turn?.turnId ?? null,
        agentId: event.agentId ?? null,
        toolUseId: event.tool_use_id,
        name: event.tool,
        outcome,
        startedAt:stage.start??startedAt,
        endedAt:stage.end??Date.now(),
      }, turn?.sessionId);
    }
  });

  on('turn.complete', async ($, event, next) => {
    const key = event.agentId ?? '';
    const turn = activeTurns.get(key);
    if (turn?.turnId === event.turnId) activeTurns.delete(key);
    const host = collectorHost($, insights);
    await collector.save(host, {
      kind: 'turn',
      turnId: event.turnId,
      agentId: event.agentId ?? null,
      endedAt: Date.now(),
      durationMs: Math.round(event.durationMs),
      reason: event.reason,
    }, turn?.turnId === event.turnId ? turn.sessionId : undefined);
    if (insights.runningTurn === event.turnId) {
      insights.runningTurn = null;
      insights.runningSince = null;
    }
    try {
      return await next(event);
    } finally {
      if (event.agentId === undefined) await collector.boundary(host, turn?.transcript ?? undefined);
    }
  });

  on('command.run', { command: 'cc-insights' }, async ($, event) => {
    await ready;
    return event.args.trim()==='enrich'?openInsights($,insights,'enrich'):openExplore($,insights,event.args.trim());
  });

  on('ui.render', { component: 'Pane', requestId: 'insights-usage' }, async ($, event) =>
    explorePane($,$.ui.resolve(event),insights,event.props.bodyColumns||event.viewport?.columns||44,
      status.lastWriteError||status.pendingGaps+' pending gaps / '+status.pending+' writes queued'));

  on('ui.close', { id: 'insights-usage' }, async ($, event, next) => {
    const result = await next(event);
    insights.shown = false;
    insights.explore!.busy=false;
    insights.revision += 1;
    return result;
  });

  on('ui.focus', { component: 'Pane', requestId: 'insights-usage' }, async ($, event, next) => {
    const result = await next(event);
    await refreshVisible($, insights);
    return result;
  });

  on('telemetry.log', { to: 'collector' }, async ($, event, next) => {
    if (event.to === 'collector' && event.event.startsWith('api_')) collectorEvents.add(event.event);
    return next(event);
  });

  on('command.run', { command: 'insights-probe' }, async ($, event) => {
    await ready;
    if (event.args.trim() === 'pane') {
      await $.ui.open({ id: pane, title: 'Insights data status', focus: true, closeOnEscape: true, rows: 8 });
      return { text: 'Opened Insights data status.' };
    }
    const { entrypoint, committedObservations, failedWrites, lastWriteError, pending, pendingGaps, transcript } = status;
    const diagnostics = { entrypoint, committedObservations, failedWrites, lastWriteError, pending, pendingGaps, transcript,
      resultFields, usageFields, collectorEvents: [...collectorEvents] };
    try {
      const result = await $.process.run(
        [status.node, `${$.plugin.root}/helper/main.mts`, 'report', await $.session.id()],
        { timeoutMs: 2_500 },
      );
      if (result.exitCode !== 0) throw new Error(result.stderr.trim() || 'SQLite helper failed');
      return { text: `${JSON.stringify(diagnostics)}\n${result.stdout.trim()}` };
    } catch (error) {
      return { text: `${JSON.stringify(diagnostics)}\nSQLite helper unavailable: ${captureError(error)}` };
    }
  });

  on('ui.render', { component: 'Pane', requestId: 'insights-data-status' }, async ($, event) => {
    const { Box, Text } = $.ui.resolve(event);
    return <Box flexDirection="column">
      <Text>{`${status.committedObservations} observations acknowledged · ${status.pending} writes queued`}</Text>
      {status.pendingGaps > 0 ? <Text>{`${status.pendingGaps} capture gaps awaiting persistence`}</Text> : null}
      {status.transcript ? <Text>{`Transcript capture ${status.transcript.replaceAll('_', ' ')}`}</Text> : null}
      {status.lastWriteAt ? <Text>{`Last durable write ${new Date(status.lastWriteAt).toLocaleTimeString()}`}</Text> : null}
      {status.lastWriteError ? <Text>{status.lastWriteError}</Text> : null}
    </Box>;
  });
};
