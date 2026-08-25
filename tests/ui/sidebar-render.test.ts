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
        onClose: noop,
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
  it('renders the expanded panel with the current ready snapshot and a collapse button', () => {
    const html = renderToStaticMarkup(
      createElement(Sidebar, {
        snapshot: READY_SNAPSHOT,
        onRetry: noop,
        onClose: noop,
        initialPaneState: 'expanded',
      }),
    );
    expect(html).toContain('docreview-sidebar');
    expect(html).toContain('收起');
    expect(html).toContain('收起 DocReview 核稿助手');
    expect(html).toContain('已只读读取正文（5 个字符）');
    expect(html).toContain('test');
    expect(html).toContain('重新读取');
    // The launcher is replaced while expanded.
    expect(html).not.toContain('docreview-float-button');
  });

  it('renders the expanded panel below the fixed top toolbar with the max z-index and a consistent viewport-adaptive layout', () => {
    const html = renderToStaticMarkup(
      createElement(Sidebar, {
        snapshot: READY_SNAPSHOT,
        onRetry: noop,
        onClose: noop,
        initialPaneState: 'expanded',
      }),
    );
    // Inline style from expandedSidebarStyle(): bottom, top, max-height and
    // min-height all read the same custom-property family, so they can never
    // conflict on any viewport. Normal desktop keeps the 172px safe top and
    // at least 40px usable height; sub-48px viewports degrade to the full
    // remaining height with non-negative values. Page-max z-index keeps the
    // header above the OA fixed top layer.
    expect(html).toContain('--docreview-sidebar-bottom:min(8px, 100vh)');
    expect(html).toContain(
      '--docreview-sidebar-top:max(0px, min(172px, calc(100vh - var(--docreview-sidebar-bottom) - 40px)))',
    );
    expect(html).toContain(
      '--docreview-sidebar-available:max(0px, calc(100vh - var(--docreview-sidebar-top) - var(--docreview-sidebar-bottom)))',
    );
    expect(html).toContain('top:var(--docreview-sidebar-top)');
    expect(html).toContain('bottom:var(--docreview-sidebar-bottom)');
    expect(html).toContain('max-height:var(--docreview-sidebar-available)');
    expect(html).toContain(
      'min-height:min(120px, var(--docreview-sidebar-available))',
    );
    expect(html).toContain('z-index:2147483647');
  });

  it('renders the reading status while a read is in progress', () => {
    const html = renderToStaticMarkup(
      createElement(Sidebar, {
        snapshot: READING_SNAPSHOT,
        onRetry: noop,
        onClose: noop,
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
        onClose: noop,
        initialPaneState: 'expanded',
      }),
    );
    expect(html).toContain('没有找到可读取的文档编辑器');
  });
});
