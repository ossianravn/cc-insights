import type { EngineInterface } from 'claude-code';
import { configuredSettings, evidenceText, type ConfigurationSample } from '../core/evidence';

export async function collectConfiguration(
  $: EngineInterface, client: Pick<ConfigurationSample, 'clientVersion' | 'builtAt'>,
): Promise<ConfigurationSample> {
  const [settings, project, tools] = await Promise.all([
    $.settings.read().catch(() => null),
    $.session.cwd().catch(() => null),
    $.tool.list().catch(() => null),
  ]);
  return {
    ...client, observedAt: Date.now(), projectPath: evidenceText(project),
    settings: configuredSettings(settings),
    registeredTools: tools === null || tools.length > 512 ? null : tools.map(tool => tool.name),
  };
}
