/**
 * Generic reasoning/thinking level. The seven values match common provider
 * ladders (none → max). Each provider adapter maps this set itself.
 */

import type { LocalStorageAdapter } from './key-store';

export const THINKING_LEVELS = [
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
] as const;
export type ThinkingLevel = (typeof THINKING_LEVELS)[number];

export const THINKING_STORAGE_KEY = 'reviewThinkingLevel' as const;

export const THINKING_LEVEL_LABELS: Readonly<Record<ThinkingLevel, string>> = {
  none: 'none（关闭）',
  minimal: 'minimal（极低）',
  low: 'low（低）',
  medium: 'medium（中）',
  high: 'high（高）',
  xhigh: 'xhigh（极高）',
  max: 'max（最强）',
};

export function isThinkingLevel(value: unknown): value is ThinkingLevel {
  return (
    typeof value === 'string' &&
    (THINKING_LEVELS as readonly string[]).includes(value)
  );
}

export function parseThinkingLevel(value: unknown): ThinkingLevel {
  if (value === 'off') return 'none';
  return isThinkingLevel(value) ? value : 'none';
}

export type DeepSeekThinking = {
  type: 'enabled' | 'disabled';
  reasoning_effort?: Exclude<ThinkingLevel, 'none'>;
};

/** DeepSeek: none disables thinking; minimal has no native slot so it uses low. */
export function mapThinkingToDeepSeek(level: ThinkingLevel): DeepSeekThinking {
  if (level === 'none') return { type: 'disabled' };
  if (level === 'minimal') return { type: 'enabled', reasoning_effort: 'low' };
  return { type: 'enabled', reasoning_effort: level };
}

export function maxTokensForThinking(level: ThinkingLevel): number {
  return level === 'none' ? 16384 : 32768;
}

export function timeoutMsForThinking(level: ThinkingLevel): number {
  switch (level) {
    case 'none':
      return 90_000;
    case 'minimal':
    case 'low':
      return 120_000;
    case 'medium':
    case 'high':
      return 180_000;
    case 'xhigh':
    case 'max':
      return 240_000;
  }
}

export interface ThinkingStore {
  getLevel(): Promise<ThinkingLevel>;
  setLevel(level: ThinkingLevel): Promise<void>;
}

export function createThinkingStore(storage: LocalStorageAdapter): ThinkingStore {
  return {
    async getLevel() {
      const entries = await storage.get(THINKING_STORAGE_KEY);
      return parseThinkingLevel(entries[THINKING_STORAGE_KEY]);
    },
    async setLevel(level) {
      await storage.set({ [THINKING_STORAGE_KEY]: level });
    },
  };
}
