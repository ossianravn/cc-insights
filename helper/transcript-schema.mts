import type { TokenUsage } from '../core/observations.ts';
import { isObject } from './protocol.mts';

export function metadataText(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 && value.length <= 4096 ? value : null;
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function reportedUsage(value: unknown): { usage: TokenUsage; invalidReasoning: boolean } {
  const row = isObject(value) ? value : {};
  const details = isObject(row.output_tokens_details) ? row.output_tokens_details : {};
  const output = isCount(row.output_tokens) ? row.output_tokens : null;
  const thinking = details.thinking_tokens;
  const invalidReasoning = thinking !== undefined && thinking !== null &&
    (!isCount(thinking) || (output !== null && thinking > output));
  return {
    usage: {
      input: isCount(row.input_tokens) ? row.input_tokens : null,
      cacheRead: isCount(row.cache_read_input_tokens) ? row.cache_read_input_tokens : null,
      cacheWrite: isCount(row.cache_creation_input_tokens) ? row.cache_creation_input_tokens : null,
      output,
      reasoning: isCount(thinking) && !invalidReasoning ? thinking : null,
    },
    invalidReasoning,
  };
}

export function transcriptProposals(content: unknown) {
  const proposals: { id: string; name: string | null }[] = [];
  let invalidId = false;
  if (Array.isArray(content)) {
    for (const block of content) {
      if (!isObject(block) || block.type !== 'tool_use') continue;
      const id = metadataText(block.id);
      if (id) proposals.push({ id, name: metadataText(block.name) });
      else invalidId = true;
    }
  }
  return { proposals, invalidId };
}
