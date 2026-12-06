import type { AppendBatch, Observation, TokenUsage } from '../core/observations.ts';
import { parseConfiguration, parseStepDiagnostics } from '../core/evidence.ts';

type JsonRecord = Record<string, unknown>;

export function isObject(value: unknown): value is JsonRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function object(value: unknown): JsonRecord {
  if (!isObject(value)) throw new Error('Expected an observation object.');
  return value;
}

function text(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 512) {
    throw new Error('Expected a nonempty metadata string of at most 512 characters.');
  }
  return value;
}

function integer(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error('Expected a nonnegative integer.');
  }
  return value;
}

function nullable<T>(value: unknown, parse: (input: unknown) => T): T | null {
  return value === null ? null : parse(value);
}

export function parseTokenUsage(value: unknown): TokenUsage {
  const row = object(value);
  const output = nullable(row.output, integer);
  const reasoning = nullable(row.reasoning, integer);
  if (output !== null && reasoning !== null && reasoning > output) {
    throw new Error('Reasoning tokens exceed reported output tokens.');
  }
  return {
    input: nullable(row.input, integer),
    cacheRead: nullable(row.cacheRead, integer),
    cacheWrite: nullable(row.cacheWrite, integer),
    output,
    reasoning,
  };
}

function list<T>(value: unknown, parse: (item: unknown) => T, limit: number): T[] {
  if (!Array.isArray(value) || value.length > limit) {
    throw new Error('Expected a bounded observations list.');
  }
  return value.map(parse);
}

function effort(value: unknown) {
  return typeof value === 'number' ? integer(value) : nullable(value, text);
}

function oneOf<T extends string>(value: unknown, choices: readonly T[]): T {
  const match = choices.find(choice => choice === value);
  if (match === undefined) throw new Error('Unsupported observation outcome.');
  return match;
}

function observation(value: unknown): Observation {
  const row = object(value);
  if (row.kind === 'configuration') {
    const sample = parseConfiguration(row.sample);
    if (!sample) throw new Error('Expected a timestamped configuration observation.');
    return { kind: row.kind, sample };
  }
  const agentId = nullable(row.agentId, text);
  const endedAt = integer(row.endedAt);
  switch (row.kind) {
    case 'step':
      return {
        kind: row.kind,
        agentId,
        endedAt,
        turnId: text(row.turnId),
        index: integer(row.index),
        requestedModel: text(row.requestedModel),
        reportedModel: nullable(row.reportedModel, text),
        effort: effort(row.effort),
        observedEffort: row.observedEffort === undefined ? undefined : effort(row.observedEffort),
        effortSource: row.effortSource === undefined ? undefined : oneOf(row.effortSource, ['request_boundary'] as const),
        startedAt: integer(row.startedAt),
        stopReason: nullable(row.stopReason, text),
        usage: nullable(row.usage, parseTokenUsage),
        proposedTools: list(row.proposedTools, text, 256),
        ...(Array.isArray(row.proposalNames)?{proposalNames:list(row.proposalNames,text,256),proposalsComplete:row.proposalsComplete===true}:{}),
        diagnostics: parseStepDiagnostics(row.diagnostics),
      };
    case 'turn':
      return {
        kind: row.kind,
        agentId,
        endedAt,
        turnId: text(row.turnId),
        durationMs: integer(row.durationMs),
        reason: oneOf(row.reason, ['answer', 'aborted', 'refusal', 'error']),
      };
    case 'tool':
      return {
        kind: row.kind,
        agentId,
        endedAt,
        turnId: nullable(row.turnId, text),
        toolUseId: text(row.toolUseId),
        ran:typeof row.ran==='boolean'?row.ran:undefined,
        name: text(row.name),
        outcome: oneOf(row.outcome, ['succeeded', 'execution_error', 'denied', 'unresolved']),
        startedAt: integer(row.startedAt),
      };
    default:
      throw new Error('Unsupported observation type.');
  }
}

export function parseBatch(input: string): AppendBatch {
  if (input.length > 262_144) throw new Error('Observation batch is too large.');
  const batch = object(JSON.parse(input));
  if (batch.version !== 1) throw new Error('Unsupported observer protocol version.');
  return {
    version: 1,
    sessionId: text(batch.sessionId),
    entrypoint: nullable(batch.entrypoint, text),
    observations: list(batch.observations, observation, 128),
  };
}
