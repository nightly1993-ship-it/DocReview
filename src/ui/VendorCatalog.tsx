import { useState } from 'react';
import type { ProviderProfile } from '../review/provider/provider-profile';
import { modelOptionLabel, type ProviderPreset } from '../review/provider/model-catalog';
import { DISCOVERY_FAILURE_MESSAGES, type DiscoveryFailure, type DiscoveredModel } from '../review/provider/model-discovery';
import { accessLabel, catalogSource, displayedPreset, matchesVendor, modelNotice, VENDOR_GROUPS } from '../review/provider/vendor-catalog';

export type DiscoveryState = 'loading' | 'ready' | 'failed';
export interface VendorCatalogProps {
  profiles: readonly ProviderProfile[];
  activeId: string;
  connectedIds: ReadonlySet<string>;
  /** Connected services whose site access is missing (e.g. lost when the extension was loaded again). */
  accessMissingIds?: ReadonlySet<string>;
  models: Readonly<Record<string, readonly DiscoveredModel[]>>;
  discovery: Readonly<Record<string, DiscoveryState>>;
  /** `saved`: restored from the last manual refresh rather than fetched on this page. */
  refreshed?: Readonly<Record<string, { at: number; truncated: boolean; pages: number; unchanged?: boolean; saved?: boolean }>>;
  failures?: Readonly<Record<string, DiscoveryFailure>>;
  iconUrl(path: string): string;
  onRefresh(id: string): void;
  onChoose(preset: ProviderPreset, modelId: string): void;
  onConfigure(preset: ProviderPreset): void;
  onLogin(preset: ProviderPreset): void;
  /** Must call permissions.request directly from the click. */
  onReauthorize?(preset: ProviderPreset): void;
}

