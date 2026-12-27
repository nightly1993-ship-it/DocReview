import type { ProviderProfile } from './provider-profile';

/**
 * Connection-time model discovery for configured protocol families and subscriptions.
 * After the user has connected an account, the Background fetches the live
 * model list from the same origin the model API uses (chatgpt.com for Codex,
 * api.x.ai for SuperGrok) and parses it here as `unknown`, bounded and
 * fail-closed. Discovery results never include credentials and are never
 * persisted; the Popup only uses them to fill its model dropdown, falling back
 * to the static catalog on any failure.
 */

export const CODEX_MODELS_URL =
  'https://chatgpt.com/backend-api/codex/models';

/** The legacy account catalog gates entries by client version. Never send 0.0.0. */
export function codexModelsUrl(clientVersion: string): string {
  if (!/^\d+(?:\.\d+){2,3}$/u.test(clientVersion)) throw new Error('invalid-client-version');
  return `${CODEX_MODELS_URL}?client_version=${encodeURIComponent(clientVersion)}`;
}

/**
 * Same-origin model list for SuperGrok's API account. The GET is a plain
 * Bearer request to the already-approved api.x.ai origin (no new host
 * permission); the Popup re-requests the origin only at login.
 */
export const XAI_MODELS_URL = 'https://api.x.ai/v1/models';

export interface DiscoveredModel {
  id: string;
  label: string;
}

/** Hard bounds so a hostile or malformed payload can never flood the UI. */
export const MAX_DISCOVERED_MODELS = 512;
export const MAX_MODEL_ID_LENGTH = 128;
export const MAX_MODEL_LABEL_LENGTH = 128;

/**
 * SuperGrok's account exposes non-conversation ids (image/video/embedding/tts)
 * next to chat models. Only `grok-*` ids that are not one of those tools are
 * surfaced to the model dropdown.
 */
export const XAI_NON_CHAT_ID_PARTS: readonly string[] = [
  'imagine-image',
  'imagine-video',
  'embedding',
  'tts',
];

export function isXaiConversationModelId(id: string): boolean {
  if (!id.startsWith('grok-')) return false;
  return !XAI_NON_CHAT_ID_PARTS.some((part) => id.includes(part));
}

export type CodexModelsParseResult =
  | { ok: true; models: readonly DiscoveredModel[] }
  | { ok: false };

/** Result shape shared with the Background handler's discovery runtime. */
export type ModelsDiscoveryOutcome =
  | { ok: true; models: readonly DiscoveredModel[]; pageCount?: number; truncated?: boolean }
  | { ok: false; error: string };

/** Only these local codes may reach the settings page; never upstream error text. */
export const DISCOVERY_FAILURE_MESSAGES = {
  'no-credential': '请先配置接入或登录订阅',
  'no-account': '订阅账号信息不完整，请重新登录',
  'credential-changed': '账号设置已变化，请重新更新',
  'origin-permission-missing': '缺少网站访问权限，请点击「重新授权」',
  'unauthorized': '登录已过期或密钥无效，请重新连接',
  'forbidden': '当前账号没有读取目录的权限，请核对套餐与接入地址',
  'endpoint-unsupported': '此接入地址不提供模型目录，请查看官方目录并手动填写型号',
  'rate-limited': '请求过于频繁，请稍后重试',
  'service-unavailable': '厂商服务暂时不可用，请稍后重试',
  'http-error': '目录请求被拒绝，请核对接入地址',
  'transport-failed': '网络连接失败或超时，请检查网络及本地服务',
  'response-invalid': '返回的模型目录格式不受支持',
  'no-models': '目录中没有可用于文本核稿的型号',
  'profile-invalid': '接入地址或协议不支持获取模型目录',
} as const;
export type DiscoveryFailure = keyof typeof DISCOVERY_FAILURE_MESSAGES;

function isPlainDataRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string') return false;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || !Object.hasOwn(descriptor, 'value')) return false;
  }
  return true;
}

