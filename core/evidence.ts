export type EvidenceEffort = string | number | null;

export type ConfiguredSettings = {
  state: 'observed' | 'unavailable';
  model: string | null;
  effort: EvidenceEffort;
  thinkingEnabled: boolean | null;
  fastMode: boolean | null;
  promptCacheTtl: '5m' | '1h' | null;
};

export type ConfigurationSample = {
  observedAt: number;
  projectPath: string | null;
  clientVersion: string | null;
  builtAt: string | null;
  settings: ConfiguredSettings;
  registeredTools: string[] | null;
};

export type StepDiagnostics = {
  configuration: ConfigurationSample | null;
  messageCount: number | null;
  priorContextTokens: number | null;
  serverToolCount: number | null;
};

export function evidenceObject(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}

export function evidenceText(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 && value.length <= 1_024 ? value : null;
}

export function evidenceCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function evidenceBoolean(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
}

export function configuredSettings(value: unknown): ConfiguredSettings {
  const raw = evidenceObject(value);
  const ttl = raw?.promptCacheTtl;
  return {
    state: raw ? 'observed' : 'unavailable',
    model: evidenceText(raw?.model),
    effort: evidenceCount(raw?.effortLevel) ?? evidenceText(raw?.effortLevel),
    thinkingEnabled: evidenceBoolean(raw?.alwaysThinkingEnabled),
    fastMode: evidenceBoolean(raw?.fastMode),
    promptCacheTtl: ttl === '5m' || ttl === '1h' ? ttl : null,
  };
}

export function parseConfiguration(value: unknown): ConfigurationSample | null {
  const row = evidenceObject(value);
  const observedAt = evidenceCount(row?.observedAt);
  if (!row || observedAt === null) return null;
  const settings = evidenceObject(row.settings);
  const names = row.registeredTools;
  return {
    observedAt,
    projectPath: evidenceText(row.projectPath),
    clientVersion: evidenceText(row.clientVersion),
    builtAt: evidenceText(row.builtAt),
    settings: configuredSettings(settings?.state === 'observed'
      ? { ...settings, effortLevel: settings.effort, alwaysThinkingEnabled: settings.thinkingEnabled }
      : null),
    registeredTools: Array.isArray(names) && names.length <= 512 &&
      names.every(name => evidenceText(name) !== null) ? names as string[] : null,
  };
}

export function parseStepDiagnostics(value: unknown): StepDiagnostics | undefined {
  const row = evidenceObject(value);
  if (!row) return undefined;
  return {
    configuration: parseConfiguration(row.configuration),
    messageCount: evidenceCount(row.messageCount),
    priorContextTokens: evidenceCount(row.priorContextTokens),
    serverToolCount: evidenceCount(row.serverToolCount),
  };
}