/** One card per vendor; browsing a method or model does not mutate the registry. */
export function VendorCatalog(props: VendorCatalogProps) {
  const [query, setQuery] = useState('');
  const [connectedOnly, setConnectedOnly] = useState(false);
  const [methods, setMethods] = useState<Record<string, string>>({});
  const [pendingModels, setPendingModels] = useState<Record<string, string>>({});
  const groups = VENDOR_GROUPS.filter(g => matchesVendor(g, query, props.models) && (!connectedOnly || g.presets.some(p => props.connectedIds.has(p.id))));
  return <section className="vendor-catalog" aria-label="按厂商选择模型">
    <div className="catalog-tools">
      <label className="field-label" htmlFor="vendor-search">查找厂商或模型</label>
      <input id="vendor-search" className="field-input" type="search" value={query} placeholder="DeepSeek、GLM、GPT…" onChange={e => setQuery(e.target.value)} />
      <label className="connected-filter"><input type="checkbox" checked={connectedOnly} onChange={e => setConnectedOnly(e.target.checked)} />只看已连接厂商</label>
      <span className="catalog-count" aria-live="polite">{groups.length} 家厂商 / 服务</span>
    </div>
    <div className="provider-grid">
      {groups.map(group => {
        const preset = displayedPreset(group, methods[group.id], props.activeId, props.connectedIds);
        const stored = props.profiles.find(p => p.id === preset.id);
        const current = stored?.model ?? preset.profile.model;
        const selected = pendingModels[preset.id] ?? current;
        const connected = props.connectedIds.has(preset.id);
        const needsAccess = connected && props.accessMissingIds?.has(preset.id) === true;
        const active = props.activeId === preset.id;
        const available = props.models[preset.id] ?? preset.models;
        const known = available.some(m => m.id === selected);
        const source = catalogSource(preset);
        const state = props.discovery[preset.id];
        const failure = props.failures?.[preset.id];
        const notice = modelNotice(preset, current);
        const device = preset.profile.authDriver === 'openai-codex-device' || preset.profile.authDriver === 'xai-device';
        return <article className={`provider-card${active ? ' active' : ''}`} key={group.id} data-vendor={group.id} data-provider-id={preset.id}>
          <div className="provider-heading">
            <div className="brand-mark"><img src={props.iconUrl(group.iconPath)} alt="" width="32" height="32" /></div>
            <div><h3>{group.name}</h3><span className={`connection${connected ? ' connected' : ''}`}>{connected ? '已连接' : '未连接'} · {accessLabel(preset)}</span></div>
            {group.presets.some(p => p.id === props.activeId) && <span className="badge current">当前使用</span>}
          </div>
          {group.presets.length > 1 && <fieldset className="access-switch">
            <legend className="visually-hidden">{group.name}接入方式</legend>
            {group.presets.map(p => <label key={p.id} className={p.id === preset.id ? 'selected' : ''}>
              <input type="radio" name={`access-${group.id}`} value={p.id} checked={p.id === preset.id} onChange={() => setMethods(prev => ({ ...prev, [group.id]: p.id }))} />
              {accessLabel(p)}{props.connectedIds.has(p.id) && <span aria-label="已连接"> ✓</span>}
            </label>)}
          </fieldset>}
          <p>{preset.description}</p>
          <label className="model-label" htmlFor={`model-${preset.id}`}>模型</label>
          <select id={`model-${preset.id}`} className="model-select" value={selected} onChange={e => setPendingModels(prev => ({ ...prev, [preset.id]: e.target.value }))}>
            {!known && <option value={selected}>{selected}（已保存 / 手工）</option>}
            {available.map(m => <option key={m.id} value={m.id}>{modelOptionLabel(m)}</option>)}
          </select>
          <p className="request-id">模型 ID：<code>{selected}</code></p>
          <div className="catalog-source" aria-live="polite">
            <span>{state === 'loading' ? '正在获取模型列表…' : state === 'ready' ? `${props.refreshed?.[preset.id]?.saved ? '上次更新的列表' : props.refreshed?.[preset.id]?.unchanged ? '已核对，列表无变化' : '更新成功'} · ${available.length} 个型号` : state === 'failed' ? `更新失败：${failure ? DISCOVERY_FAILURE_MESSAGES[failure] : '暂时无法获取最新列表'}。${props.models[preset.id] ? '保留上次成功列表' : '显示内置参考列表'}` : source.label}</span>
            <button type="button" className="text-button" disabled={!connected || state === 'loading'} onClick={() => props.onRefresh(preset.id)}>{state === 'loading' ? '更新中…' : connected ? '手动更新模型列表' : '连接后可更新列表'}</button>
          </div>
          {props.refreshed?.[preset.id] && <p className="field-note">上次更新：{new Date(props.refreshed[preset.id]!.at).toLocaleString('zh-CN', { hour12: false })}{props.refreshed[preset.id]!.truncated ? ' · 列表较长，未列出的型号可手动填写' : ''}</p>}
          {notice && <p className="notice">{notice}</p>}
          {!known && !notice && <p className="notice">此模型不在当前列表中，已保留原设置。可刷新列表或手动核对。</p>}
          {needsAccess && <p className="notice">插件还没有访问该服务网址的授权，核稿和对话暂时无法使用。请点击「重新授权」，在浏览器提示中点击“允许”。</p>}
          <div className="card-actions">
            {needsAccess ? <button type="button" className="btn primary" onClick={() => props.onReauthorize?.(preset)}>重新授权</button>
              : connected ? <button type="button" className="btn primary" disabled={active && current === selected} onClick={() => props.onChoose(preset, selected)}>{active && current === selected ? '正在使用' : '使用此模型'}</button>
              : device ? <button type="button" className="btn primary" onClick={() => props.onLogin(preset)}>登录订阅</button>
              : <button type="button" className="btn primary" onClick={() => props.onConfigure(preset)}>配置接入</button>}
            {connected && <button type="button" className="btn" onClick={() => props.onConfigure(preset)}>设置</button>}
            {source.url && <a className="btn link-button" href={source.url} target="_blank" rel="noreferrer">官方目录 ↗</a>}
          </div>
          <details className="access-details"><summary>接入说明与手动填写型号</summary>
            <p>{preset.notice ?? '不同接入方式需要分别连接；列表中的型号不一定都对你的账号开放。'}</p>
            <label className="field-label" htmlFor={`manual-${preset.id}`}>手动填写模型 ID</label>
            <input id={`manual-${preset.id}`} className="field-input" maxLength={128} value={selected} onChange={e => setPendingModels(prev => ({ ...prev, [preset.id]: e.target.value }))} />
            <p>填好后点击「使用此模型」。未连接时请先配置接入。</p>
            {preset.managementUrl && <a href={preset.managementUrl} target="_blank" rel="noreferrer">打开厂商管理页 ↗</a>}
          </details>
        </article>;
      })}
    </div>
    {!groups.length && <p className="empty-state">没有匹配的厂商。请换一个关键词，或取消「只看已连接厂商」。</p>}
  </section>;
}
