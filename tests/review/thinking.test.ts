import { describe, expect, it } from 'vitest';

import {
  createThinkingStore,
  mapThinkingToDeepSeek,
  maxTokensForThinking,
  parseThinkingLevel,
  timeoutMsForThinking,
} from '../../src/review/thinking';

describe('thinking level', () => {
  it('defaults unknown values to none and migrates off', () => {
    expect(parseThinkingLevel(undefined)).toBe('none');
    expect(parseThinkingLevel('nope')).toBe('none');
    expect(parseThinkingLevel('off')).toBe('none');
    expect(parseThinkingLevel('xhigh')).toBe('xhigh');
  });

  it('maps the generic ladder onto DeepSeek thinking', () => {
    expect(mapThinkingToDeepSeek('none')).toEqual({ type: 'disabled' });
    expect(mapThinkingToDeepSeek('minimal')).toEqual({
      type: 'enabled',
      reasoning_effort: 'low',
    });
    expect(mapThinkingToDeepSeek('medium')).toEqual({
      type: 'enabled',
      reasoning_effort: 'medium',
    });
    expect(mapThinkingToDeepSeek('max')).toEqual({
      type: 'enabled',
      reasoning_effort: 'max',
    });
  });

  it('gives longer timeouts to stronger thinking', () => {
    expect(timeoutMsForThinking('none')).toBe(90_000);
    expect(timeoutMsForThinking('max')).toBeGreaterThan(timeoutMsForThinking('low'));
    expect(maxTokensForThinking('max')).toBeGreaterThan(maxTokensForThinking('none'));
  });

  it('persists only the generic level through local storage', async () => {
    const memory: Record<string, unknown> = {};
    const store = createThinkingStore({
      async get(key) {
        return { [key]: memory[key] };
      },
      async set(values) {
        Object.assign(memory, values);
      },
      async remove(key) {
        delete memory[key];
      },
    });
    expect(await store.getLevel()).toBe('none');
    await store.setLevel('high');
    expect(await store.getLevel()).toBe('high');
  });
});
