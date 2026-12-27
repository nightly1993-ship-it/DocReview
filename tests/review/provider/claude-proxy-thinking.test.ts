import { expect, it } from 'vitest';
import { API_ADAPTERS } from '../../../src/review/provider/api-adapters';
import { getProviderPreset } from '../../../src/review/provider/model-catalog';
import { modelCapabilities } from '../../../src/review/provider/model-capabilities';
import { credentialSetupHint, thinkingLevelLabelFor } from '../../../src/review/provider/settings-fields';
import type { ThinkingLevel } from '../../../src/review/provider/thinking';

const profile = { ...getProviderPreset('preset-claude-local')!.profile, model: 'claude-opus-5-5' };
const adapter = API_ADAPTERS[profile.api];

it.each(['low', 'medium', 'high', 'max'] as const)('sends Claude proxy %s unchanged in both review and chat', level => {
  const caps = modelCapabilities(profile);
  expect(caps.levels).toEqual(['low', 'medium', 'high', 'max']);
  expect(caps.effective(level)).toBe(level);
  expect(caps.outputLimit).toBe(128000);
  const bodies = [adapter.buildReviewBody(profile, level, { requestId: 'synthetic', text: '合成测试。', locale: 'zh-CN', profile: 'official-v1' }),
    adapter.buildChatBody(profile, level, [{ role: 'user', content: '合成测试。' }])];
  for (const body of bodies) {
    const parsed = JSON.parse(body);
    expect(parsed).toMatchObject({ model: 'claude-opus-5-5', reasoning_effort: level, max_tokens: 32768 });
    for (const field of ['response_format', 'temperature', 'max_completion_tokens', 'thinking', 'requestId']) expect(parsed).not.toHaveProperty(field);
  }
});

it.each([['none', 'low'], ['minimal', 'low'], ['xhigh', 'max']] as const)('matches the displayed effective level for inherited %s', (level, effort) => {
  expect(modelCapabilities(profile).effective(level)).toBe(effort);
  expect(JSON.parse(adapter.buildChatBody(profile, level, [{ role: 'user', content: 'test' }])).reasoning_effort).toBe(effort);
});

it('does not infer adaptive effort for unverified or legacy models, or other protocols', () => {
  for (const model of ['claude-future', 'claude-haiku-4-5-20251001', 'gpt-test']) {
    const unknown = { ...profile, model };
    expect(modelCapabilities(unknown).levels).toEqual(['none']);
    expect(JSON.parse(adapter.buildChatBody(unknown, 'max', [{ role: 'user', content: 'test' }]))).not.toHaveProperty('reasoning_effort');
    expect(thinkingLevelLabelFor(unknown, 'none')).toBe('服务默认');
  }
  expect(modelCapabilities({ ...profile, api: 'anthropic-messages', compat: undefined }).levels).toEqual(['none']);
});

it('keeps the generic OpenAI format conservative and preserves explicit proxy streaming', () => {
  const generic = { ...profile, thinkingFormat: 'openai' as const };
  expect(JSON.parse(adapter.buildChatBody(generic, 'max', [{ role: 'user', content: 'test' }])).reasoning_effort).toBe('high');
  const streaming = { ...profile, compat: { ...profile.compat, stream: true } };
  expect(modelCapabilities(streaming).streaming).toBe(true);
  expect(JSON.parse(adapter.buildChatBody(streaming, 'max', [{ role: 'user', content: 'test' }]))).toMatchObject({ stream: true, reasoning_effort: 'max' });
});

it('shows a saved local key as saved and names the missing credential accurately', () => {
  expect(credentialSetupHint(profile, true)).toContain('已保存本地代理访问密钥');
  expect(credentialSetupHint(profile, true)).not.toContain('请输入');
  expect(credentialSetupHint(profile, false)).toContain('请输入本地代理访问密钥');
  expect(credentialSetupHint(profile, false)).not.toContain('请输入 API Key');
  for (const level of ['low','medium','high','max'] as ThinkingLevel[]) expect(thinkingLevelLabelFor(profile, level)).not.toBe('服务默认');
});
