import { parseProtocolCompat, type ProtocolCompat } from './protocol-compat';

/**
 * Pi-style model profile: model capabilities + API protocol + credential
 * driver separated. One shape drives all adapters; DeepSeek is only a preset,
 * never a special case in the request path.
 */

export const PROVIDER_PROFILES_KEY = 'providerProfiles' as const;
export const ACTIVE_PROVIDER_ID_KEY = 'activeProviderId' as const;

/** Browser-native API protocol families. Codex is the streaming Responses dialect. */
export type ApiType =
  | 'openai-completions'
  | 'openai-responses'
  | 'openai-codex-responses'
  | 'anthropic-messages'
  | 'google-generative-ai';

export const API_TYPES: readonly ApiType[] = [
  'openai-completions',
  'openai-responses',
  'openai-codex-responses',
  'anthropic-messages',
  'google-generative-ai',
];

export type AuthDriver =
  | 'api-key'
  | 'oauth-pkce'
  | 'openai-codex-device'
  | 'xai-device'
  | 'agent-plan-key';

export const AUTH_DRIVERS: readonly AuthDriver[] = [
  'api-key',
  'oauth-pkce',
  'openai-codex-device',
  'xai-device',
  'agent-plan-key',
];

/** How an API-key secret is presented to the endpoint. */
export type ApiKeyStyle = 'bearer' | 'x-api-key' | 'x-goog-api-key';

export const API_KEY_STYLES: readonly ApiKeyStyle[] = [
  'bearer',
  'x-api-key',
  'x-goog-api-key',
];

/** Bounded thinking-control vocabulary shared by all adapters. */
export type ThinkingFormat =
  | 'none'
  | 'deepseek'
  | 'openai'
  | 'openrouter'
  | 'claude-proxy'
  | 'bailian'
  | 'glm'
  | 'anthropic-adaptive'
  | 'anthropic'
  | 'google';

export const THINKING_FORMATS: readonly ThinkingFormat[] = [
  'none',
  'deepseek',
  'openai',
  'openrouter',
  'claude-proxy',
  'bailian',
  'glm',
  'anthropic',
  'anthropic-adaptive',
  'google',
];

export const GLM_CODING_PLAN_PRESET_ID = 'preset-glm-coding-plan';
const GLM_CODING_PLAN_MODELS = new Set(['glm-5.3', 'glm-5.3-flash']);
export const GLM_CODING_PLAN_CURRENT_BASE_URL =
  'https://open.bigmodel.cn/api/coding/paas/v4';
export const GLM_CODING_PLAN_CURRENT_CHAT_PATH = '/chat/completions';
export const GLM_CODING_PLAN_MAX_TOKENS = 131_072;
const GLM_CODING_PLAN_LEGACY_BASE_URL = 'https://open.bigmodel.cn/api/v1';
const GLM_CODING_PLAN_LEGACY_CHAT_PATH = '/responses';


export interface ProviderProfile {
  compat?: ProtocolCompat;
  id: string;
  name: string;
  api: ApiType;
  baseUrl: string;
  /** May contain `{model}` for path-parameter APIs (e.g. Google). */
  chatPath: string;
  model: string;
  authDriver: AuthDriver;
  apiKeyStyle: ApiKeyStyle;
  thinkingFormat: ThinkingFormat;
  maxTokens: number;
  // Public auth metadata (PKCE and built-in Device Code profiles).
  authorizeUrl: string;
  tokenUrl: string;
  clientId: string;
  scopes: string;
}

export const DEEPSEEK_PRESET_ID = 'preset-deepseek';

/** Exact own keys of a persisted ProviderProfile; anything else fails closed. */
export const PROVIDER_PROFILE_KEYS: readonly string[] = [
  'id',
  'name',
  'api',
  'baseUrl',
  'chatPath',
  'model',
  'authDriver',
  'apiKeyStyle',
  'thinkingFormat',
  'maxTokens',
  'authorizeUrl',
  'tokenUrl',
  'clientId',
  'scopes',
];

