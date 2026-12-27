import { expect, it, vi } from 'vitest';
import { codexModelsUrl, configuredModelsUrl, parseCodexModelsResponse, parseConfiguredModelsResponse, runModelsDiscovery } from '../../../src/review/provider/model-discovery';
import { createModelDiscoveryCache, parseDiscoveryFailure } from '../../../src/review/provider/model-discovery-cache';
import { getProviderPreset } from '../../../src/review/provider/model-catalog';
import { authBindingOf, validateProviderDraft } from '../../../src/review/provider/provider-profile';
import { profileForSelection } from '../../../src/review/provider/vendor-catalog';
import { resolveDiscoveryCredential } from '../../../src/review/provider/discovery-credential';
import type { StoredCredential } from '../../../src/review/provider/provider-store';

it('uses the actual client version and filters hidden account entries without reordering', () => {
  expect(codexModelsUrl('2.1.57')).toBe('https://chatgpt.com/backend-api/codex/models?client_version=2.1.57');
  expect(() => codexModelsUrl('2.1.57&other=1')).toThrow();
  expect(parseCodexModelsResponse(JSON.stringify({ models: [
    { slug: 'gpt-6.1-sol', display_name: 'GPT-6.1 Sol', visibility: 'list' },
    { slug: 'memory4-dream', display_name: 'Memory', visibility: 'hide' },
    { slug: 'gpt-6-astra', display_name: 'GPT-6 Astra', visibility: 'list' },
    { slug: 'gpt-reserve', display_name: 'Reserve', visibility: 'hide' },
  ] }))).toEqual({ ok: true, models: [{ id: 'gpt-6.1-sol', label: 'GPT-6.1 Sol' }, { id: 'gpt-6-astra', label: 'GPT-6 Astra' }] });
});

