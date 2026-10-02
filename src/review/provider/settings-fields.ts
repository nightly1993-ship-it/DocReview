/**
 * Pure Popup UI decisions: which of the two Popup tabs is active and which
 * settings fields the currently-selected model profile should render. Kept
 * free of the DOM and storage so they can be unit-tested; App.tsx only draws
 * what these functions declare. Tab switching is pure UI and never changes
 * storage keys or permissions.
 */

import type { ProviderProfile } from './provider-profile';
import { getProviderPreset } from './model-catalog';

/** Popup top-level tabs. */
export type PopupTab = 'select' | 'settings';

export const POPUP_TABS: readonly PopupTab[] = ['select', 'settings'];

export const POPUP_TAB_LABELS: Readonly<Record<PopupTab, string>> = {
  select: '模型选择',
  settings: '模型设置',
};

/**
 * ChatGPT Codex settings hint: the thinking level is not sent to the Codex
 * backend (unsupported extras return HTTP 400), and asking the model “你是什么
 * 模型” in conversation is unreliable — the actually-requested model id is
 * shown locally on the card and in the sidebar instead.
 */
export const CODEX_SETTINGS_NOTE =
  '思考档位目前不发给 Codex（避免 HTTP 400）；对话中询问“你是什么模型”不可靠，实际请求的模型以侧栏「当前请求」显示为准。';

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
  if (profile.id === 'preset-glm-coding-plan') {
    return 'GLM Coding Plan 套餐专属 Key';
  }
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
