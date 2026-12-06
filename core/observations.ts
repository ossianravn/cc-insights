import type { ConfigurationSample, StepDiagnostics } from './evidence.ts';

export type TokenUsage = {
  input: number | null;
  cacheRead: number | null;
  cacheWrite: number | null;
  output: number | null;
  reasoning: number | null;
};

export type StepObservation = {
  kind: 'step';
  turnId: string;
  agentId: string | null;
  index: number;
  requestedModel: string;
  reportedModel: string | null;
  effort: string | number | null;
  observedEffort?: string | number | null;
  effortSource?: 'request_boundary';
  startedAt: number;
  endedAt: number;
  stopReason: string | null;
  usage: TokenUsage | null;
  proposedTools: string[];
  proposalNames?: string[];
  proposalsComplete?: boolean;
  diagnostics?: StepDiagnostics;
};

export type TurnObservation = {
  kind: 'turn';
  turnId: string;
  agentId: string | null;
  endedAt: number;
  durationMs: number;
  reason: 'answer' | 'aborted' | 'refusal' | 'error';
};

export type ToolObservation = {
  ran?: boolean;
  kind: 'tool';
  turnId: string | null;
  agentId: string | null;
  toolUseId: string;
  name: string;
  outcome: 'succeeded' | 'execution_error' | 'denied' | 'unresolved';
  startedAt: number;
  endedAt: number;
};

export type ConfigurationObservation = {
  kind: 'configuration';
  sample: ConfigurationSample;
};

export type Observation = StepObservation | TurnObservation | ToolObservation | ConfigurationObservation;
export type AppendBatch = {
  version: 1;
  sessionId: string;
  entrypoint: string | null;
  observations: Observation[];
};
