import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { VendorCatalog, type VendorCatalogProps } from '../../src/ui/VendorCatalog';
import { createDeepSeekPreset } from '../../src/review/provider/provider-profile';

it('renders one card per vendor, clear IDs/sources and native method controls', () => {
  const choose = vi.fn();
  const props: VendorCatalogProps = { profiles: [{ ...createDeepSeekPreset(), model:'deepseek-v4-flash' }], activeId:'preset-deepseek',
    connectedIds:new Set(['preset-deepseek']), models:{}, discovery:{'preset-deepseek':'failed'}, iconUrl:p=>'/'+p,
    onChoose:choose, onRefresh:vi.fn(), onConfigure:vi.fn(), onLogin:vi.fn() };
  const html = renderToStaticMarkup(createElement(VendorCatalog,props));
  expect(html.match(/data-vendor=/g)).toHaveLength(12);
  expect(html).toContain('data-vendor="bailian"');
  expect(html).toContain('阿里云 · 百炼');
  expect(html).toContain('Token Plan');
  expect(html).toContain('type="radio"');
  expect(html).toContain('name="access-openai"');
  expect(html).toContain('暂时无法获取最新列表');
  expect(html).toContain('deepseek-flash');
  expect(html).toContain('兼容旧名');
  expect(html).toContain('当前使用');
  expect(html).toContain('模型 ID');
  expect(choose).not.toHaveBeenCalled();
});

it('reports unchanged and failed refreshes accurately while keeping the last good list', () => {
  const id = 'preset-deepseek';
  const props: VendorCatalogProps = { profiles: [createDeepSeekPreset()], activeId: id,
    connectedIds: new Set([id]), models: { [id]: [{ id: 'future-model', label: 'Future' }] },
    discovery: { [id]: 'ready' }, refreshed: { [id]: { at: 1000, truncated: false, pages: 1, unchanged: true } },
    iconUrl: p => p, onChoose: vi.fn(), onRefresh: vi.fn(), onConfigure: vi.fn(), onLogin: vi.fn() };
  const html = renderToStaticMarkup(createElement(VendorCatalog, props));
  expect(html).toContain('已核对，列表无变化');
  expect(html).toContain('手动更新模型列表');
  expect(html).toContain('上次更新：');
  expect(html).toContain('Pro / Max · 本地代理');
  const failed = renderToStaticMarkup(createElement(VendorCatalog, { ...props,
    discovery: { [id]: 'failed' }, failures: { [id]: 'rate-limited' } }));
  expect(failed).toContain('请求过于频繁');
  expect(failed).toContain('保留上次成功列表');
  expect(failed).toContain('future-model');
  expect(failed).not.toContain('更新成功');
});

// 2026-11-04 实测：扩展重新加载后火山方舟的网址授权丢失，卡片仍显示“已连接 · 正在使用”，没有恢复入口。
it('offers 重新授权 instead of 正在使用 when a connected service lost its site access', () => {
  const id = 'preset-deepseek';
  const props: VendorCatalogProps = { profiles: [createDeepSeekPreset()], activeId: id, connectedIds: new Set([id]),
    accessMissingIds: new Set([id]), models: {}, discovery: {}, iconUrl: p => p,
    onChoose: vi.fn(), onRefresh: vi.fn(), onConfigure: vi.fn(), onLogin: vi.fn(), onReauthorize: vi.fn() };
  const html = renderToStaticMarkup(createElement(VendorCatalog, props));
  expect(html).toContain('重新授权');
  expect(html).toContain('插件还没有访问该服务网址的授权');
  const card = html.slice(html.indexOf(`data-provider-id="${id}"`));
  expect(card.slice(0, card.indexOf('</article>'))).not.toContain('正在使用');
  const granted = renderToStaticMarkup(createElement(VendorCatalog, { ...props, accessMissingIds: new Set<string>() }));
  expect(granted).toContain('正在使用');
  expect(granted).not.toContain('重新授权');
});

it('labels a list restored from the last manual refresh and keeps the refresh button', () => {
  const id = 'preset-deepseek';
  const props: VendorCatalogProps = { profiles: [createDeepSeekPreset()], activeId: id,
    connectedIds: new Set([id]), models: { [id]: [{ id: 'saved-model', label: 'Saved' }] },
    discovery: { [id]: 'ready' }, refreshed: { [id]: { at: Date.UTC(2026, 10, 5, 2, 30), truncated: false, pages: 1, saved: true } },
    iconUrl: p => p, onChoose: vi.fn(), onRefresh: vi.fn(), onConfigure: vi.fn(), onLogin: vi.fn() };
  const html = renderToStaticMarkup(createElement(VendorCatalog, props));
  expect(html).toContain('上次更新的列表 · 1 个型号');
  expect(html).toContain('上次更新：2026');
  expect(html).toContain('saved-model');
  expect(html).toContain('手动更新模型列表');
  expect(html).not.toContain('更新成功');
});
