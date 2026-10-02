import { describe, expect, it } from 'vitest';

import {
  createThinkingStore,
  mapThinkingToGlm,
  mapThinkingToDeepSeek,
  maxTokensForThinking,
  parseThinkingLevel,
  REVIEW_RESPONSE_MARGIN_MS,
  REVIEW_TOTAL_TIMEOUT_MS,
  reviewResponseWatchdogMs,
  reviewStreamWatchdogMs,
  STREAM_IDLE_TIMEOUT_MS,
  STREAM_TOTAL_TIMEOUT_MS,
  THINKING_LEVELS,
  timeoutMsForThinking,
} from '../../../src/review/provider/thinking';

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

  it('maps every local thinking level onto the GLM low/high/max ladder', () => {
    expect(THINKING_LEVELS.map(mapThinkingToGlm)).toEqual([
      'low',
      'low',
      'low',
      'high',
      'high',
      'max',
      'max',
    ]);
  });

  it('gives longer timeouts to stronger thinking', () => {
    expect(timeoutMsForThinking('none')).toBe(90_000);
    expect(timeoutMsForThinking('max')).toBeGreaterThan(timeoutMsForThinking('low'));
    expect(maxTokensForThinking('max')).toBeGreaterThan(maxTokensForThinking('none'));
  });

  it('bounds streaming with an idle window and a wide total cap', () => {
    expect(STREAM_TOTAL_TIMEOUT_MS).toBeGreaterThan(
      timeoutMsForThinking('max'),
    );
    expect(reviewStreamWatchdogMs()).toBe(STREAM_IDLE_TIMEOUT_MS + 15_000);
  });

  it('gives the review response watchdog the network timeout plus delivery margin', () => {
    expect(reviewResponseWatchdogMs()).toBe(
      REVIEW_TOTAL_TIMEOUT_MS + REVIEW_RESPONSE_MARGIN_MS,
    );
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
