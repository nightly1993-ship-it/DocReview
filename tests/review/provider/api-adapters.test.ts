import { describe, expect, it } from 'vitest';

import type { GatewayReviewRequest } from '../../../src/review/gateway/gateway-contract';
import {
  API_ADAPTERS,
  createCompletionsSseAssembly,
  consumeCompletionsSseData,
  completionsAssemblyBody,
  REVIEW_SYSTEM_PROMPT,
  authHeadersFor,
  coerceGatewayCandidate,
  codexSseServedModel,
  contentNotJsonDetail,
  optionalModelString,
  parseModelJson,
  reviewUserPrompt,
  sanitizeUpstreamDetail,
} from '../../../src/review/provider/api-adapters';
import {
  createDeepSeekPreset,
  type ProviderProfile,
} from '../../../src/review/provider/provider-profile';

const request: GatewayReviewRequest = {
  requestId: 'req-1',
  text: '现就有关事项通知如下。',
  profile: 'official-v1',
  locale: 'zh-CN',
};

const ISSUES = [
  {
    ruleId: 'typo-correction',
    originalText: '事项',
    suggestedText: '事项（修正）',
    explanation: '测试',
  },
];

function adapt(profile: ProviderProfile) {
  return API_ADAPTERS[profile.api];
}

describe('API adapters', () => {
  it('steers review prompts toward typos, omissions, and grammar', () => {
    expect(REVIEW_SYSTEM_PROMPT).toContain('错漏字和语病');
    const prompt = reviewUserPrompt(request);
    expect(prompt).toContain('请帮我检查以下公文有无错漏字和语病');
    expect(prompt).toContain('正文及表格内文字均需检查');
    expect(prompt).not.toContain('通读一次');
    expect(prompt).not.toContain('可唯一修改时列出');
    expect(prompt).toContain('typo-correction');
    expect(prompt).toContain('不要使用 synthetic-mock');
    expect(prompt).toContain('originalText 必须逐字摘自正文');
    expect(prompt).toContain('suggestedText 保持原文');
    expect(prompt).toContain('修改建议和核实提醒合计最多 100 条');
    expect(prompt).toContain('现就有关事项通知如下。');
  });

  it('openai-completions: builds review payload and extracts JSON from message content', () => {
    const profile = { ...createDeepSeekPreset(), api: 'openai-completions' as const };
    const adapter = adapt(profile);
    const body = JSON.parse(adapter.buildReviewBody(profile, 'none', request)) as Record<string, unknown>;
    expect(body.model).toBe(profile.model);
    expect(body.response_format).toEqual({ type: 'json_object' });
    const extracted = adapter.extractReview(
      JSON.stringify({ choices: [{ message: { content: JSON.stringify({ schemaVersion: 1, issues: ISSUES }) } }] }),
    );
    expect(extracted.ok).toBe(true);
    if (extracted.ok) expect(extracted.value).toEqual({ schemaVersion: 1, issues: ISSUES });
  });

  it('openai-responses: uses instructions + input and extracts output_text', () => {
    const profile = { ...createDeepSeekPreset(), api: 'openai-responses' as const };
    const adapter = adapt(profile);
    const body = JSON.parse(adapter.buildReviewBody(profile, 'none', request)) as Record<string, unknown>;
    expect(body.instructions).toBeDefined();
    expect(body.input).toHaveLength(1);
    const extracted = adapter.extractReview(
      JSON.stringify({
        output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ schemaVersion: 1, issues: ISSUES }) }] }],
      }),
    );
    expect(extracted.ok).toBe(true);
  });

  it('keeps the existing OpenAI Responses reasoning mapping unchanged', () => {
    const profile = {
      ...createDeepSeekPreset(),
      api: 'openai-responses' as const,
      thinkingFormat: 'openai' as const,
    };
    const adapter = adapt(profile);
    const none = JSON.parse(
      adapter.buildReviewBody(profile, 'none', request),
    ) as Record<string, unknown>;
    const minimal = JSON.parse(
      adapter.buildReviewBody(profile, 'minimal', request),
    ) as Record<string, unknown>;
    const xhigh = JSON.parse(
      adapter.buildReviewBody(profile, 'xhigh', request),
    ) as Record<string, unknown>;
    expect(none).not.toHaveProperty('reasoning');
    expect(minimal).toMatchObject({ reasoning: { effort: 'low' } });
    expect(xhigh).toMatchObject({ reasoning: { effort: 'xhigh' } });
  });

  it('anthropic-messages: uses system + messages and extracts text blocks', () => {
    const profile = {
      ...createDeepSeekPreset(),
      api: 'anthropic-messages' as const,
      baseUrl: 'https://api.anthropic.com',
      chatPath: '/v1/messages',
    };
    const adapter = adapt(profile);
    const body = JSON.parse(adapter.buildReviewBody(profile, 'none', request)) as Record<string, unknown>;
    expect(body.system).toBeDefined();
    expect(body.messages).toHaveLength(1);
    expect(body.max_tokens).toBe(profile.maxTokens);
    const extracted = adapter.extractReview(
      JSON.stringify({ content: [{ type: 'text', text: JSON.stringify({ schemaVersion: 1, issues: ISSUES }) }] }),
    );
    expect(extracted.ok).toBe(true);
    const chat = JSON.parse(adapter.buildChatBody(profile, 'none', [{ role: 'user', content: 'hi' }])) as Record<string, unknown>;
    expect(chat.messages).toEqual([{ role: 'user', content: 'hi' }]);
  });

  it('google-generative-ai: uses systemInstruction + contents and extracts parts', () => {
    const profile = {
      ...createDeepSeekPreset(),
      api: 'google-generative-ai' as const,
      baseUrl: 'https://generativelanguage.googleapis.com',
      chatPath: '/v1beta/models/{model}:generateContent',
    };
    const adapter = adapt(profile);
    const body = JSON.parse(adapter.buildReviewBody(profile, 'none', request)) as {
      systemInstruction: { parts: unknown[] };
      contents: { role: string }[];
    };
    expect(body.systemInstruction.parts).toHaveLength(1);
    expect(body.contents[0]?.role).toBe('user');
    const extracted = adapter.extractReview(
      JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ schemaVersion: 1, issues: ISSUES }) }] } }] }),
    );
    expect(extracted.ok).toBe(true);
    const chat = JSON.parse(adapter.buildChatBody(profile, 'none', [{ role: 'assistant', content: 'ok' }])) as {
      contents: { role: string }[];
    };
    expect(chat.contents[0]?.role).toBe('model');
  });

  it('google: thinkingConfig lives inside generationConfig and never requests thoughts', () => {
    const profile = {
      ...createDeepSeekPreset(),
      api: 'google-generative-ai' as const,
      baseUrl: 'https://generativelanguage.googleapis.com',
      chatPath: '/v1beta/models/{model}:generateContent',
      thinkingFormat: 'google' as const,
    };
    const adapter = adapt(profile);
    const body = JSON.parse(adapter.buildReviewBody(profile, 'high', request)) as Record<string, unknown>;
    expect(body.thinkingConfig).toBeUndefined();
    const config = body.generationConfig as Record<string, unknown>;
    expect(config.thinkingConfig).toBeDefined();
    expect(config.thinkingConfig).not.toHaveProperty('includeThoughts', true);
    const noneBody = JSON.parse(
      adapter.buildReviewBody(profile, 'none', request),
    ) as Record<string, unknown>;
    expect((noneBody.generationConfig as Record<string, unknown>).thinkingConfig).toBeUndefined();
  });

  it('google: extractReview ignores thought parts', () => {
    const profile = {
      ...createDeepSeekPreset(),
      api: 'google-generative-ai' as const,
      baseUrl: 'https://generativelanguage.googleapis.com',
      chatPath: '/v1beta/models/{model}:generateContent',
    };
    const adapter = adapt(profile);
    const extracted = adapter.extractReview(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                { text: '思考过程，不是答案', thought: true },
                { text: JSON.stringify({ schemaVersion: 1, issues: ISSUES }) },
              ],
            },
          },
        ],
      }),
    );
    expect(extracted.ok).toBe(true);
    if (extracted.ok) expect(extracted.value).toEqual({ schemaVersion: 1, issues: ISSUES });
  });

  it('anthropic: clamps thinking budget below max_tokens and omits when too tight', () => {
    const profile = {
      ...createDeepSeekPreset(),
      api: 'anthropic-messages' as const,
      baseUrl: 'https://api.anthropic.com',
      chatPath: '/v1/messages',
      thinkingFormat: 'anthropic' as const,
    };
    const adapter = adapt(profile);
    const small = JSON.parse(
      adapter.buildReviewBody({ ...profile, maxTokens: 2048 }, 'high', request),
    ) as { thinking?: { budget_tokens: number }; max_tokens: number };
    expect(small.thinking?.budget_tokens).toBe(1024);
    expect(small.thinking!.budget_tokens).toBeLessThan(small.max_tokens);

    // maxTokens 1024 leaves zero budget after reserving the answer → omit.
    const tiny = JSON.parse(
      adapter.buildReviewBody({ ...profile, maxTokens: 1024 }, 'high', request),
    ) as { thinking?: unknown };
    expect(tiny.thinking).toBeUndefined();

    // max level against a normal budget.
    const big = JSON.parse(
      adapter.buildReviewBody({ ...profile, maxTokens: 16384 }, 'max', request),
    ) as { thinking?: { budget_tokens: number } };
    expect(big.thinking?.budget_tokens).toBe(15360);
  });

  it('extractChat returns plain assistant text for each adapter family', () => {
    const completions = { ...createDeepSeekPreset(), api: 'openai-completions' as const };
    expect(adapt(completions).extractChat(JSON.stringify({ choices: [{ message: { content: '答复' } }] }))).toEqual({ text: '答复' });

    const anthropic = { ...completions, api: 'anthropic-messages' as const };
    expect(adapt(anthropic).extractChat(JSON.stringify({ content: [{ type: 'text', text: '答复' }] }))).toEqual({ text: '答复' });

    const google = { ...completions, api: 'google-generative-ai' as const };
    expect(adapt(google).extractChat(JSON.stringify({ candidates: [{ content: { parts: [{ text: '答复' }] } }] }))).toEqual({ text: '答复' });
  });

  it('extractChat surfaces a bounded upstream model as servedModel and omits it when absent', () => {
    const completions = { ...createDeepSeekPreset(), api: 'openai-completions' as const };
    const chat = JSON.stringify({ model: 'grok-4.5', choices: [{ message: { content: '答复' } }] });
    expect(adapt(completions).extractChat(chat)).toEqual({
      text: '答复',
      servedModel: 'grok-4.5',
    });
    // No model field: the servedModel key is absent, not undefined/null.
    expect(adapt(completions).extractChat(JSON.stringify({ choices: [{ message: { content: '答复' } }] }))).toEqual({ text: '答复' });
  });

  it('extractChat never surfaces an overlong or CR/LF model id', () => {
    const completions = { ...createDeepSeekPreset(), api: 'openai-completions' as const };
    const overlong = JSON.stringify({ model: 'x'.repeat(65), choices: [{ message: { content: '答复' } }] });
    expect(adapt(completions).extractChat(overlong)).toEqual({ text: '答复' });
    const crlf = JSON.stringify({ model: 'grok-4.5\nhostile', choices: [{ message: { content: '答复' } }] });
    expect(adapt(completions).extractChat(crlf)).toEqual({ text: '答复' });
  });

  it('extractReview carries a servedModel beside the schema value without widening it', () => {
    const completions = { ...createDeepSeekPreset(), api: 'openai-completions' as const };
    const body = JSON.stringify({
      model: 'grok-4.5',
      choices: [{ message: { content: JSON.stringify({ schemaVersion: 1, issues: ISSUES }) } }],
    });
    expect(adapt(completions).extractReview(body)).toEqual({
      ok: true,
      value: { schemaVersion: 1, issues: ISSUES },
      servedModel: 'grok-4.5',
    });
    // Without an upstream model the servedModel key is absent.
    expect(
      adapt(completions).extractReview(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify({ schemaVersion: 1, issues: ISSUES }) } }] }),
      ),
    ).toEqual({ ok: true, value: { schemaVersion: 1, issues: ISSUES } });
  });

  it('optionalModelString bounds and rejects malformed model values', () => {
    expect(optionalModelString({ model: '  grok-4.5  ' })).toBe('grok-4.5');
    expect(optionalModelString({ model: 42 })).toBeUndefined();
    expect(optionalModelString({ model: '' })).toBeUndefined();
    expect(optionalModelString({ model: 'x'.repeat(65) })).toBeUndefined();
    expect(optionalModelString({ model: 'a\nb' })).toBeUndefined();
    expect(optionalModelString({})).toBeUndefined();
    expect(optionalModelString('nope')).toBeUndefined();
  });

  it('codexSseServedModel reads the completed event response.model or top-level JSON model', () => {
    const sse = [
      'data: {"type":"response.created","response":{"id":"resp_1"}}',
      '',
      'data: {"type":"response.completed","response":{"id":"resp_1","model":"grok-4.5"}}',
      '',
      'data: [DONE]',
      '',
    ].join('\n');
    expect(codexSseServedModel(sse)).toBe('grok-4.5');
    expect(codexSseServedModel('data: {"type":"response.output_text.delta","delta":"x"}\n\n')).toBeUndefined();
    expect(codexSseServedModel(JSON.stringify({ model: 'grok-4.5' }))).toBe('grok-4.5');
  });

  it('codex extractChat carries the completed event model as servedModel', () => {
    const codex = { ...createDeepSeekPreset(), api: 'openai-codex-responses' as const };
    const sse = [
      'data: {"type":"response.output_text.delta","delta":"答"}',
      '',
      'data: {"type":"response.completed","response":{"id":"r","model":"grok-4.5"}}',
      '',
      'data: [DONE]',
      '',
    ].join('\n');
    expect(adapt(codex).extractChat(sse)).toEqual({ text: '答', servedModel: 'grok-4.5' });
  });

  it('coerceGatewayCandidate strips extra model keys and overwrites requestId', () => {
    const coerced = coerceGatewayCandidate(
      { schemaVersion: 1, requestId: 'bad', issues: [{ ruleId: 'x', originalText: 'a', suggestedText: 'b', explanation: 'c', offset: 3 }] },
      'req-1',
    );
    expect(coerced).toEqual({
      schemaVersion: 1,
      requestId: 'req-1',
      issues: [{ ruleId: 'x', originalText: 'a', suggestedText: 'b', explanation: 'c' }],
    });
  });

  it('parseModelJson handles fences and surrounding prose', () => {
    expect(parseModelJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseModelJson('前缀 {"a":1} 后缀')).toEqual({ a: 1 });
    expect(parseModelJson('not json')).toBeUndefined();
  });

  it.each(["原文,}", "原文,  ]", "原文\\\"尾部,}", "路径\\\\,]"])('preserves string data while repairing structural trailing commas: %s', (text) => {
    const value = { issues: [{ originalText: text, suggestedText: text + '修正', explanation: '标记,}' }] };
    const malformed = JSON.stringify(value).replace(/}$/, ',}');
    expect(parseModelJson(malformed)).toEqual(value);
  });

  it('parseModelJson repairs trailing commas in long arrays', () => {
    expect(
      parseModelJson('{"schemaVersion":1,"issues":[{"ruleId":"a",},]}'),
    ).toEqual({ schemaVersion: 1, issues: [{ ruleId: 'a' }] });
    expect(parseModelJson('{"a":[1,2,],}')).toEqual({ a: [1, 2] });
  });

  it('parseModelJson repairs unescaped quotes and raw newlines in strings', () => {
    expect(
      parseModelJson(
        '{"schemaVersion":1,"issues":[{"ruleId":"punctuation-standard","originalText":"各部(室)","suggestedText":"各部（室）","explanation":"应使用全角括号"("和")，去除行首空格。"}]}',
      ),
    ).toEqual({
      schemaVersion: 1,
      issues: [
        {
          ruleId: 'punctuation-standard',
          originalText: '各部(室)',
          suggestedText: '各部（室）',
          explanation: '应使用全角括号"("和")，去除行首空格。',
        },
      ],
    });
    expect(parseModelJson('{"a":"line1\nline2"}')).toEqual({ a: 'line1\nline2' });
    expect(parseModelJson('{"path":"C:\\室"}')).toEqual({ path: 'C:\\室' });
  });

  it('parseModelJson ignores trailing brackets, leading braces in prose, fences, and think blocks', () => {
    expect(parseModelJson('{"schemaVersion":1,"issues":[]} 注：[1]')).toEqual({
      schemaVersion: 1,
      issues: [],
    });
    expect(parseModelJson('按 {schemaVersion, issues} 格式：\n{"schemaVersion":1,"issues":[]}')).toEqual({
      schemaVersion: 1,
      issues: [],
    });
    expect(
      parseModelJson(
        '```text\nexample\n```\n说明\n```json\n{"schemaVersion":1,"issues":[{"ruleId":"typo-correction","originalText":"a","suggestedText":"b","explanation":"c"}]}\n```\n注：[1]',
      ),
    ).toEqual({
      schemaVersion: 1,
      issues: [{ ruleId: 'typo-correction', originalText: 'a', suggestedText: 'b', explanation: 'c' }],
    });
    expect(parseModelJson('<think>思考 {草稿}</think>\n{"schemaVersion":1,"issues":[]}')).toEqual({
      schemaVersion: 1,
      issues: [],
    });
    expect(
      parseModelJson(
        '说明如下：\n{"schemaVersion":1,"issues":[{"ruleId":"punctuation-standard","originalText":"各部(室)","suggestedText":"各部（室）","explanation":"应使用全角括号"("和")，去除行首空格。"}]}\n注：[1]',
      ),
    ).toEqual({
      schemaVersion: 1,
      issues: [
        {
          ruleId: 'punctuation-standard',
          originalText: '各部(室)',
          suggestedText: '各部（室）',
          explanation: '应使用全角括号"("和")，去除行首空格。',
        },
      ],
    });
  });

  it('contentNotJsonDetail emits only length and structural shape without leaking text', () => {
    const cases: Array<[string, string]> = [
      ['仅说明未输出结构化内容', 'prose'],
      ['{"schemaVersion":1,"issues":[},不是合法JSON', 'json-syntax'],
      ['{"schemaVersion":1,"issues":[{"ruleId":"typo"', 'json-unclosed'],
      ['{"schemaVersion":1,"meta":{"ok":true},"tail":"未闭合', 'json-unclosed'],
      ['```json\n{"schemaVersion":1,"issues":[', 'fence-broken'],
      ['```\n纯文本说明\n```', 'fence-prose'],
      ['<think>只输出了思考过程', 'think-unclosed'],
    ];
    for (const [sample, shape] of cases) {
      const detail = contentNotJsonDetail(sample);
      expect(detail).toBe(`content-not-json; chars=${String(sample.length)}; shape=${shape}`);
      expect(detail).not.toContain(sample);
    }
  });

  it('redacts the exact active credential from any upstream detail', () => {
    const detail = sanitizeUpstreamDetail(
      401,
      JSON.stringify({ error: { message: 'invalid opaque-token-12345 and sk-secret' } }),
      ['opaque-token-12345'],
    );
    expect(detail).toBe('invalid *** and sk-***');
    expect(detail).not.toContain('opaque-token-12345');
  });

  it('never returns upstream text when a 1/2/3-character credential is active', () => {
    for (const short of ['x', 'ab', 'abc', 'k3', '9']) {
      const detail = sanitizeUpstreamDetail(
        401,
        JSON.stringify({ error: { message: `invalid key ${short} rejected at api.example` } }),
        [short],
      );
      expect(detail).toBe('HTTP 401');
      expect(detail).not.toContain(short);
    }
  });

  it('fails closed when a short account id is active alongside a longer secret', () => {
    const detail = sanitizeUpstreamDetail(
      401,
      JSON.stringify({ error: { message: 'account user-12 disabled at upstream' } }),
      ['a-long-secret-token', '12'],
    );
    expect(detail).toBe('HTTP 401');
    expect(detail).not.toContain('user-12');
  });
});

