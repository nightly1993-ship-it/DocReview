import { describe, expect, it } from 'vitest';
import { createDeepSeekPreset } from '../../src/review/provider/provider-profile';
import { reconcileProfileDraft } from '../../src/ui/profile-draft';

describe('reconcileProfileDraft (multi-tab settings sync)', () => {
  it('merges a non-conflicting remote model switch with a local maxTokens edit', () => {
    const base = { ...createDeepSeekPreset(), model: 'deepseek-flash', maxTokens: 131072 };
    const draft = { ...base, maxTokens: 65536 };
    const latest = { ...base, model: 'deepseek-v4-pro' };

    const result = reconcileProfileDraft(base, draft, latest);
    expect(result.conflicts).toEqual([]);
    expect(result.authBindingChanged).toBe(false);
    expect(result.merged.model).toBe('deepseek-v4-pro');
    expect(result.merged.maxTokens).toBe(65536);
  });

  it('reports a conflict when both tabs changed the same field to different values', () => {
    const base = { ...createDeepSeekPreset(), model: 'deepseek-flash', maxTokens: 131072 };
    const draft = { ...base, model: 'deepseek-chat' };
    const latest = { ...base, model: 'deepseek-v4-pro' };

    const result = reconcileProfileDraft(base, draft, latest);
    expect(result.conflicts).toEqual(['model']);
    expect(result.merged.model).toBe('deepseek-chat');
  });

  it('handles equal compat objects without spurious conflict and detects authBindingChanged', () => {
    const base = { ...createDeepSeekPreset(), compat: { stream: true, jsonMode: false } };
    const draft = { ...base, maxTokens: 65536, compat: { jsonMode: false, stream: true } };
    const latest = { ...base, baseUrl: 'https://other.example.com' };

    const result = reconcileProfileDraft(base, draft, latest);
    expect(result.conflicts).toEqual([]);
    expect(result.authBindingChanged).toBe(true);
    expect(result.merged.baseUrl).toBe('https://other.example.com');
    expect(result.merged.maxTokens).toBe(65536);
  });
});