/**
 * Takes the first present key that is a bounded non-empty string. `slug` /
 * `id` identify the model; `display_name` / `name` are the human label. Extra
 * upstream keys are ignored; a missing/malformed field fails this entry.
 */
function boundedString(
  record: Record<string, unknown>,
  keys: readonly string[],
  maxLength: number,
): string | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value !== 'string') continue;
    const trimmed = value.trim();
    if (trimmed.length > 0 && trimmed.length <= maxLength && !/[\r\n]/u.test(trimmed)) {
      return trimmed;
    }
  }
  return null;
}

/**
 * Strict `unknown` parse of the ChatGPT Codex `/models` response. Only a
 * bounded top-level `models` array is accepted; each entry needs an
 * identifier (`slug` or `id`) and a label (`display_name` or `name`) within
 * the length bounds. Non-array/missing/empty/overlong payloads, malformed
 * JSON, and any entry without a valid identifier fail closed as a whole.
 */
export function parseCodexModelsResponse(bodyText: string): CodexModelsParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    return { ok: false };
  }
  if (!isPlainDataRecord(parsed)) return { ok: false };
  const models = parsed.models;
  if (
    !Array.isArray(models) ||
    models.length === 0 ||
    models.length > MAX_DISCOVERED_MODELS
  ) {
    return { ok: false };
  }
  const out: DiscoveredModel[] = [];
  for (const item of models) {
    if (!isPlainDataRecord(item)) return { ok: false };
    const id = boundedString(item, ['slug', 'id'], MAX_MODEL_ID_LENGTH);
    const label = boundedString(
      item,
      ['display_name', 'name'],
      MAX_MODEL_LABEL_LENGTH,
    );
    if (id === null || label === null || /\s/u.test(id) || [...id].some(c => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)) return { ok: false };
    if (item.visibility !== undefined && item.visibility !== 'list') continue;
    out.push({ id, label });
  }
  return { ok: true, models: out };
}

/**
 * Strict `unknown` parse of the OpenAI-style xAI `/v1/models` response
 * (`{data:[{id,...}]}`). Each entry only needs a bounded non-empty `id`;
 * extra upstream keys (object/owned_by/created) are ignored. Non-conversation
 * ids (imagine-image/video, embedding, tts) and non-`grok-*` ids are filtered
 * out before the bounded count is applied, so a large account listing that is
 * mostly tool models cannot push the dropdown past its cap. The human label is
 * the static catalog's label when the id matches one of the preset models,
 * otherwise the id itself (still bounded). Non-array/missing/empty payloads,
 * malformed JSON, any entry without a valid id, an empty filter result, or an
 * over-long filtered list fail closed as a whole.
 */
export function parseXaiModelsResponse(
  bodyText: string,
  catalogLabels: ReadonlyMap<string, string>,
): CodexModelsParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    return { ok: false };
  }
  if (!isPlainDataRecord(parsed)) return { ok: false };
  const data = parsed.data;
  if (!Array.isArray(data) || data.length === 0) {
    return { ok: false };
  }
  const out: DiscoveredModel[] = [];
  for (const item of data) {
    if (!isPlainDataRecord(item)) return { ok: false };
    const id = boundedString(item, ['id'], MAX_MODEL_ID_LENGTH);
    if (id === null) return { ok: false };
    if (!isXaiConversationModelId(id)) continue;
    const label = catalogLabels.get(id) ?? id;
    if (label.length > MAX_MODEL_LABEL_LENGTH || /[\r\n]/u.test(label)) {
      return { ok: false };
    }
    out.push({ id, label });
  }
  if (out.length === 0 || out.length > MAX_DISCOVERED_MODELS) {
    return { ok: false };
  }
  return { ok: true, models: out };
}

/**
 * Shared discovery runtime: re-checks the exact origin permission, issues the
 * redirect-locked GET (so a Bearer header can never follow a redirect), maps
 * transport/HTTP/parse failures to bounded error codes, and never persists the
 * raw payload. Credential resolution stays with the caller so Codex can add
 * its account binding.
 */
const discoveryTextEncoder = new TextEncoder();

