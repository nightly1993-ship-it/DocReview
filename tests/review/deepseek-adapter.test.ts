import { describe, expect, it } from 'vitest';

import type { RequestId } from '../../src/domain/review';
import type { GatewayReviewRequest } from '../../src/review/gateway-contract';
import {
  createDeepSeekReviewer,
  DEEPSEEK_MODEL,
  DEEPSEEK_URL,
} from '../../src/review/deepseek-adapter';
import { createFakeGatewayTransport } from '../../src/testing/fake-gateway-transport';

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
  return JSON.stringify({
    schemaVersion: 1,
    issues,
  });
}

function chatResponse(content: string, status = 200) {
  return {
    status,
    bodyText: JSON.stringify({ choices: [{ message: { content } }] }),
  };
}

describe('createDeepSeekReviewer', () => {
  it('posts the fixed chat-completions payload and returns a validated response', async () => {
    const fake = createFakeGatewayTransport({
      responses: [
        chatResponse(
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
    const reviewer = createDeepSeekReviewer({
      transport: fake.transport,
      getKey: async () => KEY,
    });

    const result = await reviewer.review(request());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.requestId).toBe(requestId);
    expect(result.value.issues).toHaveLength(1);

    expect(fake.callCount()).toBe(1);
    const call = fake.calls()[0]!;
    expect(call.url).toBe(DEEPSEEK_URL);
    expect(call.headers.Authorization).toBe(`Bearer ${KEY}`);
    const body = JSON.parse(call.body) as {
      model: string;
      temperature: number;
      thinking?: { type: string };
      messages: { role: string; content: string }[];
    };
    expect(body.model).toBe(DEEPSEEK_MODEL);
    expect(body.model).toBe('deepseek-v4-flash');
    expect(body.temperature).toBe(0);
    expect(body.thinking).toEqual({ type: 'disabled' });
    expect((body as { max_tokens?: number }).max_tokens).toBe(16384);
    expect(body.messages[1]?.content).toContain('现将有关事项通知如下。');
  });

  it('sends enabled thinking when the stored level is not off', async () => {
    const fake = createFakeGatewayTransport({
      responses: [chatResponse(modelContent([]))],
    });
    const reviewer = createDeepSeekReviewer({
      transport: fake.transport,
      getKey: async () => KEY,
      getThinkingLevel: async () => 'low',
    });
    await reviewer.review(request());
    const body = JSON.parse(fake.calls()[0]!.body) as {
      thinking: { type: string; reasoning_effort?: string };
    };
    expect(body.thinking).toEqual({ type: 'enabled', reasoning_effort: 'low' });
  });

  it('returns plain assistant text for a discussion chat', async () => {
    const fake = createFakeGatewayTransport({
      responses: [
        {
          status: 200,
          bodyText: JSON.stringify({
            choices: [{ message: { content: '建议保留原句。' } }],
          }),
        },
      ],
    });
    const reviewer = createDeepSeekReviewer({
      transport: fake.transport,
      getKey: async () => KEY,
    });
    const result = await reviewer.chat([
      { role: 'user', content: '要不要改？' },
    ]);
    expect(result).toEqual({ ok: true, text: '建议保留原句。' });
    const body = JSON.parse(fake.calls()[0]!.body) as { messages: unknown };
    expect(body.messages).toEqual([{ role: 'user', content: '要不要改？' }]);
  });

  it('fails closed as no-key without calling the transport', async () => {
    const fake = createFakeGatewayTransport();
    const reviewer = createDeepSeekReviewer({
      transport: fake.transport,
      getKey: async () => null,
    });

    expect(await reviewer.review(request())).toEqual({ ok: false, error: 'no-key' });
    expect(fake.callCount()).toBe(0);
  });

  it('maps non-200 upstream responses to upstream-failed', async () => {
    const fake = createFakeGatewayTransport({
      responses: [chatResponse('', 401)],
    });
    const reviewer = createDeepSeekReviewer({
      transport: fake.transport,
      getKey: async () => KEY,
    });

    expect(await reviewer.review(request())).toMatchObject({
      ok: false,
      error: 'unauthorized',
    });
  });

  it('reads JSON from reasoning_content when message content is empty', async () => {
    const fake = createFakeGatewayTransport({
      responses: [
        {
          status: 200,
          bodyText: JSON.stringify({
            choices: [
              {
                finish_reason: 'stop',
                message: {
                  content: null,
                  reasoning_content: modelContent([]),
                },
              },
            ],
          }),
        },
      ],
    });
    const reviewer = createDeepSeekReviewer({
      transport: fake.transport,
      getKey: async () => KEY,
    });
    const result = await reviewer.review(request());
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.issues).toEqual([]);
  });

  it('accepts model JSON wrapped in a markdown fence', async () => {
    const fake = createFakeGatewayTransport({
      responses: [
        chatResponse(
          '```json\n' +
            modelContent([]) +
            '\n```',
        ),
      ],
    });
    const reviewer = createDeepSeekReviewer({
      transport: fake.transport,
      getKey: async () => KEY,
    });
    const result = await reviewer.review(request());
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.issues).toEqual([]);
  });

  it('fails closed as bad-model-output when model content is not JSON', async () => {
    const fake = createFakeGatewayTransport({
      responses: [chatResponse('plain text, not json')],
    });
    const reviewer = createDeepSeekReviewer({
      transport: fake.transport,
      getKey: async () => KEY,
    });

    expect(await reviewer.review(request())).toMatchObject({
      ok: false,
      error: 'bad-model-output',
    });
  });

  it('strips extra issue fields so a valid suggestion still passes Schema', async () => {
    const fake = createFakeGatewayTransport({
      responses: [
        chatResponse(
          JSON.stringify({
            schemaVersion: 1,
            issues: [
              {
                ruleId: 'typo-correction',
                originalText: '事项',
                suggestedText: '事项（修正）',
                explanation: '测试说明',
                offset: 3,
              },
            ],
          }),
        ),
      ],
    });
    const reviewer = createDeepSeekReviewer({
      transport: fake.transport,
      getKey: async () => KEY,
    });
    const result = await reviewer.review(request());
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.issues).toHaveLength(1);
      expect(result.value.issues[0]?.ruleId).toBe('typo-correction');
    }
  });

  it('rejects schema-invalid model output even when JSON parses', async () => {
    // Uppercase ruleId violates the controlled ruleId format.
    const fake = createFakeGatewayTransport({
      responses: [
        chatResponse(
          modelContent([
            {
              ruleId: 'NOT-A-CONTROLLED-RULE',
              originalText: '事项',
              suggestedText: '事项',
              explanation: 'x',
            },
          ]),
        ),
      ],
    });
    const reviewer = createDeepSeekReviewer({
      transport: fake.transport,
      getKey: async () => KEY,
    });

    expect(await reviewer.review(request())).toEqual({
      ok: false,
      error: 'schema-invalid',
    });
  });

  it('overwrites the untrusted model requestId with the inbound id', async () => {
    const fake = createFakeGatewayTransport({
      responses: [
        {
          status: 200,
          bodyText: JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    schemaVersion: 1,
                    requestId: 'attacker-controlled',
                    issues: [],
                  }),
                },
              },
            ],
          }),
        },
      ],
    });
    const reviewer = createDeepSeekReviewer({
      transport: fake.transport,
      getKey: async () => KEY,
    });

    const result = await reviewer.review(request());
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.requestId).toBe(requestId);
    }
  });

  it('maps a transport timeout to timeout and other throws to transport-failed', async () => {
    const timeoutFake = createFakeGatewayTransport({
      handler: () => {
        throw new Error('timeout');
      },
    });
    const reviewer = createDeepSeekReviewer({
      transport: timeoutFake.transport,
      getKey: async () => KEY,
    });
    expect(await reviewer.review(request())).toEqual({ ok: false, error: 'timeout' });

    const brokenFake = createFakeGatewayTransport({
      handler: () => {
        throw new Error('socket closed');
      },
    });
    const broken = createDeepSeekReviewer({
      transport: brokenFake.transport,
      getKey: async () => KEY,
    });
    expect(await broken.review(request())).toEqual({
      ok: false,
      error: 'transport-failed',
    });
  });
});
