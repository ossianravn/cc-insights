import type {
  EngineInterface,
  Register,
  TurnStepChunk,
  TurnStepResult,
} from 'claude-code';
import type { AppendBatch, Observation, ToolObservation } from '../core/observations';
import { evidenceCount, evidenceText, type ConfigurationSample } from '../core/evidence';
import { collectConfiguration } from './configuration';
import { insightsPane } from './pane';
import { newPaneState } from './pane-state';
import { openInsights, pressInsights, refreshVisibleNow } from './view-runtime';

const command = 'insights-probe';
const pane = 'insights-data-status';

async function* observeProposals(
  stream: AsyncIterator<TurnStepChunk, TurnStepResult>,
  toolIds: string[],
): AsyncGenerator<TurnStepChunk, TurnStepResult> {
  let completed = false;
  try {
    let packet = await stream.next();
    while (!packet.done) {
      if (packet.value.kind === 'tool') toolIds.push(packet.value.id);
      yield packet.value;
      packet = await stream.next();
    }
    completed = true;
    return packet.value;
  } finally {
    if (!completed) await stream.return?.().catch(() => undefined);
  }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message.slice(0, 240) : 'Unknown helper error';
}

type Collector = {
  entrypoint: string | null;
  node: string;
  failedWrites: number;
  committedObservations: number;
  lastWriteError: string | null;
};

async function save($: EngineInterface, collector: Collector, observation: Observation, knownSession?: string) {
  try {
    const batch: AppendBatch = {
      version: 1,
      sessionId: knownSession ?? await $.session.id(),
      entrypoint: collector.entrypoint,
      observations: [observation],
    };
    const result = await $.process.run([collector.node, `${$.plugin.root}/helper/main.mts`, 'append'], {
      stdin: JSON.stringify(batch),
      timeoutMs: 2_500,
    });
    if (result.exitCode !== 0) throw new Error(result.stderr.trim() || 'SQLite helper failed');
    if (result.stdout.trim() !== '{"version":1,"committed":true}') {
      throw new Error('SQLite helper did not acknowledge a durable write');
    }
    collector.committedObservations += 1;
  } catch (error) {
    collector.failedWrites += 1;
    collector.lastWriteError = message(error);
    $.ui.log(`Insights persistence: ${collector.lastWriteError}`, { to: 'debug' });
  }
}

