import { describe, expect, it } from 'vitest';
import {
  captureSecretSubmission,
  clearSecretDraftState,
  createSecretDraftState,
  isSecretSubmissionValid,
  matchesSubmittedPersistedBinding,
  transitionSecretDraft,
  updateSecretDraftValue,
  visibleSecretDraftValue,
} from '../../src/ui/secret-draft';
import {
  createDeepSeekPreset,
  validateProviderDraft,
  type ProviderProfile,
} from '../../src/review/provider/provider-profile';

const deepseek = createDeepSeekPreset();

const moonshot: ProviderProfile = {
  ...deepseek,
  id: 'preset-moonshot',
  name: 'Moonshot (Kimi)',
  baseUrl: 'https://api.moonshot.cn/v1',
  model: 'kimi-k2.5',
  thinkingFormat: 'none',
};

const emptyCustom: ProviderProfile = {
  id: '',
  name: '',
  api: 'openai-completions',
  baseUrl: 'https://',
  chatPath: '/chat/completions',
  model: '',
  authDriver: 'api-key',
  apiKeyStyle: 'bearer',
  thinkingFormat: 'none',
  maxTokens: 16384,
  authorizeUrl: '',
  tokenUrl: '',
  clientId: '',
  scopes: '',
};

describe('secret draft ownership and binding (W01)', () => {
  it('clears an unsaved key when switching providers (dropdown / vendor card / reload)', () => {
    let state = createSecretDraftState();
    state = updateSecretDraftValue(state, 'synthetic-moonshot-secret', moonshot);
    expect(visibleSecretDraftValue(state, moonshot)).toBe('synthetic-moonshot-secret');
    // Even if a stale state were rendered against another profile, it is hidden and refused.
    expect(visibleSecretDraftValue(state, deepseek)).toBe('');
    expect(captureSecretSubmission(state, deepseek)).toEqual({ ok: false });

    const switched = transitionSecretDraft(state, moonshot, deepseek);
    expect(switched.value).toBe('');
    expect(switched.owner).toBeNull();
    expect(switched.editToken).toBeGreaterThan(state.editToken);
    expect(visibleSecretDraftValue(switched, deepseek)).toBe('');

    const captured = captureSecretSubmission(switched, deepseek);
    expect(captured).toMatchObject({ ok: true, submission: { hasSecret: false, secret: '' } });
  });

  it('clears the typed key when endpoint or auth binding fields change, while preserving it for model/name edits', () => {
    let state = createSecretDraftState();
    state = updateSecretDraftValue(state, 'synthetic-key', moonshot);

    // Non-binding edits keep the bound secret intact on the same profile.
    const renamed = { ...moonshot, name: 'Kimi 备注', model: 'kimi-k2-thinking', maxTokens: 32768 };
    const afterRename = transitionSecretDraft(state, moonshot, renamed);
    expect(afterRename).toBe(state);
    expect(visibleSecretDraftValue(afterRename, renamed)).toBe('synthetic-key');
    expect(captureSecretSubmission(afterRename, renamed)).toMatchObject({
      ok: true,
      submission: { hasSecret: true, secret: 'synthetic-key', draftId: moonshot.id },
    });

    // Endpoint / path / protocol / auth / key-style changes clear the secret immediately.
    for (const mutated of [
      { ...moonshot, baseUrl: 'https://evil.example/v1' },
      { ...moonshot, chatPath: '/other/completions' },
      { ...moonshot, api: 'anthropic-messages' as const },
      { ...moonshot, authDriver: 'agent-plan-key' as const },
      { ...moonshot, apiKeyStyle: 'x-api-key' as const },
    ]) {
      const next = transitionSecretDraft(state, moonshot, mutated);
      expect(next.value).toBe('');
      expect(next.owner).toBeNull();
      expect(next.editToken).toBeGreaterThan(state.editToken);
      expect(visibleSecretDraftValue(next, mutated)).toBe('');
    }
  });

  it('invalidates an in-flight submission if the draft switches, deletes, or reloads during permission wait', () => {
    let state = createSecretDraftState();
    state = updateSecretDraftValue(state, 'synthetic-moonshot-secret', moonshot);
    const captured = captureSecretSubmission(state, moonshot);
    expect(captured.ok).toBe(true);
    if (!captured.ok) return;

    // Still valid when untouched on the same profile.
    expect(isSecretSubmissionValid(captured.submission, state, moonshot)).toBe(true);

    // Switching to another profile while waiting for permissions invalidates the submission.
    const afterSwitch = transitionSecretDraft(state, moonshot, deepseek);
    expect(isSecretSubmissionValid(captured.submission, afterSwitch, deepseek)).toBe(false);

    // Deleting / force-reloading even back to the same profile invalidates via editToken.
    const afterForceReset = clearSecretDraftState(state);
    expect(isSecretSubmissionValid(captured.submission, afterForceReset, moonshot)).toBe(false);

    // Changing endpoint while keeping same profile id invalidates.
    const changedUrl = { ...moonshot, baseUrl: 'https://other.example/v1' };
    expect(isSecretSubmissionValid(captured.submission, state, changedUrl)).toBe(false);
  });

  it('supports creating a new custom profile, saving its key, and checking persisted binding', () => {
    let state = createSecretDraftState();
    let draft: ProviderProfile = emptyCustom;
    const withUrl: ProviderProfile = { ...draft, baseUrl: 'https://custom.example/v1/' };
    state = transitionSecretDraft(state, draft, withUrl);
    draft = withUrl;
    const withMeta: ProviderProfile = { ...draft, name: '自定义接口', model: 'custom-m1' };
    state = transitionSecretDraft(state, draft, withMeta);
    draft = withMeta;
    state = updateSecretDraftValue(state, 'synthetic-custom-key', draft);

    const parsed = validateProviderDraft(draft);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const captured = captureSecretSubmission(state, draft);
    expect(captured.ok).toBe(true);
    if (!captured.ok) return;
    expect(captured.submission.hasSecret).toBe(true);
    expect(isSecretSubmissionValid(captured.submission, state, draft)).toBe(true);

    // Newly persisted profile receives an assigned id while keeping the normalized binding.
    const saved: ProviderProfile = { ...parsed.value, id: 'custom-123456' };
    expect(matchesSubmittedPersistedBinding(parsed.value, saved)).toBe(true);
    // Persisted profile pointing elsewhere is rejected.
    expect(matchesSubmittedPersistedBinding(parsed.value, { ...saved, baseUrl: 'https://other.example/v1' })).toBe(false);
    // Existing profile with mismatched id is rejected.
    expect(matchesSubmittedPersistedBinding(moonshot, { ...moonshot, id: deepseek.id })).toBe(false);
  });

  it('allows leaving the key blank on the same profile to keep existing credentials intact', () => {
    const state = createSecretDraftState();
    const captured = captureSecretSubmission(state, deepseek);
    expect(captured).toMatchObject({
      ok: true,
      submission: { hasSecret: false, secret: '', draftId: deepseek.id },
    });
    if (!captured.ok) return;
    expect(isSecretSubmissionValid(captured.submission, state, deepseek)).toBe(true);
  });
});