export function createDeepSeekPreset(): ProviderProfile {
  return {
    id: DEEPSEEK_PRESET_ID,
    name: 'DeepSeek',
    api: 'openai-completions',
    baseUrl: 'https://api.deepseek.com',
    chatPath: '/chat/completions',
    model: 'deepseek-flash',
    authDriver: 'api-key',
    apiKeyStyle: 'bearer',
    thinkingFormat: 'deepseek',
    maxTokens: 131072,
    authorizeUrl: '',
    tokenUrl: '',
    clientId: '',
    scopes: '',
  };
}

export function secretStorageKey(providerId: string): string {
  return `providerSecret:${providerId}`;
}

export function originPatternFromUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (url.username.length > 0 || url.password.length > 0) return null;
    return `${url.protocol}//${url.host}/*`;
  } catch {
    return null;
  }
}

function isValidClaudeLocalBoundary(input: {
  id: string;
  baseUrl: string;
  api: string;
  authDriver: string;
  apiKeyStyle: string;
}): boolean {
  if (input.id !== 'preset-claude-local') return true;
  try {
    const host = new URL(input.baseUrl).hostname;
    return (
      (host === '127.0.0.1' || host === '[::1]' || host === 'localhost') &&
      input.api === 'openai-completions' &&
      input.authDriver === 'api-key' &&
      input.apiKeyStyle === 'bearer'
    );
  } catch {
    return false;
  }
}

function isSameOriginChatPath(baseUrl: string, chatPath: string, model: string): boolean {
  if (
    !chatPath.startsWith('/') ||
    chatPath.startsWith('//') ||
    chatPath.includes('?') ||
    chatPath.includes('#')
  ) {
    return false;
  }
  try {
    const base = new URL(baseUrl);
    const resolved = new URL(
      `${baseUrl}${chatPath}`.replace('{model}', encodeURIComponent(model || 'm')),
    );
    return resolved.origin === base.origin && resolved.username === '' && resolved.password === '';
  } catch {
    return false;
  }
}

function inSet<T extends string>(value: unknown, set: readonly T[]): value is T {
  return typeof value === 'string' && (set as readonly string[]).includes(value);
}

