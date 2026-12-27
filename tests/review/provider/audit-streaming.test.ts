import { afterEach, describe, expect, it, vi } from 'vitest';
import { createOpenAICompatibleReviewer } from '../../../src/review/provider/deepseek-adapter';
import { createRedirectLockedPostJson } from '../../../src/review/auth/redirect-locked-fetch';
import { getProviderPreset } from '../../../src/review/provider/model-catalog';
import { consumeCodexSseData, createCompletionsSseAssembly, codexAssemblyBody, codexSseOutputText } from '../../../src/review/provider/api-adapters';

const request = { requestId: 'audit-request', profile: 'official-v1' as const, locale: 'zh-CN', text: '合成正文' };
const answer = JSON.stringify({ schemaVersion: 1, issues: [] });
const completed = { type: 'response.completed', response: { status: 'completed', model: 'synthetic-model',
  usage: { input_tokens: 10, output_tokens: 20 }, output: [{ type: 'message', content: [{ type: 'output_text', text: answer }] }] } };
afterEach(() => vi.restoreAllMocks());

describe('incremental Codex and bounded progress', () => {
  it('accepts >1MiB of protocol events through the actual capped transport', async () => {
    const noise = `data: ${JSON.stringify({ type: 'response.reasoning_summary_text.delta', delta: 'r'.repeat(100) })}\n\n`;
    const wire = noise.repeat(9000) + `data: ${JSON.stringify(completed)}\n\ndata: [DONE]\n\n`;
    expect(new TextEncoder().encode(wire).length).toBeGreaterThan(1_048_576);
    const usage = vi.fn();
    const profile = getProviderPreset('preset-chatgpt-codex')!.profile;
    const postJson = createRedirectLockedPostJson(async () => new Response(wire));
    const reviewer = createOpenAICompatibleReviewer({ transport: { postJson },
      getCredentialContext: async () => ({ profile, secret: 'synthetic', accountId: 'synthetic' }) });
    expect(await reviewer.review(request, { onUsage: usage })).toMatchObject({ ok: true, servedModel: 'synthetic-model' });
    expect(usage.mock.lastCall?.[0]).toMatchObject({ inputTokens: 10, outputTokens: 20, finish: 'stop' });
  });
  it.each(['missing-terminal', 'response.incomplete', 'response.failed', 'error', 'malformed'])('rejects %s', kind => {
    const state = createCompletionsSseAssembly();
    consumeCodexSseData(state, JSON.stringify({ type: 'response.output_text.delta', delta: answer }));
    if (kind !== 'missing-terminal') consumeCodexSseData(state, kind === 'malformed' ? '{' : JSON.stringify({ type: kind }));
    consumeCodexSseData(state, '[DONE]');
    expect(codexAssemblyBody(state)).toBeUndefined();
  });
  it.each([
    ['premature', ['[DONE]', JSON.stringify(completed)]],
    ['duplicate', [JSON.stringify(completed), '[DONE]', '[DONE]']],
  ] as const)('W12: rejects %s [DONE] in both Codex decoders', (_, frames) => {
    const state = createCompletionsSseAssembly();
    for (const frame of frames) consumeCodexSseData(state, frame);
    expect(codexAssemblyBody(state)).toBeUndefined();
    expect(codexSseOutputText(frames.map(frame => `data: ${frame}\n\n`).join(''))).toBeUndefined();
  });
  it('caps the retained answer and rejects content after completion', () => {
    const state = createCompletionsSseAssembly();
    consumeCodexSseData(state, JSON.stringify(completed));
    expect(codexAssemblyBody(state)).toBeDefined();
    consumeCodexSseData(state, JSON.stringify({ type: 'response.output_text.delta', delta: 'late' }));
    expect(codexAssemblyBody(state)).toBeUndefined();
    const big = createCompletionsSseAssembly();
    consumeCodexSseData(big, JSON.stringify({ type: 'response.output_text.delta', delta: 'x'.repeat(8_388_609) }));
    expect(big.content).toBe('');
    expect(codexAssemblyBody(big)).toBeUndefined();
  });
  it('throttles answer-only deltas while immediately notifying the first answer', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1000);
    const onThinking = vi.fn();
    const profile = getProviderPreset('preset-deepseek')!.profile;
    const reviewer = createOpenAICompatibleReviewer({ getCredentialContext: async () => ({ profile, secret: 'synthetic' }),
      transport: { postJson: async input => {
        input.onStreamActivity?.();
        for (const delta of answer + ' '.repeat(1000)) input.onSseData?.(JSON.stringify({ choices: [{ delta: { content: delta } }] }));
        input.onSseData?.(JSON.stringify({ choices: [{ finish_reason: 'stop', delta: {} }] }));
        input.onSseData?.('[DONE]');
        return { status: 200, bodyText: '' };
      } } });
    expect((await reviewer.review(request, { onThinking })).ok).toBe(true);
    expect(onThinking.mock.calls.length).toBeLessThanOrEqual(4);
    expect(onThinking.mock.calls.some(call => call[1] === true)).toBe(true);
  });
});
