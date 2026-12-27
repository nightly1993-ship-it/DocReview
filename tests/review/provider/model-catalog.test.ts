import { describe, expect, it } from 'vitest';

import {
  PROVIDER_PRESETS,
  buildProviderCardViews,
  getProviderPreset,
  modelLabelForProfile,
  modelOptionLabel,
  modelSourceLabel,
  presetsByCategory,
  profileForModelId,
  profileForPresetModel,
} from '../../../src/review/provider/model-catalog';
import { authBindingOf } from '../../../src/review/provider/provider-profile';

function preset(id: string) {
  const value = getProviderPreset(id);
  if (value === undefined) throw new Error(`missing preset ${id}`);
  return value;
}

describe('M6 model catalog and provider card seam', () => {
  it('shows all six subscription profiles with accurate trust labels', () => {
    const subscriptions = presetsByCategory('subscription');
    expect(subscriptions.map((item) => item.id)).toEqual([
      'preset-chatgpt-codex',
      'preset-supergrok',
      'preset-glm-coding-plan',
      'preset-ark-coding-plan',
      'preset-ark-agent-plan',
      'preset-bailian-token-plan',
    ]);
    expect(preset('preset-chatgpt-codex').experimental).toBe(true);
    expect(preset('preset-supergrok').notice).toContain('不保证 API 权限');
    expect(preset('preset-glm-coding-plan').description).toContain('套餐专属 Key');
    expect(preset('preset-glm-coding-plan').notice).toContain('未进行真实 Coding Plan 账号验收');
    expect(preset('preset-ark-agent-plan').description).toContain('普通方舟 API Key 不可用');
    expect(preset('preset-bailian-token-plan').description).toContain('sk-sp-');
    expect(preset('preset-bailian-token-plan').notice).toContain('未进行真实账号验收');
  });

  it('covers the approved official API and aggregate/custom providers', () => {
    const official = new Set(presetsByCategory('official-api').map((item) => item.name));
    for (const name of ['OpenAI', 'Anthropic', 'Gemini', 'DeepSeek', 'xAI', '火山方舟', 'Kimi', 'GLM', 'MiniMax']) {
      expect(official.has(name), name).toBe(true);
    }
    const aggregate = new Set(presetsByCategory('aggregate-custom').map((item) => item.name));
    expect(aggregate).toEqual(new Set([
      'OpenRouter',
      'Claude Pro / Max（本地代理）',
      '自定义 OpenAI-compatible',
      '自定义 Anthropic-compatible',
      '本地兼容服务',
    ]));
  });

  it('uses only bundled icon paths and shares one provider icon across models/profiles', () => {
    for (const item of PROVIDER_PRESETS) {
      expect(item.iconPath).toMatch(/^provider-icons\/[a-z-]+\.svg$/u);
      expect(item.iconPath).not.toMatch(/^https?:/u);
    }
    expect(preset('preset-openai').iconPath).toBe(preset('preset-chatgpt-codex').iconPath);
    expect(preset('preset-xai-api').iconPath).toBe(preset('preset-supergrok').iconPath);
    expect(preset('preset-glm').iconPath).toBe(preset('preset-glm-coding-plan').iconPath);
  });

  it('defines GLM Coding Plan as catalog data over Chat Completions/API-Key layers', () => {
    const plan = preset('preset-glm-coding-plan');
    expect(plan.providerId).toBe('zhipu');
    expect(plan.profile).toMatchObject({
      id: 'preset-glm-coding-plan',
      api: 'openai-completions',
      authDriver: 'api-key',
      apiKeyStyle: 'bearer',
      baseUrl: 'https://open.bigmodel.cn/api/coding/paas/v4',
      chatPath: '/chat/completions',
      model: 'glm-5.3',
      thinkingFormat: 'glm',
      maxTokens: 131_072,
    });
    expect(plan.models.map((model) => model.id)).toEqual([
      'glm-5.3',
      'glm-5.3-flash',
    ]);
    expect(profileForPresetModel(plan, 'glm-5.3-flash')).toMatchObject({
      api: 'openai-completions',
      authDriver: 'api-key',
      apiKeyStyle: 'bearer',
      baseUrl: 'https://open.bigmodel.cn/api/coding/paas/v4',
      chatPath: '/chat/completions',
      model: 'glm-5.3-flash',
      thinkingFormat: 'glm',
    });
  });

  it('uses the verified xAI model and distinct Ark API/plan identifiers', () => {
    expect(profileForPresetModel(preset('preset-xai-api'), 'grok-4.7')).toMatchObject({ api: 'openai-responses', chatPath: '/responses', authDriver: 'api-key' });
    expect(profileForPresetModel(preset('preset-ark-agent-plan'), 'doubao-seed-2.1-pro')).toMatchObject({ model: 'doubao-seed-2.1-pro', baseUrl: 'https://ark.cn-beijing.volces.com/api/plan/v3', authDriver: 'agent-plan-key' });
    expect(preset('preset-ark-api').models[0]?.id).toBe('doubao-seed-2-1-pro-260628');
  });

  it('keeps Ark Coding Plan apart from Agent Plan and the pay-as-you-go Ark API', () => {
    const coding = preset('preset-ark-coding-plan');
    const agent = preset('preset-ark-agent-plan');
    const api = preset('preset-ark-api');
    expect(coding.profile).toMatchObject({
      api: 'openai-completions',
      baseUrl: 'https://ark.cn-beijing.volces.com/api/coding/v3',
      chatPath: '/chat/completions',
      authDriver: 'api-key',
      apiKeyStyle: 'bearer',
      model: 'doubao-seed-2.1-pro',
    });
    // 三个方舟入口的地址互不相同：Coding Plan 不得落到按量计费的 /api/v3 或 Agent Plan 的 /api/plan/v3。
    expect(new Set([coding.profile.baseUrl, agent.profile.baseUrl, api.profile.baseUrl]).size).toBe(3);
    expect(agent.profile.authDriver).toBe('agent-plan-key');
    expect(authBindingOf(coding.profile)).not.toBe(authBindingOf(agent.profile));
    expect(authBindingOf(coding.profile)).not.toBe(authBindingOf(api.profile));
    expect(coding.description).toContain('不要填写 Agent Plan 专属 Key');
    expect(coding.notice).toContain('未进行真实账号验收');
    expect(coding.models.map(m => m.id)).toEqual([
      'doubao-seed-2.1-pro', 'doubao-seed-2.1-lite', 'doubao-seed-evolving', 'doubao-seed-2.0-mini',
      'deepseek-v4.1-flash', 'deepseek-v4.1-flash-economy', 'deepseek-v4-flash', 'deepseek-v4-pro',
      'glm-5.3', 'glm-5.3-flash', 'glm-latest', 'kimi-k3', 'kimi-k3.1-pro', 'kimi-k2.8-preview', 'ark-code-latest',
    ]);
    for (const model of coding.models) {
      expect(profileForPresetModel(coding, model.id), model.id).toMatchObject({
        model: model.id,
        baseUrl: 'https://ark.cn-beijing.volces.com/api/coding/v3',
        authDriver: 'api-key',
      });
    }
  });

  it('defines Bailian Token Plan with dedicated endpoint, SSE, and safe multi-model compat', () => {
    const plan = preset('preset-bailian-token-plan');
    expect(plan.providerId).toBe('bailian');
    expect(plan.profile).toMatchObject({
      id: 'preset-bailian-token-plan',
      api: 'openai-completions',
      authDriver: 'api-key',
      apiKeyStyle: 'bearer',
      baseUrl: 'https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1',
      chatPath: '/chat/completions',
      model: 'qwen4-max',
      thinkingFormat: 'bailian',
      maxTokens: 32_768,
      compat: { jsonMode: false, temperature: false, stream: true },
    });
    expect(plan.models.map((m) => m.id)).toEqual(
      expect.arrayContaining([
        'auto',
        'qwen4-max',
        'qwen3.8-max',
        'deepseek-v4-pro',
        'glm-5.3',
        'kimi-k3.1-pro',
        'MiniMax-M2.5',
      ]),
    );
    // Synced or hand-typed models keep the dedicated endpoint and compat flags.
    const synced = profileForModelId(plan, 'qwen4.5-max');
    expect(synced).toMatchObject({
      id: 'preset-bailian-token-plan',
      baseUrl: 'https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1',
      chatPath: '/chat/completions',
      model: 'qwen4.5-max',
      compat: { jsonMode: false, temperature: false, stream: true },
    });
    expect(synced?.compat).not.toBe(plan.profile.compat);
  });

  it('uses current official Agent Plan names without silently rewriting stored ids', () => {
    const plan = preset('preset-ark-agent-plan');
    expect(plan.models.map(m => m.id)).toEqual([
      'doubao-seed-2.1-pro', 'doubao-seed-2.1-lite', 'doubao-seed-evolving', 'doubao-seed-2.0-mini',
      'deepseek-v4.1-flash', 'deepseek-v4-pro', 'glm-5.3', 'glm-5.3-flash', 'glm-latest', 'minimax-m3', 'kimi-k3', 'kimi-k2.7-code', 'ark-code-latest',
    ]);
    expect(plan.profile.model).toBe('doubao-seed-2.1-pro');
    expect(profileForModelId(plan, 'doubao-seed-2-1-turbo-260628')?.model).toBe('doubao-seed-2-1-turbo-260628');
    expect(profileForPresetModel(plan, 'kimi-k2.7-code')?.maxTokens).toBe(32768);
  });

  it('versions the ChatGPT Codex catalog to the live account models with a safe default', () => {
    const chatgpt = preset('preset-chatgpt-codex');
    expect(chatgpt.models.map((model) => model.id)).toEqual([
      'gpt-6.1-sol',
      'gpt-6-astra',
      'gpt-6-sol',
      'gpt-6-luna',
      'gpt-5.6-luna',
      'gpt-5.6-sol',
      'gpt-5.6-terra',
    ]);
    expect(chatgpt.models.map((model) => model.label)).toEqual([
      'GPT-6.1 Sol',
      'GPT-6 Astra',
      'GPT-6 Sol',
      'GPT-6 Luna',
      'GPT-5.6 Luna',
      'GPT-5.6 Sol',
      'GPT-5.6 Terra',
    ]);
    expect(chatgpt.profile.model).toBe('gpt-6.1-sol');
    expect(profileForModelId(chatgpt, 'gpt-5.4-mini')?.model).toBe('gpt-5.4-mini');
    expect(profileForPresetModel(chatgpt, 'gpt-5.6-sol')?.model).toBe('gpt-5.6-sol');
  });

  it('uses the current xAI catalog for SuperGrok without changing its device authentication', () => {
    const xai = preset('preset-supergrok');
    expect(xai.models.map(m => m.id)).toEqual(['grok-4.7']);
    expect(profileForPresetModel(xai, 'grok-4.7')).toMatchObject({ model: 'grok-4.7', api: 'openai-responses', chatPath: '/responses', authDriver: 'xai-device' });
    expect(profileForModelId(xai, 'grok-4.6')?.model).toBe('grok-4.6');
  });

  it('builds a profile for discovered or hand-typed model ids without new drivers', () => {
    const chatgpt = preset('preset-chatgpt-codex');
    const discovered = profileForModelId(chatgpt, 'gpt-5.7-preview');
    expect(discovered).toMatchObject({
      id: 'preset-chatgpt-codex',
      api: 'openai-codex-responses',
      authDriver: 'openai-codex-device',
      baseUrl: 'https://chatgpt.com/backend-api/codex',
      chatPath: '/responses',
      model: 'gpt-5.7-preview',
    });
    expect(profileForModelId(chatgpt, '')).toBeNull();
    expect(profileForModelId(chatgpt, 'x'.repeat(129))).toBeNull();
    // Catalog ids still keep their per-model metadata.
    expect(profileForModelId(chatgpt, 'gpt-5.4-mini')?.model).toBe('gpt-5.4-mini');
  });

  it('derives card connection, active model, category, and action without a DOM', () => {
    const chatgpt = preset('preset-chatgpt-codex').profile;
    const deepseek = {
      ...preset('preset-deepseek').profile,
      model: 'deepseek-reasoner',
    };
    const cards = buildProviderCardViews(
      [chatgpt, deepseek],
      new Set([chatgpt.id]),
      deepseek.id,
    );
    expect(cards.find((item) => item.id === chatgpt.id)).toMatchObject({
      category: 'subscription',
      connected: true,
      action: 'login',
      experimental: true,
    });
    expect(cards.find((item) => item.id === deepseek.id)).toMatchObject({
      category: 'official-api',
      model: 'deepseek-reasoner',
      active: true,
      action: 'configure-key',
    });
    expect(cards.find((item) => item.id === 'preset-glm-coding-plan')).toMatchObject({
      category: 'subscription',
      model: 'glm-5.3',
      action: 'configure-key',
    });
  });

  it('formats dropdown options as label plus the exact model id', () => {
    expect(
      modelOptionLabel({ id: 'gpt-5.6-luna', label: 'GPT-5.6 Luna' }),
    ).toBe('GPT-5.6 Luna（gpt-5.6-luna）');
    expect(
      modelOptionLabel({ id: 'gpt-5.4-mini', label: 'GPT-5.4 mini' }),
    ).toBe('GPT-5.4 mini（gpt-5.4-mini）');
  });

  it('labels the card model source as account vs preset catalog', () => {
    expect(modelSourceLabel(true)).toBe('来自账号目录');
    expect(modelSourceLabel(false)).toBe('来自预置目录');
  });

  it('resolves the active profile model label from the catalog with a bounded fallback', () => {
    const chatgpt = preset('preset-chatgpt-codex').profile;
    expect(modelLabelForProfile({ ...chatgpt, model: 'gpt-5.6-luna' })).toBe(
      'GPT-5.6 Luna',
    );
    expect(modelLabelForProfile({ ...chatgpt, model: 'gpt-5.6-sol' })).toBe(
      'GPT-5.6 Sol',
    );
    // Discovered / hand-typed id not in the static catalog falls back to the id.
    expect(modelLabelForProfile({ ...chatgpt, model: 'gpt-5.7-preview' })).toBe(
      'gpt-5.7-preview',
    );
  });
});
