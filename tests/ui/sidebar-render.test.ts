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
    expect(html).not.toContain('已读取公文');
    expect(html).not.toContain('docreview-collapse');
  });
});

describe('Sidebar (static render, expanded)', () => {
  it.each([
    ['read-limit-exceeded', '已达到读取上限', '编辑器过多'],
    ['capacity-exhausted', '编辑器过多', '读取上限'],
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
    expect(html).toContain('已读取公文，共 5 字');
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
    expect(html).toContain('查看读取的正文');
    expect(html).not.toContain('以上为开头部分');
    expect(html).toContain('与 AI 讨论');
    expect(html).toContain('aria-label="格式检查"');
  });

  it('says the read-text preview shows only the opening part of a longer document', () => {
    const html = renderToStaticMarkup(createElement(Sidebar, {
      snapshot: { ...READY_SNAPSHOT, charCount: 2528, preview: '开头'.repeat(100) },
      onRetry: noop, initialPaneState: 'expanded', initialTab: 'review',
    }));
    expect(html).toContain('以上为开头部分，核稿使用全文（共 2528 字）。');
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
    expect(html).toContain('正在读取公文…');
    expect(html).not.toContain('已读取公文');
  });

  it('renders a human-readable failure reason', () => {
    const html = renderToStaticMarkup(
      createElement(Sidebar, {
        snapshot: FAILED_SNAPSHOT,
        onRetry: noop,
        initialPaneState: 'expanded',
      }),
    );
    expect(html).toContain('没有找到公文编辑器');
  });

  // 2026-11-11 用户同意的提示优化（S8a 空公文、S4 预览不带编号、S7 软回车）。
  it('says an empty document has no body and offers neither review nor apply', () => {
    const empty = { ...READY_SNAPSHOT, rawText: '\r', normalizedText: '\n', charCount: 1, preview: '\n' };
    const review = renderToStaticMarkup(createElement(Sidebar, {
      snapshot: empty, onRetry: noop, initialPaneState: 'expanded', initialTab: 'review', keyPresent: true }));
    expect(review).toContain('已读取公文，公文没有正文');
    expect(review).not.toContain('共 1 字');
    expect(review).toContain('公文没有正文，无法核稿。');
    expect(review).not.toContain('开始核稿');
    expect(review).not.toContain('查看读取的正文');
    const layout = renderToStaticMarkup(createElement(Sidebar, {
      snapshot: empty, onRetry: noop, initialPaneState: 'expanded', initialTab: 'layout' }));
    expect(layout).toContain('公文没有正文，暂无可检查或套用的格式。');
    expect(layout.match(/<button[^>]*disabled=""[^>]*>(?:开始检查|套用标准格式)</gu)).toHaveLength(2);
  });

  it.each(['\u0001', '\ufffc'])('keeps the layout check for pictures without offering text review (%j)', mark => {
    const snapshot = { ...READY_SNAPSHOT, rawText: mark + '\r\r', normalizedText: mark + '\n\n', charCount: 3, preview: mark + '\n\n' };
    const render = (initialTab: 'review' | 'layout') => renderToStaticMarkup(createElement(Sidebar, {
      snapshot, onRetry: noop, initialPaneState: 'expanded', initialTab, keyPresent: true }));
    const review = render('review');
    expect(review).toContain('没有可核稿的文字');
    expect(review).not.toContain('共 3 字');
    expect(review).not.toContain('开始核稿');
    expect(review).not.toContain('查看读取的正文');
    expect(render('layout')).toMatch(/<button[^>]*class="docreview-layout-start"[^>]*>开始检查/u);
  });

  it('keeps both layout buttons available while a document with body text is shown', () => {
    const html = renderToStaticMarkup(createElement(Sidebar, {
      snapshot: READY_SNAPSHOT, onRetry: noop, initialPaneState: 'expanded', initialTab: 'layout' }));
    expect(html).not.toContain('公文没有正文');
    expect(html.match(/<button[^>]*disabled=""[^>]*>(?:开始检查|套用标准格式)</gu)).toBeNull();
  });

  it('shows the preview with automatic numbers once they are known, and soft line breaks as a visible mark', () => {
    const snapshot = { ...READY_SNAPSHOT, normalizedText: '总体要求\n甲\u000b乙\n', charCount: 9, preview: '总体要求\n甲\u000b乙\n' };
    const plain = renderToStaticMarkup(createElement(Sidebar, {
      snapshot, onRetry: noop, initialPaneState: 'expanded', initialTab: 'review' }));
    expect(plain).toContain('<p class="docreview-preview-text">总体要求\n甲<span>');
    expect(plain).toContain('aria-label="软回车"');
    expect(plain).not.toContain('\u000b');
    const numbered = renderToStaticMarkup(createElement(Sidebar, {
      snapshot, onRetry: noop, initialPaneState: 'expanded', initialTab: 'review', numberedPreview: '一、总体要求\n甲乙\n' }));
    expect(numbered).toContain('<p class="docreview-preview-text">一、总体要求');
  });

  it('W10/W08/W09: keeps chat editable but disables Send while reading/failed, discloses >20,000 truncation, and marks failed turns', () => {
    for (const [snapshot, expectedReason] of [
      [READING_SNAPSHOT, '正在读取公文，请稍候再发送'],
      [FAILED_SNAPSHOT, '公文尚未读取成功，请先重新读取后再发送'],
    ] as const) {
      const html = renderToStaticMarkup(createElement(Sidebar, {
        snapshot, onRetry: noop, initialPaneState: 'expanded', initialTab: 'review', keyPresent: true,
      }));
      const textarea = html.match(/<textarea[^>]*class="docreview-chat-input"[^>]*>/u)?.[0] ?? '';
      expect(textarea).not.toBe('');
      expect(textarea).not.toContain('disabled');
      expect(html).toContain(expectedReason);
      expect(html).toMatch(/<button[^>]*disabled=""[^>]*>发送<\/button>/u);
    }

    const longText = '文'.repeat(20_005);
    const longHtml = renderToStaticMarkup(createElement(Sidebar, {
      snapshot: { ...READY_SNAPSHOT, rawText: longText, normalizedText: longText, charCount: longText.length, preview: longText.slice(0, 100) },
      onRetry: noop,
      initialPaneState: 'expanded',
      initialTab: 'review',
      keyPresent: true,
      chat: [{ role: 'user', text: '之前发送失败的问题', failed: true }],
    }));
    expect(longHtml).toContain('当前公文共 20005 字，受传输上限限制，对话仅发送前 20000 字');
    const pair = '文'.repeat(19_999) + '𠀀末';
    const pairHtml = renderToStaticMarkup(createElement(Sidebar, {
      snapshot: { ...READY_SNAPSHOT, rawText: pair, normalizedText: pair },
      onRetry: noop, initialPaneState: 'expanded', initialTab: 'review', keyPresent: true,
    }));
    expect(pairHtml).toContain('对话仅发送前 19999 字');
    expect(longHtml).toContain('data-failed="true"');
    expect(longHtml).toContain('之前发送失败的问题（发送失败）');
  });
});
