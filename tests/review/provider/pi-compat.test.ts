import { describe, expect, it, vi } from 'vitest';
import { API_ADAPTERS, chatIncompleteDetail, codexSseOutputText, consumeCompletionsSseData, createCompletionsSseAssembly, usesCompletionsSse } from '../../../src/review/provider/api-adapters';
import { authBindingOf, createDeepSeekPreset, parseStoredProfile, validateProviderDraft, type ProviderProfile } from '../../../src/review/provider/provider-profile';
import { configuredModelsUrl, parseConfiguredModelsResponse, runModelsDiscovery } from '../../../src/review/provider/model-discovery';
import { getProviderPreset, profileForPresetModel } from '../../../src/review/provider/model-catalog';
import { settingsFieldsFor } from '../../../src/review/provider/settings-fields';

const request = { requestId: 'fixture', text: '测试正文。', profile: 'official-v1' as const, locale: 'zh-CN' as const };
const answer = JSON.stringify({ schemaVersion: 1, issues: [] });
const custom = (): ProviderProfile => ({ ...createDeepSeekPreset(), id: 'custom', baseUrl: 'https://model.example/v1', thinkingFormat: 'none' });

describe('explicit protocol compatibility', () => {
  it('preserves old profiles and round-trips new settings without rebinding credentials', () => {
    const old = custom(), next = { ...old, compat: { maxTokensField: 'max_completion_tokens' as const, stream: true, jsonMode: false, temperature: false } };
    expect(parseStoredProfile(old)).toEqual(old);
    expect(parseStoredProfile(next)).toEqual(next);
    expect(validateProviderDraft(next)).toEqual({ ok: true, value: next });
    expect(authBindingOf(next)).toBe(authBindingOf(old));
  });
  it.each([null, [], { stream: 'true' }, { jsonMode: 0 }, { headers: {} }, { maxTokensField: 'token' }, { secret: 'never' }])('rejects invalid compatibility data %j', compat => {
    const value = { ...custom(), compat };
    expect(parseStoredProfile(value)).toBeNull();
    expect(validateProviderDraft(value as unknown as ProviderProfile).ok).toBe(false);
  });
  it('rejects getter-based overrides without executing the getter', () => {
    const getter = vi.fn();
    const compat = Object.defineProperty({}, 'stream', { enumerable: true, get: getter });
    expect(parseStoredProfile({ ...custom(), compat })).toBeNull();
    expect(getter).not.toHaveBeenCalled();
  });
  it('rejects protocol-inapplicable stored overrides', () => {
    expect(parseStoredProfile({ ...custom(), api: 'anthropic-messages', compat: { stream: true } })).toBeNull();
  });
  it('applies overrides equally to review and chat and exposes settings even with thinking off', () => {
    const p = { ...custom(), compat: { maxTokensField: 'max_completion_tokens' as const, jsonMode: false, temperature: false, stream: true } };
    const a = API_ADAPTERS[p.api];
    const review = JSON.parse(a.buildReviewBody(p, 'none', request));
    const chat = JSON.parse(a.buildChatBody(p, 'none', [{ role: 'user', content: 'hi' }]));
    for (const body of [review, chat]) {
      expect(body).toMatchObject({ model: p.model, stream: true, max_completion_tokens: p.maxTokens });
      for (const key of ['temperature', 'max_tokens', 'response_format', 'compat']) expect(body).not.toHaveProperty(key);
    }
    expect(usesCompletionsSse(p)).toBe(true);
    expect(settingsFieldsFor(p)).toEqual(expect.arrayContaining(['protocol-compat', 'thinking-format', 'max-tokens']));
  });
  it('retains the required GLM and DeepSeek stream paths when optional streaming is disabled', () => {
    for (const p of [createDeepSeekPreset(), getProviderPreset('preset-glm-coding-plan')!.profile]) {
      expect(usesCompletionsSse({ ...p, compat: { stream: false } })).toBe(true);
    }
  });
  it('sends OpenAI-compatible reasoning with its token field and avoids unsupported temperature defaults', () => {
    const p = { ...custom(), thinkingFormat: 'openai' as const };
    const body = JSON.parse(API_ADAPTERS[p.api].buildReviewBody(p, 'high', request));
    expect(body).toMatchObject({ reasoning_effort: 'high', max_completion_tokens: p.maxTokens });
    expect(body).not.toHaveProperty('temperature');
    expect(body).not.toHaveProperty('max_tokens');
  });
  it('uses OpenRouter reasoning independently of OpenAI parameter names', () => {
    const p = { ...custom(), thinkingFormat: 'openrouter' as const };
    const a = API_ADAPTERS[p.api];
    expect(JSON.parse(a.buildReviewBody(p, 'high', request))).toMatchObject({ reasoning: { effort: 'high' } });
    expect(JSON.parse(a.buildChatBody(p, 'none', []))).toMatchObject({ reasoning: { enabled: false } });
  });
});

