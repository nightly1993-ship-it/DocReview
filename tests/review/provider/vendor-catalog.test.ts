import { describe, expect, it } from 'vitest';
import { getProviderPreset } from '../../../src/review/provider/model-catalog';
import { authBindingOf, createDeepSeekPreset } from '../../../src/review/provider/provider-profile';
import { accessLabel, catalogSource, displayedPreset, matchesVendor, modelNotice, modelOutputLimit, profileForSelection, VENDOR_GROUPS } from '../../../src/review/provider/vendor-catalog';
import { parseConfiguredModelsResponse } from '../../../src/review/provider/model-discovery';

describe('vendor grouping and current identifiers', () => {
  it('groups all existing methods once by vendor', () => {
    const ids = VENDOR_GROUPS.flatMap(g => g.presets.map(p => p.id));
    expect(ids).toHaveLength(20);
    expect(new Set(ids).size).toBe(ids.length);
    expect(VENDOR_GROUPS.find(g => g.id === 'openai')?.presets.map(p => p.id)).toEqual(['preset-chatgpt-codex', 'preset-openai']);
    expect(VENDOR_GROUPS.find(g => g.id === 'bailian')?.presets.map(p => p.id)).toEqual(['preset-bailian-token-plan']);
    expect(VENDOR_GROUPS.find(g => g.id === 'custom')?.presets).toHaveLength(3);
  });
  it('browses methods without changing active ID or profiles', () => {
    const group = VENDOR_GROUPS.find(g => g.id === 'openai')!;
    const active = 'preset-chatgpt-codex';
    expect(displayedPreset(group, 'preset-openai', active, new Set()).id).toBe('preset-openai');
    expect(displayedPreset(group, undefined, active, new Set()).id).toBe(active);
    expect(displayedPreset(group, 'wrong', '', new Set(['preset-openai'])).id).toBe('preset-openai');
  });
  it('searches vendor, model and method names', () => {
    const group = VENDOR_GROUPS.find(g => g.id === 'zhipu')!;
    for (const term of ['智谱','glm-5.3','coding plan']) expect(matchesVendor(group,term)).toBe(true);
    expect(matchesVendor(group,'deepseek')).toBe(false);
    expect(accessLabel(group.presets[0]!)).toBe('Coding Plan');
  });
  it('keeps DeepSeek direct and Ark routed model IDs distinct', () => {
    expect(createDeepSeekPreset().model).toBe('deepseek-flash');
    expect(getProviderPreset('preset-deepseek')!.models.map(m => m.id)).toEqual(['deepseek-flash','deepseek-v4-pro']);
    expect(getProviderPreset('preset-ark-agent-plan')!.models.map(m => m.id)).toContain('deepseek-v4.1-flash');
    expect(modelNotice(getProviderPreset('preset-deepseek')!,'deepseek-v4-flash')).toContain('兼容旧名');
    expect(modelNotice(getProviderPreset('preset-ark-agent-plan')!,'deepseek-v4-flash')).toBeUndefined();
  });
  it('labels the three Ark entries apart inside one vendor card', () => {
    const ark = VENDOR_GROUPS.find(g => g.id === 'volcengine')!;
    expect(ark.presets.map(p => [p.id, accessLabel(p)])).toEqual([
      ['preset-ark-coding-plan', 'Coding Plan'],
      ['preset-ark-agent-plan', 'Agent Plan'],
      ['preset-ark-api', 'API Key'],
    ]);
    expect(catalogSource(getProviderPreset('preset-ark-coding-plan')!).url).toContain('coding-plan-personal-get-started');
    expect(matchesVendor(ark, 'coding plan')).toBe(true);
  });
  it('groups Bailian Token Plan with search, source metadata, and compat preservation across synced models', () => {
    const bailian = VENDOR_GROUPS.find(g => g.id === 'bailian')!;
    expect(bailian.name).toBe('阿里云 · 百炼');
    expect(bailian.iconPath).toBe('provider-icons/bailian.svg');
    expect(accessLabel(bailian.presets[0]!)).toBe('Token Plan');
    expect(catalogSource(bailian.presets[0]!).label).toContain('手动刷新同步');
    for (const term of ['阿里云', '百炼', 'bailian', 'token plan', 'qwen4-max']) {
      expect(matchesVendor(bailian, term), term).toBe(true);
    }
    expect(matchesVendor(bailian, 'qwen4.5-synced', {
      'preset-bailian-token-plan': [{ id: 'qwen4.5-synced', label: 'qwen4.5-synced' }],
    })).toBe(true);
    const preset = getProviderPreset('preset-bailian-token-plan')!;
    const current = { ...preset.profile, maxTokens: 65536 };
    const next = profileForSelection(preset, 'qwen4.5-synced', current)!;
    expect(next.model).toBe('qwen4.5-synced');
    expect(next.maxTokens).toBe(65536);
    expect(next.compat).toEqual({ jsonMode: false, temperature: false, stream: true });
    expect(authBindingOf(next)).toBe(authBindingOf(current));
  });

  it('distinguishes historical account reference from current official reference', () => {
    expect(catalogSource(getProviderPreset('preset-chatgpt-codex')!).label).toContain('2026-10-10');
    expect(catalogSource(getProviderPreset('preset-deepseek')!).label).toContain('2026-09-30');
  });
  it('preserves custom budget and Key binding on same-endpoint model selection', () => {
    const p = getProviderPreset('preset-deepseek')!;
    const current = { ...p.profile, maxTokens: 200000 };
    const next = profileForSelection(p,'deepseek-v4-pro',current)!;
    expect(next.maxTokens).toBe(200000);
    expect(authBindingOf(next)).toBe(authBindingOf(current));
    expect(profileForSelection(p,'deepseek-flash')!.maxTokens).toBe(131072);
  });
  it('clamps a preserved budget to the known target model cap, including Bailian GLM-5 synced releases', () => {
    const p = getProviderPreset('preset-ark-agent-plan')!;
    expect(profileForSelection(p,'kimi-k2.7-code',{ ...p.profile, maxTokens: 131072 })?.maxTokens).toBe(32768);
    expect(modelOutputLimit({ ...createDeepSeekPreset(), baseUrl: 'https://other.example' })).toBeUndefined();
    const bailian = getProviderPreset('preset-bailian-token-plan')!;
    const qwen256k = { ...bailian.profile, model: 'qwen4-max', maxTokens: 262144 };
    expect(profileForSelection(bailian, 'glm-5.4', qwen256k)?.maxTokens).toBe(131072);
    expect(profileForSelection(bailian, 'glm-5.5-0915', qwen256k)?.maxTokens).toBe(131072);
  });
  it('keeps more than 32 discovered models and excludes non-conversation endpoints', () => {
    const p = getProviderPreset('preset-gemini')!.profile;
    const response = parseConfiguredModelsResponse(JSON.stringify({ models: [
      ...Array.from({ length: 80 }, (_,i) => ({ name: `models/gemini-chat-${i}`, supportedGenerationMethods: ['generateContent'] })),
      ...['gemini-live','gemini-flash-image','gemini-tts','gemini-transcribe'].map(id => ({ name:`models/${id}`, supportedGenerationMethods:['generateContent'] })),
    ]}),p);
    expect(response.ok).toBe(true);
    if(response.ok) expect(response.models).toHaveLength(80);
  });
});
