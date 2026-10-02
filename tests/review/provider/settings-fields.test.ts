import { describe, expect, it } from 'vitest';

import { getProviderPreset } from '../../../src/review/provider/model-catalog';
import { createDeepSeekPreset } from '../../../src/review/provider/provider-profile';
import {
  CODEX_SETTINGS_NOTE,
  POPUP_TABS,
  POPUP_TAB_LABELS,
  apiSecretLabelFor,
  isCustomCompatibleProfile,
  settingsFieldsFor,
} from '../../../src/review/provider/settings-fields';

function presetProfile(id: string) {
  const preset = getProviderPreset(id);
  if (preset === undefined) throw new Error(`missing preset ${id}`);
  return preset.profile;
}

describe('Popup tab seam', () => {
  it('ships exactly the two model tabs with stable labels', () => {
    expect(POPUP_TABS).toEqual(['select', 'settings']);
    expect(POPUP_TAB_LABELS).toEqual({
      select: '模型选择',
      settings: '模型设置',
    });
  });
});

describe('isCustomCompatibleProfile', () => {
  it('treats user-created and aggregate/custom profiles as custom-compatible', () => {
    expect(isCustomCompatibleProfile({ ...createDeepSeekPreset(), id: 'custom-x' })).toBe(true);
    expect(isCustomCompatibleProfile(presetProfile('preset-openrouter'))).toBe(true);
    expect(isCustomCompatibleProfile(presetProfile('preset-custom-openai'))).toBe(true);
  });

  it('keeps built-in subscription and official API presets non-editable', () => {
    for (const id of [
      'preset-chatgpt-codex',
      'preset-supergrok',
      'preset-glm-coding-plan',
      'preset-ark-agent-plan',
      'preset-openai',
      'preset-deepseek',
    ]) {
      expect(isCustomCompatibleProfile(presetProfile(id)), id).toBe(false);
    }
  });
});

describe('settingsFieldsFor', () => {
  it('always includes the thinking level', () => {
    for (const id of [
      'preset-chatgpt-codex',
      'preset-supergrok',
      'preset-glm-coding-plan',
      'preset-ark-agent-plan',
      'preset-openai',
      'preset-deepseek',
      'preset-custom-openai',
    ]) {
      expect(settingsFieldsFor(presetProfile(id))).toContain('thinking-level');
    }
  });

  it('hides expert endpoint fields for built-in subscriptions and official API', () => {
    for (const id of [
      'preset-chatgpt-codex',
      'preset-supergrok',
      'preset-glm-coding-plan',
      'preset-ark-agent-plan',
      'preset-openai',
      'preset-deepseek',
    ]) {
      const fields = settingsFieldsFor(presetProfile(id));
      expect(fields, id).not.toContain('base-url');
      expect(fields, id).not.toContain('protocol');
      expect(fields, id).not.toContain('auth-driver');
      expect(fields, id).not.toContain('model');
    }
  });

  it('shows only connection actions for device drivers (no key, no endpoints)', () => {
    for (const id of ['preset-chatgpt-codex', 'preset-supergrok']) {
      expect(settingsFieldsFor(presetProfile(id))).toEqual(id === 'preset-chatgpt-codex' ? ['thinking-level'] : ['max-tokens', 'thinking-level']);
    }
  });

  it('shows the Key for api-key and agent-plan drivers', () => {
    expect(settingsFieldsFor(presetProfile('preset-glm-coding-plan'))).toContain('api-secret');
    expect(settingsFieldsFor(presetProfile('preset-ark-agent-plan'))).toContain('api-secret');
    expect(settingsFieldsFor(presetProfile('preset-openai'))).toContain('api-secret');
  });

  it('labels GLM Coding Plan with its subscription-only Key wording', () => {
    expect(apiSecretLabelFor(presetProfile('preset-glm-coding-plan'))).toBe(
      'GLM Coding Plan 套餐专属 Key',
    );
    expect(apiSecretLabelFor(presetProfile('preset-openai'))).toBe('API Key');
    expect(apiSecretLabelFor(presetProfile('preset-ark-agent-plan'))).toBe(
      'Agent Plan 专属 Key',
    );
  });

  it('shows authorization fields for oauth-pkce and never a Key', () => {
    const custom = {
      ...createDeepSeekPreset(),
      id: 'custom-oauth',
      authDriver: 'oauth-pkce' as const,
    };
    const fields = settingsFieldsFor(custom);
    expect(fields).toEqual(
      expect.arrayContaining(['authorize-url', 'token-url', 'client-id', 'scopes']),
    );
    expect(fields).not.toContain('api-secret');
  });

  it('shows expert endpoint fields only for custom compatible profiles', () => {
    const custom = { ...createDeepSeekPreset(), id: 'custom-openai-2' };
    expect(settingsFieldsFor(custom)).toEqual(
      expect.arrayContaining([
        'name',
        'protocol',
        'auth-driver',
        'base-url',
        'chat-path',
        'model',
        'api-secret',
        'thinking-level',
      ]),
    );
  });
});

describe('CODEX_SETTINGS_NOTE', () => {
  it('explains that thinking is not sent to Codex and model self-reports are unreliable', () => {
    expect(CODEX_SETTINGS_NOTE).toContain('思考档位目前不发给 Codex');
    expect(CODEX_SETTINGS_NOTE).toContain('HTTP 400');
    expect(CODEX_SETTINGS_NOTE).toContain('不可靠');
    expect(CODEX_SETTINGS_NOTE).toContain('当前请求');
  });
});
