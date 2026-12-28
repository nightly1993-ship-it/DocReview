import { describe, expect, it, vi } from 'vitest';
import { describeChatFailure, formatReviewFailure, reviewFailureDetailKind } from '../../../src/review/core/review-ui';
import { BodyTooLargeError, createRedirectLockedPostJson } from '../../../src/review/auth/redirect-locked-fetch';

import type { RequestId } from '../../../src/domain/review';
import type { GatewayReviewRequest } from '../../../src/review/gateway/gateway-contract';
import {
  createDeepSeekReviewer,
  type CredentialContext,
} from '../../../src/review/provider/deepseek-adapter';
import {
  createDeepSeekPreset,
  type ProviderProfile,
} from '../../../src/review/provider/provider-profile';
import { createFakeGatewayTransport } from '../../../src/testing/review/fake-gateway-transport';
import { getProviderPreset } from '../../../src/review/provider/model-catalog';
import { REVIEW_TOTAL_TIMEOUT_MS, THINKING_LEVELS, timeoutMsForThinking, streamTotalTimeoutMsForThinking } from '../../../src/review/provider/thinking';

const KEY = 'sk-test-key-1234567890';
const requestId = 'req-123' as RequestId;

function request(overrides: Partial<GatewayReviewRequest> = {}): GatewayReviewRequest {
  return {
    requestId,
    text: '现将有关事项通知如下。',
    profile: 'official-v1',
    locale: 'zh-CN',
    ...overrides,
  };
}

function modelContent(issues: unknown) {
  return JSON.stringify({ schemaVersion: 1, issues });
}

function chatResponse(content: string, status = 200) {
  return {
    status,
    bodyText: JSON.stringify({ choices: [{ message: { content } }] }),
  };
}

function streamResponse(content: string, finish = 'stop') {
  return { status: 200, bodyText: `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: finish }] })}\n\ndata: [DONE]\n\n` };
}

function ctx(profile: ProviderProfile = { ...createDeepSeekPreset(), thinkingFormat: 'none' }): () => Promise<CredentialContext | null> {
  return async () => ({ profile, secret: KEY });
}