export function validateProviderDraft(
  draft: Partial<ProviderProfile>,
): { ok: true; value: ProviderProfile } | { ok: false; error: string } {
  const id = typeof draft.id === 'string' ? draft.id.trim() : '';
  const name = typeof draft.name === 'string' ? draft.name.trim() : '';
  const api = inSet(draft.api, API_TYPES) ? draft.api : 'openai-completions';
  const authDriver = inSet(draft.authDriver, AUTH_DRIVERS) ? draft.authDriver : 'api-key';
  const apiKeyStyle = inSet(draft.apiKeyStyle, API_KEY_STYLES)
    ? draft.apiKeyStyle
    : 'bearer';
  const thinkingFormat = inSet(draft.thinkingFormat, THINKING_FORMATS)
    ? draft.thinkingFormat
    : 'none';
  const baseUrl =
    typeof draft.baseUrl === 'string' ? draft.baseUrl.trim().replace(/\/+$/, '') : '';
  const chatPath =
    typeof draft.chatPath === 'string' && draft.chatPath.trim().length > 0
      ? draft.chatPath.trim()
      : defaultChatPath(api);
  const model = typeof draft.model === 'string' ? draft.model.trim() : '';
  const maxTokens = draft.maxTokens === undefined ? 16384 : draft.maxTokens;
  if (id.length > 128) {
    return { ok: false, error: '配置 ID 过长。' };
  }
  if (name.length === 0 || name.length > 64) {
    return { ok: false, error: '请填写 1–64 字的名称。' };
  }
  if (originPatternFromUrl(baseUrl) === null) {
    return { ok: false, error: '接口地址必须以 http:// 或 https:// 开头。' };
  }
  if (!isValidClaudeLocalBoundary({ id, baseUrl, api, authDriver, apiKeyStyle })) {
    return { ok: false, error: 'Claude 订阅代理须使用本机地址、OpenAI Chat Completions 协议和 Bearer 访问密钥。' };
  }
  if (!isSameOriginChatPath(baseUrl, chatPath, model)) {
    return { ok: false, error: '接口路径必须以单个 / 开头，且不能改变接口地址的域名。' };
  }
  if (model.length === 0 || model.length > 128) {
    return { ok: false, error: '请填写模型 ID。' };
  }
  if (
    typeof maxTokens !== 'number' ||
    !Number.isInteger(maxTokens) ||
    maxTokens < 1 ||
    maxTokens > 1_000_000
  ) {
    return { ok: false, error: '输出上限必须是 1–1,000,000 之间的整数。' };
  }
  const authorizeUrl =
    typeof draft.authorizeUrl === 'string' ? draft.authorizeUrl.trim() : '';
  const tokenUrl = typeof draft.tokenUrl === 'string' ? draft.tokenUrl.trim() : '';
  const clientId = typeof draft.clientId === 'string' ? draft.clientId.trim() : '';
  const scopes = typeof draft.scopes === 'string' ? draft.scopes.trim() : '';
  if (authDriver === 'oauth-pkce') {
    if (!isHttpsUrl(authorizeUrl) || !isHttpsUrl(tokenUrl)) {
      return { ok: false, error: '授权地址和令牌地址必须是 https:// 地址。' };
    }
    if (clientId.length === 0) return { ok: false, error: '请填写 Client ID。' };
    if (apiKeyStyle !== 'bearer') {
      return { ok: false, error: '使用登录方式时，Key 传递方式必须选择 bearer。' };
    }
  }
  if (authDriver === 'openai-codex-device' || authDriver === 'xai-device') {
    if (!isHttpsUrl(tokenUrl) || clientId.length === 0) {
      return { ok: false, error: '设备码登录配置缺少令牌地址或 Client ID。' };
    }
    if (apiKeyStyle !== 'bearer') {
      return { ok: false, error: '设备码登录时，Key 传递方式必须选择 bearer。' };
    }
  }
  if (authDriver === 'agent-plan-key' && apiKeyStyle !== 'bearer') {
    return { ok: false, error: 'Agent Plan Key 的传递方式必须选择 bearer。' };
  }
  if (api === 'google-generative-ai' && !chatPath.includes('{model}')) {
    return { ok: false, error: 'Google 接口路径必须包含 {model} 占位。' };
  }
  const compat = draft.compat === undefined ? undefined : parseProtocolCompat(draft.compat);
  if (compat === null || (compat !== undefined && api !== 'openai-completions')) {
    return { ok: false, error: '兼容选项仅适用于 Chat Completions 接口。' };
  }
  return {
    ok: true,
    value: {
      ...(compat === undefined ? {} : { compat }),
      id,
      name,
      api,
      baseUrl,
      chatPath,
      model,
      authDriver,
      apiKeyStyle,
      thinkingFormat,
      maxTokens,
      authorizeUrl,
      tokenUrl,
      clientId,
      scopes,
    },
  };
}

export function defaultChatPath(api: ApiType): string {
  switch (api) {
    case 'openai-completions':
      return '/chat/completions';
    case 'openai-responses':
    case 'openai-codex-responses':
      return '/v1/responses';
    case 'anthropic-messages':
      return '/v1/messages';
    case 'google-generative-ai':
      return '/v1beta/models/{model}:generateContent';
  }
}

/**
 * Canonical string identifying where a credential is valid. Any change to
 * these fields means a stored secret must not be reused (ProviderStore.upsert
 * clears it before saving). Model/name changes are not authentication changes.
 */