it.each([
  ['preset-openai', 'https://api.openai.com/v1/models'],
  ['preset-anthropic', 'https://api.anthropic.com/v1/models?limit=1000'],
  ['preset-gemini', 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000'],
  ['preset-deepseek', 'https://api.deepseek.com/models'],
  ['preset-xai-api', 'https://api.x.ai/v1/models'],
  ['preset-kimi', 'https://api.moonshot.cn/v1/models'],
  ['preset-minimax', 'https://api.minimax.io/v1/models'],
  ['preset-openrouter', 'https://openrouter.ai/api/v1/models'],
  ['preset-bailian-token-plan', 'https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/models'],
  ['preset-claude-local', 'http://127.0.0.1:8317/v1/models'],
])('derives the documented or local compatible list route for %s', (id, url) => {
  expect(configuredModelsUrl(getProviderPreset(id)!.profile)).toBe(url);
});

it('filters Bailian Token Plan non-chat models during manual model refresh sync', async () => {
  const profile = getProviderPreset('preset-bailian-token-plan')!.profile;
  const url = configuredModelsUrl(profile)!;
  expect(url).toBe('https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/models');
  const payload = JSON.stringify({
    object: 'list',
    has_more: null,
    data: [
      { id: 'auto', object: 'model', created: 1735000000, owned_by: 'system' },
      { id: 'qwen4-max', object: 'model', created: 1735000000, owned_by: 'system' },
      { id: 'qwen3.8-max', object: 'model', created: 1735000000, owned_by: 'system' },
      { id: 'deepseek-v4.1-flash', object: 'model', created: 1735000000, owned_by: 'system' },
      { id: 'glm-5.3', object: 'model', created: 1735000000, owned_by: 'system' },
      { id: 'kimi-k3.1-pro', object: 'model', created: 1735000000, owned_by: 'system' },
      { id: 'MiniMax-M2.5', object: 'model', created: 1735000000, owned_by: 'system' },
      { id: 'qwen4.5-new', object: 'model', created: 1735000000, owned_by: 'system' },
      { id: 'decision-model', object: 'model', owned_by: 'system' },
      { id: 'qwen-image-3.0-pro', object: 'model', owned_by: 'system' },
      { id: 'wan2.7-image', object: 'model', owned_by: 'system' },
      { id: 'wan2.6-t2v', object: 'model', owned_by: 'system' },
      { id: 'wan3.0-video', object: 'model', owned_by: 'system' },
      { id: 'happyhorse-1.1-t2v', object: 'model', owned_by: 'system' },
      { id: 'happywan', object: 'model', owned_by: 'system' },
      { id: 'qwen-audio-3.0-realtime-plus', object: 'model', owned_by: 'system' },
      { id: 'qwen3-asr-flash', object: 'model', owned_by: 'system' },
      { id: 'cosyvoice-v3', object: 'model', owned_by: 'system' },
      { id: 'paraformer-v2', object: 'model', owned_by: 'system' },
      { id: 'qwen-vl-ocr', object: 'model', owned_by: 'system' },
      { id: 'text-embedding-v4', object: 'model', owned_by: 'system' },
      { id: 'gte-rerank', object: 'model', owned_by: 'system' },
    ],
  });
  const getJson = vi.fn(async () => ({ status: 200, bodyText: payload }));
  const result = await runModelsDiscovery({
    url,
    pagination: 'openai',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer sk-sp-test' },
    parse: body => parseConfiguredModelsResponse(body, profile),
    hasOriginPermission: async target => new URL(target).origin === 'https://token-plan.cn-beijing.maas.aliyuncs.com',
    getJson,
  });
  expect(result).toEqual({
    ok: true,
    pageCount: 1,
    truncated: false,
    models: [
      { id: 'auto', label: 'auto' },
      { id: 'qwen4-max', label: 'qwen4-max' },
      { id: 'qwen3.8-max', label: 'qwen3.8-max' },
      { id: 'deepseek-v4.1-flash', label: 'deepseek-v4.1-flash' },
      { id: 'glm-5.3', label: 'glm-5.3' },
      { id: 'kimi-k3.1-pro', label: 'kimi-k3.1-pro' },
      { id: 'MiniMax-M2.5', label: 'MiniMax-M2.5' },
      { id: 'qwen4.5-new', label: 'qwen4.5-new' },
    ],
  });
  expect(getJson).toHaveBeenCalledWith({
    url: 'https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/models',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer sk-sp-test' },
    timeoutMs: 30_000,
  });
});

it('preserves newest-first ordering and filters declared non-text or retired models', () => {
  const profile = getProviderPreset('preset-anthropic')!.profile;
  expect(parseConfiguredModelsResponse(JSON.stringify({ data: [
    { id: 'z-new', display_name: 'Newest' }, { id: 'a-old' },
    { id: 'not-a-chat-model', output_modalities: ['image'] }, { id: 'retired', lifecycle: 'retired' },
  ] }), profile)).toEqual({ ok: true, models: [{ id: 'z-new', label: 'Newest' }, { id: 'a-old', label: 'a-old' }] });
});

it.each([[401, 'unauthorized'], [403, 'forbidden'], [404, 'endpoint-unsupported'], [405, 'endpoint-unsupported'], [429, 'rate-limited'], [503, 'service-unavailable'], [400, 'http-error']])('surfaces HTTP %s without leaking upstream errors', async (status, error) => {
  const result = await runModelsDiscovery({ url: 'https://example.test/models', headers: {},
    hasOriginPermission: async () => true, parse: () => ({ ok: false }),
    getJson: async () => ({ status: Number(status), bodyText: 'sensitive upstream text' }) });
  expect(result).toEqual({ ok: false, error });
  expect(parseDiscoveryFailure({ ok: false, error: 'unauthorized', detail: error })).toBe(error);
});

it('manual refresh bypasses TTL, reports unchanged lists, retries errors and rejects injected detail', async () => {
  const value = { ok: true, models: [{ id: 'm', label: 'M' }] };
  const fetch = vi.fn().mockResolvedValueOnce(value).mockResolvedValueOnce(value)
    .mockResolvedValueOnce({ ok: false, error: 'unauthorized', detail: 'rate-limited' }).mockResolvedValueOnce(value);
  const cache = createModelDiscoveryCache(fetch);
  cache.sync(new Map([['id', 'binding']]));
  expect(await cache.load('id')).toMatchObject({ unchanged: false });
  expect(await cache.load('id', true)).toMatchObject({ unchanged: true });
  expect(await cache.load('id', true)).toMatchObject({ value: null, error: 'rate-limited' });
  expect(await cache.load('id', true)).toMatchObject({ value, unchanged: true });
  expect(fetch).toHaveBeenCalledTimes(4);
  expect(parseDiscoveryFailure({ ok: false, error: 'unauthorized', detail: 'secret' })).toBe('response-invalid');
  expect(parseDiscoveryFailure({ ok: false, error: 'unauthorized', token: 'secret' })).toBe('response-invalid');
  expect(parseDiscoveryFailure({ get ok() { throw new Error('must not read'); } })).toBe('response-invalid');
});

it('refreshes the requested OAuth profile and uses its rotated credential generation', async () => {
  const profile = { ...getProviderPreset('preset-supergrok')!.profile };
  let record: StoredCredential = { value: 'old', refresh: 'refresh', expires: 1, generation: 1, binding: authBindingOf(profile) };
  const store = { getCredentialRecord: vi.fn(async () => record), updateOAuthAccess: vi.fn(async () => {
    record = { ...record, value: 'new', generation: 2, expires: Date.now() + 3600_000 }; return true;
  }) };
  const post = vi.fn(async () => ({ status: 200, bodyText: '{"access_token":"new","expires_in":3600}' }));
  expect(await resolveDiscoveryCredential(store, profile, post)).toMatchObject({ value: 'new', generation: 2 });
  expect(store.getCredentialRecord).toHaveBeenCalledWith(profile.id);
  expect(post).toHaveBeenCalledOnce();
  expect(await resolveDiscoveryCredential(store, profile, post)).toMatchObject({ value: 'new' });
  expect(post).toHaveBeenCalledOnce();
});

it('rejects failed refresh and a different account installed during refresh', async () => {
  const profile = getProviderPreset('preset-supergrok')!.profile;
  const record = { value: 'old', refresh: 'refresh', expires: 1, generation: 1, binding: authBindingOf(profile) };
  const store = { getCredentialRecord: vi.fn().mockResolvedValue(record), updateOAuthAccess: vi.fn(async () => true) };
  expect(await resolveDiscoveryCredential(store, profile, async () => ({ status: 401, bodyText: '' }))).toBeNull();
  store.getCredentialRecord.mockResolvedValueOnce(record).mockResolvedValueOnce({ ...record, value: 'other-account', generation: 3 });
  expect(await resolveDiscoveryCredential(store, profile, async () => ({ status: 200, bodyText: '{"access_token":"new","expires_in":3600}' }))).toBeNull();
});

it('keeps Claude proxy access loopback-only and preserves the configured port on model selection', () => {
  const preset = getProviderPreset('preset-claude-local')!;
  expect(validateProviderDraft(preset.profile).ok).toBe(true);
  for (const baseUrl of ['https://remote.test/v1', 'http://127.0.0.1.remote.test/v1', 'http://user:secret@127.0.0.1:8317/v1']) {
    expect(validateProviderDraft({ ...preset.profile, baseUrl }).ok).toBe(false);
  }
  const current = { ...preset.profile, baseUrl: 'http://127.0.0.1:9999/v1' };
  const next = profileForSelection(preset, 'claude-future', current)!;
  expect(next.baseUrl).toBe(current.baseUrl);
  expect(authBindingOf(next)).toBe(authBindingOf(current));
  expect(next.model).toBe('claude-future');
});