describe('complete answers only', () => {
  it.each([
    ['openai-completions', { choices: [{ finish_reason: 'length', message: { content: answer } }] }],
    ['openai-responses', { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output: [{ type: 'message', content: [{ type: 'output_text', text: answer }] }] }],
    ['anthropic-messages', { stop_reason: 'max_tokens', content: [{ type: 'text', text: answer }] }],
    ['google-generative-ai', { candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: answer }] } }] }],
  ] as const)('rejects valid but truncated review JSON from %s', (api, body) => {
    expect(API_ADAPTERS[api].extractReview(JSON.stringify(body))).toEqual({ ok: false, detail: 'length-cap' });
    expect(API_ADAPTERS[api].extractChat(JSON.stringify(body))).toBeUndefined();
  });
  it.each([
    ['openai-completions', { choices: [{ finish_reason: 'length', message: { content: answer } }] }, 'length-cap'],
    ['openai-completions', { choices: [{ finish_reason: 'content_filter', message: { content: answer } }] }, 'completion-incomplete'],
    ['openai-responses', { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output: [] }, 'length-cap'],
    ['anthropic-messages', { stop_reason: 'max_tokens', content: [] }, 'length-cap'],
    ['google-generative-ai', { candidates: [{ finishReason: 'SAFETY' }] }, 'completion-incomplete'],
    ['openai-completions', { choices: [{ finish_reason: 'stop', message: { content: '' } }] }, undefined],
  ] as const)('says why a %s chat answer is missing (audit A-09)', (api, body, detail) => {
    expect(chatIncompleteDetail(api, JSON.stringify(body))).toBe(detail);
  });
  it('says why a raw Codex chat stream is missing (audit A-09)', () => {
    const incomplete = `data: ${JSON.stringify({ type: 'response.incomplete', response: { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } } })}\n\n`;
    expect(chatIncompleteDetail('openai-codex-responses', incomplete)).toBe('length-cap');
    expect(chatIncompleteDetail('openai-codex-responses', 'data: {"type":"error"}\n\n')).toBe('completion-incomplete');
  });
  it.each([
    ['length', undefined], ['content_filter', undefined], ['stop', answer],
  ])('takes a raw completions stream only when it finished with stop: %s (audit A-09)', (finish, expected) => {
    const sse = `data: ${JSON.stringify({ choices: [{ delta: { content: answer }, finish_reason: finish }] })}\n\ndata: [DONE]\n\n`;
    expect(API_ADAPTERS['openai-completions'].extractChat(sse)?.text).toBe(expected);
  });
  it('does not take a raw completions stream that only says [DONE] or reports an error (audit A-09)', () => {
    const chunk = `data: ${JSON.stringify({ choices: [{ delta: { content: answer } }] })}\n\n`;
    expect(API_ADAPTERS['openai-completions'].extractChat(`${chunk}data: [DONE]\n\n`)).toBeUndefined();
    const errored = `${chunk}data: ${JSON.stringify({ error: { message: 'x' } })}\n\ndata: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`;
    expect(API_ADAPTERS['openai-completions'].extractChat(errored)).toBeUndefined();
  });
  it('does not take a Codex stream that ends with [DONE] but no response.completed (audit A-09)', () => {
    const delta = `data: ${JSON.stringify({ type: 'response.output_text.delta', delta: answer })}\n\n`;
    expect(codexSseOutputText(`${delta}data: [DONE]\n\n`)).toBeUndefined();
  });
  it.each(['tool_use', 'refusal', 'pause_turn'])('does not accept Anthropic %s as a completed review', stop_reason => {
    expect(API_ADAPTERS['anthropic-messages'].extractReview(JSON.stringify({ stop_reason, content: [{ type: 'text', text: answer }] })).ok).toBe(false);
  });
  it('does not turn reasoning-only content into an answer', () => {
    const body = JSON.stringify({ choices: [{ finish_reason: 'stop', message: { reasoning_content: answer, content: '' } }] });
    expect(API_ADAPTERS['openai-completions'].extractReview(body).ok).toBe(false);
    expect(API_ADAPTERS['openai-completions'].extractChat(body)).toBeUndefined();
  });
  it('rejects stream errors even if a terminal marker follows', () => {
    const state = createCompletionsSseAssembly();
    consumeCompletionsSseData(state, JSON.stringify({ error: { message: 'synthetic' } }));
    consumeCompletionsSseData(state, '[DONE]');
    expect(state.malformed).toBe(true);
  });
  it('does not accept incomplete Codex deltas followed by DONE', () => {
    const body = `data: ${JSON.stringify({ type: 'response.output_text.delta', delta: answer })}\n\ndata: {"type":"response.incomplete"}\n\ndata: [DONE]\n\n`;
    expect(API_ADAPTERS['openai-codex-responses'].extractReview(body).ok).toBe(false);
  });
  it('disables server-side storage for normal Responses review and chat', () => {
    const p = { ...custom(), api: 'openai-responses' as const };
    expect(JSON.parse(API_ADAPTERS[p.api].buildReviewBody(p, 'none', request)).store).toBe(false);
    expect(JSON.parse(API_ADAPTERS[p.api].buildChatBody(p, 'none', [])).store).toBe(false);
  });
});