export async function runModelsDiscovery(input: {
  url: string;
  pagination?: 'google' | 'anthropic' | 'openai';
  headers: Readonly<Record<string, string>>;
  parse(bodyText: string): CodexModelsParseResult;
  hasOriginPermission(url: string): Promise<boolean>;
  isCurrent?(): Promise<boolean>;
  getJson(input: {
    url: string;
    headers: Readonly<Record<string, string>>;
    timeoutMs: number;
  }): Promise<{ status: number; bodyText: string }>;
}): Promise<ModelsDiscoveryOutcome> {
  const deadline = Date.now() + 30_000;
  const models = new Map<string, DiscoveredModel>();
  const seen = new Set<string>();
  let url = input.url, bytes = 0;
  for (let pageCount = 1; pageCount <= 4; pageCount++) {
    if (!(await input.hasOriginPermission(url))) return { ok: false, error: 'origin-permission-missing' };
    if (input.isCurrent && !(await input.isCurrent())) return { ok: false, error: 'credential-changed' };
    let response;
    try {
      if (Date.now() >= deadline) return { ok: false, error: 'transport-failed' };
      response = await input.getJson({ url, headers: input.headers, timeoutMs: Math.max(1, deadline - Date.now()) });
    } catch { return { ok: false, error: 'transport-failed' }; }
    if (input.isCurrent && !(await input.isCurrent())) return { ok: false, error: 'credential-changed' };
    if (response.status !== 200) return { ok: false, error: response.status === 401 ? 'unauthorized'
      : response.status === 403 ? 'forbidden' : [404, 405, 501].includes(response.status) ? 'endpoint-unsupported'
      : response.status === 429 ? 'rate-limited' : response.status >= 500 ? 'service-unavailable' : 'http-error' };
    bytes += discoveryTextEncoder.encode(response.bodyText).byteLength;
    if (bytes > 4_194_304) return { ok: false, error: 'response-invalid' };
    const parsed = input.parse(response.bodyText);
    if (!parsed.ok) return { ok: false, error: 'response-invalid' };
    for (const model of parsed.models) if (!models.has(model.id) && models.size < MAX_DISCOVERED_MODELS) models.set(model.id, model);
    if (!input.pagination) return models.size ? { ok: true, models: [...models.values()] } : { ok: false, error: 'no-models' };
    const cursor = nextModelsCursor(response.bodyText, input.pagination);
    if (cursor === false) return { ok: false, error: 'response-invalid' };
    const truncated = models.size >= MAX_DISCOVERED_MODELS || !!cursor && pageCount === 4;
    if (!cursor || truncated) return models.size ? { ok: true, models: [...models.values()], pageCount, truncated } : { ok: false, error: 'no-models' };
    if (seen.has(cursor)) return { ok: false, error: 'response-invalid' };
    seen.add(cursor);
    // Only a cursor is accepted from upstream. Never follow returned URLs or paths.
    const next = new URL(input.url);
    next.searchParams.set(input.pagination === 'google' ? 'pageToken' : 'after_id', cursor);
    if (input.pagination === 'openai') { next.searchParams.set('after', cursor); next.searchParams.delete('after_id'); }
    url = next.href;
  }
  return { ok: false, error: 'response-invalid' };

}

/** Derive the list route from the configured API route, never from upstream data. */
export function configuredModelsUrl(profile: ProviderProfile): string | null {
  if (profile.api === 'openai-codex-responses') return null;
  try {
    const endpoint = new URL(`${profile.baseUrl}${profile.chatPath}`);
    if (endpoint.origin !== new URL(profile.baseUrl).origin || endpoint.search || endpoint.hash) return null;
    const suffix = profile.api === 'google-generative-ai' ? /\/models\/[^/]+:generateContent$/u
      : profile.api === 'anthropic-messages' ? /\/messages$/u : /\/(?:chat\/completions|responses)$/u;
    if (!suffix.test(endpoint.pathname)) return null;
    endpoint.pathname = endpoint.pathname.replace(suffix, '/models');
    if (profile.api === 'google-generative-ai') endpoint.searchParams.set('pageSize', '1000');
    if (profile.api === 'anthropic-messages') endpoint.searchParams.set('limit', '1000');
    return endpoint.href;
  } catch { return null; }
}

