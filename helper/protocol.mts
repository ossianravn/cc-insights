export type TokenUsage = {
  input: number | null;
  cacheRead: number | null;
  cacheWrite: number | null;
  output: number | null;
  reasoning: number | null;
};

export function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function count(value: unknown): number | null {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error('Expected a nonnegative integer.');
  }
  return value;
}

export function parseTokenUsage(value: unknown): TokenUsage {
  if (!isObject(value)) throw new Error('Expected the token counts of a response.');
  const output = count(value.output);
  const reasoning = count(value.reasoning);
  if (output !== null && reasoning !== null && reasoning > output) {
    throw new Error('Reasoning tokens exceed reported output tokens.');
  }
  return { input: count(value.input), cacheRead: count(value.cacheRead), cacheWrite: count(value.cacheWrite), output, reasoning };
}