describe('configured same-origin model discovery', () => {
  it.each([
    ['preset-openai', 'https://api.openai.com/v1/models'],
    ['preset-anthropic', 'https://api.anthropic.com/v1/models?limit=1000'],
    ['preset-gemini', 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000'],
    ['preset-deepseek', 'https://api.deepseek.com/models'],
    ['preset-openrouter', 'https://openrouter.ai/api/v1/models'],
    ['preset-glm-coding-plan', 'https://open.bigmodel.cn/api/coding/paas/v4/models'],
    ['preset-bailian-token-plan', 'https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/models'],
  ])('derives %s without adding an origin', (id, url) => {
    expect(configuredModelsUrl(getProviderPreset(id)!.profile)).toBe(url);
  });
  it('does not guess unknown routes or forward a query string', () => {
    expect(configuredModelsUrl({ ...custom(), chatPath: '/unknown' })).toBeNull();
    expect(configuredModelsUrl({ ...custom(), chatPath: '/chat/completions?key=secret' })).toBeNull();
  });
  it('filters non-chat types, deduplicates, and retains the selected model within the cap', () => {
    const p = { ...custom(), model: 'zz-selected' };
    const data = [...Array.from({ length: 600 }, (_, i) => ({ id: `chat-${i}` })), { id: p.model },
      { id: 'chat-1' }, { id: 'text-embedding-3-large' }, { id: 'image-only', architecture: { output_modalities: ['image'] } }];
    const result = parseConfiguredModelsResponse(JSON.stringify({ data }), p);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.models).toHaveLength(512);
      expect(result.models[0]!.id).toBe('chat-0');
      expect(result.models.at(-1)!.id).toBe(p.model);
      expect(new Set(result.models.map(m => m.id)).size).toBe(512);
      expect(result.models.some(m => /embedding|image-only/.test(m.id))).toBe(false);
    }
  });
  it('requires Google generateContent support and strips the models prefix', () => {
    const p = getProviderPreset('preset-gemini')!.profile;
    expect(parseConfiguredModelsResponse(JSON.stringify({ models: [
      { name: 'models/gemini-2.5-flash', displayName: 'Gemini', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/embedding', supportedGenerationMethods: ['embedContent'] },
    ] }), p)).toEqual({ ok: true, models: [{ id: 'gemini-2.5-flash', label: 'Gemini' }] });
  });
  it.each(['before', 'after'])('rejects credential changes %s the request', async stage => {
    const getJson = vi.fn(async () => ({ status: 200, bodyText: '{"data":[{"id":"model"}]}' }));
    const isCurrent = vi.fn().mockResolvedValueOnce(stage === 'after').mockResolvedValue(false);
    const result = await runModelsDiscovery({ url: 'https://model.example/models', headers: {},
      parse: body => parseConfiguredModelsResponse(body, custom()), hasOriginPermission: async () => true, isCurrent, getJson });
    expect(result).toEqual({ ok: false, error: 'credential-changed' });
    expect(getJson).toHaveBeenCalledTimes(stage === 'before' ? 0 : 1);
  });
});


