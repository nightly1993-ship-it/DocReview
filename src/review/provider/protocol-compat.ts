/** Explicit, bounded protocol capabilities. No headers, URLs or arbitrary payload overrides. */
export interface ProtocolCompat {
  maxTokensField?: 'max_tokens' | 'max_completion_tokens';
  jsonMode?: boolean;
  temperature?: boolean;
  stream?: boolean;
}

export function parseProtocolCompat(value: unknown): ProtocolCompat | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const result: ProtocolCompat = {};
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string') return null;
    const d = Object.getOwnPropertyDescriptor(value, key);
    if (!d || !Object.hasOwn(d, 'value')) return null;
    if (key === 'maxTokensField') {
      if (d.value !== 'max_tokens' && d.value !== 'max_completion_tokens') return null;
      result.maxTokensField = d.value;
    } else if (key === 'jsonMode' || key === 'temperature' || key === 'stream') {
      if (typeof d.value !== 'boolean') return null;
      result[key] = d.value;
    } else return null;
  }
  return result;
}