describe('createDeepSeekReviewer (vendor-agnostic client)', () => {
  it('reports numeric network and parse phases once, without pretending non-streaming first data is known', async () => {
    let clock = 100;
    const spy = vi.spyOn(performance, 'now').mockImplementation(() => clock);
    try {
      const phases: [string, number][] = [];
      const fake = createFakeGatewayTransport({ handler: () => { clock = 1100; return chatResponse(modelContent([])); } });
      const reviewer = createDeepSeekReviewer({ transport: fake.transport, getCredentialContext: ctx() });
      expect((await reviewer.review(request(), { onPhase: (phase, ms) => phases.push([phase, ms]) })).ok).toBe(true);
      expect(phases).toEqual([['request', 0], ['response', 1000], ['parsed', 1000]]);
      expect(JSON.stringify(phases)).not.toContain(KEY);
      expect(JSON.stringify(phases)).not.toContain(request().text);
    } finally { spy.mockRestore(); }
  });

  it('measures GLM heartbeat and answer phases once, and observer failures do not fail review', async () => {
    let clock = 0;
    const spy = vi.spyOn(performance, 'now').mockImplementation(() => clock);
    try {
      const phases: [string, number][] = [];
      const fake = createFakeGatewayTransport({ handler: (input) => {
        clock = 100; input.onStreamActivity?.(); input.onStreamActivity?.();
        clock = 300; input.onSseData?.('{"choices":[{"delta":{"content":"{\\"schemaVersion\\":1,\\"issues\\":[]}"},"finish_reason":"stop"}]}');
        input.onSseData?.('[DONE]'); clock = 400;
        return { status: 200, bodyText: '' };
      } });
      const reviewer = createDeepSeekReviewer({ transport: fake.transport, getCredentialContext: ctx(getProviderPreset('preset-glm-coding-plan')!.profile) });
      expect((await reviewer.review(request(), { onPhase: (p, ms) => { phases.push([p, ms]); if (p === 'answer') throw new Error('observer'); } })).ok).toBe(true);
      expect(phases).toEqual([['request', 0], ['first-data', 100], ['answer', 300], ['response', 400], ['parsed', 400]]);
    } finally { spy.mockRestore(); }
  });
  it.each(THINKING_LEVELS)('uses twenty minutes for non-streaming review at %s and preserves chat timeout', async (level) => {
    const fake = createFakeGatewayTransport({ responses: [chatResponse(modelContent([])), chatResponse('答复')] });
    const reviewer = createDeepSeekReviewer({ transport: fake.transport, getCredentialContext: ctx(), getThinkingLevel: async () => level });
    expect((await reviewer.review(request())).ok).toBe(true);
    expect((await reviewer.chat([{ role: 'user', content: '合成问题' }])).ok).toBe(true);
    expect(fake.calls().map((call) => call.timeoutMs)).toEqual([REVIEW_TOTAL_TIMEOUT_MS, timeoutMsForThinking(level)]);
  });

  it.each(['high', 'max'] as const)('preserves GLM chat total/first-data limits at %s while changing review total', async (level) => {
    const limits: { timeout: number; total: number | undefined }[] = [];
    const fake = createFakeGatewayTransport({ handler: (input) => {
      limits.push({ timeout: input.timeoutMs, total: input.streamTotalTimeoutMs });
      return { status: 200, bodyText: 'data: {"choices":[{"delta":{"content":"{\\"schemaVersion\\":1,\\"issues\\":[]}"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n' };
    } });
    const reviewer = createDeepSeekReviewer({ transport: fake.transport,
      getCredentialContext: ctx(getProviderPreset('preset-glm-coding-plan')!.profile), getThinkingLevel: async () => level });
    expect((await reviewer.review(request())).ok).toBe(true);
    expect((await reviewer.chat([{ role: 'user', content: '合成问题' }])).ok).toBe(true);
    expect(limits).toEqual([
      { timeout: timeoutMsForThinking(level), total: REVIEW_TOTAL_TIMEOUT_MS },
      { timeout: timeoutMsForThinking(level), total: streamTotalTimeoutMsForThinking(level) },
    ]);
  });
  it.each([32760, 131060])('finishes a %i-delta reasoning stream whose protocol overhead exceeds 8 MiB', async (deltas) => {
    const frame = `data: ${JSON.stringify({
      id: 'chatcmpl-0123456789abcdef0123456789abcdef', object: 'chat.completion.chunk',
      created: 1790000000, model: 'glm-5.3',
      choices: [{ index: 0, delta: { role: 'assistant', content: '', reasoning_content: '思' }, finish_reason: null }],
      usage: { prompt_tokens: 5000, completion_tokens: 1, total_tokens: 5001 },
    })}\n\n`;
    const encoder = new TextEncoder();
    expect(encoder.encode(frame).byteLength * deltas).toBeGreaterThan(8_388_608);
    let emitted = 0;
    let requests = 0;
    const postJson = createRedirectLockedPostJson(async () => {
      requests += 1;
      return {
        status: 200, headers: new Headers(), text: async () => { throw new Error('unbounded read'); },
        body: new ReadableStream<Uint8Array>({ pull(controller) {
          if (emitted < deltas) {
            const count = Math.min(128, deltas - emitted);
            emitted += count;
            controller.enqueue(encoder.encode(frame.repeat(count)));
          } else {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: modelContent([]) }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`));
            controller.close();
          }
        } }),
      };
    });
    const reviewer = createDeepSeekReviewer({ transport: { postJson },
      getCredentialContext: ctx(getProviderPreset('preset-glm-coding-plan')!.profile),
      getThinkingLevel: async () => 'max',
    });
    const result = await reviewer.review(request());
    expect(result.ok).toBe(true);
    expect(requests).toBe(1);
    if (result.ok) expect(result.value.issues).toEqual([]);
  });

  it.each(['reasoning', 'answer', 'terminal'])('rejects a connection break after %s without exposing or accepting partial output', async (stage) => {
    const encoder = new TextEncoder();
    const chunk = encoder.encode(`data: ${JSON.stringify({ choices: [{
      delta: stage === 'reasoning' ? { reasoning_content: 'private-reasoning' } : { content: modelContent([]) },
      finish_reason: stage === 'terminal' ? 'stop' : null,
    }] })}\n\n`);
    let emitted = false;
    const fetcher = vi.fn(async () => ({ status: 200, headers: new Headers(), text: async () => '',
      body: new ReadableStream<Uint8Array>({ pull(controller) {
        if (!emitted) { emitted = true; controller.enqueue(chunk); }
        else controller.error(new Error('private-network-error ' + KEY));
      } }),
    }));
    const phases: string[] = [];
    const reviewer = createDeepSeekReviewer({ transport: { postJson: createRedirectLockedPostJson(fetcher) },
      getCredentialContext: ctx(getProviderPreset('preset-glm-coding-plan')!.profile),
    });
    const result = await reviewer.review(request(), { onPhase: (p) => phases.push(p) });
    expect(result).toEqual({ ok: false, error: 'transport-failed', detail: `response-interrupted; receivedBytes=${String(chunk.byteLength)}` });
    expect(phases).not.toContain('parsed');
    expect(phases).not.toContain('response');
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(result)).not.toContain(KEY);
    expect(JSON.stringify(result)).not.toContain('private');
  });

  it('reports a truncated chat answer as length-cap, not empty-content (audit A-09)', async () => {
    const fake = createFakeGatewayTransport({ handler: () => ({ status: 200,
      bodyText: JSON.stringify({ choices: [{ finish_reason: 'length', message: { content: '半句' } }] }) }) });
    const reviewer = createDeepSeekReviewer({ transport: fake.transport, getCredentialContext: ctx() });
    expect(await reviewer.chat([{ role: 'user', content: '合成问题' }]))
      .toEqual({ ok: false, error: 'bad-model-output', detail: 'length-cap' });
  });

  it('reports a local receive cap as output failure in both review and chat', async () => {
    const fake = createFakeGatewayTransport({ handler: () => { throw new BodyTooLargeError('stream', 134_217_729, 134_217_728); } });
    const reviewer = createDeepSeekReviewer({ transport: fake.transport, getCredentialContext: ctx() });
    for (const result of [await reviewer.review(request()), await reviewer.chat([{ role: 'user', content: '合成问题' }])]) {
      expect(result).toMatchObject({ ok: false, error: 'bad-model-output', detail: expect.stringContaining('response-too-large;') });
    }
  });

  it('streams DeepSeek Flash thinking and answers using the official top-level max effort', async () => {
    const profile = { ...createDeepSeekPreset(), model: 'deepseek-flash', maxTokens: 131072 };
    const events: string[] = [];
    const thinking: string[] = [];
    const fake = createFakeGatewayTransport({ handler: input => {
      expect(JSON.parse(input.body)).toMatchObject({ model: 'deepseek-flash', stream: true,
        thinking: { type: 'enabled' }, reasoning_effort: 'max', max_tokens: 131072 });
      expect(JSON.parse(input.body).thinking).not.toHaveProperty('reasoning_effort');
      input.onSseData?.(JSON.stringify({ choices: [{ delta: { reasoning_content: '检查合成正文' } }] }));
      return streamResponse(modelContent([]));
    } });
    const reviewer = createDeepSeekReviewer({ transport: fake.transport, getCredentialContext: ctx(profile), getThinkingLevel: async () => 'max' });
    expect((await reviewer.review(request(), { onThinking: text => thinking.push(text), onPhase: p => events.push(p) })).ok).toBe(true);
    expect(events).toEqual(['request', 'first-data', 'answer', 'response', 'parsed']);
    expect(thinking).toContain('检查合成正文');
    expect(fake.callCount()).toBe(1);
  });

  it.each(['length', 'aborted', 'content_filter'])('rejects even syntactically complete review JSON if generation ended with %s', async finish => {
    const fake = createFakeGatewayTransport({ responses: [streamResponse(modelContent([]), finish)] });
    const reviewer = createDeepSeekReviewer({ transport: fake.transport, getCredentialContext: ctx(createDeepSeekPreset()) });
    expect(await reviewer.review(request())).toEqual({ ok: false, error: 'bad-model-output', detail: finish === 'length' ? 'length-cap' : 'completion-incomplete' });
    expect(fake.callCount()).toBe(1);
  });

  it('switches DeepSeek → GLM → DeepSeek without mixing their request parameters or results', async () => {
    const deepseek = { ...createDeepSeekPreset(), model: 'deepseek-flash', maxTokens: 65536 };
    const glm = getProviderPreset('preset-glm-coding-plan')!.profile;
    let active = deepseek;
    const calls: Record<string, unknown>[] = [];
    const fake = createFakeGatewayTransport({ handler: input => {
      const body = JSON.parse(input.body);
      calls.push(body);
      input.onSseData?.(JSON.stringify({ model: body.model, choices: [{ delta: { reasoning_content: '合成思考' } }] }));
      return streamResponse(modelContent([]));
    } });
    const reviewer = createDeepSeekReviewer({ transport: fake.transport, getCredentialContext: async () => ({ profile: active, secret: KEY }), getThinkingLevel: async () => 'max' });
    for (const profile of [deepseek, glm, deepseek]) {
      active = profile;
      const result = await reviewer.review(request());
      expect(result).toMatchObject({ ok: true, servedModel: profile.model });
    }
    expect(calls.map(c => c.stream)).toEqual([true, true, true]);
    expect(calls.map(c => c.reasoning_effort)).toEqual(['max', 'max', 'max']);
    expect(calls.map(c => c.thinking)).toEqual([
      { type: 'enabled' }, { type: 'enabled', clear_thinking: false }, { type: 'enabled' },
    ]);
    expect(calls.map(c => c.max_tokens)).toEqual([deepseek.maxTokens, glm.maxTokens, deepseek.maxTokens]);
  });

  it('keeps in-flight DeepSeek credentials and assembly isolated when GLM completes first', async () => {
    const deepseek = { ...createDeepSeekPreset(), model: 'deepseek-flash' };
    const glm = getProviderPreset('preset-glm-coding-plan')!.profile;
    let active = deepseek;
    let release!: () => void;
    const delayed = new Promise<void>(resolve => { release = resolve; });
    const fake = createFakeGatewayTransport({ handler: async input => {
      const body = JSON.parse(input.body);
      expect(input.headers.Authorization).toBe(`Bearer key-for-${String(body.model)}`);
      if (body.model === deepseek.model) await delayed;
      input.onSseData?.(JSON.stringify({ model: body.model, choices: [{ delta: { content: modelContent([]) }, finish_reason: 'stop' }] }));
      return { status: 200, bodyText: 'data: [DONE]\n' };
    } });
    const reviewer = createDeepSeekReviewer({ transport: fake.transport,
      getCredentialContext: async () => ({ profile: active, secret: `key-for-${active.model}` }), getThinkingLevel: async () => 'max' });
    const first = reviewer.review(request());
    await vi.waitFor(() => expect(fake.callCount()).toBe(1));
    active = glm;
    expect(await reviewer.review(request({ requestId: 'second' }))).toMatchObject({ ok: true, servedModel: glm.model });
    release();
    expect(await first).toMatchObject({ ok: true, servedModel: deepseek.model });
  });

  it('posts the OpenAI-completions payload for the DeepSeek preset', async () => {
    const fake = createFakeGatewayTransport({
      responses: [
        streamResponse(
          modelContent([
            {
              ruleId: 'typo-correction',
              originalText: '事项',
              suggestedText: '事项（修正）',
              explanation: '测试说明',
            },
          ]),
        ),
      ],
    });
    const reviewer = createDeepSeekReviewer({ transport: fake.transport, getCredentialContext: ctx(createDeepSeekPreset()) });
    const result = await reviewer.review(request());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.requestId).toBe(requestId);
    expect(result.value.issues).toHaveLength(1);

    const call = fake.calls()[0]!;
    expect(call.url).toBe('https://api.deepseek.com/chat/completions');
    expect(call.headers.Authorization).toBe(`Bearer ${KEY}`);
    const body = JSON.parse(call.body) as Record<string, unknown>;
    expect(body.model).toBe('deepseek-flash');
    expect(body.thinking).toEqual({ type: 'disabled' });
    expect(JSON.stringify(body)).toContain('现将有关事项通知如下。');
  });

  it('sends enabled thinking when the thinking format is deepseek and level is set', async () => {
    const fake = createFakeGatewayTransport({ responses: [streamResponse(modelContent([]))] });
    const reviewer = createDeepSeekReviewer({
      transport: fake.transport,
      getCredentialContext: ctx(createDeepSeekPreset()),
      getThinkingLevel: async () => 'low',
    });
    await reviewer.review(request());
    const body = JSON.parse(fake.calls()[0]!.body) as Record<string, unknown>;
    expect(body.thinking).toEqual({ type: 'enabled' });
    expect(body.reasoning_effort).toBe('low');
  });

  it('omits thinking fields when the profile does not advertise a thinking format', async () => {
    const profile = { ...createDeepSeekPreset(), thinkingFormat: 'none' as const };
    const fake = createFakeGatewayTransport({ responses: [chatResponse(modelContent([]))] });
    const reviewer = createDeepSeekReviewer({
      transport: fake.transport,
      getCredentialContext: ctx(profile),
    });
    await reviewer.review(request());
    const body = JSON.parse(fake.calls()[0]!.body) as Record<string, unknown>;
    expect(body).not.toHaveProperty('thinking');
  });

  it('fails closed as no-key without calling the transport', async () => {
    const fake = createFakeGatewayTransport();
    const reviewer = createDeepSeekReviewer({
      transport: fake.transport,
      getCredentialContext: async () => null,
    });
    expect(await reviewer.review(request())).toEqual({ ok: false, error: 'no-key' });
    expect(fake.callCount()).toBe(0);
  });

  it('maps 401 to unauthorized and 429 to rate-limited', async () => {
    const fake401 = createFakeGatewayTransport({ responses: [chatResponse('', 401)] });
    const r401 = createDeepSeekReviewer({ transport: fake401.transport, getCredentialContext: ctx() });
    expect(await r401.review(request())).toMatchObject({ ok: false, error: 'unauthorized' });

    const fake429 = createFakeGatewayTransport({ responses: [chatResponse('', 429)] });
    const r429 = createDeepSeekReviewer({ transport: fake429.transport, getCredentialContext: ctx() });
    expect(await r429.review(request())).toMatchObject({ ok: false, error: 'rate-limited' });
  });

  it('fails closed as bad-model-output when model content is not JSON', async () => {
    const fake = createFakeGatewayTransport({ responses: [chatResponse('plain text, not json')] });
    const reviewer = createDeepSeekReviewer({ transport: fake.transport, getCredentialContext: ctx() });
    expect(await reviewer.review(request())).toMatchObject({ ok: false, error: 'bad-model-output' });
  });

  it('accepts model JSON wrapped in a markdown fence', async () => {
    const fake = createFakeGatewayTransport({ responses: [chatResponse('```json\n' + modelContent([]) + '\n```')] });
    const reviewer = createDeepSeekReviewer({ transport: fake.transport, getCredentialContext: ctx() });
    const result = await reviewer.review(request());
    expect(result.ok).toBe(true);
  });

  it('rejects schema-invalid model output', async () => {
    const fake = createFakeGatewayTransport({
      responses: [chatResponse(modelContent([{ ruleId: 'NOT-A-CONTROLLED-RULE', originalText: 'x', suggestedText: 'x', explanation: 'e' }]))],
    });
    const reviewer = createDeepSeekReviewer({ transport: fake.transport, getCredentialContext: ctx() });
    expect(await reviewer.review(request())).toMatchObject({ ok: false, error: 'schema-invalid' });
  });

  it('accepts 100 items and rejects the whole over-limit reply with a fixed reason', async () => {
    const items = Array.from({ length: 100 }, (_, i) => ({
      ruleId: 'typo-correction', originalText: `原文${i}`, suggestedText: `修改${i}`, explanation: '校对',
    }));
    const fake = createFakeGatewayTransport({
      responses: [chatResponse(modelContent(items)), chatResponse(modelContent([...items, items[0]]))],
    });
    const reviewer = createDeepSeekReviewer({ transport: fake.transport, getCredentialContext: ctx() });
    const full = await reviewer.review(request());
    expect(full.ok && full.value.issues.length).toBe(100);
    expect(await reviewer.review(request())).toEqual({ ok: false, error: 'schema-invalid', detail: 'too-many-issues' });
  });

  it('overwrites the untrusted model requestId with the inbound id', async () => {
    const fake = createFakeGatewayTransport({
      responses: [
        {
          status: 200,
          bodyText: JSON.stringify({
            choices: [{ message: { content: JSON.stringify({ schemaVersion: 1, requestId: 'attacker', issues: [] }) } }],
          }),
        },
      ],
    });
    const reviewer = createDeepSeekReviewer({ transport: fake.transport, getCredentialContext: ctx() });
    const result = await reviewer.review(request());
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.requestId).toBe(requestId);
  });

  it('maps a transport timeout to timeout and other throws to transport-failed', async () => {
    const timeoutFake = createFakeGatewayTransport({
      handler: () => {
        throw new Error('timeout');
      },
    });
    const reviewer = createDeepSeekReviewer({ transport: timeoutFake.transport, getCredentialContext: ctx() });
    expect(await reviewer.review(request())).toEqual({ ok: false, error: 'timeout' });

    const brokenFake = createFakeGatewayTransport({
      handler: () => {
        throw new Error('socket closed');
      },
    });
    const broken = createDeepSeekReviewer({ transport: brokenFake.transport, getCredentialContext: ctx() });
    expect(await broken.review(request())).toEqual({ ok: false, error: 'transport-failed' });
  });

  it('tells a missing site access apart from a network failure', async () => {
    // 2026-11-04 实测：扩展重新加载后火山方舟的访问授权丢失，侧栏却提示检查网络。
    const denied = createFakeGatewayTransport({ handler: () => { throw new Error('origin-permission-missing'); } });
    const reviewer = createDeepSeekReviewer({ transport: denied.transport, getCredentialContext: ctx() });
    const failed = { ok: false, error: 'transport-failed', detail: 'origin-permission;' };
    expect(await reviewer.review(request())).toEqual(failed);
    expect(await reviewer.chat([{ role: 'user', content: '合成问题' }])).toEqual(failed);
    expect(formatReviewFailure('transport-failed', failed.detail)).toContain('重新连接该模型');
    expect(describeChatFailure('transport-failed', failed.detail)).toContain('重新连接该模型');
    expect(reviewFailureDetailKind(failed.detail)).toBe('origin-permission');
  });

  it('returns plain assistant text for a discussion chat', async () => {
    const fake = createFakeGatewayTransport({
      responses: [{ status: 200, bodyText: JSON.stringify({ choices: [{ message: { content: '建议保留原句。' } }] }) }],
    });
    const reviewer = createDeepSeekReviewer({ transport: fake.transport, getCredentialContext: ctx() });
    const result = await reviewer.chat([{ role: 'user', content: '要不要改？' }]);
    // The model the request was sent with comes back for per-request diagnostics.
    expect(result).toEqual({ ok: true, text: '建议保留原句。', requestedModel: createDeepSeekPreset().model });
  });

  it('propagates an upstream echo model as servedModel on chat', async () => {
    const fake = createFakeGatewayTransport({
      responses: [{
        status: 200,
        bodyText: JSON.stringify({ model: 'grok-4.5', choices: [{ message: { content: '建议保留原句。' } }] }),
      }],
    });
    const reviewer = createDeepSeekReviewer({ transport: fake.transport, getCredentialContext: ctx() });
    const result = await reviewer.chat([{ role: 'user', content: '要不要改？' }]);
    expect(result).toEqual({ ok: true, text: '建议保留原句。', requestedModel: createDeepSeekPreset().model, servedModel: 'grok-4.5' });
  });

  it('carries an upstream echo model beside the validated review value', async () => {
    const fake = createFakeGatewayTransport({
      responses: [{
        status: 200,
        bodyText: JSON.stringify({
          model: 'grok-4.5',
          choices: [{ message: { content: modelContent([]) } }],
        }),
      }],
    });
    const reviewer = createDeepSeekReviewer({ transport: fake.transport, getCredentialContext: ctx() });
    const result = await reviewer.review(request());
    expect(result).toEqual({
      ok: true,
      value: { schemaVersion: 1, requestId, issues: [] },
      requestedModel: createDeepSeekPreset().model,
      servedModel: 'grok-4.5',
    });
  });
});

describe('API key header styles', () => {
  it('sends x-api-key for anthropic-messages', async () => {
    const profile = {
      ...createDeepSeekPreset(),
      api: 'anthropic-messages' as const,
      apiKeyStyle: 'x-api-key' as const,
      thinkingFormat: 'none' as const,
      baseUrl: 'https://api.anthropic.com',
      chatPath: '/v1/messages',
    };
    const fake = createFakeGatewayTransport({
      responses: [
        {
          status: 200,
          bodyText: JSON.stringify({ content: [{ type: 'text', text: modelContent([]) }] }),
        },
      ],
    });
    const reviewer = createDeepSeekReviewer({ transport: fake.transport, getCredentialContext: ctx(profile) });
    const result = await reviewer.review(request());
    expect(result.ok).toBe(true);
    const call = fake.calls()[0]!;
    expect(call.url).toBe('https://api.anthropic.com/v1/messages');
    expect(call.headers['x-api-key']).toBe(KEY);
    expect(call.headers['anthropic-version']).toBe('2023-06-01');
    expect(call.headers.Authorization).toBeUndefined();
    const body = JSON.parse(call.body) as Record<string, unknown>;
    expect(body.max_tokens).toBe(profile.maxTokens);
  });

  it('sends x-goog-api-key for google-generative-ai and expands {model} in the path', async () => {
    const profile = {
      ...createDeepSeekPreset(),
      api: 'google-generative-ai' as const,
      apiKeyStyle: 'x-goog-api-key' as const,
      thinkingFormat: 'none' as const,
      baseUrl: 'https://generativelanguage.googleapis.com',
      chatPath: '/v1beta/models/{model}:generateContent',
      model: 'gemini-2.0-flash',
    };
    const fake = createFakeGatewayTransport({
      responses: [
        {
          status: 200,
          bodyText: JSON.stringify({ candidates: [{ content: { parts: [{ text: modelContent([]) }] } }] }),
        },
      ],
    });
    const reviewer = createDeepSeekReviewer({ transport: fake.transport, getCredentialContext: ctx(profile) });
    const result = await reviewer.review(request());
    expect(result.ok).toBe(true);
    const call = fake.calls()[0]!;
    expect(call.url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent',
    );
    expect(call.headers['x-goog-api-key']).toBe(KEY);
    const body = JSON.parse(call.body) as Record<string, unknown>;
    expect(body.contents).toBeDefined();
  });

  it('uses OpenAI Responses payload shape', async () => {
    const profile = {
      ...createDeepSeekPreset(),
      api: 'openai-responses' as const,
      thinkingFormat: 'none' as const,
      baseUrl: 'https://api.openai.com',
      chatPath: '/v1/responses',
    };
    const fake = createFakeGatewayTransport({
      responses: [
        {
          status: 200,
          bodyText: JSON.stringify({
            output: [{ type: 'message', content: [{ type: 'output_text', text: modelContent([]) }] }],
          }),
        },
      ],
    });
    const reviewer = createDeepSeekReviewer({ transport: fake.transport, getCredentialContext: ctx(profile) });
    const result = await reviewer.review(request());
    expect(result.ok).toBe(true);
    const call = fake.calls()[0]!;
    expect(call.url).toBe('https://api.openai.com/v1/responses');
    const body = JSON.parse(call.body) as Record<string, unknown>;
    expect(body.input).toBeDefined();
    expect(body.instructions).toBeDefined();
  });

  it('returns bad-model-output for OpenAI Responses with no output', async () => {
    const profile = {
      ...createDeepSeekPreset(),
      api: 'openai-responses' as const,
      thinkingFormat: 'none' as const,
    };
    const fake = createFakeGatewayTransport({
      responses: [{ status: 200, bodyText: JSON.stringify({ output: [] }) }],
    });
    const reviewer = createDeepSeekReviewer({ transport: fake.transport, getCredentialContext: ctx(profile) });
    expect(await reviewer.review(request())).toMatchObject({ ok: false, error: 'bad-model-output' });
  });

  it('emits GLM reasoning_content through onThinking and keeps it out of the answer', async () => {
    const glm = getProviderPreset('preset-glm-coding-plan');
    if (glm === undefined) throw new Error('missing glm coding plan');
    const sse = [
      `data: ${JSON.stringify({ model: 'glm-5.3-flash', choices: [{ delta: { reasoning_content: '先看主送' } }] })}`,
      `data: ${JSON.stringify({ model: 'glm-5.3-flash', choices: [{ delta: { content: modelContent([]) } }] })}`,
      `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}`,
      'data: [DONE]',
      '',
    ].join('\n');
    const fake = createFakeGatewayTransport({
      responses: [{ status: 200, bodyText: sse }],
    });
    const seen: string[] = [];
    const reviewer = createDeepSeekReviewer({
      transport: fake.transport,
      getCredentialContext: ctx(glm.profile),
    });
    const result = await reviewer.review(request(), {
      onThinking: (text) => {
        seen.push(text);
      },
    });
    expect(result.ok).toBe(true);
    expect(seen.at(-1)).toBe('先看主送');
  });

  it('keeps sending throttled progress while answer deltas flow', async () => {
    const glm = getProviderPreset('preset-glm-coding-plan');
    if (glm === undefined) throw new Error('missing glm coding plan');
    const lines = [
      `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: '思考' } }] })}`,
    ];
    const answer = '{"schemaVersion":1,"issues":[]}';
    for (const piece of answer.match(/.{1,4}/gu) ?? []) {
      lines.push(
        `data: ${JSON.stringify({ choices: [{ delta: { content: piece } }] })}`,
      );
    }
    lines.push(
      `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}`,
      'data: [DONE]',
      '',
    );
    const fake = createFakeGatewayTransport({
      responses: [{ status: 200, bodyText: lines.join('\n') }],
    });
    const seen: string[] = [];
    const answers: boolean[] = [];
    const reviewer = createDeepSeekReviewer({
      transport: fake.transport,
      getCredentialContext: ctx(glm.profile),
    });
    const result = await reviewer.review(request(), {
      onThinking: (text, answerStarted) => {
        seen.push(text);
        answers.push(answerStarted);
      },
    });
    expect(result.ok).toBe(true);
    // First reasoning emit plus the terminal flush: the stream stayed audible.
    expect(seen.length).toBeGreaterThanOrEqual(2);
    expect(seen.every((text) => text === '思考')).toBe(true);
    expect(answers.at(-1)).toBe(true);
    expect(answers[0]).toBe(false);
  });

  it('parses GLM SSE review JSON when explanations contain unescaped quotes', async () => {
    const glm = getProviderPreset('preset-glm-coding-plan');
    if (glm === undefined) throw new Error('missing glm coding plan');
    const broken =
      '{"schemaVersion":1,"issues":[{"ruleId":"punctuation-standard","originalText":"各部(室)","suggestedText":"各部（室）","explanation":"应使用全角括号"("和")，去除行首空格。"}]}';
    const sse = [
      `data: ${JSON.stringify({ choices: [{ delta: { content: broken } }] })}`,
      `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}`,
      'data: [DONE]',
      '',
    ].join('\n');
    const fake = createFakeGatewayTransport({
      responses: [{ status: 200, bodyText: sse }],
    });
    const reviewer = createDeepSeekReviewer({
      transport: fake.transport,
      getCredentialContext: ctx(glm.profile),
    });
    const result = await reviewer.review(request());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.issues).toHaveLength(1);
    expect(result.value.issues[0]?.explanation).toContain('全角括号');
  });

  it('reports bounded content diagnostics when the answer is not JSON', async () => {
    const glm = getProviderPreset('preset-glm-coding-plan');
    if (glm === undefined) throw new Error('missing glm coding plan');
    const bad = '前缀说明 {"schemaVersion":1,"issues":[},不是合法JSON';
    const sse = [
      `data: ${JSON.stringify({ choices: [{ delta: { content: bad } }] })}`,
      `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}`,
      'data: [DONE]',
      '',
    ].join('\n');
    const fake = createFakeGatewayTransport({
      responses: [{ status: 200, bodyText: sse }],
    });
    const reviewer = createDeepSeekReviewer({
      transport: fake.transport,
      getCredentialContext: ctx(glm.profile),
    });
    const result = await reviewer.review(request());
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBe('bad-model-output');
      expect(result.detail).toBe(`content-not-json; chars=${String(bad.length)}; shape=json-syntax`);
      expect(result.detail).not.toContain(bad);
    }
  });

  it('reports non-streaming content shape diagnostics without leaking model output', async () => {
    const ark = getProviderPreset('preset-ark-coding-plan');
    if (ark === undefined) throw new Error('missing ark coding plan');
    const bad = '审阅完成，全文通顺，未见明显错漏。';
    const fake = createFakeGatewayTransport({
      responses: [
        {
          status: 200,
          bodyText: JSON.stringify({
            id: 'chatcmpl-1',
            model: 'deepseek-v4-1-flash-261017',
            choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: bad } }],
          }),
        },
      ],
    });
    const reviewer = createDeepSeekReviewer({
      transport: fake.transport,
      getCredentialContext: ctx(ark.profile),
    });
    const result = await reviewer.review(request());
    expect(result).toEqual({
      ok: false,
      error: 'bad-model-output',
      detail: `content-not-json; chars=${String(bad.length)}; shape=prose`,
    });
  });

  it('reports length-cap when the output budget starves the answer', async () => {
    const glm = getProviderPreset('preset-glm-coding-plan');
    if (glm === undefined) throw new Error('missing glm coding plan');
    const sse = [
      `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: '想' } }] })}`,
      `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'length' }] })}`,
      'data: [DONE]',
      '',
    ].join('\n');
    const fake = createFakeGatewayTransport({
      responses: [{ status: 200, bodyText: sse }],
    });
    const reviewer = createDeepSeekReviewer({
      transport: fake.transport,
      getCredentialContext: ctx(glm.profile),
    });
    expect(await reviewer.review(request())).toEqual({
      ok: false,
      error: 'bad-model-output',
      detail: 'length-cap',
    });
  });

  it('keeps the preview moving after the thinking buffer passes its cap', async () => {
    const glm = getProviderPreset('preset-glm-coding-plan');
    if (glm === undefined) throw new Error('missing glm coding plan');
    const first = '甲'.repeat(12_000);
    const second = '乙'.repeat(100);
    const sse = [
      `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: first } }] })}`,
      `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: second } }] })}`,
      `data: ${JSON.stringify({ choices: [{ delta: { content: modelContent([]) } }] })}`,
      `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}`,
      'data: [DONE]',
      '',
    ].join('\n');
    const fake = createFakeGatewayTransport({
      responses: [{ status: 200, bodyText: sse }],
    });
    const seen: string[] = [];
    const reviewer = createDeepSeekReviewer({
      transport: fake.transport,
      getCredentialContext: ctx(glm.profile),
    });
    const result = await reviewer.review(request(), {
      onThinking: (text) => {
        seen.push(text);
      },
    });
    expect(result.ok).toBe(true);
    expect(seen[0]).toBe('甲'.repeat(2000));
    expect(seen.at(-1)).toBe('甲'.repeat(1900) + '乙'.repeat(100));
    expect(seen[0]).not.toBe(seen.at(-1));
  });

  it('transports only the live tail of a long reasoning chain', async () => {
    const glm = getProviderPreset('preset-glm-coding-plan');
    if (glm === undefined) throw new Error('missing glm coding plan');
    const longReasoning = '甲'.repeat(5000);
    const sse = [
      `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: longReasoning } }] })}`,
      `data: ${JSON.stringify({ choices: [{ delta: { content: modelContent([]) } }] })}`,
      `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}`,
      'data: [DONE]',
      '',
    ].join('\n');
    const fake = createFakeGatewayTransport({
      responses: [{ status: 200, bodyText: sse }],
    });
    const seen: string[] = [];
    const reviewer = createDeepSeekReviewer({
      transport: fake.transport,
      getCredentialContext: ctx(glm.profile),
    });
    const result = await reviewer.review(request(), {
      onThinking: (text) => {
        seen.push(text);
      },
    });
    expect(result.ok).toBe(true);
    expect(seen.length).toBeGreaterThan(0);
    for (const text of seen) {
      expect(text.length).toBeLessThanOrEqual(2000);
      expect(text).toBe(longReasoning.slice(-text.length));
    }
  });

  it('W12: latches abnormal finish_reason even when followed by stop and valid JSON', async () => {
    const glm = getProviderPreset('preset-glm-coding-plan');
    if (glm === undefined) throw new Error('missing glm coding plan');
    const validJson = modelContent([]);

    for (const [firstFinish, secondFinish, expectedDetail, expectedUsageFinish] of [
      ['length', 'stop', 'length-cap', 'length'],
      ['content_filter', 'stop', 'completion-incomplete', 'filtered'],
      ['stop', 'length', 'length-cap', 'length'],
      ['stop', 'stop', 'completion-incomplete', 'unknown'],
    ] as const) {
      const sse = [
        `data: ${JSON.stringify({ choices: [{ delta: { content: validJson }, finish_reason: firstFinish }] })}`,
        `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: secondFinish }] })}`,
        'data: [DONE]',
        '',
      ].join('\n');
      const fake = createFakeGatewayTransport({ responses: [{ status: 200, bodyText: sse }] });
      const onUsage = vi.fn();
      const reviewer = createDeepSeekReviewer({
        transport: fake.transport,
        getCredentialContext: ctx(glm.profile),
      });
      const reviewRes = await reviewer.review(request(), { onUsage });
      expect(reviewRes).toEqual({ ok: false, error: 'bad-model-output', detail: expectedDetail });
      expect(onUsage).toHaveBeenLastCalledWith(expect.objectContaining({ finish: expectedUsageFinish }));

      const fakeChat = createFakeGatewayTransport({ responses: [{ status: 200, bodyText: sse }] });
      const chatReviewer = createDeepSeekReviewer({
        transport: fakeChat.transport,
        getCredentialContext: ctx(glm.profile),
      });
      const chatRes = await chatReviewer.chat([{ role: 'user', content: '测试' }]);
      expect(chatRes).toEqual({ ok: false, error: 'bad-model-output', detail: expectedDetail });
    }
  });

  it('W12: accepts trailing usage-only frames after stop, and rejects extra answer content after stop or [DONE]', async () => {
    const glm = getProviderPreset('preset-glm-coding-plan');
    if (glm === undefined) throw new Error('missing glm coding plan');
    const validJson = modelContent([]);

    // Valid trailing usage frame (choices: []) after finish_reason: stop -> succeeds with usage preserved.
    const validWithUsage = [
      `data: ${JSON.stringify({ choices: [{ delta: { content: validJson } }] })}`,
      `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}`,
      `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } })}`,
      'data: [DONE]',
      '',
    ].join('\n');
    const onUsage = vi.fn();
    const okReviewer = createDeepSeekReviewer({
      transport: createFakeGatewayTransport({ responses: [{ status: 200, bodyText: validWithUsage }] }).transport,
      getCredentialContext: ctx(glm.profile),
    });
    const okResult = await okReviewer.review(request(), { onUsage });
    expect(okResult.ok).toBe(true);
    expect(onUsage).toHaveBeenLastCalledWith(expect.objectContaining({ finish: 'stop', inputTokens: 10, outputTokens: 5 }));

    // Extra answer delta after finish_reason: stop -> rejected.
    const extraAfterStop = [
      `data: ${JSON.stringify({ choices: [{ delta: { content: validJson }, finish_reason: 'stop' }] })}`,
      `data: ${JSON.stringify({ choices: [{ delta: { content: ' ' } }] })}`,
      'data: [DONE]',
      '',
    ].join('\n');
    const extraReviewer = createDeepSeekReviewer({
      transport: createFakeGatewayTransport({ responses: [{ status: 200, bodyText: extraAfterStop }] }).transport,
      getCredentialContext: ctx(glm.profile),
    });
    expect(await extraReviewer.review(request())).toEqual({ ok: false, error: 'bad-model-output', detail: 'no-choices' });

    // Frame arriving after [DONE] -> rejected.
    const afterDone = [
      `data: ${JSON.stringify({ choices: [{ delta: { content: validJson }, finish_reason: 'stop' }] })}`,
      'data: [DONE]',
      `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 1 } })}`,
      '',
    ].join('\n');
    const afterDoneReviewer = createDeepSeekReviewer({
      transport: createFakeGatewayTransport({ responses: [{ status: 200, bodyText: afterDone }] }).transport,
      getCredentialContext: ctx(glm.profile),
    });
    expect(await afterDoneReviewer.review(request())).toEqual({ ok: false, error: 'bad-model-output', detail: 'no-choices' });
  });

  it('A-10: requires finish_reason stop on built-in streams while preserving legacy compat.stream profiles', async () => {
    const glm = getProviderPreset('preset-glm-coding-plan');
    const custom = getProviderPreset('preset-custom-openai');
    if (glm === undefined || custom === undefined) throw new Error('missing presets');
    const validJson = '{"schemaVersion":1,"issues":[]}';
    const bareDone = [
      `data: ${JSON.stringify({ choices: [{ delta: { content: validJson } }] })}`,
      'data: [DONE]',
      '',
    ].join('\n');
    const strictReviewer = createDeepSeekReviewer({
      transport: createFakeGatewayTransport({ responses: Array.from({ length: 2 }, () => ({ status: 200, bodyText: bareDone })) }).transport,
      getCredentialContext: ctx(glm.profile),
    });
    expect(await strictReviewer.review(request())).toEqual({ ok: false, error: 'bad-model-output', detail: 'no-choices' });

    expect((await strictReviewer.chat([{ role: 'user', content: '合成问题' }])).ok).toBe(false);
    const compatProfile = { ...custom.profile, baseUrl: 'https://compat.example.invalid/v1', compat: { stream: true } };
    const compatReviewer = createDeepSeekReviewer({
      transport: createFakeGatewayTransport({ responses: Array.from({ length: 2 }, () => ({ status: 200, bodyText: bareDone })) }).transport,
      getCredentialContext: ctx(compatProfile),
    });
    expect((await compatReviewer.review(request())).ok).toBe(true);
    expect((await compatReviewer.chat([{ role: 'user', content: '合成问题' }])).ok).toBe(true);
  });
});