export function authBindingOf(profile: ProviderProfile): string {
  return JSON.stringify({
    profileId: profile.id,
    api: profile.api,
    baseUrl: profile.baseUrl,
    chatPath: profile.chatPath,
    authDriver: profile.authDriver,
    apiKeyStyle: profile.apiKeyStyle,
    authorizeUrl: profile.authorizeUrl,
    tokenUrl: profile.tokenUrl,
    clientId: profile.clientId,
    scopes: profile.scopes,
  });
}

export function isExactLegacyGlmCodingPlan(profile: {
  id: string;
  api: ApiType;
  baseUrl: string;
  chatPath: string;
  authDriver: AuthDriver;
  apiKeyStyle: ApiKeyStyle;
  model: string;
}): boolean {
  return (
    profile.id === GLM_CODING_PLAN_PRESET_ID &&
    profile.api === 'openai-responses' &&
    profile.baseUrl === GLM_CODING_PLAN_LEGACY_BASE_URL &&
    profile.chatPath === GLM_CODING_PLAN_LEGACY_CHAT_PATH &&
    profile.authDriver === 'api-key' &&
    profile.apiKeyStyle === 'bearer' &&
    GLM_CODING_PLAN_MODELS.has(profile.model)
  );
}

/** Auth fingerprint of the pre-fix Responses endpoint for the same Coding Plan Key. */
export function glmCodingPlanLegacyAuthBinding(profile: ProviderProfile): string {
  return authBindingOf({
    ...profile,
    api: 'openai-responses',
    baseUrl: GLM_CODING_PLAN_LEGACY_BASE_URL,
    chatPath: GLM_CODING_PLAN_LEGACY_CHAT_PATH,
  });
}

/**
 * Strict parse of a persisted profile. Every exact key must be present as a
 * data property of the exact type with a valid value. Wrong types, unknown
 * enum values, invalid chatPath/maxTokens, protocol/path/model invariants, and
 * non-bearer OAuth styles all fail closed. Values are non-normalizing except
 * for explicitly bounded built-in compatibility upgrades below. The
 * user-facing draft validator is NOT reused because it defaults missing or
 * invalid fields.
 */
