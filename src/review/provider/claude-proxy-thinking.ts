import type { ThinkingLevel } from './thinking';

// Verified against CLIProxyAPI v8.0.23's Claude registry and translator.
// Its OpenAI translator folds xhigh into max, so expose four distinct levels.
const ADAPTIVE_MODELS = new Set([
  'claude-sonnet-4-6', 'claude-opus-4-6', 'claude-opus-4-7', 'claude-opus-4-8',
  'claude-opus-5', 'claude-sonnet-5', 'claude-fable-5', 'claude-fable-5-1',
  'claude-opus-5-5', 'claude-sonnet-5-5',
]);
const LEVELS: readonly ThinkingLevel[] = ['low', 'medium', 'high', 'max'];
const DEFAULT_ONLY: readonly ThinkingLevel[] = ['none'];

export function claudeProxyLevels(model: string): readonly ThinkingLevel[] {
  return ADAPTIVE_MODELS.has(model) ? LEVELS : DEFAULT_ONLY;
}

export function claudeProxyEffort(model: string, level: ThinkingLevel): ThinkingLevel {
  if (!ADAPTIVE_MODELS.has(model)) return 'none';
  return level === 'none' || level === 'minimal' ? 'low' : level === 'xhigh' ? 'max' : level;
}