export const register: Register = on => {
  const insights = newPaneState();
  const activeTurns = new Map<string, {
    sessionId: string; turnId: string; configuration: ConfigurationSample | null; priorContextTokens: number | null;
  }>();
  const collectorEvents = new Set<string>();
  const collector: Collector = {
    entrypoint: null, node: 'node', failedWrites: 0, committedObservations: 0, lastWriteError: null,
  };
  let resultFields: string[] = [];
  let usageFields: string[] = [];
  let latestConfiguration: ConfigurationSample | null = null;
  let client = { clientVersion: null as string | null, builtAt: null as string | null };

  on('session.start', async ($, event, next) => {
    collector.entrypoint = await $.env.get('CLAUDE_CODE_ENTRYPOINT').catch(() => undefined) ?? event.surface;
    collector.node = await $.env.get('CC_INSIGHTS_NODE').catch(() => undefined) || 'node';
    insights.node = collector.node;
    insights.terminal = event.surface === 'terminal';
    const version = await $.session.version().catch(() => null);
    client = { clientVersion: evidenceText(version?.version), builtAt: evidenceText(version?.builtAt) };
    latestConfiguration = await collectConfiguration($, client);
    await save($, collector, { kind: 'configuration', sample: latestConfiguration });
    await $.command.register({
      name: 'cc-insights', description: 'Open recorded token usage and response history',
      argumentHint: '[now | requests | compare | changes | enrich]', immediate: true,
    });
    await $.command.register({
      name: command,
      description: 'Check the Insights collector and SQLite helper',
      argumentHint: '[pane]',
    });
    return next(event);
  });

  on('turn.start', async ($, event, next) => {
    if (event.agentId === undefined) insights.runningTurn = event.turnId;
    try {
      const main = event.agentId === undefined;
      const [sessionId, configuration, usage] = await Promise.all([
        $.session.id(),
        main ? collectConfiguration($, client) : latestConfiguration,
        main ? $.session.usage().catch(() => null) : null,
      ]);
      if (main) latestConfiguration = configuration;
      activeTurns.set(event.agentId ?? '', {
        sessionId, turnId: event.turnId, configuration, priorContextTokens: evidenceCount(usage?.context.tokens),
      });
    } catch (error) {
      $.ui.log(`Insights could not read the conversation identity: ${message(error)}`, { to: 'debug' });
    }
    const result = await next(event);
    if (event.agentId === undefined) await refreshVisibleNow($, insights);
    return result;
  });

  on('turn.step', async function* ($, event, next) {
    const startedAt = Date.now();
    const active = activeTurns.get(event.agentId ?? '');
    const turn = active?.turnId === event.turnId ? active : null;
    const proposedTools: string[] = [];
    const result = yield* observeProposals(next(event), proposedTools);
    const endedAt = Date.now();
    const usage = result.usage;
    resultFields = Object.keys(result).sort();
    if (usage) usageFields = Object.keys(usage).sort();
    await save($, collector, {
      kind: 'step',
      turnId: event.turnId,
      agentId: event.agentId ?? null,
      index: event.index,
      requestedModel: event.model,
      reportedModel: usage?.model ?? null,
      effort: event.effort ?? null,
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
      diagnostics: {
        configuration: turn?.configuration ?? null,
        priorContextTokens: turn?.priorContextTokens ?? null,
        messageCount: evidenceCount(event.messageCount),
        serverToolCount: evidenceCount(result.serverToolUses?.length),
      },
    }, turn?.sessionId);
    await refreshVisibleNow($, insights);
    return result;
  });

  on('tool.call', async ($, event, next) => {
    const startedAt = Date.now();
    const turn = activeTurns.get(event.agentId ?? '');
    let outcome: ToolObservation['outcome'] = 'unresolved';
    try {
      const result = await next(event);
      outcome = result.deny !== undefined ? 'denied' : result.isError ? 'execution_error' : 'succeeded';
      return result;
    } finally {
      await save($, collector, {
        kind: 'tool',
        turnId: turn?.turnId ?? null,
        agentId: event.agentId ?? null,
        toolUseId: event.tool_use_id,
        name: event.tool,
        outcome,
        startedAt,
        endedAt: Date.now(),
      }, turn?.sessionId);
    }
  });

  on('turn.complete', async ($, event, next) => {
    const key = event.agentId ?? '';
    const turn = activeTurns.get(key);
    if (turn?.turnId === event.turnId) activeTurns.delete(key);
    await save($, collector, {
      kind: 'turn',
      turnId: event.turnId,
      agentId: event.agentId ?? null,
      endedAt: Date.now(),
      durationMs: Math.round(event.durationMs),
      reason: event.reason,
    }, turn?.turnId === event.turnId ? turn.sessionId : undefined);
    if (insights.runningTurn === event.turnId) insights.runningTurn = null;
    const result = await next(event);
    await refreshVisibleNow($, insights);
    return result;
  });

  on('command.run', { command: 'cc-insights' }, async ($, event) =>
    openInsights($, insights, event.args.trim()));

  on('ui.render', { component: 'Pane', requestId: 'insights-usage' }, async ($, event) =>
    insightsPane($.ui.resolve(event), insights, action => pressInsights($, insights, action)));

  on('ui.close', { id: 'insights-usage' }, async ($, event, next) => {
    const result = await next(event);
    insights.shown = false;
    insights.revision += 1;
    return result;
  });

  on('ui.focus', { component: 'Pane', requestId: 'insights-usage' }, async ($, event, next) => {
    const result = await next(event);
    await refreshVisibleNow($, insights);
    return result;
  });

  on('telemetry.log', { to: 'collector' }, async ($, event, next) => {
    if (event.to === 'collector' && event.event.startsWith('api_')) collectorEvents.add(event.event);
    return next(event);
  });

  on('command.run', { command: 'insights-probe' }, async ($, event) => {
    if (event.args.trim() === 'pane') {
      await $.ui.open({ id: pane, title: 'Insights data status', focus: true, closeOnEscape: true, rows: 8 });
      return { text: 'Opened Insights data status.' };
    }
    const { entrypoint, committedObservations, failedWrites, lastWriteError } = collector;
    const diagnostics = { entrypoint, committedObservations, failedWrites, lastWriteError,
      resultFields, usageFields, collectorEvents: [...collectorEvents] };
    try {
      const result = await $.process.run(
        [collector.node, `${$.plugin.root}/helper/main.mts`, 'report', await $.session.id()],
        { timeoutMs: 2_500 },
      );
      if (result.exitCode !== 0) throw new Error(result.stderr.trim() || 'SQLite helper failed');
      return { text: `${JSON.stringify(diagnostics)}\n${result.stdout.trim()}` };
    } catch (error) {
      return { text: `${JSON.stringify(diagnostics)}\nSQLite helper unavailable: ${message(error)}` };
    }
  });

  on('ui.render', { component: 'Pane', requestId: 'insights-data-status' }, async ($, event) => {
    const { Text } = $.ui.resolve(event);
    const status = collector.failedWrites > 0
      ? `${collector.failedWrites} failed writes. Last error: ${collector.lastWriteError}`
      : `${collector.committedObservations} observations committed since this mod loaded.`;
    return <Text>{status}</Text>;
  });
};
