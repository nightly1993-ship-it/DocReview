import type { ProtocolCompat } from './protocol-compat';
import type {
  ApiType,
  AuthDriver,
  ProviderProfile,
  ThinkingFormat,
} from './provider-profile';

export type ProviderCategory =
  | 'subscription'
  | 'official-api'
  | 'aggregate-custom';

export const PROVIDER_CATEGORY_LABELS: Readonly<Record<ProviderCategory, string>> = {
  subscription: '会员订阅',
  'official-api': '官方 API',
  'aggregate-custom': '聚合与自定义',
};

export interface CatalogModel {
  compat?: ProtocolCompat;
  id: string;
  label: string;
  api?: ApiType;
  chatPath?: string;
  thinkingFormat?: ThinkingFormat;
  maxTokens?: number;
  outputLimit?: number;
}

export interface ProviderPreset {
  id: string;
  providerId: string;
  name: string;
  category: ProviderCategory;
  iconPath: string;
  description: string;
  notice?: string;
  experimental?: boolean;
  managementUrl?: string;
  profile: ProviderProfile;
  models: readonly CatalogModel[];
}

function profile(input: {
  compat?: ProtocolCompat;
  id: string;
  name: string;
  api: ApiType;
  baseUrl: string;
  chatPath: string;
  model: string;
  authDriver?: AuthDriver;
  apiKeyStyle?: ProviderProfile['apiKeyStyle'];
  thinkingFormat?: ThinkingFormat;
  maxTokens?: number;
  authorizeUrl?: string;
  tokenUrl?: string;
  clientId?: string;
  scopes?: string;
}): ProviderProfile {
  return {
    ...(input.compat ? { compat: { ...input.compat } } : {}),
    id: input.id,
    name: input.name,
    api: input.api,
    baseUrl: input.baseUrl,
    chatPath: input.chatPath,
    model: input.model,
    authDriver: input.authDriver ?? 'api-key',
    apiKeyStyle: input.apiKeyStyle ?? 'bearer',
    thinkingFormat: input.thinkingFormat ?? 'none',
    maxTokens: input.maxTokens ?? 16384,
    authorizeUrl: input.authorizeUrl ?? '',
    tokenUrl: input.tokenUrl ?? '',
    clientId: input.clientId ?? '',
    scopes: input.scopes ?? '',
  };
}