it('applies per-model compatibility data without carrying completion-only options into Responses', () => {
  const preset = getProviderPreset('preset-openrouter')!;
  const customPreset = { ...preset, profile: { ...preset.profile, compat: { stream: true } }, models: [
    { id: 'a', label: 'A', compat: { maxTokensField: 'max_completion_tokens' as const } },
    { id: 'b', label: 'B', api: 'openai-responses' as const, chatPath: '/responses' },
  ] };
  expect(profileForPresetModel(customPreset, 'a')?.compat).toEqual({ maxTokensField: 'max_completion_tokens' });
  expect(profileForPresetModel(customPreset, 'b')).not.toHaveProperty('compat');
});

describe('current vendor request compatibility', () => {
  it.each(['preset-kimi', 'preset-minimax'])('uses streaming and the current completion budget field for %s', id => {
    const p = getProviderPreset(id)!.profile;
    const a = API_ADAPTERS[p.api];
    for (const wire of [a.buildReviewBody(p, 'high', request), a.buildChatBody(p, 'high', [])]) {
      const body = JSON.parse(wire);
      expect(body).toMatchObject({ max_completion_tokens: 131072, stream: true });
      expect(body).not.toHaveProperty('max_tokens');
      if (id === 'preset-kimi') expect(body).not.toHaveProperty('temperature');
    }
    expect(usesCompletionsSse(p)).toBe(true);
    expect(validateProviderDraft(p).ok).toBe(true);
  });
  it.each(['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-fable-5-1'])('uses adaptive effort without rejected manual budgets for %s', model => {
    const p = profileForPresetModel(getProviderPreset('preset-anthropic')!, model)!;
    const a = API_ADAPTERS[p.api];
    for (const [level, effort] of [['none','low'],['minimal','low'],['low','low'],['medium','medium'],['high','high'],['xhigh','high'],['max','high']] as const) {
      for (const wire of [a.buildReviewBody(p,level,request), a.buildChatBody(p,level,[])]) {
        expect(JSON.parse(wire)).toMatchObject({ thinking: { type: 'adaptive' }, output_config: { effort } });
        expect(JSON.parse(wire).thinking).not.toHaveProperty('budget_tokens');
      }
    }
    expect(parseStoredProfile(p)).toEqual(p);
  });
  it('retains Haiku manual thinking and its answer reserve', () => {
    const p = profileForPresetModel(getProviderPreset('preset-anthropic')!, 'claude-haiku-4-5')!;
    const body = JSON.parse(API_ADAPTERS[p.api].buildReviewBody(p,'max',request));
    expect(body.thinking).toEqual({ type:'enabled',budget_tokens:31744 });
    expect(body).not.toHaveProperty('output_config');
  });
});
