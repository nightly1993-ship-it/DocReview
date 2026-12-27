import { expect, it } from 'vitest';
import { API_ADAPTERS } from '../../../src/review/provider/api-adapters';
import { modelCapabilities } from '../../../src/review/provider/model-capabilities';
import { getProviderPreset, profileForPresetModel } from '../../../src/review/provider/model-catalog';
import { thinkingLevelLabelFor } from '../../../src/review/provider/settings-fields';
import { THINKING_LEVELS } from '../../../src/review/provider/thinking';
import { createOpenAICompatibleReviewer } from '../../../src/review/provider/deepseek-adapter';
import { createFakeGatewayTransport } from '../../../src/testing/review/fake-gateway-transport';
import { CODEX_REVIEW_SSE_FIXTURE } from '../../fixtures/provider-responses';

const preset = getProviderPreset('preset-chatgpt-codex')!;
const adapter = API_ADAPTERS['openai-codex-responses'];
const request = { requestId: 'codex-thinking-test', text: '合成测试正文。', locale: 'zh-CN' as const, profile: 'official-v1' as const };

it.each(preset.models.map(m => m.id))('%s exposes choices matching review/chat wire effort for every stored preference', model => {
  const profile = profileForPresetModel(preset, model)!;
  const caps = modelCapabilities(profile);
  expect(caps.levels).toEqual(['none', 'low', 'medium', 'high', 'xhigh', 'max']);
  expect(thinkingLevelLabelFor(profile, 'none')).toBe('服务默认');
  for (const level of THINKING_LEVELS) {
    const expected = level === 'minimal' ? 'low' : level;
    expect(caps.effective(level)).toBe(expected);
    for (const body of [adapter.buildReviewBody(profile, level, request), adapter.buildChatBody(profile, level, [{ role: 'user', content: '合成测试' }])]) {
      const parsed = JSON.parse(body);
      expect(parsed).toMatchObject({ model, stream: true, store: false, text: { verbosity: 'low' } });
      expect(parsed).not.toHaveProperty('max_output_tokens');
      expect(parsed.text).not.toHaveProperty('format');
      if (expected === 'none') expect(parsed).not.toHaveProperty('reasoning');
      else expect(parsed.reasoning).toEqual({ effort: expected });
    }
  }
});

it.each(['gpt-unknown', 'gpt-6.1-sol-new', 'gpt-5.6-sol-extra'])('keeps unverified %s on service default', model => {
  const profile = { ...preset.profile, model };
  expect(modelCapabilities(profile).levels).toEqual(['none']);
  expect(modelCapabilities(profile).effective('max')).toBe('none');
  expect(JSON.parse(adapter.buildReviewBody(profile, 'max', request))).not.toHaveProperty('reasoning');
  expect(JSON.parse(adapter.buildChatBody(profile, 'high', []))).not.toHaveProperty('reasoning');
});

it('uses Codex protocol capability even for a legacy none format, without profile migration', () => {
  const profile = { ...preset.profile, thinkingFormat: 'none' as const };
  expect(modelCapabilities(profile).effective('high')).toBe('high');
  expect(JSON.parse(adapter.buildChatBody(profile, 'high', []))).toMatchObject({ reasoning: { effort: 'high' } });
});

it.each(THINKING_LEVELS)('sends saved %s through the actual shared review/chat client', async level => {
  const profile = profileForPresetModel(preset, 'gpt-5.6-sol')!;
  const fake = createFakeGatewayTransport({ responses: [
    { status: 200, bodyText: CODEX_REVIEW_SSE_FIXTURE },
    { status: 200, bodyText: CODEX_REVIEW_SSE_FIXTURE },
  ] });
  const client = createOpenAICompatibleReviewer({ transport: fake.transport,
    getCredentialContext: async () => ({ profile, secret: 'synthetic-key', accountId: 'synthetic-account' }),
    getThinkingLevel: async () => level,
  });
  expect((await client.review(request)).ok).toBe(true);
  expect((await client.chat([{ role: 'user', content: '合成测试' }])).ok).toBe(true);
  expect(fake.calls()).toHaveLength(2);
  for (const call of fake.calls()) {
    const body = JSON.parse(call.body);
    expect(body.model).toBe('gpt-5.6-sol');
    if (level === 'none') expect(body).not.toHaveProperty('reasoning');
    else expect(body.reasoning).toEqual({ effort: level === 'minimal' ? 'low' : level });
  }
});
