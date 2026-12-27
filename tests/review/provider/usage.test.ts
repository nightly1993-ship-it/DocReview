import { describe, expect, it, vi } from 'vitest';
import { parseReviewUsage, usageFromBody, usageFromResponse } from '../../../src/review/provider/usage';
import { createDeepSeekReviewer } from '../../../src/review/provider/deepseek-adapter';
import { createDeepSeekPreset } from '../../../src/review/provider/provider-profile';
import { createFakeGatewayTransport } from '../../../src/testing/review/fake-gateway-transport';
import { modelCapabilities } from '../../../src/review/provider/model-capabilities';
import { getProviderPreset } from '../../../src/review/provider/model-catalog';
import { parseReviewUsageProgress } from '../../../src/review/core/review-diagnostics';

describe('bounded usage evidence', () => {
  it('keeps final empty-choice SSE usage even when output is truncated', async () => {
    const transport = createFakeGatewayTransport({ handler: input => {
      input.onSseData?.(JSON.stringify({ choices: [{ delta: { content: '{' }, finish_reason: 'length' }] }));
      input.onSseData?.(JSON.stringify({ choices: [], usage: { prompt_tokens: 123, completion_tokens: 131072, completion_tokens_details: { reasoning_tokens: 130999 }, total_tokens: 131195 } }));
      input.onSseData?.('[DONE]'); return { status: 200, bodyText: '' };
    } });
    const onUsage = vi.fn();
    const reviewer = createDeepSeekReviewer({ transport: transport.transport, getCredentialContext: async () => ({ profile: createDeepSeekPreset(), secret: 'synthetic-secret' }) });
    expect(await reviewer.review({ requestId: 'usage-test', text: '合成正文。', locale: 'zh-CN', profile: 'official-v1' }, { onUsage })).toMatchObject({ ok: false, detail: 'length-cap' });
    expect(onUsage).toHaveBeenLastCalledWith({ requestedTokens: 131072, finish: 'length', inputTokens: 123, outputTokens: 131072, reasoningTokens: 130999, totalTokens: 131195 });
    expect(JSON.stringify(onUsage.mock.calls)).not.toContain('合成正文');
    expect(JSON.stringify(onUsage.mock.calls)).not.toContain('synthetic-secret');
  });
  it('distinguishes missing from zero and strips arbitrary upstream strings', () => {
    expect(usageFromResponse('openai-completions', { usage: { prompt_tokens: -2, completion_tokens: 0, total_tokens: Infinity }, choices: [{ finish_reason: 'untrusted text' }] })).toEqual({ finish: 'unknown', outputTokens: 0 });
    expect(usageFromResponse('anthropic-messages', { usage: { input_tokens: 20, output_tokens: 100, output_tokens_details: { thinking_tokens: 80 } }, stop_reason: 'max_tokens' })).toEqual({ inputTokens: 20, outputTokens: 100, reasoningTokens: 80, finish: 'length' });
    expect(usageFromResponse('google-generative-ai', { usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 20, thoughtsTokenCount: 30 }, candidates: [{ finishReason: 'STOP' }] })).toEqual({ inputTokens: 10, outputTokens: 50, reasoningTokens: 30, finish: 'stop' });
    expect(usageFromBody('openai-codex-responses', 'data: {"type":"response.incomplete","response":{"status":"incomplete","incomplete_details":{"reason":"max_output_tokens"},"usage":{"output_tokens":10}}}\n')).toEqual({ outputTokens: 10, finish: 'length' });
  });
  it('rejects extra keys, getters and invalid numeric diagnostics', () => {
    for (const extra of [{ text: 'body' }, { outputTokens: -1 }, { inputTokens: 1.5 }, { requestedTokens: 1000001 }]) expect(parseReviewUsage({ requestedTokens: 32, finish: 'stop', ...extra })).toBeNull();
    const getter = vi.fn();
    expect(parseReviewUsage(Object.defineProperty({ requestedTokens: 32, finish: 'stop' }, 'outputTokens', { get: getter }))).toBeNull();
    expect(getter).not.toHaveBeenCalled();
    expect(parseReviewUsageProgress({ type: 'docreview-review-usage', requestId: 'one', usage: { requestedTokens: null, finish: 'stop', outputTokens: 0 } })).not.toBeNull();
  });
});
describe('effective capability choices', () => {
  it('shows only actual GLM / adaptive / Codex / Gemini request choices', () => {
    const glm = modelCapabilities(getProviderPreset('preset-glm-coding-plan')!.profile);
    expect(glm.levels).toEqual(['low', 'high', 'max']); expect(glm.effective('none')).toBe('low');
    const anthropic = modelCapabilities(getProviderPreset('preset-anthropic')!.profile);
    expect(anthropic.effective('max')).toBe('high'); expect(anthropic.effective('none')).toBe('low');
    expect(modelCapabilities(getProviderPreset('preset-chatgpt-codex')!.profile).levels).toEqual(['none', 'low', 'medium', 'high', 'xhigh', 'max']);
    const bailian = modelCapabilities(getProviderPreset('preset-bailian-token-plan')!.profile);
    expect(bailian.levels).toEqual(['none', 'low', 'medium', 'high', 'xhigh', 'max']);
    expect(bailian.effective('minimal')).toBe('low');
    expect(bailian.effective('xhigh')).toBe('xhigh');
    expect(bailian.effective('max')).toBe('max');
    expect(modelCapabilities(getProviderPreset('preset-gemini')!.profile).levels).toEqual(['none']);
    expect(modelCapabilities({ ...createDeepSeekPreset(), model: 'unknown-model' }).knownModel).toBe(false);
  });
});

it('follows protocol adapter precedence even for custom profiles and tiny manual budgets', () => {
  const base = createDeepSeekPreset();
  expect(modelCapabilities({...base,api:'openai-responses',thinkingFormat:'none'}).effective('max')).toBe('none');
  expect(modelCapabilities({...base,api:'openai-responses',thinkingFormat:'openai'}).effective('max')).toBe('max');
  expect(modelCapabilities({...base,api:'openai-responses',thinkingFormat:'glm'}).effective('max')).toBe('max');
  expect(modelCapabilities(getProviderPreset('preset-gemini')!.profile).structuredOutput).toBe('prompt-only');
  expect(modelCapabilities({...base,api:'openai-completions',thinkingFormat:'anthropic'}).levels).toEqual(['none']);
  expect(modelCapabilities({...base,api:'anthropic-messages',thinkingFormat:'anthropic',maxTokens:1024}).effective('max')).toBe('none');
});
