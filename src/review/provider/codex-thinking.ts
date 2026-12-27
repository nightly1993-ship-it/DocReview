import type { ThinkingLevel } from './thinking';

// Exact IDs checked against the connected account's Codex model catalog on 2026-10-16.
// `ultra` includes client-side delegation, which this extension does not implement.
const VERIFIED_MODELS = new Set([
  'gpt-6.1-sol', 'gpt-6-astra', 'gpt-6-sol', 'gpt-6-luna',
  'gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna',
]);
const LEVELS: readonly ThinkingLevel[] = ['none', 'low', 'medium', 'high', 'xhigh', 'max'];

/** `none` preserves the existing service-default behavior; it never sends effort:none. */
export function codexThinkingLevels(model: string): readonly ThinkingLevel[] {
  return VERIFIED_MODELS.has(model) ? LEVELS : ['none'];
}

/** Shared by the settings display and both wire payloads. Never guess from a model prefix. */
export function codexThinkingEffort(model: string, level: ThinkingLevel): ThinkingLevel {
  if (!VERIFIED_MODELS.has(model)) return 'none';
  return level === 'minimal' ? 'low' : level;
}
