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

// Characters in everything a value spells out, without JSON's own quoting.
function characters(value: unknown): number {
  if (typeof value === 'string') return value.length;
  if (Array.isArray(value)) return value.reduce((n: number, item) => n + characters(item), 0);
  if (isObject(value)) return Object.entries(value).reduce((n, [key, item]) => n + key.length + characters(item), 0);
  return value === null || value === undefined ? 0 : String(value).length;
}

// Characters in message content. An image and a loaded tool definition hold no text here, so each counts as
// about as many characters as its tokens would spell.
export function contentSize(content: unknown): number {
  if (typeof content === 'string') return content.length;
  if (!Array.isArray(content)) return 0;
  return content.reduce((n: number, block) => n + (!isObject(block) ? 0
    : block.type === 'text' ? characters(block.text)
    : block.type === 'tool_reference' ? 2_500 : 4_500), 0);
}

export function transcriptProposals(content: unknown) {
  const proposals: { id: string; name: string | null; size: number }[] = [];
  let invalidId = false, text = 0;
  if (Array.isArray(content)) {
    for (const block of content) {
      if (!isObject(block)) continue;
      if (block.type === 'text') text += characters(block.text);
      if (block.type !== 'tool_use') continue;
      const id = metadataText(block.id);
      if (id) proposals.push({ id, name: metadataText(block.name), size: characters(block.input) });
      else invalidId = true;
    }
  }
  return { proposals, invalidId, text };
}
