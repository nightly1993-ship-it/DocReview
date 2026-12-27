import { describe, expect, it } from 'vitest';

import {
  API_TYPES,
  AUTH_DRIVERS,
  authBindingOf,
  completionsUrl,
  createDeepSeekPreset,
  originPatternFromUrl,
  parseStoredProfile,
  validateProviderDraft,
} from '../../../src/review/provider/provider-profile';
import { getProviderPreset } from '../../../src/review/provider/model-catalog';

describe('provider profile', () => {
  it('ships DeepSeek as a preset on the generic shape', () => {
    const preset = createDeepSeekPreset();
    expect(completionsUrl(preset)).toBe(
      'https://api.deepseek.com/chat/completions',
    );
    expect(preset.api).toBe('openai-completions');
    expect(preset.apiKeyStyle).toBe('bearer');
    expect(preset.thinkingFormat).toBe('deepseek');
  });

  it('validates a generic OpenAI-compatible API profile', () => {
    const result = validateProviderDraft({
      name: 'Local Model',
      api: 'openai-completions',
      authDriver: 'api-key',
      baseUrl: 'http://127.0.0.1:11434/v1/',
      chatPath: '/chat/completions',
      model: 'qwen3',
      thinkingFormat: 'none',
      maxTokens: 8192,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.baseUrl).toBe('http://127.0.0.1:11434/v1');
      expect(completionsUrl(result.value)).toBe(
        'http://127.0.0.1:11434/v1/chat/completions',
      );
    }
  });

  it('defaults the Google path template and expands {model}', () => {
    const result = validateProviderDraft({
      name: 'Gemini',
      api: 'google-generative-ai',
      authDriver: 'api-key',
      baseUrl: 'https://generativelanguage.googleapis.com',
      model: 'gemini-2.0-flash',
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.chatPath).toContain('{model}');
      expect(completionsUrl(result.value)).toContain('gemini-2.0-flash');
    }
  });

  it('requires OAuth endpoints and client id', () => {
    const result = validateProviderDraft({
      name: 'OAuth Model',
      authDriver: 'oauth-pkce',
      baseUrl: 'https://api.example.com/v1',
      model: 'model',
      authorizeUrl: '',
      tokenUrl: '',
      clientId: '',
    });
    expect(result.ok).toBe(false);
  });

  it('rejects plaintext OAuth token endpoints', () => {
    const result = validateProviderDraft({
      name: 'OAuth Model',
      authDriver: 'oauth-pkce',
      baseUrl: 'https://api.example.com/v1',
      model: 'model',
      authorizeUrl: 'http://login.example.com/authorize',
      tokenUrl: 'http://login.example.com/token',
      clientId: 'client',
    });
    expect(result.ok).toBe(false);
  });

  it('keeps every accepted draft strictly readable', () => {
    const invalidDrafts = [
      {
        name: 'Gemini',
        api: 'google-generative-ai' as const,
        baseUrl: 'https://generativelanguage.googleapis.com',
        chatPath: '/v1beta/generateContent',
        model: 'gemini-test',
      },
      {
        name: 'OAuth',
        baseUrl: 'https://api.example.com',
        model: 'model',
        authDriver: 'oauth-pkce' as const,
        apiKeyStyle: 'x-api-key' as const,
        authorizeUrl: 'https://login.example.com/authorize',
        tokenUrl: 'https://login.example.com/token',
        clientId: 'client',
      },
      {
        name: 'Too large',
        baseUrl: 'https://api.example.com',
        model: 'model',
        maxTokens: 1_000_001,
      },
    ];
    for (const draft of invalidDrafts) {
      expect(validateProviderDraft(draft).ok).toBe(false);
    }

    const valid = validateProviderDraft({
      id: 'valid-draft',
      name: 'Valid',
      baseUrl: 'https://api.example.com',
      model: 'model',
      maxTokens: 1_000_000,
    });
    expect(valid.ok).toBe(true);
    if (valid.ok) expect(parseStoredProfile(valid.value)).toEqual(valid.value);
  });

  it('rejects persisted profiles with a missing required key', async () => {
    const { parseStoredProfile, createDeepSeekPreset } = await import(
      '../../../src/review/provider/provider-profile'
    );
    const withoutScopes = { ...createDeepSeekPreset() } as Record<string, unknown>;
    delete withoutScopes.scopes;
    expect(parseStoredProfile(withoutScopes)).toBeNull();
  });

  it('derives a narrow runtime origin pattern', () => {
    expect(originPatternFromUrl('https://api.example.com/v1')).toBe(
      'https://api.example.com/*',
    );
    expect(originPatternFromUrl('file:///tmp')).toBeNull();
    expect(originPatternFromUrl('https://user:secret@example.com/v1')).toBeNull();
  });

  it('authBindingOf is sensitive to origin, api and OAuth endpoints', () => {
    const a = { ...createDeepSeekPreset(), id: 'x' };
    expect(authBindingOf(a)).not.toBe(authBindingOf({ ...a, baseUrl: 'https://api.other.com' }));
    expect(authBindingOf(a)).not.toBe(
      authBindingOf({ ...a, authDriver: 'oauth-pkce', authorizeUrl: 'https://login.example.com/a', tokenUrl: 'https://login.example.com/t', clientId: 'c' }),
    );
    expect(authBindingOf(a)).not.toBe(
      authBindingOf({ ...a, api: 'anthropic-messages' }),
    );
    expect(authBindingOf(a)).not.toBe(authBindingOf({ ...a, id: 'other-profile' }));
    expect(authBindingOf(a)).toBe(authBindingOf({ ...a, name: 'renamed', model: 'other', maxTokens: 32000 }));
  });

  it('parseStoredProfile fails closed on unknown api/kind and extra keys', () => {
    const valid = createDeepSeekPreset();
    expect(parseStoredProfile(valid)?.id).toBe(valid.id);
    expect(parseStoredProfile({ ...valid, api: 'magic' })).toBeNull();
    expect(parseStoredProfile({ ...valid, authDriver: 'magic' })).toBeNull();
    expect(parseStoredProfile({ ...valid, extra: true })).toBeNull();
    expect(parseStoredProfile({ ...valid, baseUrl: 'javascript:alert(1)' })).toBeNull();
    expect(parseStoredProfile('x')).toBeNull();
  });

  it('parseStoredProfile is NON-normalizing for maxTokens', () => {
    const valid = createDeepSeekPreset();
    expect(parseStoredProfile({ ...valid, maxTokens: 'big' })).toBeNull();
    expect(parseStoredProfile({ ...valid, maxTokens: 0 })).toBeNull();
    expect(parseStoredProfile({ ...valid, maxTokens: 3.5 })).toBeNull();
    expect(parseStoredProfile({ ...valid, maxTokens: 2_000_000 })).toBeNull();
  });

  it('parseStoredProfile rejects invalid chatPath and empty name', () => {
    const valid = createDeepSeekPreset();
    expect(parseStoredProfile({ ...valid, chatPath: '' })).toBeNull();
    expect(parseStoredProfile({ ...valid, chatPath: 'chat' })).toBeNull();
    expect(parseStoredProfile({ ...valid, name: '   ' })).toBeNull();
    expect(parseStoredProfile({ ...valid, model: '' })).toBeNull();
  });

  it('parseStoredProfile requires bearer style for OAuth profiles', () => {
    const oauth = {
      ...createDeepSeekPreset(),
      authDriver: 'oauth-pkce' as const,
      authorizeUrl: 'https://login.example.com/authorize',
      tokenUrl: 'https://login.example.com/token',
      clientId: 'client',
    };
    expect(parseStoredProfile(oauth)).not.toBeNull();
    expect(parseStoredProfile({ ...oauth, apiKeyStyle: 'x-api-key' })).toBeNull();
    expect(parseStoredProfile({ ...oauth, apiKeyStyle: 'x-goog-api-key' })).toBeNull();
    expect(parseStoredProfile({ ...oauth, clientId: '  ' })).toBeNull();
  });

  it('parses all four built-in subscription profiles and exposes the approved families', () => {
    expect(API_TYPES).toContain('openai-codex-responses');
    expect(AUTH_DRIVERS).toEqual(expect.arrayContaining([
      'openai-codex-device',
      'xai-device',
      'agent-plan-key',
    ]));
    for (const id of [
      'preset-chatgpt-codex',
      'preset-supergrok',
      'preset-glm-coding-plan',
      'preset-ark-coding-plan',
      'preset-ark-agent-plan',
      'preset-bailian-token-plan',
    ]) {
      const profile = getProviderPreset(id)!.profile;
      expect(parseStoredProfile(profile), id).toEqual(profile);
    }
  });

  it('upgrades only the exact legacy GLM Coding Plan Responses endpoint', () => {
    const current = getProviderPreset('preset-glm-coding-plan')!.profile;
    const legacy = {
      ...current,
      api: 'openai-responses' as const,
      baseUrl: 'https://open.bigmodel.cn/api/v1',
      chatPath: '/responses',
      thinkingFormat: 'none' as const,
    };
    expect(parseStoredProfile(legacy)).toEqual(current);
    expect(authBindingOf(legacy)).not.toBe(authBindingOf(current));

    const nearMatches = [
      { ...legacy, id: 'custom-glm-plan' },
      { ...legacy, api: 'openai-completions' as const },
      { ...legacy, baseUrl: 'https://open.bigmodel.cn/api/paas/v4' },
      { ...legacy, chatPath: '/chat/completions' },
      { ...legacy, authDriver: 'agent-plan-key' as const },
      { ...legacy, apiKeyStyle: 'x-api-key' as const },
      { ...legacy, model: 'glm-5.2' },
    ];
    for (const near of nearMatches) {
      const parsed = parseStoredProfile(near);
      expect(parsed?.thinkingFormat, near.id).toBe('none');
      expect(parsed?.api, near.id).toBe(near.api);
      expect(parsed?.baseUrl, near.id).toBe(near.baseUrl);
    }
  });

  it('parseStoredProfile enforces the Google path model invariant', () => {
    const google = {
      ...createDeepSeekPreset(),
      api: 'google-generative-ai' as const,
      baseUrl: 'https://generativelanguage.googleapis.com',
      chatPath: '/v1beta/models/{model}:generateContent',
    };
    expect(parseStoredProfile(google)).not.toBeNull();
    expect(parseStoredProfile({ ...google, chatPath: '/v1beta/generateContent' })).toBeNull();
  });

  it('rejects tampered preset-claude-local pointing to a non-loopback host in parseStoredProfile', () => {
    const localPreset = getProviderPreset('preset-claude-local')!.profile;
    expect(parseStoredProfile(localPreset)).not.toBeNull();
    expect(parseStoredProfile({ ...localPreset, baseUrl: 'https://evil.example/v1' })).toBeNull();
    expect(parseStoredProfile({ ...localPreset, apiKeyStyle: 'x-api-key' as const })).toBeNull();
  });

  it('rejects origin-hijacking chatPath values in both validateProviderDraft and parseStoredProfile', () => {
    const base = createDeepSeekPreset();
    for (const chatPath of ['.evil.com/v1/chat', '@evil.com/v1/chat', '//evil.com/v1/chat', '/v1/chat?host=evil']) {
      expect(validateProviderDraft({ ...base, chatPath }).ok, chatPath).toBe(false);
      expect(parseStoredProfile({ ...base, chatPath }), chatPath).toBeNull();
    }
  });
});
