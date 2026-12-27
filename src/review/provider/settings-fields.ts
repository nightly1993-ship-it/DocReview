/**
 * Pure Popup UI decisions: which of the two Popup tabs is active and which
 * settings fields the currently-selected model profile should render. Kept
 * free of the DOM and storage so they can be unit-tested; App.tsx only draws
 * what these functions declare. Tab switching is pure UI and never changes
 * storage keys or permissions.
 */

import type { ProviderProfile } from './provider-profile';
import { getProviderPreset } from './model-catalog';
import { THINKING_LEVEL_LABELS, type ThinkingLevel } from './thinking';

export function thinkingLevelLabelFor(profile: ProviderProfile, level: ThinkingLevel): string {
  return level === 'none' && !['deepseek', 'anthropic', 'openrouter'].includes(profile.thinkingFormat)
    ? '服务默认' : THINKING_LEVEL_LABELS[level];
}

/** Connection metadata only; never read a saved secret into the settings form. */
export function credentialSetupHint(profile: ProviderProfile, connected: boolean): string {
  if (profile.authDriver === 'openai-codex-device' || profile.authDriver === 'xai-device') {
    return connected ? '订阅已连接，无需重新登录。' : '请在模型选择页点击「登录订阅」。';
  }
  if (connected) return `已保存${apiSecretLabelFor(profile)}，留空即可保留；修改其他设置后请保存。`;
  if (profile.id === 'preset-glm-coding-plan') return '请输入 GLM Coding Plan 套餐专属 Key（智谱开放平台的普通 API Key 不能用于此套餐）。';
  if (profile.id === 'preset-ark-coding-plan') return '请输入方舟 API Key（方舟控制台「API Key 管理」中创建；Agent Plan 专属 Key 不能用于此套餐）。';
  if (profile.id === 'preset-bailian-token-plan') return '请输入阿里云百炼 Token Plan 专属 Key（通常以 sk-sp- 开头，在百炼控制台「我的订阅 → Token Plan」获取；普通按量付费 Key 或 Coding Plan Key 不能用于此套餐）。';
  if (profile.authDriver === 'agent-plan-key') return '请输入 Agent Plan 套餐专属 Key（普通方舟 Key 不能用于此套餐）。';
  return `请输入${apiSecretLabelFor(profile)}并保存。`;
}

/** Popup top-level tabs. */
export type PopupTab = 'select' | 'settings';

export const POPUP_TABS: readonly PopupTab[] = ['select', 'settings'];

export const POPUP_TAB_LABELS: Readonly<Record<PopupTab, string>> = {
  select: '模型选择',
  settings: '模型设置',
};

/**
 * ChatGPT Codex uses the same thinking preference for review and chat.
 * The selected model is reported locally rather than inferred from its answer.
 */
export const CODEX_SETTINGS_NOTE =
  '思考强度选择后自动保存，供后续核稿和对话使用；“服务默认”不代表关闭思考。在对话中询问“你是什么模型”并不可靠，实际使用的模型以这里选择的为准（侧栏显示为“模型：…”）。';

/**
 * Expert endpoint fields (protocol / Base URL / path / model name) are only
 * shown for user-created or aggregate/custom compatible profiles. Built-in
 * subscription and official API presets must never expose them, so their
 * settings stay minimal even though they share the same ProviderProfile shape.
 */
export function isCustomCompatibleProfile(profile: ProviderProfile): boolean {
  const preset = getProviderPreset(profile.id);
  return preset === undefined || preset.category === 'aggregate-custom';
}

/** Credential label for built-in plans that require a dedicated subscription Key. */
export function apiSecretLabelFor(profile: ProviderProfile): string {
  if (profile.id === 'preset-claude-local') return '本地代理访问密钥（非 Claude 密码）';
  if (profile.id === 'preset-glm-coding-plan') {
    return 'GLM Coding Plan 套餐专属 Key';
  }
  if (profile.id === 'preset-ark-coding-plan') return '方舟 API Key（Coding Plan）';
  if (profile.id === 'preset-bailian-token-plan') return '百炼 Token Plan 专属 Key';
  return profile.authDriver === 'agent-plan-key'
    ? 'Agent Plan 专属 Key'
    : 'API Key';
}

/** One setting the model-settings tab may render, in stable order. */
export type SettingsField =
  | 'name'
  | 'protocol'
  | 'auth-driver'
  | 'api-key-style'
  | 'base-url'
  | 'chat-path'
  | 'model'
  | 'protocol-compat'
  | 'max-tokens'
  | 'thinking-format'
  | 'api-secret'
  | 'authorize-url'
  | 'token-url'
  | 'client-id'
  | 'scopes'
  | 'thinking-level';

/**
 * Which settings fields the current profile's panel renders. Thinking level
 * is always present; Key shows for api-key/agent-plan; device drivers show
 * connection actions only (no key or endpoint fields); oauth-pkce shows the
 * authorization fields; expert endpoint fields appear only for custom
 * compatible profiles.
 */
export function settingsFieldsFor(
  profile: ProviderProfile,
): readonly SettingsField[] {
  const fields: SettingsField[] = [];
  if (isCustomCompatibleProfile(profile)) {
    fields.push('name', 'protocol', 'auth-driver');
    if (profile.authDriver === 'api-key' || profile.authDriver === 'agent-plan-key') {
      fields.push('api-key-style');
    }
    fields.push('base-url', 'chat-path', 'model');
    fields.push('thinking-format');
    if (profile.api === 'openai-completions') fields.push('protocol-compat');
  }
  switch (profile.authDriver) {
    case 'api-key':
    case 'agent-plan-key':
      fields.push('api-secret');
      break;
    case 'oauth-pkce':
      fields.push('authorize-url', 'token-url', 'client-id', 'scopes');
      break;
    case 'openai-codex-device':
    case 'xai-device':
      // Connection actions only; no key or endpoint fields.
      break;
  }
  if (profile.api !== 'openai-codex-responses') fields.push('max-tokens');
  fields.push('thinking-level');
  return fields;
}
