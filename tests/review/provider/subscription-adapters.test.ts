import { describe, expect, it } from 'vitest';

import type { GatewayReviewRequest } from '../../../src/review/gateway/gateway-contract';
import { createOpenAICompatibleReviewer } from '../../../src/review/provider/deepseek-adapter';
import { createFakeGatewayTransport } from '../../../src/testing/review/fake-gateway-transport';
import {
  API_ADAPTERS,
  authHeadersFor,
  codexSseOutputText,
  completionsOutputText,
} from '../../../src/review/provider/api-adapters';
import {
  getProviderPreset,
  profileForPresetModel,
} from '../../../src/review/provider/model-catalog';
import {
  AGENT_PLAN_CHAT_FIXTURE,
  CODEX_REVIEW_SSE_FIXTURE,
  XAI_RESPONSES_FIXTURE,
} from '../../fixtures/provider-responses';

const request: GatewayReviewRequest = {
  requestId: 'request-fixture',
  text: '测试正文。',
  profile: 'official-v1',
  locale: 'zh-CN',
};

const GLM_COMPLETIONS_REVIEW_FIXTURE = JSON.stringify({
  model: 'glm-5.3',
  choices: [
    {
      message: {
        content: JSON.stringify({ schemaVersion: 1, issues: [] }),
      },
    },
  ],
});

const GLM_COMPLETIONS_CHAT_FIXTURE = JSON.stringify({
  model: 'glm-5.3',
  choices: [{ message: { content: '智谱答复' } }],
});

function glmSseLine(delta: Record<string, unknown>, extra: Record<string, unknown> = {}): string {
  return `data: ${JSON.stringify({
    model: 'glm-5.3-flash',
    choices: [{ delta, ...extra }],
  })}`;
}

const GLM_COMPLETIONS_REVIEW_SSE = [
  glmSseLine({ content: '{"schemaVersion":1,' }),
  glmSseLine({ content: '"issues":[]}' }),
  glmSseLine({}, { finish_reason: 'stop' }),
  'data: [DONE]',
  '',
].join('\n');

const GLM_COMPLETIONS_CHAT_SSE = [
  glmSseLine({ reasoning_content: 'think' }),
  glmSseLine({ content: '智谱答复' }),
  glmSseLine({}, { finish_reason: 'stop' }),
  'data: [DONE]',
  '',
].join('\n');

function profile(presetId: string, modelId?: string) {
  const preset = getProviderPreset(presetId);
  if (preset === undefined) throw new Error('missing preset');
  if (modelId === undefined) return preset.profile;
  const selected = profileForPresetModel(preset, modelId);
  if (selected === null) throw new Error('missing model');
  return selected;
}

