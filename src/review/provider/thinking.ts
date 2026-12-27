/**
 * Generic reasoning/thinking level. The seven values match common provider
 * ladders (none → max). Each provider adapter maps this set itself.
 */

import type { LocalStorageAdapter } from './key-store';

/** Upper bound for review thinking text kept and transported (pure limit, shared with the desktop add-in). */
export const MAX_REVIEW_THINKING_CHARS = 8000;
/** Transported/rendered preview is only the live tail of the thinking text. */
export const REVIEW_THINKING_PREVIEW_CHARS = 2000;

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
  none: '关闭',
  minimal: '极低',
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '极高',
  max: '最强',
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

export type GlmReasoningEffort = 'low' | 'high' | 'max';

/** DeepSeek: none disables thinking; minimal has no native slot so it uses low. */
export function mapThinkingToDeepSeek(level: ThinkingLevel): DeepSeekThinking {
  if (level === 'none') return { type: 'disabled' };
  if (level === 'minimal') return { type: 'enabled', reasoning_effort: 'low' };
  return { type: 'enabled', reasoning_effort: level };
}

/** GLM Coding Plan accepts only the bounded low/high/max reasoning ladder. */
export function mapThinkingToGlm(level: ThinkingLevel): GlmReasoningEffort {
  switch (level) {
    case 'none':
    case 'minimal':
    case 'low':
      return 'low';
    case 'medium':
    case 'high':
      return 'high';
    case 'xhigh':
    case 'max':
      return 'max';
  }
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

/**
 * Streaming requests (GLM Coding Plan SSE) replace the fixed total timeout
 * with a first-data budget, an idle window, and a bounded total duration.
 * Chat keeps its level-specific cap; review uses REVIEW_TOTAL_TIMEOUT_MS.
 */
export const STREAM_IDLE_TIMEOUT_MS = 60_000;
export const STREAM_TOTAL_TIMEOUT_MS = 600_000;

export function streamTotalTimeoutMsForThinking(level: ThinkingLevel): number {
  return level === 'max' || level === 'xhigh' ? 1_800_000 : STREAM_TOTAL_TIMEOUT_MS;
}

/** Small allowance for the Background to deliver its already-bounded response. */
export const REVIEW_RESPONSE_MARGIN_MS = 5_000;

/** Review budget is independent of thinking level and protocol. */
export const REVIEW_TOTAL_TIMEOUT_MS = 1_200_000;

/**
 * Content Script response watchdog. Independent of thinking level, so the
 * sidebar never needs to read extension storage (storage.local is restricted
 * to trusted extension contexts).
 */
export function reviewResponseWatchdogMs(): number {
  return REVIEW_TOTAL_TIMEOUT_MS + REVIEW_RESPONSE_MARGIN_MS;
}

/**
 * Sidebar backstop while a streaming review is producing progress updates.
 * Each update re-arms the watchdog, so this only bounds "no news at all".
 */
export function reviewStreamWatchdogMs(): number {
  return STREAM_IDLE_TIMEOUT_MS + 15_000;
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