/** Bounded first-page discovery; non-chat capabilities are excluded when known. */
export function parseConfiguredModelsResponse(bodyText: string, profile: ProviderProfile): CodexModelsParseResult {
  let parsed: unknown;
  try { parsed = JSON.parse(bodyText); } catch { return { ok: false }; }
  if (!isPlainDataRecord(parsed)) return { ok: false };
  const data = profile.api === 'google-generative-ai' ? parsed.models : parsed.data;
  if (!Array.isArray(data) || data.length > 10000) return { ok: false };
  const unique = new Map<string, DiscoveredModel>();
  for (const row of data) {
    if (!isPlainDataRecord(row)) return { ok: false };
    const rawId = boundedString(row, profile.api === 'google-generative-ai' ? ['name'] : ['id'], 128);
    if (rawId === null) return { ok: false };
    const id = profile.api === 'google-generative-ai' ? rawId.replace(/^models\//u, '') : rawId;
    if (profile.id === 'preset-claude-local' && !/(?:^|\/)claude-/u.test(id)) continue;
    if (id.length > MAX_MODEL_ID_LENGTH || [...id].some(c => c.charCodeAt(0) <= 32 || c.charCodeAt(0) === 127)) continue;
    if (profile.api === 'google-generative-ai' && (!Array.isArray(row.supportedGenerationMethods)
      || !row.supportedGenerationMethods.includes('generateContent'))) continue;
    if (/^(?:ada|babbage|curie|davinci|text-(?:ada|babbage|curie|davinci))(?:-|$)/u.test(id)) continue;
    if (/^(?:decision-model|(?:wanx?|happyhorse|happywan|paraformer|cosyvoice|sambert|sensevoice)(?:[-.\d]|$))/iu.test(id)) continue;
    if (/(?:embedding|embed-|rerank|whisper|tts|transcri|moderation|dall-e|gpt-image|imagine-(?:image|video)|realtime|(?:^|[-/])(?:image|audio|speech|live|video|asr|ocr|t2i|i2i|t2v|i2v|r2v|v2v)(?:[-/:]|$)|:batch$)/iu.test(id)) continue;
    const architecture = isPlainDataRecord(row.architecture) ? row.architecture : undefined;
    if (Array.isArray(architecture?.output_modalities) && !architecture.output_modalities.includes('text')) continue;
    if (Array.isArray(row.output_modalities) && !row.output_modalities.includes('text')) continue;
    if (row.lifecycle === 'retired' || row.visibility !== undefined && row.visibility !== 'list') continue;
    const label = boundedString(row, ['display_name', 'displayName', 'name'], MAX_MODEL_LABEL_LENGTH) ?? id;
    unique.set(id, { id, label });
  }
  // Preserve the provider's order (Anthropic returns newest first).
  const models = [...unique.values()].slice(0, MAX_DISCOVERED_MODELS);
  const selected = unique.get(profile.model);
  if (selected && !models.some(m => m.id === selected.id)) models[models.length - 1] = selected;
  return { ok: true, models };
}

export function nextModelsCursor(body: string, kind: 'google' | 'anthropic' | 'openai'): string | null | false {
  let r: unknown; try { r = JSON.parse(body); } catch { return false; }
  if (!isPlainDataRecord(r)) return false;
  const value = kind === 'google' ? r.nextPageToken : r.has_more === true ? r.last_id : undefined;
  if (kind !== 'google' && r.has_more !== undefined && r.has_more !== null && typeof r.has_more !== 'boolean') return false;
  if (value === undefined || value === null || value === '') return kind !== 'google' && r.has_more === true ? false : null;
  return typeof value === 'string' && value.length <= 1024 && ![...value].some(c => c.charCodeAt(0) <= 32 || c.charCodeAt(0) === 127) ? value : false;
}
