import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import type { DocumentSessionId } from '../../src/domain/review';
import type { DocumentSessionSnapshot } from '../../src/document/document-session';
import { Sidebar } from '../../src/ui/Sidebar';

const READY_SNAPSHOT: DocumentSessionSnapshot = {
  id: 'session-1' as DocumentSessionId,
  status: 'ready',
  rawText: 'test\r',
  normalizedText: 'test\n',
  fingerprint: 'sha256:0000',
  charCount: 5,
  preview: 'test\n',
  errorCode: null,
};

const READING_SNAPSHOT: DocumentSessionSnapshot = {
  id: 'session-2' as DocumentSessionId,
  status: 'reading',
  rawText: null,
  normalizedText: null,
  fingerprint: null,
  charCount: null,
  preview: null,
  errorCode: null,
};

const FAILED_SNAPSHOT: DocumentSessionSnapshot = {
  id: 'session-3' as DocumentSessionId,
  status: 'failed',
  rawText: null,
  normalizedText: null,
  fingerprint: null,
  charCount: null,
  preview: null,
  errorCode: 'no-wps-api',
};

const noop = (): void => undefined;

/**
 * Server-rendering (react-dom/server) exercises the component's initial state
 * without any DOM/jsdom. The collapsed/expanded transition is covered by the
 * pure `toggleSidebarPane` seam in sidebar-state.test.ts; snapshot preservation
 * across toggles is architectural (one mounted component, state kept in page
 * memory, snapshot always supplied via props).
 */
describe('Sidebar (static render, default collapsed)', () => {
  it('renders only the collapsed launcher by default, never the panel', () => {
    const html = renderToStaticMarkup(
      createElement(Sidebar, {
        snapshot: READY_SNAPSHOT,
        onRetry: noop,
      }),
    );
    expect(html).toContain('docreview-float-button');
    expect(html).toContain('核稿');
    expect(html).toContain('展开 DocReview 核稿助手');
    // The panel must not be mounted while collapsed.
    expect(html).not.toContain('docreview-sidebar');
    expect(html).not.toContain('已只读读取正文');
    expect(html).not.toContain('docreview-collapse');
  });
});