export function parseStoredProfile(value: unknown): ProviderProfile | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const ownKeys = Reflect.ownKeys(record);
  if (ownKeys.length !== PROVIDER_PROFILE_KEYS.length + (Object.hasOwn(record, 'compat') ? 1 : 0)) return null;
  for (const required of PROVIDER_PROFILE_KEYS) {
    if (!Object.hasOwn(record, required)) return null;
  }
  for (const key of ownKeys) {
    if (typeof key === 'symbol') return null;
    if (!PROVIDER_PROFILE_KEYS.includes(key) && key !== 'compat') return null;
    const descriptor = Object.getOwnPropertyDescriptor(record, key);
    if (descriptor === undefined || !Object.hasOwn(descriptor, 'value')) {
      return null;
    }
  }
  if (!inSet(record.api, API_TYPES)) return null;
  const compat = Object.hasOwn(record, 'compat') ? parseProtocolCompat(record.compat) : undefined;
  if (compat === null || (compat !== undefined && record.api !== 'openai-completions')) return null;
  if (!inSet(record.authDriver, AUTH_DRIVERS)) return null;
  if (!inSet(record.apiKeyStyle, API_KEY_STYLES)) return null;
  if (!inSet(record.thinkingFormat, THINKING_FORMATS)) return null;
  if (typeof record.id !== 'string' || record.id.trim().length === 0 || record.id.length > 128) {
    return null;
  }
  if (
    typeof record.name !== 'string' ||
    record.name.trim().length === 0 ||
    record.name.length > 64
  ) {
    return null;
  }
  if (typeof record.baseUrl !== 'string' || originPatternFromUrl(record.baseUrl) === null) {
    return null;
  }
  if (
    !isValidClaudeLocalBoundary({
      id: record.id,
      baseUrl: record.baseUrl,
      api: record.api,
      authDriver: record.authDriver,
      apiKeyStyle: record.apiKeyStyle,
    })
  ) {
    return null;
  }
  if (
    typeof record.model !== 'string' ||
    record.model.trim().length === 0 ||
    record.model.length > 128
  ) {
    return null;
  }
  if (
    typeof record.chatPath !== 'string' ||
    record.chatPath.length === 0 ||
    !isSameOriginChatPath(record.baseUrl, record.chatPath, record.model.trim())
  ) {
    return null;
  }
  if (
    typeof record.maxTokens !== 'number' ||
    !Number.isInteger(record.maxTokens) ||
    record.maxTokens < 1 ||
    record.maxTokens > 1_000_000
  ) {
    return null;
  }
  const authorizeUrl = record.authorizeUrl;
  const tokenUrl = record.tokenUrl;
  const clientId = record.clientId;
  const scopes = record.scopes;
  if (
    typeof authorizeUrl !== 'string' ||
    typeof tokenUrl !== 'string' ||
    typeof clientId !== 'string' ||
    typeof scopes !== 'string'
  ) {
    return null;
  }
  if (record.authDriver === 'oauth-pkce') {
    // OAuth always authenticates with `Authorization: Bearer`; any other style
    // stored here is invalid and must not be silently accepted.
    if (record.apiKeyStyle !== 'bearer') return null;
    if (!isHttpsUrl(authorizeUrl) || !isHttpsUrl(tokenUrl)) return null;
    if (clientId.trim().length === 0) return null;
  }
  if (
    record.authDriver === 'openai-codex-device' ||
    record.authDriver === 'xai-device'
  ) {
    if (record.apiKeyStyle !== 'bearer') return null;
    if (!isHttpsUrl(tokenUrl) || clientId.trim().length === 0) return null;
  }
  if (record.authDriver === 'agent-plan-key' && record.apiKeyStyle !== 'bearer') {
    return null;
  }
  if (record.api === 'google-generative-ai' && !record.chatPath.includes('{model}')) {
    return null;
  }
  // Compatibility upgrade for the exact built-in Coding Plan shape saved
  // against the unverified Responses endpoint. Only this fingerprint is
  // rewritten; ordinary GLM/custom/other profiles must never gain Coding Plan
  // fields by inference. Credential reuse is handled by ProviderStore, which
  // rewrites the matching legacy auth binding to the new endpoint.
  const legacyEndpoint = isExactLegacyGlmCodingPlan({
    id: record.id,
    api: record.api,
    baseUrl: record.baseUrl,
    chatPath: record.chatPath,
    authDriver: record.authDriver,
    apiKeyStyle: record.apiKeyStyle,
    model: record.model,
  });
  return {
    ...(compat === undefined ? {} : { compat }),
    id: record.id,
    name: record.name.trim(),
    api: legacyEndpoint ? 'openai-completions' : record.api,
    baseUrl: legacyEndpoint ? GLM_CODING_PLAN_CURRENT_BASE_URL : record.baseUrl,
    chatPath: legacyEndpoint ? GLM_CODING_PLAN_CURRENT_CHAT_PATH : record.chatPath,
    model: record.model.trim(),
    authDriver: record.authDriver,
    apiKeyStyle: record.apiKeyStyle,
    thinkingFormat: legacyEndpoint ? 'glm' : record.thinkingFormat,
    maxTokens: record.maxTokens,
    authorizeUrl,
    tokenUrl,
    clientId,
    scopes,
  };
}

function isHttpsUrl(raw: string): boolean {
  try {
    return new URL(raw).protocol === 'https:';
  } catch {
    return false;
  }
}

export function completionsUrl(profile: ProviderProfile): string {
  return `${profile.baseUrl}${profile.chatPath}`.replace(
    '{model}',
    encodeURIComponent(profile.model),
  );
}
