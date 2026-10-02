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
  expect(html.match(/data-vendor=/g)).toHaveLength(11);
  expect(html).toContain('type="radio"');
  expect(html).toContain('name="access-openai"');
  expect(html).toContain('暂时无法获取最新列表');
  expect(html).toContain('deepseek-flash');
  expect(html).toContain('兼容旧名');
  expect(html).toContain('当前使用');
  expect(html).toContain('模型 ID');
  expect(choose).not.toHaveBeenCalled();
});