describe('Sidebar (static render, expanded)', () => {
  it.each([
    ['read-limit-exceeded', '4096 次读取上限', '编辑器登记数量'],
    ['capacity-exhausted', '编辑器登记数量已超限', '读取上限'],
  ] as const)('distinguishes %s in the expanded error panel', (errorCode, expected, absent) => {
    const html = renderToStaticMarkup(createElement(Sidebar, {
      snapshot: { ...FAILED_SNAPSHOT, errorCode }, onRetry: noop, initialPaneState: 'expanded',
    }));
    expect(html).toContain(expected);
    expect(html).not.toContain(absent);
  });

  it('renders the expanded panel with fullscreen and collapse, never a close button', () => {
    const html = renderToStaticMarkup(
      createElement(Sidebar, {
        snapshot: READY_SNAPSHOT,
        onRetry: noop,
        initialPaneState: 'expanded',
      }),
    );
    expect(html).toContain('docreview-sidebar');
    expect(html).toContain('全屏');
    expect(html).toContain('全屏显示核稿侧栏');
    expect(html).toContain('收起');
    expect(html).toContain('收起 DocReview 核稿助手');
    expect(html).not.toContain('docreview-close');
    expect(html).not.toContain('关闭侧栏');
    expect(html).toContain('已只读读取正文（5 个字符）');
    expect(html).toContain('test');
    expect(html).toContain('重新读取');
    expect(html).toContain('拖动以同时调整核稿侧栏宽度和高度');
    // The launcher is replaced while expanded.
    expect(html).not.toContain('docreview-float-button');
  });

  it('renders accessible tabs with format check selected by default and keeps both panels mounted', () => {
    const html = renderToStaticMarkup(
      createElement(Sidebar, {
        snapshot: READY_SNAPSHOT,
        onRetry: noop,
        initialPaneState: 'expanded',
      }),
    );
    expect(html).toContain('role="tablist"');
    expect(html.indexOf('id="docreview-tab-layout"')).toBeLessThan(
      html.indexOf('id="docreview-tab-review"'),
    );
    expect(html).toMatch(
      /id="docreview-tab-layout"[^>]*role="tab"[^>]*aria-selected="true"[^>]*aria-controls="docreview-panel-layout"/u,
    );
    expect(html).toMatch(
      /id="docreview-tab-review"[^>]*role="tab"[^>]*aria-selected="false"[^>]*aria-controls="docreview-panel-review"/u,
    );
    expect(html).toMatch(
      /id="docreview-panel-layout"[^>]*role="tabpanel"[^>]*aria-labelledby="docreview-tab-layout"(?![^>]*hidden)/u,
    );
    expect(html).toMatch(
      /id="docreview-panel-review"[^>]*role="tabpanel"[^>]*aria-labelledby="docreview-tab-review"[^>]*hidden=""/u,
    );
    expect(html).toContain('AI 核稿');
    expect(html).toContain('格式检查');
  });

  it('supports an SSR review-tab seam while preserving the hidden format panel', () => {
    const html = renderToStaticMarkup(
      createElement(Sidebar, {
        snapshot: READY_SNAPSHOT,
        onRetry: noop,
        initialPaneState: 'expanded',
        initialTab: 'review',
      }),
    );
    expect(html).toMatch(
      /id="docreview-tab-review"[^>]*aria-selected="true"/u,
    );
    expect(html).toMatch(
      /id="docreview-panel-layout"[^>]*role="tabpanel"[^>]*aria-labelledby="docreview-tab-layout"[^>]*hidden=""/u,
    );
    expect(html).toMatch(
      /id="docreview-panel-review"[^>]*role="tabpanel"[^>]*aria-labelledby="docreview-tab-review"(?![^>]*hidden)/u,
    );
    // Inactive content remains mounted so local child state survives tab changes.
    expect(html).toContain('正文预览');
    expect(html).toContain('与 AI 讨论');
    expect(html).toContain('公文版式检查');
  });

  it('renders the expanded panel below the fixed top toolbar with the max z-index and a consistent viewport-adaptive layout', () => {
    const html = renderToStaticMarkup(
      createElement(Sidebar, {
        snapshot: READY_SNAPSHOT,
        onRetry: noop,
        initialPaneState: 'expanded',
      }),
    );
    // Inline style from expandedSidebarStyle(): bottom, top, max-height and
    // min-height all read the same custom-property family, so they can never
    // conflict on any viewport. Normal desktop keeps the 172px safe top and
    // at least 320px usable height; sub-328px viewports degrade to the full
    // remaining height with non-negative values. Page-max z-index keeps the
    // header above the OA fixed top layer.
    expect(html).toContain('--docreview-sidebar-bottom:min(8px, 100vh)');
    expect(html).toContain(
      '--docreview-sidebar-top:max(0px, min(172px, calc(100vh - var(--docreview-sidebar-bottom) - 320px)))',
    );
    expect(html).toContain(
      '--docreview-sidebar-available:max(0px, calc(100vh - var(--docreview-sidebar-top) - var(--docreview-sidebar-bottom)))',
    );
    expect(html).toContain('top:var(--docreview-sidebar-top)');
    expect(html).toContain('bottom:var(--docreview-sidebar-bottom)');
    expect(html).toContain('max-height:var(--docreview-sidebar-available)');
    expect(html).toContain(
      'min-height:min(320px, var(--docreview-sidebar-available))',
    );
    expect(html).toContain('z-index:2147483647');
  });

  it('renders the reading status while a read is in progress', () => {
    const html = renderToStaticMarkup(
      createElement(Sidebar, {
        snapshot: READING_SNAPSHOT,
        onRetry: noop,
        initialPaneState: 'expanded',
      }),
    );
    expect(html).toContain('正在只读读取当前文档正文…');
    expect(html).not.toContain('已只读读取正文');
  });

  it('renders a human-readable failure reason', () => {
    const html = renderToStaticMarkup(
      createElement(Sidebar, {
        snapshot: FAILED_SNAPSHOT,
        onRetry: noop,
        initialPaneState: 'expanded',
      }),
    );
    expect(html).toContain('没有找到可读取的文档编辑器');
  });
});