describe('subscription/API adapter fixtures', () => {
  it('uses the selected model for the Codex review body, preserving saved older IDs', () => {
    const codex = profile('preset-chatgpt-codex');
    expect(codex.model).toBe('gpt-6.1-sol');
    const body = JSON.parse(
      API_ADAPTERS[codex.api].buildReviewBody(codex, 'low', request),
    ) as Record<string, unknown>;
    expect(body.model).toBe('gpt-6.1-sol');
    expect(JSON.parse(API_ADAPTERS[codex.api].buildReviewBody({ ...codex, model: 'gpt-5.6-sol' }, 'low', request)).model).toBe('gpt-5.6-sol');
  });

  it('locks the selected model id into buildReviewBody/buildChatBody for EVERY Codex catalog model', () => {
    const chatgpt = getProviderPreset('preset-chatgpt-codex');
    if (chatgpt === undefined) throw new Error('missing preset-chatgpt-codex');
    expect(chatgpt.models.length).toBeGreaterThanOrEqual(3);
    for (const model of chatgpt.models) {
      const codex = profileForPresetModel(chatgpt, model.id);
      if (codex === null) throw new Error(`missing model ${model.id}`);
      const adapter = API_ADAPTERS[codex.api];
      const reviewBody = JSON.parse(
        adapter.buildReviewBody(codex, 'low', request),
      ) as Record<string, unknown>;
      expect(reviewBody.model).toBe(model.id);
      const chatBody = JSON.parse(
        adapter.buildChatBody(codex, 'low', [{ role: 'user', content: 'hi' }]),
      ) as Record<string, unknown>;
      expect(chatBody.model).toBe(model.id);
    }
  });

  it('locks the selected model id into buildReviewBody/buildChatBody for EVERY SuperGrok catalog model', () => {
    const supergrok = getProviderPreset('preset-supergrok');
    if (supergrok === undefined) throw new Error('missing preset-supergrok');
    expect(supergrok.models.length).toBeGreaterThanOrEqual(1);
    for (const model of supergrok.models) {
      const xai = profileForPresetModel(supergrok, model.id);
      if (xai === null) throw new Error(`missing model ${model.id}`);
      const adapter = API_ADAPTERS[xai.api];
      const reviewBody = JSON.parse(
        adapter.buildReviewBody(xai, 'low', request),
      ) as Record<string, unknown>;
      expect(reviewBody.model).toBe(model.id);
      const chatBody = JSON.parse(
        adapter.buildChatBody(xai, 'low', [{ role: 'user', content: 'hi' }]),
      ) as Record<string, unknown>;
      expect(chatBody.model).toBe(model.id);
    }
  });

  it('posts the selected model id through the shared review/chat client for EVERY Codex catalog model', async () => {
    const chatgpt = getProviderPreset('preset-chatgpt-codex');
    if (chatgpt === undefined) throw new Error('missing preset-chatgpt-codex');
    for (const model of chatgpt.models) {
      const codex = profileForPresetModel(chatgpt, model.id);
      if (codex === null) throw new Error(`missing model ${model.id}`);
      const fake = createFakeGatewayTransport({
        responses: [
          { status: 200, bodyText: CODEX_REVIEW_SSE_FIXTURE },
          { status: 200, bodyText: CODEX_REVIEW_SSE_FIXTURE },
        ],
      });
      const reviewer = createOpenAICompatibleReviewer({
        transport: fake.transport,
        getCredentialContext: async () => ({
          profile: codex,
          secret: 'codex-access',
          accountId: 'acct-123',
        }),
      });
      expect((await reviewer.review(request)).ok).toBe(true);
      expect((await reviewer.chat([{ role: 'user', content: 'hi' }])).ok).toBe(true);
      const calls = fake.calls();
      expect(calls).toHaveLength(2);
      for (const call of calls) {
        expect(JSON.parse(call.body)).toMatchObject({ model: model.id });
      }
    }
  });

  it('locks gpt-5.6-luna into the exact review/chat bodies the shared client posts', async () => {
    const luna = profile('preset-chatgpt-codex', 'gpt-5.6-luna');
    expect(luna.model).toBe('gpt-5.6-luna');
    const adapter = API_ADAPTERS[luna.api];
    expect(
      JSON.parse(adapter.buildReviewBody(luna, 'low', request)),
    ).toMatchObject({ model: 'gpt-5.6-luna' });
    expect(
      JSON.parse(adapter.buildChatBody(luna, 'low', [{ role: 'user', content: 'hi' }])),
    ).toMatchObject({ model: 'gpt-5.6-luna' });

    const fake = createFakeGatewayTransport({
      responses: [
        { status: 200, bodyText: CODEX_REVIEW_SSE_FIXTURE },
        { status: 200, bodyText: CODEX_REVIEW_SSE_FIXTURE },
      ],
    });
    const reviewer = createOpenAICompatibleReviewer({
      transport: fake.transport,
      getCredentialContext: async () => ({
        profile: luna,
        secret: 'codex-access',
        accountId: 'acct-123',
      }),
    });
    expect((await reviewer.review(request)).ok).toBe(true);
    expect((await reviewer.chat([{ role: 'user', content: 'hi' }])).ok).toBe(true);
    for (const call of fake.calls()) {
      expect(JSON.parse(call.body)).toMatchObject({ model: 'gpt-5.6-luna' });
    }
  });

  it('builds Codex streaming Responses and extracts a complete SSE fixture', () => {
    const codex = profile('preset-chatgpt-codex');
    const adapter = API_ADAPTERS[codex.api];
    const body = JSON.parse(adapter.buildReviewBody(codex, 'low', request)) as Record<string, unknown>;
    expect(body.stream).toBe(true);
    expect(body.store).toBe(false);
    expect(body.input).toBeDefined();
    expect(body.text).toEqual({ verbosity: 'low' });
    // The Codex backend rejects the generic Responses extras; the body is
    // built from scratch and must never inherit json_object / max_output_tokens.
    expect(body).not.toHaveProperty('max_output_tokens');
    expect(body.reasoning).toEqual({ effort: 'low' });
    expect(JSON.stringify(body)).not.toContain('json_object');
    expect(adapter.protocolHeaders(codex)).toMatchObject({
      Accept: 'text/event-stream',
      'OpenAI-Beta': 'responses=experimental',
      originator: 'pi',
    });
    expect(codexSseOutputText(CODEX_REVIEW_SSE_FIXTURE)).toBe(
      '{"schemaVersion":1,"issues":[]}',
    );
    const extracted = adapter.extractReview(CODEX_REVIEW_SSE_FIXTURE);
    expect(extracted).toEqual({
      ok: true,
      value: { schemaVersion: 1, issues: [] },
    });
  });

  it('runs the shared review client against the Codex SSE fixture with account headers', async () => {
    const codex = profile('preset-chatgpt-codex');
    const fake = createFakeGatewayTransport({
      responses: [{ status: 200, bodyText: CODEX_REVIEW_SSE_FIXTURE }],
    });
    const reviewer = createOpenAICompatibleReviewer({
      transport: fake.transport,
      getCredentialContext: async () => ({
        profile: codex,
        secret: 'codex-access',
        accountId: 'acct-123',
      }),
    });
    const result = await reviewer.review(request);
    expect(result.ok).toBe(true);
    const call = fake.calls()[0]!;
    expect(call.url).toBe('https://chatgpt.com/backend-api/codex/responses');
    expect(call.headers).toMatchObject({
      Authorization: 'Bearer codex-access',
      'ChatGPT-Account-Id': 'acct-123',
      Accept: 'text/event-stream',
      originator: 'pi',
    });
    expect(JSON.parse(call.body)).toMatchObject({ stream: true, store: false });
  });

  it('requires and sends the safely extracted ChatGPT account binding', () => {
    const codex = profile('preset-chatgpt-codex');
    expect(authHeadersFor(codex, 'access-token', 'acct-123')).toEqual({
      Authorization: 'Bearer access-token',
      'ChatGPT-Account-Id': 'acct-123',
    });
    expect(() => authHeadersFor(codex, 'access-token')).toThrow(
      'codex-account-id-missing',
    );
  });

  it('locks grok-4.7 into the exact Responses review/chat bodies the shared client posts', async () => {
    const xai = profile('preset-supergrok', 'grok-4.7');
    expect(xai.model).toBe('grok-4.7');
    expect(xai.api).toBe('openai-responses');
    expect(xai.chatPath).toBe('/responses');
    const adapter = API_ADAPTERS[xai.api];
    expect(
      JSON.parse(adapter.buildReviewBody(xai, 'none', request)),
    ).toMatchObject({ model: 'grok-4.7' });
    expect(
      JSON.parse(adapter.buildChatBody(xai, 'none', [{ role: 'user', content: 'hi' }])),
    ).toMatchObject({ model: 'grok-4.7' });

    const fake = createFakeGatewayTransport({
      responses: [
        {
          status: 200,
          bodyText: JSON.stringify({
            model: 'grok-4.7',
            output: [
              {
                type: 'message',
                content: [
                  {
                    type: 'output_text',
                    text: JSON.stringify({ schemaVersion: 1, issues: [] }),
                  },
                ],
              },
            ],
          }),
        },
        {
          status: 200,
          bodyText: JSON.stringify({
            model: 'grok-4.7',
            output: [
              {
                type: 'message',
                content: [{ type: 'output_text', text: '答复' }],
              },
            ],
          }),
        },
      ],
    });
    const reviewer = createOpenAICompatibleReviewer({
      transport: fake.transport,
      getCredentialContext: async () => ({ profile: xai, secret: 'xai-token' }),
    });
    const reviewResult = await reviewer.review(request);
    expect(reviewResult).toMatchObject({ ok: true, servedModel: 'grok-4.7' });
    const chatResult = await reviewer.chat([{ role: 'user', content: 'hi' }]);
    expect(chatResult).toMatchObject({ ok: true, text: '答复', servedModel: 'grok-4.7' });
    for (const call of fake.calls()) {
      expect(JSON.parse(call.body)).toMatchObject({ model: 'grok-4.7' });
    }
  });

  it('uses the shared OpenAI Responses adapter for the xAI fixture', () => {
    const xai = profile('preset-xai-api', 'grok-4.7');
    expect(xai.api).toBe('openai-responses');
    const extracted = API_ADAPTERS[xai.api].extractReview(XAI_RESPONSES_FIXTURE);
    expect(extracted).toEqual({
      ok: true,
      value: { schemaVersion: 1, issues: [] },
    });
  });

  it('posts every GLM Coding Plan model through the shared Completions/Bearer path', async () => {
    const plan = getProviderPreset('preset-glm-coding-plan');
    if (plan === undefined) throw new Error('missing preset-glm-coding-plan');
    expect(plan.models.map((model) => model.id)).toEqual([
      'glm-5.3',
      'glm-5.3-flash',
    ]);

    for (const model of plan.models) {
      const selected = profileForPresetModel(plan, model.id);
      if (selected === null) throw new Error(`missing model ${model.id}`);
      expect(selected).toMatchObject({
        api: 'openai-completions',
        authDriver: 'api-key',
        apiKeyStyle: 'bearer',
        thinkingFormat: 'glm',
        baseUrl: 'https://open.bigmodel.cn/api/coding/paas/v4',
        chatPath: '/chat/completions',
        model: model.id,
      });
      expect(authHeadersFor(selected, 'coding-plan-key')).toEqual({
        Authorization: 'Bearer coding-plan-key',
      });

      const adapter = API_ADAPTERS[selected.api];
      expect(adapter.extractReview(GLM_COMPLETIONS_REVIEW_FIXTURE)).toEqual({
        ok: true,
        servedModel: 'glm-5.3',
        value: { schemaVersion: 1, issues: [] },
      });
      expect(adapter.extractChat(GLM_COMPLETIONS_CHAT_FIXTURE)).toEqual({
        servedModel: 'glm-5.3',
        text: '智谱答复',
      });
      expect(
        JSON.parse(adapter.buildReviewBody(selected, 'high', request)),
      ).toMatchObject({ model: model.id, stream: true });
      expect(
        JSON.parse(
          adapter.buildChatBody(selected, 'high', [
            { role: 'user', content: 'hi' },
          ]),
        ),
      ).toMatchObject({ model: model.id, stream: true });

      const fake = createFakeGatewayTransport({
        responses: [
          { status: 200, bodyText: GLM_COMPLETIONS_REVIEW_SSE },
          { status: 200, bodyText: GLM_COMPLETIONS_CHAT_SSE },
        ],
      });
      const reviewer = createOpenAICompatibleReviewer({
        transport: fake.transport,
        getCredentialContext: async () => ({
          profile: selected,
          secret: 'coding-plan-key',
        }),
      });
      expect(await reviewer.review(request)).toMatchObject({ ok: true });
      expect(await reviewer.chat([{ role: 'user', content: 'hi' }])).toMatchObject({
        ok: true,
        text: '智谱答复',
      });
      expect(fake.calls()).toHaveLength(2);
      for (const call of fake.calls()) {
        expect(call.url).toBe(
          'https://open.bigmodel.cn/api/coding/paas/v4/chat/completions',
        );
        expect(call.headers).toMatchObject({
          Authorization: 'Bearer coding-plan-key',
          'Content-Type': 'application/json',
        });
        expect(JSON.parse(call.body)).toMatchObject({
          model: model.id,
          stream: true,
        });
      }
    }
  });

  it('parses GLM Coding Plan Chat Completions SSE and ignores reasoning deltas', () => {
    expect(completionsOutputText(GLM_COMPLETIONS_REVIEW_SSE)).toBe(
      '{"schemaVersion":1,"issues":[]}',
    );
    expect(completionsOutputText(GLM_COMPLETIONS_CHAT_SSE)).toBe('智谱答复');
    expect(completionsOutputText('data: {"choices":[{"delta":{"content":"x"}}]}\n')).toBeUndefined();
    const selected = profile('preset-glm-coding-plan');
    const adapter = API_ADAPTERS[selected.api];
    expect(adapter.extractReview(GLM_COMPLETIONS_REVIEW_SSE)).toEqual({
      ok: true,
      servedModel: 'glm-5.3-flash',
      value: { schemaVersion: 1, issues: [] },
    });
    expect(adapter.extractChat(GLM_COMPLETIONS_CHAT_SSE)).toEqual({
      servedModel: 'glm-5.3-flash',
      text: '智谱答复',
    });
  });

  it('sends GLM Coding Plan thinking + reasoning_effort for every local thinking level', () => {
    const selected = profile('preset-glm-coding-plan');
    const adapter = API_ADAPTERS[selected.api];
    const expectations = [
      ['none', 'low'],
      ['minimal', 'low'],
      ['low', 'low'],
      ['medium', 'high'],
      ['high', 'high'],
      ['xhigh', 'max'],
      ['max', 'max'],
    ] as const;

    for (const [level, effort] of expectations) {
      const review = JSON.parse(
        adapter.buildReviewBody(selected, level, request),
      ) as Record<string, unknown>;
      const chat = JSON.parse(
        adapter.buildChatBody(selected, level, [
          { role: 'user', content: 'hi' },
        ]),
      ) as Record<string, unknown>;
      for (const body of [review, chat]) {
        expect(body).toMatchObject({
          thinking: { type: 'enabled', clear_thinking: false },
          reasoning_effort: effort,
        });
        expect(body).not.toHaveProperty('reasoning');
        expect((body.thinking as { type: string }).type).not.toBe('disabled');
      }
    }
  });

  it('runs the Agent Plan default through the shared Chat Completions reviewer path', async () => {
    const plan = profile('preset-ark-agent-plan');
    expect(plan).toMatchObject({
      api: 'openai-completions',
      authDriver: 'agent-plan-key',
      baseUrl: 'https://ark.cn-beijing.volces.com/api/plan/v3',
      chatPath: '/chat/completions',
      model: 'doubao-seed-2.1-pro',
    });
    const fake = createFakeGatewayTransport({
      responses: [{ status: 200, bodyText: AGENT_PLAN_CHAT_FIXTURE }],
    });
    const reviewer = createOpenAICompatibleReviewer({
      transport: fake.transport,
      getCredentialContext: async () => ({
        profile: plan,
        secret: 'plan-key',
      }),
    });

    expect(await reviewer.review(request)).toEqual({
      ok: true,
      value: { schemaVersion: 1, requestId: request.requestId, issues: [] },
      requestedModel: plan.model,
    });
    const call = fake.calls()[0]!;
    expect(call.url).toBe(
      'https://ark.cn-beijing.volces.com/api/plan/v3/chat/completions',
    );
    expect(call.headers.Authorization).toBe('Bearer plan-key');
    const body = JSON.parse(call.body) as Record<string, unknown>;
    expect(body).toMatchObject({
      model: 'doubao-seed-2.1-pro',
      stream: false,
    });
  });

  it('sends Ark Coding Plan reviews only to the Coding Plan endpoint with a Bearer Ark key', async () => {
    const coding = profile('preset-ark-coding-plan');
    const fake = createFakeGatewayTransport({
      responses: [{ status: 200, bodyText: AGENT_PLAN_CHAT_FIXTURE }],
    });
    const reviewer = createOpenAICompatibleReviewer({
      transport: fake.transport,
      getCredentialContext: async () => ({ profile: coding, secret: 'ark-key' }),
    });
    expect(await reviewer.review(request)).toEqual({
      ok: true,
      value: { schemaVersion: 1, requestId: request.requestId, issues: [] },
      requestedModel: 'doubao-seed-2.1-pro',
    });
    const call = fake.calls()[0]!;
    // 不得落到按量计费的 /api/v3 或 Agent Plan 的 /api/plan/v3。
    expect(call.url).toBe('https://ark.cn-beijing.volces.com/api/coding/v3/chat/completions');
    expect(call.headers.Authorization).toBe('Bearer ark-key');
    expect(JSON.parse(call.body)).toMatchObject({ model: 'doubao-seed-2.1-pro', stream: false });
    const plan = getProviderPreset('preset-ark-coding-plan')!;
    for (const model of plan.models) {
      const selected = profileForPresetModel(plan, model.id)!;
      const adapter = API_ADAPTERS[selected.api];
      expect(JSON.parse(adapter.buildReviewBody(selected, 'low', request)).model, model.id).toBe(model.id);
      expect(JSON.parse(adapter.buildChatBody(selected, 'low', [{ role: 'user', content: 'hi' }])).model, model.id).toBe(model.id);
    }
  });

  it('sends Bailian Token Plan reviews and chats via SSE with reasoning_effort mapping and without json_object or temperature', async () => {
    const plan = getProviderPreset('preset-bailian-token-plan')!;
    const bailian = profile('preset-bailian-token-plan');
    const reviewSse = [
      `data: ${JSON.stringify({ model: 'qwen4-max', choices: [{ delta: { reasoning_content: '正在通读公文…' } }] })}`,
      `data: ${JSON.stringify({ model: 'qwen4-max', choices: [{ delta: { content: '```json\n{"schemaVersion":1,"issues":[]}\n```' } }] })}`,
      `data: ${JSON.stringify({ model: 'qwen4-max', choices: [{ delta: {}, finish_reason: 'stop' }] })}`,
      'data: [DONE]',
      '',
    ].join('\n');
    const chatSse = [
      `data: ${JSON.stringify({ model: 'qwen4-max', choices: [{ delta: { reasoning_content: '思考中' } }] })}`,
      `data: ${JSON.stringify({ model: 'qwen4-max', choices: [{ delta: { content: '百炼答复' } }] })}`,
      `data: ${JSON.stringify({ model: 'qwen4-max', choices: [{ delta: {}, finish_reason: 'stop' }] })}`,
      'data: [DONE]',
      '',
    ].join('\n');
    const fake = createFakeGatewayTransport({
      responses: [
        { status: 200, bodyText: reviewSse },
        { status: 200, bodyText: chatSse },
      ],
    });
    const reviewer = createOpenAICompatibleReviewer({
      transport: fake.transport,
      getCredentialContext: async () => ({ profile: bailian, secret: 'sk-sp-token-plan-key' }),
      getThinkingLevel: async () => 'xhigh',
    });
    const thinkingChunks: string[] = [];
    const reviewResult = await reviewer.review(request, {
      onThinking: (text) => { if (text) thinkingChunks.push(text); },
    });
    expect(reviewResult).toEqual({
      ok: true,
      value: { schemaVersion: 1, requestId: request.requestId, issues: [] },
      requestedModel: 'qwen4-max',
      servedModel: 'qwen4-max',
    });
    expect(thinkingChunks.some((t) => t.includes('正在通读公文'))).toBe(true);
    const chatResult = await reviewer.chat([{ role: 'user', content: 'hi' }]);
    expect(chatResult).toEqual({
      ok: true,
      text: '百炼答复',
      requestedModel: 'qwen4-max',
      servedModel: 'qwen4-max',
    });
    expect(fake.calls()).toHaveLength(2);
    for (const call of fake.calls()) {
      expect(call.url).toBe('https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/chat/completions');
      expect(call.headers).toMatchObject({
        Authorization: 'Bearer sk-sp-token-plan-key',
        'Content-Type': 'application/json',
      });
      const body = JSON.parse(call.body) as Record<string, unknown>;
      expect(body).toMatchObject({ model: 'qwen4-max', stream: true, max_tokens: 32_768, reasoning_effort: 'xhigh' });
      expect(body).not.toHaveProperty('response_format');
      expect(body).not.toHaveProperty('temperature');
      expect(body).not.toHaveProperty('thinking');
      expect(body).not.toHaveProperty('thinking_budget');
      expect(body).not.toHaveProperty('enable_thinking');
    }
    const adapter = API_ADAPTERS[bailian.api];
    // Service default omits reasoning_effort; minimal maps to low; low/medium/high/xhigh/max pass through verbatim.
    for (const [level, expected] of [
      ['none', undefined],
      ['minimal', 'low'],
      ['low', 'low'],
      ['medium', 'medium'],
      ['high', 'high'],
      ['xhigh', 'xhigh'],
      ['max', 'max'],
    ] as const) {
      const reviewBody = JSON.parse(adapter.buildReviewBody(bailian, level, request)) as Record<string, unknown>;
      const chatBody = JSON.parse(adapter.buildChatBody(bailian, level, [{ role: 'user', content: 'hi' }])) as Record<string, unknown>;
      for (const body of [reviewBody, chatBody]) {
        if (expected === undefined) expect(body).not.toHaveProperty('reasoning_effort');
        else expect(body.reasoning_effort).toBe(expected);
        expect(body).not.toHaveProperty('enable_thinking');
        expect(body).not.toHaveProperty('thinking_budget');
      }
    }
    for (const model of plan.models) {
      const selected = profileForPresetModel(plan, model.id)!;
      expect(JSON.parse(adapter.buildReviewBody(selected, 'high', request)), model.id).toMatchObject({
        model: model.id,
        stream: true,
        reasoning_effort: 'high',
      });
      expect(JSON.parse(adapter.buildChatBody(selected, 'high', [{ role: 'user', content: 'hi' }])), model.id).toMatchObject({
        model: model.id,
        stream: true,
        reasoning_effort: 'high',
      });
    }
  });

  it('keeps the shared Chat Completions adapter for every Agent Plan catalog model', () => {
    const plan = getProviderPreset('preset-ark-agent-plan');
    if (plan === undefined) throw new Error('missing preset-ark-agent-plan');
    expect(plan.models.length).toBeGreaterThanOrEqual(12);
    for (const model of plan.models) {
      const selected = profileForPresetModel(plan, model.id);
      if (selected === null) throw new Error(`missing model ${model.id}`);
      expect(selected).toMatchObject({
        api: 'openai-completions',
        authDriver: 'agent-plan-key',
        baseUrl: 'https://ark.cn-beijing.volces.com/api/plan/v3',
        chatPath: '/chat/completions',
      });
      const adapter = API_ADAPTERS[selected.api];
      expect(adapter.extractReview(AGENT_PLAN_CHAT_FIXTURE)).toEqual({
        ok: true,
        value: { schemaVersion: 1, issues: [] },
      });
      expect(authHeadersFor(selected, 'plan-key')).toEqual({
        Authorization: 'Bearer plan-key',
      });
    }
  });

  it('locks the selected model id into buildReviewBody/buildChatBody for EVERY Agent Plan catalog model', () => {
    const plan = getProviderPreset('preset-ark-agent-plan');
    if (plan === undefined) throw new Error('missing preset-ark-agent-plan');
    expect(plan.models.length).toBeGreaterThanOrEqual(12);
    for (const model of plan.models) {
      const selected = profileForPresetModel(plan, model.id);
      if (selected === null) throw new Error(`missing model ${model.id}`);
      const adapter = API_ADAPTERS[selected.api];
      const reviewBody = JSON.parse(
        adapter.buildReviewBody(selected, 'low', request),
      ) as Record<string, unknown>;
      expect(reviewBody.model).toBe(model.id);
      const chatBody = JSON.parse(
        adapter.buildChatBody(selected, 'low', [{ role: 'user', content: 'hi' }]),
      ) as Record<string, unknown>;
      expect(chatBody.model).toBe(model.id);
    }
  });

  it('fails closed on Codex SSE errors, malformed events, or truncated streams', () => {
    expect(codexSseOutputText('data: {"type":"error"}\n\n')).toBeUndefined();
    expect(codexSseOutputText('data: not-json\n\n')).toBeUndefined();
    expect(codexSseOutputText(
      'data: {"type":"response.output_text.delta","delta":"partial"}\n\n',
    )).toBeUndefined();
  });

  it('never surfaces a short credential in reviewer-visible error detail', async () => {
    const plan = profile('preset-ark-agent-plan');
    const fake = createFakeGatewayTransport({
      responses: [{
        status: 401,
        bodyText: JSON.stringify({ error: { message: 'invalid key 12 at volcengine.example' } }),
      }],
    });
    const reviewer = createOpenAICompatibleReviewer({
      transport: fake.transport,
      getCredentialContext: async () => ({ profile: plan, secret: '12' }),
    });
    const result = await reviewer.review(request);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBe('unauthorized');
      expect(result.detail).toBe('HTTP 401');
      expect(result.detail).not.toContain('12');
    }
  });

  it('never surfaces a short Codex account id in reviewer-visible detail', async () => {
    const codex = profile('preset-chatgpt-codex');
    const fake = createFakeGatewayTransport({
      responses: [{
        status: 401,
        bodyText: JSON.stringify({ error: { message: 'account acct-1 has no access' } }),
      }],
    });
    const reviewer = createOpenAICompatibleReviewer({
      transport: fake.transport,
      getCredentialContext: async () => ({
        profile: codex,
        secret: 'long-access-token',
        accountId: 'a1',
      }),
    });
    const result = await reviewer.review(request);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBe('unauthorized');
      expect(result.detail).toBe('HTTP 401');
      expect(result.detail).not.toContain('a1');
    }
  });
});
