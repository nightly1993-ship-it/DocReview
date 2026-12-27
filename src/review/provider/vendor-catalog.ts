import { getProviderPreset, PROVIDER_PRESETS, profileForModelId, type ProviderPreset } from './model-catalog';
import { authBindingOf, type ProviderProfile } from './provider-profile';

export const CATALOG_CHECKED_AT = '2026-09-30';
export interface VendorGroup { id: string; name: string; iconPath: string; presets: readonly ProviderPreset[] }
const names: Record<string, string> = { openai: 'OpenAI', anthropic: 'Anthropic · Claude', google: 'Google · Gemini', deepseek: 'DeepSeek', xai: 'xAI · Grok', bailian: '阿里云 · 百炼', volcengine: '字节跳动 · 火山方舟', moonshot: '月之暗面 · Kimi', zhipu: '智谱 · GLM', minimax: 'MiniMax', openrouter: 'OpenRouter', custom: '自定义与本地服务' };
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
  if (preset.id === 'preset-chatgpt-codex') return { label: '账号参考 · 2026-10-10 · 以刷新结果为准', url: 'https://developers.openai.com/codex/models' };
  if (preset.id === 'preset-claude-local') return { label: '本地代理目录 · 以代理返回结果为准', url: 'https://github.com/router-for-me/CLIProxyAPI' };
  if (preset.id === 'preset-ark-coding-plan') return { label: '官方套餐目录 · 2026-11-05', url: 'https://console.volcengine.com/ark/region:cn-beijing/docs/coding-plan-personal-get-started' };
  if (preset.id === 'preset-ark-agent-plan') return { label: `官方套餐目录 · ${CATALOG_CHECKED_AT}`, url: 'https://docs.volcengine.com/docs/ark/agent-plan-personal-zcode?lang=zh' };
  if (preset.id === 'preset-bailian-token-plan') return { label: '官方套餐目录 · 2026-12-14 · 支持手动刷新同步', url: 'https://help.aliyun.com/zh/model-studio/' };
  return sources[preset.providerId] ? { label: `官方参考 · ${CATALOG_CHECKED_AT}`, url: sources[preset.providerId] } : { label: '示例型号 · 请按服务填写' };
}
export function accessLabel(p: ProviderPreset): string {
  if (p.id === 'preset-claude-local') return 'Pro / Max · 本地代理';
  if (p.category === 'official-api') return 'API Key';
  if (p.category === 'subscription') return p.id === 'preset-chatgpt-codex' ? 'ChatGPT 订阅' : p.id === 'preset-supergrok' ? 'Grok 订阅' : p.id === 'preset-glm-coding-plan' || p.id === 'preset-ark-coding-plan' ? 'Coding Plan' : p.id === 'preset-bailian-token-plan' ? 'Token Plan' : 'Agent Plan';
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
  const exact = preset.models.find(m => m.id === profile.model)?.outputLimit;
  if (exact !== undefined) return exact;
  // Synced GLM-5 point releases or dated snapshots (e.g. glm-5.4, glm-5.4-0915; 2026-12-17 Bailian Token Plan live check).
  if (['preset-bailian-token-plan', 'preset-glm', 'preset-glm-coding-plan', 'preset-ark-coding-plan', 'preset-ark-agent-plan'].includes(profile.id)
    && /^glm-5(?:$|[.-])/iu.test(profile.model)) {
    return 131072;
  }
  return undefined;
}
/** Preserve user budgets when selecting a model; clamp only to a known target limit. */
export function profileForSelection(preset: ProviderPreset, model: string, existing?: ProviderProfile): ProviderProfile | null {
  const next = profileForModelId(preset, model);
  // A local proxy can use another port/path. Selecting a model must never
  // silently restore the default endpoint and discard its credential binding.
  if (next && existing?.id === 'preset-claude-local' && preset.id === existing.id) return { ...existing, model: next.model };
  if (!next || !existing || authBindingOf(next) !== authBindingOf(existing)) return next;
  return { ...next, name: existing.name, maxTokens: Math.min(existing.maxTokens, modelOutputLimit(next) ?? existing.maxTokens),
    ...(next.api === 'openai-completions' && existing.compat ? { compat: existing.compat } : {}) };
}
export function modelNotice(preset: ProviderPreset, model: string): string | undefined {
  if (preset.id === 'preset-deepseek' && ['deepseek-v4-flash','deepseek-v4-flash-vision-exp'].includes(model)) return '这是官方兼容旧名。请选择 deepseek-flash，点击「使用此模型」更新实际请求 ID。';
  if (preset.id === 'preset-kimi' && (model === 'kimi-k2.5' || model.startsWith('moonshot-v1'))) return '官方已下线此型号，请选择当前型号后点击「使用此模型」。';
  return undefined;
}