describe('authHeadersFor', () => {
  it('maps api key styles to headers', () => {
    const base = createDeepSeekPreset();
    expect(authHeadersFor({ ...base, apiKeyStyle: 'bearer' }, 's')).toEqual({
      Authorization: 'Bearer s',
    });
    expect(authHeadersFor({ ...base, apiKeyStyle: 'x-api-key' }, 's')).toEqual({
      'x-api-key': 's',
    });
    expect(authHeadersFor({ ...base, apiKeyStyle: 'x-goog-api-key' }, 's')).toEqual({
      'x-goog-api-key': 's',
    });
    expect(authHeadersFor({ ...base, authDriver: 'oauth-pkce' }, 's')).toEqual({
      Authorization: 'Bearer s',
    });
  });
});


describe('bounded streaming answer assembly', () => {
  it('rejects and drops an oversized answer even with a terminal event', () => {
    const assembly = createCompletionsSseAssembly();
    const data = JSON.stringify({ choices: [{ delta: { content: 'x'.repeat(1_048_576) } }] });
    for (let i = 0; i < 9; i += 1) consumeCompletionsSseData(assembly, data);
    consumeCompletionsSseData(assembly, '[DONE]');
    expect(assembly.malformed).toBe(true);
    expect(assembly.content).toBe('');
    expect(completionsAssemblyBody(assembly)).toBeUndefined();
  });

  it('W12: applies the same abnormal-finish latching and post-finish rejection in whole-body SSE extraction', () => {
    const valid = '{"schemaVersion":1,"issues":[]}';
    const adapter = API_ADAPTERS['openai-completions'];

    const lengthThenStop = [
      `data: ${JSON.stringify({ choices: [{ delta: { content: valid }, finish_reason: 'length' }] })}`,
      `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}`,
      'data: [DONE]',
    ].join('\n');
    expect(adapter.extractReview(lengthThenStop)).toEqual({ ok: false, detail: 'length-cap' });
    expect(adapter.extractChat(lengthThenStop)).toBeUndefined();

    const filterThenStop = [
      `data: ${JSON.stringify({ choices: [{ delta: { content: valid }, finish_reason: 'content_filter' }] })}`,
      `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}`,
      'data: [DONE]',
    ].join('\n');
    expect(adapter.extractReview(filterThenStop)).toEqual({ ok: false, detail: 'completion-incomplete' });
    expect(adapter.extractChat(filterThenStop)).toBeUndefined();

    const trailingUsageOk = [
      `data: ${JSON.stringify({ choices: [{ delta: { content: valid }, finish_reason: 'stop' }] })}`,
      `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 8, completion_tokens: 4 } })}`,
      'data: [DONE]',
    ].join('\n');
    expect(adapter.extractReview(trailingUsageOk)).toEqual({ ok: true, value: { schemaVersion: 1, issues: [] } });
    expect(adapter.extractChat(trailingUsageOk)).toEqual({ text: valid });

    const duplicateEnd = trailingUsageOk + '\ndata: [DONE]';
    expect(adapter.extractReview(duplicateEnd).ok).toBe(false);
    expect(adapter.extractChat(duplicateEnd)).toBeUndefined();

    const extraAfterFinish = [
      `data: ${JSON.stringify({ choices: [{ delta: { content: valid }, finish_reason: 'stop' }] })}`,
      `data: ${JSON.stringify({ choices: [{ delta: { content: 'tail' } }] })}`,
      'data: [DONE]',
    ].join('\n');
    expect(adapter.extractReview(extraAfterFinish).ok).toBe(false);
    expect(adapter.extractChat(extraAfterFinish)).toBeUndefined();

    const codexDupCompleted = [
      `data: ${JSON.stringify({ type: 'response.completed', response: { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: valid }] }] } })}`,
      '',
      `data: ${JSON.stringify({ type: 'response.completed', response: { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: valid }] }] } })}`,
    ].join('\n');
    expect(API_ADAPTERS['openai-codex-responses'].extractReview(codexDupCompleted).ok).toBe(false);
  });
});
