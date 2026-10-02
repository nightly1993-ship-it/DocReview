import { getProviderPreset, PROVIDER_PRESETS, profileForModelId, type ProviderPreset } from './model-catalog';
import { authBindingOf, type ProviderProfile } from './provider-profile';

export const CATALOG_CHECKED_AT = '2026-09-30';
export interface VendorGroup { id: string; name: string; iconPath: string; presets: readonly ProviderPreset[] }
const names: Record<string, string> = { openai: 'OpenAI', anthropic: 'Anthropic · Claude', google: 'Google · Gemini', deepseek: 'DeepSeek', xai: 'xAI · Grok', volcengine: '字节跳动 · 火山方舟', moonshot: '月之暗面 · Kimi', zhipu: '智谱 · GLM', minimax: 'MiniMax', openrouter: 'OpenRouter', custom: '自定义与本地服务' };
const sources: Record<string, string> = {
  openai: 'https://developers.openai.com/api/docs/models/all',
  anthropic: 'https://platform.claude.com/docs/en/models/overview',
  google: 'https://ai.google.dev/gemini-api/docs/models',
  deepseek: 'https://api-docs.deepseek.com/zh-cn/quick_start/pricing/',
  xai: 'https://docs.x.ai/developers/models',
  volcengine: 'https://docs.volcengine.com/docs/ark/base-url-and-authentication?lang=en',
  moonshot: 'https://platform.kimi.com/docs/models',
  zhipu: 'https://docs.bigmodel.cn/cn/guide/start/model-overview',
  minimax: 'https://platform.minimax.io/docs/guides/models-intro',
  openrouter: 'https://openrouter.ai/models',
};
export const VENDOR_GROUPS: readonly VendorGroup[] = Object.entries(names).map(([id, name]) => {
  const presets = PROVIDER_PRESETS.filter(p => id === 'custom' ? ['custom-openai', 'custom-anthropic', 'local-compatible'].includes(p.providerId) : p.providerId === id);
  return { id, name, presets, iconPath: presets[0]!.iconPath };
});
export function catalogSource(preset: ProviderPreset): { label: string; url?: string } {
  if (preset.id === 'preset-chatgpt-codex') return { label: '历史账号参考 · 以刷新结果为准', url: 'https://developers.openai.com/codex/models' };
  if (preset.id === 'preset-ark-agent-plan') return { label: `官方套餐目录 · ${CATALOG_CHECKED_AT}`, url: 'https://docs.volcengine.com/docs/ark/agent-plan-personal-zcode?lang=zh' };
  return sources[preset.providerId] ? { label: `官方参考 · ${CATALOG_CHECKED_AT}`, url: sources[preset.providerId] } : { label: '示例型号 · 请按服务填写' };
}
export function accessLabel(p: ProviderPreset): string {
  if (p.category === 'official-api') return 'API Key';
  if (p.category === 'subscription') return p.id === 'preset-chatgpt-codex' ? 'ChatGPT 订阅' : p.id === 'preset-supergrok' ? 'Grok 订阅' : p.id === 'preset-glm-coding-plan' ? 'Coding Plan' : 'Agent Plan';
  return p.id === 'preset-local-openai' ? '本地服务' : p.id === 'preset-custom-anthropic' ? 'Anthropic 兼容' : p.id === 'preset-custom-openai' ? 'OpenAI 兼容' : '聚合 API';
}
/** UI browsing is independent from the active request profile. */
export function displayedPreset(group: VendorGroup, selected: string | undefined, activeId: string, connected: ReadonlySet<string>): ProviderPreset {
  return group.presets.find(p => p.id === selected) ?? group.presets.find(p => p.id === activeId)
    ?? group.presets.find(p => connected.has(p.id)) ?? group.presets[0]!;
}
export function matchesVendor(group: VendorGroup, query: string, discovered: Readonly<Record<string, readonly { id: string; label: string }[]>> = {}): boolean {
  const q = query.trim().toLocaleLowerCase();
  return !q || [group.name, group.id, ...group.presets.flatMap(p => [p.name, accessLabel(p), ...[...p.models, ...(discovered[p.id] ?? [])].flatMap(m => [m.id, m.label])])].some(s => s.toLocaleLowerCase().includes(q));
}
export function modelOutputLimit(profile: ProviderProfile): number | undefined {
  const preset = getProviderPreset(profile.id);
  if (!preset || authBindingOf(preset.profile) !== authBindingOf(profile)) return undefined;
  if (profile.id === 'preset-deepseek' && ['deepseek-v4-flash','deepseek-v4-flash-vision-exp'].includes(profile.model)) return 393216;
  return preset.models.find(m => m.id === profile.model)?.outputLimit;
}
/** Preserve user budgets when selecting a model; clamp only to a known target limit. */
export function profileForSelection(preset: ProviderPreset, model: string, existing?: ProviderProfile): ProviderProfile | null {
  const next = profileForModelId(preset, model);
  if (!next || !existing || authBindingOf(next) !== authBindingOf(existing)) return next;
  return { ...next, name: existing.name, maxTokens: Math.min(existing.maxTokens, modelOutputLimit(next) ?? existing.maxTokens),
    ...(next.api === 'openai-completions' && existing.compat ? { compat: existing.compat } : {}) };
}
export function modelNotice(preset: ProviderPreset, model: string): string | undefined {
  if (preset.id === 'preset-deepseek' && ['deepseek-v4-flash','deepseek-v4-flash-vision-exp'].includes(model)) return '这是官方兼容旧名。请选择 deepseek-flash，点击「使用此模型」更新实际请求 ID。';
  if (preset.id === 'preset-kimi' && (model === 'kimi-k2.5' || model.startsWith('moonshot-v1'))) return '官方已下线此型号，请选择当前型号后点击「使用此模型」。';
  return undefined;
}