const API_PRESETS: readonly ProviderPreset[] = [
  {
    id: 'preset-openai',
    providerId: 'openai',
    name: 'OpenAI',
    category: 'official-api',
    iconPath: 'provider-icons/openai.svg',
    description: '官方 API Key；会员订阅不自动包含 API 额度。',
    managementUrl: 'https://platform.openai.com/api-keys',
    profile: profile({
      id: 'preset-openai',
      name: 'OpenAI',
      api: 'openai-responses',
      baseUrl: 'https://api.openai.com',
      chatPath: '/v1/responses',
      model: 'gpt-6-luna',
      maxTokens: 65_536,
      thinkingFormat: 'openai',
    }),
    models: [
      { id: 'gpt-6.1-sol', label: 'GPT-6.1 Sol', maxTokens: 65536 },
      { id: 'gpt-6-luna', label: 'GPT-6 Luna', maxTokens: 65536, outputLimit: 128000 },
      { id: 'gpt-6-sol', label: 'GPT-6 Sol', maxTokens: 65536, outputLimit: 128000 },
      { id: 'gpt-6-astra', label: 'GPT-6 Astra', maxTokens: 65536, outputLimit: 128000 },
      { id: 'gpt-5.6-luna', label: 'GPT-5.6 Luna', maxTokens: 65536, outputLimit: 128000 },
      { id: 'gpt-5.6-terra', label: 'GPT-5.6 Terra', maxTokens: 65536, outputLimit: 128000 },
      { id: 'gpt-5.6-sol', label: 'GPT-5.6 Sol', maxTokens: 65536, outputLimit: 128000 },
      { id: 'gpt-5.4-mini', label: 'GPT-5.4 mini', maxTokens: 65536, outputLimit: 128000 },
    ],
  },
  {
    id: 'preset-anthropic',
    providerId: 'anthropic',
    name: 'Anthropic',
    category: 'official-api',
    iconPath: 'provider-icons/anthropic.svg',
    description: 'Anthropic Messages API。',
    managementUrl: 'https://console.anthropic.com/settings/keys',
    profile: profile({
      id: 'preset-anthropic',
      name: 'Anthropic',
      api: 'anthropic-messages',
      baseUrl: 'https://api.anthropic.com',
      chatPath: '/v1/messages',
      model: 'claude-sonnet-5-5',
      maxTokens: 32_768,
      apiKeyStyle: 'x-api-key',
      thinkingFormat: 'anthropic-adaptive',
    }),
    models: [
      { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', maxTokens: 32768 },
      { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', maxTokens: 32768 },
      { id: 'claude-fable-5-1', label: 'Claude Fable 5.1', maxTokens: 32768 },
      { id: 'claude-haiku-4-5', label: 'Claude Haiku 4.5', maxTokens: 32768, thinkingFormat: 'anthropic' },
    ],
  },
  {
    id: 'preset-gemini',
    providerId: 'google',
    name: 'Gemini',
    category: 'official-api',
    iconPath: 'provider-icons/google.svg',
    description: 'Google GenerateContent API。',
    managementUrl: 'https://aistudio.google.com/apikey',
    profile: profile({
      id: 'preset-gemini',
      name: 'Gemini',
      api: 'google-generative-ai',
      baseUrl: 'https://generativelanguage.googleapis.com',
      chatPath: '/v1beta/models/{model}:generateContent',
      model: 'gemini-3.8-flash',
      maxTokens: 32_768,
      apiKeyStyle: 'x-goog-api-key',
      thinkingFormat: 'google',
    }),
    models: [
      { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', maxTokens: 32768 },
      { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', maxTokens: 32768 },
      { id: 'gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro Preview', maxTokens: 32768 },
      { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash（旧账号）', maxTokens: 32768 },
      { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro（旧账号）', maxTokens: 32768 },
    ],
  },
  {
    id: 'preset-deepseek',
    providerId: 'deepseek',
    name: 'DeepSeek',
    category: 'official-api',
    iconPath: 'provider-icons/deepseek.svg',
    description: '官方 API；Flash 使用官方稳定名称 deepseek-flash。',
    managementUrl: 'https://platform.deepseek.com/api_keys',
    profile: profile({
      id: 'preset-deepseek',
      name: 'DeepSeek',
      api: 'openai-completions',
      baseUrl: 'https://api.deepseek.com',
      chatPath: '/chat/completions',
      model: 'deepseek-flash',
      maxTokens: 131_072,
      thinkingFormat: 'deepseek',
    }),
    models: [
      { id: 'deepseek-flash', label: 'DeepSeek Flash', maxTokens: 131072, outputLimit: 393216 },
      { id: 'deepseek-v4-pro', label: 'DeepSeek V4 Pro', maxTokens: 131072, outputLimit: 393216 },
    ],
  },
  {
    id: 'preset-xai-api',
    providerId: 'xai',
    name: 'xAI',
    category: 'official-api',
    iconPath: 'provider-icons/xai.svg',
    description: '官方 API Key；可选择 Responses 或 Chat Completions 模型预置。',
    managementUrl: 'https://console.x.ai/',
    profile: profile({
      id: 'preset-xai-api',
      name: 'xAI API',
      api: 'openai-responses',
      baseUrl: 'https://api.x.ai/v1',
      chatPath: '/responses',
      model: 'grok-4.7',
      maxTokens: 32_768,
      thinkingFormat: 'openai',
    }),
    models: [
      { id: 'grok-4.7', label: 'Grok 4.7', maxTokens: 32768 },
    ],
  },
  {
    id: 'preset-ark-api',
    providerId: 'volcengine',
    name: '火山方舟',
    category: 'official-api',
    iconPath: 'provider-icons/volcengine.svg',
    description: '普通方舟 API Key；模型 ID 可在管理区手工调整。',
    managementUrl: 'https://console.volcengine.com/ark',
    profile: profile({
      id: 'preset-ark-api',
      name: '火山方舟 API',
      api: 'openai-completions',
      baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
      chatPath: '/chat/completions',
      model: 'doubao-seed-2-1-pro-260628',
      maxTokens: 32_768,
    }),
    models: [
      { id: 'doubao-seed-2-1-pro-260628', label: 'Doubao Seed 2.1 Pro', maxTokens: 32768 },
    ],
  },
  {
    id: 'preset-kimi',
    providerId: 'moonshot',
    name: 'Kimi',
    category: 'official-api',
    iconPath: 'provider-icons/kimi.svg',
    description: 'Moonshot 官方 OpenAI-compatible API。',
    managementUrl: 'https://platform.moonshot.cn/console/api-keys',
    profile: profile({
      id: 'preset-kimi',
      name: 'Kimi',
      api: 'openai-completions',
      baseUrl: 'https://api.moonshot.cn/v1',
      chatPath: '/chat/completions',
      model: 'kimi-k3',
      maxTokens: 131_072,
      compat: { maxTokensField: 'max_completion_tokens', temperature: false, stream: true },
    }),
    models: [
      { id: 'kimi-k3', label: 'Kimi K3', maxTokens: 131072, outputLimit: 1048576 },
      { id: 'kimi-k2.7-code', label: 'Kimi K2.7 Code', maxTokens: 32768 },
      { id: 'kimi-k2.7-code-highspeed', label: 'Kimi K2.7 Code Highspeed', maxTokens: 32768 },
      { id: 'kimi-k2.6', label: 'Kimi K2.6', maxTokens: 32768 },
    ],
  },
  {
    id: 'preset-glm',
    providerId: 'zhipu',
    name: 'GLM',
    category: 'official-api',
    iconPath: 'provider-icons/glm.svg',
    description: '智谱开放平台 OpenAI-compatible API。',
    managementUrl: 'https://open.bigmodel.cn/usercenter/apikeys',
    profile: profile({
      id: 'preset-glm',
      name: 'GLM',
      api: 'openai-completions',
      baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
      chatPath: '/chat/completions',
      model: 'glm-5.3-flash',
      maxTokens: 131_072,
      thinkingFormat: 'glm',
    }),
    models: [
      { id: 'glm-5.3-flash', label: 'GLM-5.3 Flash', maxTokens: 131072, outputLimit: 131072 },
      { id: 'glm-5.4', label: 'GLM-5.4', maxTokens: 131072, outputLimit: 131072 },
      { id: 'glm-5.3', label: 'GLM-5.3', maxTokens: 131072, outputLimit: 131072 },
      { id: 'glm-5.2', label: 'GLM-5.2', maxTokens: 131072, outputLimit: 131072 },
    ],
  },
  {
    id: 'preset-minimax',
    providerId: 'minimax',
    name: 'MiniMax',
    category: 'official-api',
    iconPath: 'provider-icons/minimax.svg',
    description: 'MiniMax OpenAI-compatible API；保存前可核对模型名。',
    managementUrl: 'https://platform.minimaxi.com/user-center/basic-information/interface-key',
    profile: profile({
      id: 'preset-minimax',
      name: 'MiniMax',
      api: 'openai-completions',
      baseUrl: 'https://api.minimax.io/v1',
      chatPath: '/chat/completions',
      model: 'MiniMax-M3',
      maxTokens: 131_072,
      compat: { maxTokensField: 'max_completion_tokens', stream: true },
    }),
    models: [
      { id: 'MiniMax-M3', label: 'MiniMax M3', maxTokens: 131072, outputLimit: 524288 },
      { id: 'MiniMax-M2.7', label: 'MiniMax M2.7', maxTokens: 65536, outputLimit: 204800 },
      { id: 'MiniMax-M2.7-highspeed', label: 'MiniMax M2.7 Highspeed', maxTokens: 65536, outputLimit: 204800 },
    ],
  },
];

const SUBSCRIPTION_PRESETS: readonly ProviderPreset[] = [
  {
    id: 'preset-chatgpt-codex',
    providerId: 'openai',
    name: 'ChatGPT Plus / Pro',
    category: 'subscription',
    iconPath: 'provider-icons/openai.svg',
    description: '使用 OpenAI Codex Device Code，不读取浏览器 Cookie。',
    notice: '实验性：会员资格不保证此 OA 核稿用途或接口持续可用，需真实账号验收。',
    experimental: true,
    managementUrl: 'https://chatgpt.com/',
    profile: profile({
      id: 'preset-chatgpt-codex',
      name: 'ChatGPT Plus / Pro (Codex)',
      api: 'openai-codex-responses',
      baseUrl: 'https://chatgpt.com/backend-api/codex',
      chatPath: '/responses',
      model: 'gpt-6.1-sol',
      authDriver: 'openai-codex-device',
      thinkingFormat: 'openai',
      tokenUrl: 'https://auth.openai.com/oauth/token',
      clientId: 'app_EMoamEEZ73f0CkXaXp7hrann',
      scopes: 'openid profile email offline_access',
    }),
    // Visible account models checked on 2026-10-10; live discovery is authoritative.
    models: [
      { id: 'gpt-6.1-sol', label: 'GPT-6.1 Sol' },
      { id: 'gpt-6-astra', label: 'GPT-6 Astra' },
      { id: 'gpt-6-sol', label: 'GPT-6 Sol' },
      { id: 'gpt-6-luna', label: 'GPT-6 Luna' },
      { id: 'gpt-5.6-luna', label: 'GPT-5.6 Luna' },
      { id: 'gpt-5.6-sol', label: 'GPT-5.6 Sol' },
      { id: 'gpt-5.6-terra', label: 'GPT-5.6 Terra' },
    ],
  },
  {
    id: 'preset-supergrok',
    providerId: 'xai',
    name: 'SuperGrok / X Premium',
    category: 'subscription',
    iconPath: 'provider-icons/xai.svg',
    description: '使用 xAI RFC 8628 Device Code，不读取浏览器 Cookie。',
    notice: '实验性：订阅资格不保证 API 权限，需真实账号验收。',
    experimental: true,
    managementUrl: 'https://x.ai/',
    profile: profile({
      id: 'preset-supergrok',
      name: 'SuperGrok / X Premium',
      api: 'openai-responses',
      baseUrl: 'https://api.x.ai/v1',
      chatPath: '/responses',
      model: 'grok-4.7',
      maxTokens: 32_768,
      authDriver: 'xai-device',
      thinkingFormat: 'openai',
      tokenUrl: 'https://auth.x.ai/oauth2/token',
      clientId: 'b1a00492-073a-47ea-816f-4c329264a828',
      scopes: 'openid profile email offline_access grok-cli:access api:access',
    }),
    models: [
      { id: 'grok-4.7', label: 'Grok 4.7', maxTokens: 32768 },
    ],
  },
  {
    id: 'preset-glm-coding-plan',
    providerId: 'zhipu',
    name: 'GLM Coding Plan',
    category: 'subscription',
    iconPath: 'provider-icons/glm.svg',
    description: '使用 GLM Coding Plan 套餐专属 Key；智谱开放平台普通 API Key 不适用。',
    notice: '未进行真实 Coding Plan 账号验收；失败不会回退到智谱普通 API 或其他模型。',
    profile: profile({
      id: 'preset-glm-coding-plan',
      name: 'GLM Coding Plan',
      api: 'openai-completions',
      baseUrl: 'https://open.bigmodel.cn/api/coding/paas/v4',
      chatPath: '/chat/completions',
      model: 'glm-5.3',
      thinkingFormat: 'glm',
      // Reasoning tokens count toward completion; the old 16K default let
      // `max` thinking starve the answer to zero content on real documents.
      maxTokens: 131_072,
    }),
    models: [
      { id: 'glm-5.3', label: 'GLM-5.3', maxTokens: 131072, outputLimit: 131072 },
      { id: 'glm-5.3-flash', label: 'GLM-5.3 Flash', maxTokens: 131072, outputLimit: 131072 },
    ],
  },
  {
    // 火山方舟 Coding Plan（2026-11-05 用户要求接入，依据官方“Coding Plan 个人版快速开始”）：
    // 用方舟控制台「API Key 管理」创建的普通方舟 API Key，只发往 Coding Plan 专用地址
    // /api/coding/v3 才按套餐额度抵扣；普通地址 /api/v3 按量计费，不得回退到那里。
    // 与 Agent Plan（专属 Key、/api/plan/v3）是不同套餐，Key 与地址都不混用。
    id: 'preset-ark-coding-plan',
    providerId: 'volcengine',
    name: '火山方舟 Coding Plan',
    category: 'subscription',
    iconPath: 'provider-icons/volcengine.svg',
    description: '使用方舟 API Key 调用 Coding Plan 专用地址，按套餐额度抵扣；不要填写 Agent Plan 专属 Key。',
    notice: '需已订阅 Coding Plan。请求只发往 Coding Plan 专用地址，失败不会改走方舟普通 API（按量计费）或 Agent Plan；未进行真实账号验收。',
    managementUrl: 'https://ark.volcengine.com/region:cn-beijing/apikey',
    profile: profile({
      id: 'preset-ark-coding-plan',
      name: '火山方舟 Coding Plan',
      api: 'openai-completions',
      baseUrl: 'https://ark.cn-beijing.volces.com/api/coding/v3',
      chatPath: '/chat/completions',
      model: 'doubao-seed-2.1-pro',
      maxTokens: 65_536,
      thinkingFormat: 'deepseek',
    }),
    models: [
      { id: 'doubao-seed-2.1-pro', label: 'Doubao Seed 2.1 Pro', maxTokens: 65536, outputLimit: 256000 },
      { id: 'doubao-seed-2.1-lite', label: 'Doubao Seed 2.1 Lite', maxTokens: 65536, outputLimit: 256000 },
      { id: 'doubao-seed-evolving', label: 'Doubao Seed Evolving', maxTokens: 65536, outputLimit: 262144 },
      { id: 'doubao-seed-2.0-mini', label: 'Doubao Seed 2.0 Mini', maxTokens: 65536, outputLimit: 128000 },
      { id: 'deepseek-v4.1-flash', label: 'DeepSeek V4.1 Flash', maxTokens: 131072, outputLimit: 393216 },
      { id: 'deepseek-v4.1-flash-economy', label: 'DeepSeek V4.1 Flash Economy', maxTokens: 131072 },
      { id: 'deepseek-v4-flash', label: 'DeepSeek V4 Flash', maxTokens: 131072 },
      { id: 'deepseek-v4-pro', label: 'DeepSeek V4 Pro', maxTokens: 131072, outputLimit: 393216 },
      { id: 'glm-5.3', label: 'GLM-5.3', maxTokens: 131072, outputLimit: 131072 },
      { id: 'glm-5.3-flash', label: 'GLM-5.3 Flash', maxTokens: 131072, outputLimit: 131072 },
      { id: 'glm-latest', label: 'GLM Latest', maxTokens: 131072, outputLimit: 131072 },
      { id: 'kimi-k3', label: 'Kimi K3', maxTokens: 65536, outputLimit: 131072 },
      { id: 'kimi-k3.1-pro', label: 'Kimi K3.1 Pro', maxTokens: 65536 },
      { id: 'kimi-k2.8-preview', label: 'Kimi K2.8 Preview', maxTokens: 65536 },
      { id: 'ark-code-latest', label: 'Ark Code Latest（控制台选定）', maxTokens: 32768, outputLimit: 32768 },
    ],
  },
  {
    id: 'preset-ark-agent-plan',
    providerId: 'volcengine',
    name: '火山方舟 Agent Plan',
    category: 'subscription',
    iconPath: 'provider-icons/volcengine.svg',
    description: '使用 Agent Plan 套餐专属 Key；普通方舟 API Key 不可用。',
    notice: '未进行真实账号验收；模型目录为版本化预置，也可手工填写模型 ID。',
    managementUrl: 'https://console.volcengine.com/ark',
    profile: profile({
      id: 'preset-ark-agent-plan',
      name: '火山方舟 Agent Plan',
      api: 'openai-completions',
      baseUrl: 'https://ark.cn-beijing.volces.com/api/plan/v3',
      chatPath: '/chat/completions',
      model: 'doubao-seed-2.1-pro',
      maxTokens: 65_536,
      authDriver: 'agent-plan-key',
      thinkingFormat: 'deepseek',
    }),
    models: [
      { id: 'doubao-seed-2.1-pro', label: 'Doubao Seed 2.1 Pro', maxTokens: 65536, outputLimit: 256000 },
      { id: 'doubao-seed-2.1-lite', label: 'Doubao Seed 2.1 Lite', maxTokens: 65536, outputLimit: 256000 },
      { id: 'doubao-seed-evolving', label: 'Doubao Seed Evolving', maxTokens: 65536, outputLimit: 262144 },
      { id: 'doubao-seed-2.0-mini', label: 'Doubao Seed 2.0 Mini', maxTokens: 65536, outputLimit: 128000 },
      { id: 'deepseek-v4.1-flash', label: 'DeepSeek V4.1 Flash', maxTokens: 131072, outputLimit: 393216 },
      { id: 'deepseek-v4-pro', label: 'DeepSeek V4 Pro', maxTokens: 131072, outputLimit: 393216 },
      { id: 'glm-5.3', label: 'GLM-5.3', maxTokens: 131072, outputLimit: 131072 },
      { id: 'glm-5.3-flash', label: 'GLM-5.3 Flash', maxTokens: 131072, outputLimit: 131072 },
      { id: 'glm-latest', label: 'GLM Latest', maxTokens: 131072, outputLimit: 131072 },
      { id: 'minimax-m3', label: 'MiniMax M3', maxTokens: 65536, outputLimit: 131072 },
      { id: 'kimi-k3', label: 'Kimi K3', maxTokens: 65536, outputLimit: 131072 },
      { id: 'kimi-k2.7-code', label: 'Kimi K2.7 Code', maxTokens: 32768, outputLimit: 32768 },
      { id: 'ark-code-latest', label: 'Ark Code Latest', maxTokens: 32768, outputLimit: 32768 },
    ],
  },
  {
    // 阿里云百炼 Token Plan（2026-12-14 用户要求接入，依据阿里云百炼官方文档）：
    // 使用百炼控制台「我的订阅 → Token Plan」生成的专属 API Key（通常以 sk-sp- 开头），
    // 发往 Token Plan 专属 OpenAI 兼容地址 /compatible-mode/v1 按套餐 Credits 额度抵扣；
    // 不得回退到百炼普通按量付费（dashscope.aliyuncs.com）或 Coding Plan（coding.dashscope.aliyuncs.com）。
    // 流式接收兼顾深度思考模型（非流式可报错/超时）；省略 response_format（开启思考时百炼拒绝 json_object）
    // 与 temperature（兼容多厂商推理模型）；thinkingFormat 使用 bailian（服务默认不发参数，其余五档发送顶层 reasoning_effort）。
    id: 'preset-bailian-token-plan',
    providerId: 'bailian',
    name: '阿里云百炼 Token Plan',
    category: 'subscription',
    iconPath: 'provider-icons/bailian.svg',
    description: '使用百炼 Token Plan 专属 API Key（sk-sp- 开头）按套餐 Credits 额度调用；连接后可点击「手动更新模型列表」同步当前套餐可用模型。',
    notice: '需已订阅阿里云百炼 Token Plan（华北2北京端点）。普通按量付费 Key 或 Coding Plan Key 不能用于此套餐，请求失败不会回退按量付费接口；实际可用模型以手动刷新同步结果及百炼控制台为准，未进行真实账号验收。',
    managementUrl: 'https://bailian.console.aliyun.com/',
    profile: profile({
      id: 'preset-bailian-token-plan',
      name: '阿里云百炼 Token Plan',
      api: 'openai-completions',
      baseUrl: 'https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1',
      chatPath: '/chat/completions',
      model: 'qwen4-max',
      maxTokens: 32_768,
      thinkingFormat: 'bailian',
      compat: { jsonMode: false, temperature: false, stream: true },
    }),
    models: [
      { id: 'auto', label: 'Token Plan Auto（智能路由）' },
      { id: 'qwen4-max', label: 'Qwen4 Max', outputLimit: 262144 },
      { id: 'qwen3.8-max', label: 'Qwen3.8 Max' },
      { id: 'qwen3.8-flash', label: 'Qwen3.8 Flash' },
      { id: 'qwen3.7-max', label: 'Qwen3.7 Max' },
      { id: 'qwen3.7-plus', label: 'Qwen3.7 Plus' },
      { id: 'qwen3.6-plus', label: 'Qwen3.6 Plus' },
      { id: 'qwen3.6-flash', label: 'Qwen3.6 Flash' },
      { id: 'deepseek-v4-pro', label: 'DeepSeek V4 Pro' },
      { id: 'deepseek-v4.1-flash', label: 'DeepSeek V4.1 Flash' },
      { id: 'deepseek-v4-flash', label: 'DeepSeek V4 Flash' },
      { id: 'deepseek-v3.2', label: 'DeepSeek V3.2' },
      { id: 'glm-5.4', label: 'GLM-5.4', outputLimit: 131072 },
      { id: 'glm-5.3', label: 'GLM-5.3', outputLimit: 131072 },
      { id: 'glm-5.2', label: 'GLM-5.2', outputLimit: 131072 },
      { id: 'glm-5.1', label: 'GLM-5.1', outputLimit: 131072 },
      { id: 'glm-5', label: 'GLM-5', outputLimit: 131072 },
      { id: 'kimi-k3.1-pro', label: 'Kimi K3.1 Pro' },
      { id: 'kimi-k2.7-code', label: 'Kimi K2.7 Code' },
      { id: 'kimi-k2.6', label: 'Kimi K2.6' },
      { id: 'kimi-k2.5', label: 'Kimi K2.5' },
      { id: 'MiniMax-M2.5', label: 'MiniMax M2.5' },
    ],
  },
];

const CUSTOM_PRESETS: readonly ProviderPreset[] = [
  {
    id: 'preset-claude-local',
    providerId: 'anthropic',
    name: 'Claude Pro / Max（本地代理）',
    category: 'aggregate-custom',
    iconPath: 'provider-icons/anthropic.svg',
    description: '通过本机兼容服务使用 Claude 订阅；需先在本地服务中完成登录。',
    notice: '实验性第三方接入：例如 CLIProxyAPI。填写本地代理访问密钥，不是 Claude 密码或 OAuth token。仅使用本机地址，关闭代理的正文/响应日志与自动换模型；可用性以账号实测为准。',
    experimental: true,
    managementUrl: 'https://help.router-for.me/configuration/provider/claude-code',
    profile: profile({
      id: 'preset-claude-local', name: 'Claude Pro / Max（本地代理）',
      api: 'openai-completions', baseUrl: 'http://127.0.0.1:8317/v1',
      chatPath: '/chat/completions', model: 'claude-sonnet-5-5', maxTokens: 32768,
      thinkingFormat: 'claude-proxy',
      compat: { jsonMode: false, temperature: false },
    }),
    models: [
      { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5（请刷新核对）', outputLimit: 128000 },
      { id: 'claude-opus-5-5', label: 'Claude Opus 5.5（请刷新核对）', outputLimit: 128000 },
    ],
  },
  {
    id: 'preset-openrouter',
    providerId: 'openrouter',
    name: 'OpenRouter',
    category: 'aggregate-custom',
    iconPath: 'provider-icons/openrouter.svg',
    description: '聚合服务；不会在失败时静默切换到其他 Provider。',
    managementUrl: 'https://openrouter.ai/settings/keys',
    profile: profile({
      id: 'preset-openrouter',
      name: 'OpenRouter',
      api: 'openai-completions',
      baseUrl: 'https://openrouter.ai/api/v1',
      chatPath: '/chat/completions',
      model: 'openai/gpt-6-luna',
      maxTokens: 32_768,
      thinkingFormat: 'openrouter',
    }),
    models: [
      { id: 'openai/gpt-6-luna', label: 'OpenAI · GPT-6 Luna', maxTokens: 32768 },
      { id: 'anthropic/claude-sonnet-5.5', label: 'Anthropic · Claude Sonnet 5.5', maxTokens: 32768 },
      { id: 'deepseek/deepseek-v4.1-flash', label: 'DeepSeek · V4.1 Flash', maxTokens: 32768 },
      { id: 'google/gemini-3.8-flash', label: 'Google · Gemini 3.8 Flash', maxTokens: 32768 },
    ],
  },
  {
    id: 'preset-custom-openai',
    providerId: 'custom-openai',
    name: '自定义 OpenAI-compatible',
    category: 'aggregate-custom',
    iconPath: 'provider-icons/custom.svg',
    description: '明确的自定义兼容服务；Base URL、路径和模型均由用户确认。',
    profile: profile({
      id: 'preset-custom-openai',
      name: '自定义 OpenAI-compatible',
      api: 'openai-completions',
      baseUrl: 'https://example.invalid/v1',
      chatPath: '/chat/completions',
      model: 'model-id',
    }),
    models: [{ id: 'model-id', label: '手工模型 ID' }],
  },
  {
    id: 'preset-custom-anthropic',
    providerId: 'custom-anthropic',
    name: '自定义 Anthropic-compatible',
    category: 'aggregate-custom',
    iconPath: 'provider-icons/custom.svg',
    description: '明确的 Anthropic Messages 兼容服务。',
    profile: profile({
      id: 'preset-custom-anthropic',
      name: '自定义 Anthropic-compatible',
      api: 'anthropic-messages',
      baseUrl: 'https://example.invalid',
      chatPath: '/v1/messages',
      model: 'model-id',
      apiKeyStyle: 'x-api-key',
    }),
    models: [{ id: 'model-id', label: '手工模型 ID' }],
  },
  {
    id: 'preset-local-openai',
    providerId: 'local-compatible',
    name: '本地兼容服务',
    category: 'aggregate-custom',
    iconPath: 'provider-icons/custom.svg',
    description: '本机 HTTP OpenAI-compatible 服务；仍按具体 origin 请求权限。',
    profile: profile({
      id: 'preset-local-openai',
      name: '本地兼容服务',
      api: 'openai-completions',
      baseUrl: 'http://127.0.0.1:11434/v1',
      chatPath: '/chat/completions',
      model: 'qwen3',
    }),
    models: [{ id: 'qwen3', label: 'Qwen 3（示例）' }],
  },
];

/** Data-only provider/model catalog. Models never create adapter or auth branches. */
export const PROVIDER_PRESETS: readonly ProviderPreset[] = [
  ...SUBSCRIPTION_PRESETS,
  ...API_PRESETS,
  ...CUSTOM_PRESETS,
];

export function getProviderPreset(id: string): ProviderPreset | undefined {
  return PROVIDER_PRESETS.find((item) => item.id === id);
}

export function presetsByCategory(
  category: ProviderCategory,
): readonly ProviderPreset[] {
  return PROVIDER_PRESETS.filter((item) => item.category === category);
}

export function profileForPresetModel(
  preset: ProviderPreset,
  modelId: string,
): ProviderProfile | null {
  const model = preset.models.find((item) => item.id === modelId);
  if (model === undefined) return null;
  const { compat: presetCompat, ...base } = preset.profile;
  const api = model.api ?? base.api;
  const compat = model.compat ?? presetCompat;
  return {
    ...base,
    ...(api === 'openai-completions' && compat !== undefined ? { compat: { ...compat } } : {}),
    model: model.id,
    api: model.api ?? preset.profile.api,
    chatPath: model.chatPath ?? preset.profile.chatPath,
    thinkingFormat: model.thinkingFormat ?? preset.profile.thinkingFormat,
    maxTokens: model.maxTokens ?? preset.profile.maxTokens,
  };
}

/**
 * Profile for a selectable model id. Catalog models use their preset metadata;
 * a model id only available through connection-time discovery (or a hand-typed
 * model name) reuses the preset protocol/auth fields with that id. Rejects
 * empty or overlong ids only, so a dead stored slug is never auto-switched.
 */
export function profileForModelId(
  preset: ProviderPreset,
  modelId: string,
): ProviderProfile | null {
  const catalog = profileForPresetModel(preset, modelId);
  if (catalog !== null) return catalog;
  const trimmed = modelId.trim();
  if (trimmed.length === 0 || trimmed.length > 128) return null;
  return {
    ...preset.profile,
    ...(preset.profile.compat ? { compat: { ...preset.profile.compat } } : {}),
    model: trimmed,
  };
}

export interface ProviderCardView {
  id: string;
  category: ProviderCategory;
  name: string;
  iconPath: string;
  model: string;
  connected: boolean;
  active: boolean;
  action: 'login' | 'configure-key';
  experimental: boolean;
}

/** Dropdown option text: human label plus the exact model id sent upstream. */
export function modelOptionLabel(model: { id: string; label: string }): string {
  return `${model.label}（${model.id}）`;
}

/** Source note for a card's model list: live account vs static preset catalog. */
export function modelSourceLabel(usesDiscovered: boolean): string {
  return usesDiscovered ? '来自账号目录' : '来自预置目录';
}

/**
 * Human label for the active profile's model. Catalog models resolve to
 * their catalog label; a discovered or hand-typed id that is not in the
 * static catalog falls back to the model id itself (still bounded). Never
 * includes credentials.
 */
export function modelLabelForProfile(profile: ProviderProfile): string {
  const preset = getProviderPreset(profile.id);
  const model = preset?.models.find((item) => item.id === profile.model);
  return model?.label ?? profile.model;
}

/** Pure UI seam: card classification/status/model/action can be tested without a DOM. */
export function buildProviderCardViews(
  profiles: readonly ProviderProfile[],
  connectedIds: ReadonlySet<string>,
  activeId: string,
): readonly ProviderCardView[] {
  return PROVIDER_PRESETS.map((preset) => {
    const stored = profiles.find((item) => item.id === preset.id);
    return {
      id: preset.id,
      category: preset.category,
      name: preset.name,
      iconPath: preset.iconPath,
      model: stored?.model ?? preset.profile.model,
      connected: connectedIds.has(preset.id),
      active: activeId === preset.id,
      action:
        preset.profile.authDriver === 'openai-codex-device' ||
        preset.profile.authDriver === 'xai-device'
          ? 'login'
          : 'configure-key',
      experimental: preset.experimental === true,
    };
  });
}
