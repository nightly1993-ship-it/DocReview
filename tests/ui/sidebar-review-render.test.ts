import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import type { DocumentSessionId, RuleId } from '../../src/domain/review';
import type { DocumentSessionSnapshot } from '../../src/document/document-session';
import { MAX_TEXT_UTF16 } from '../../src/review/gateway-limits';
import type { SidebarReviewState } from '../../src/review/review-ui';
import { Sidebar } from '../../src/ui/Sidebar';

const READY_SNAPSHOT: DocumentSessionSnapshot = {
  id: 'session-1' as DocumentSessionId,
  status: 'ready',
  rawText: '现将有关事项通知如下',
  normalizedText: '现将有关事项通知如下',
  fingerprint: 'sha256:0000',
  charCount: 10,
  preview: '现将有关事项通知如下',
  errorCode: null,
};

const noop = (): void => undefined;

function render(review: SidebarReviewState, overrides: Partial<DocumentSessionSnapshot> = {}) {
  return renderToStaticMarkup(
    createElement(Sidebar, {
      snapshot: { ...READY_SNAPSHOT, ...overrides },
      onRetry: noop,
      onClose: noop,
      initialPaneState: 'expanded',
      keyPresent: true,
      review,
      onStartReview: noop,
      onToggleAccept: noop,
      onToggleIgnore: noop,
    }),
  );
}

const ISSUE = {
  candidateIndex: 0,
  ruleId: 'typo-correction' as RuleId,
  title: '错别字 / 笔误',
  basis: '依据公文常用规范表达修正明显笔误。',
  originalText: '事项',
  suggestedText: '事项（修正）',
  explanation: '测试说明',
  normalizedRange: { start: 5, end: 7 },
  rawRange: { start: 5, end: 7 },
};

describe('Sidebar review section (expanded)', () => {
  it('shows a start button when reviewable', () => {
    const html = render({ status: 'idle', issues: [], rejectedCount: 0, accepted: [], ignored: [], message: null });
    expect(html).toContain('开始核稿');
    expect(html).toContain('与 AI 讨论');
  });

  it('blocks with a key hint when no key is configured', () => {
    const html = renderToStaticMarkup(
      createElement(Sidebar, {
        snapshot: READY_SNAPSHOT,
        onRetry: noop,
        onClose: noop,
        initialPaneState: 'expanded',
        keyPresent: false,
        review: { status: 'idle', issues: [], rejectedCount: 0, accepted: [], ignored: [], message: null },
      }),
    );
    expect(html).toContain('请先点击扩展图标，在设置里填写 DeepSeek API Key');
    expect(html).not.toContain('开始核稿');
  });

  it('blocks with a message when the document exceeds the review cap', () => {
    const html = render(
      { status: 'idle', issues: [], rejectedCount: 0, accepted: [], ignored: [], message: null },
      { normalizedText: 'a'.repeat(MAX_TEXT_UTF16 + 1), charCount: MAX_TEXT_UTF16 + 1 },
    );
    expect(html).toContain(`正文超过 ${MAX_TEXT_UTF16} 字，当前版本不分段，无法核稿。`);
    expect(html).not.toContain('开始核稿');
  });

  it('shows the requesting state', () => {
    const html = render({ status: 'requesting', issues: [], rejectedCount: 0, accepted: [], ignored: [], message: null });
    expect(html).toContain('正在请求 AI 核稿…');
  });

  it('shows a failure message', () => {
    const html = render({ status: 'failed', issues: [], rejectedCount: 0, accepted: [], ignored: [], message: 'AI 核稿失败，请检查网络或 API Key 后重试。' });
    expect(html).toContain('AI 核稿失败，请检查网络或 API Key 后重试。');
  });

  it('shows the stale message', () => {
    const html = render({ status: 'stale', issues: [], rejectedCount: 0, accepted: [], ignored: [], message: '文档已变化，结果已失效，请重新核稿。' });
    expect(html).toContain('文档已变化，结果已失效，请重新核稿。');
  });

  it('renders resolved issues with local title/basis, original, suggestion and AI explanation', () => {
    const html = render({
      status: 'ready',
      issues: [ISSUE],
      rejectedCount: 1,
      accepted: [],
      ignored: [],
      message: null,
    });
    expect(html).toContain('错别字 / 笔误');
    expect(html).toContain('1.');
    expect(html).toContain('依据公文常用规范表达修正明显笔误。');
    expect(html).toContain('事项');
    expect(html).toContain('事项（修正）');
    expect(html).toContain('测试说明');
    expect(html).toContain('接受');
    expect(html).toContain('忽略');
  });

  it('renders an accepted issue as written and disables its button', () => {
    const html = render({
      status: 'ready',
      issues: [ISSUE],
      rejectedCount: 0,
      accepted: [0],
      ignored: [],
      message: null,
      writeStatus: 'verified',
      writeMessage: '已写入公文正文。',
      writeLocked: false,
      batchConsumed: true,
    });
    expect(html).toContain('已写入公文');
    expect(html).toContain('已写入公文正文。');
    expect(html).toContain('disabled=""');
    expect(html).not.toContain('已忽略');
  });

  it('collapses ignored issues and keeps them expandable', () => {
    const html = render({
      status: 'ready',
      issues: [ISSUE],
      rejectedCount: 0,
      accepted: [],
      ignored: [0],
      message: null,
    });
    expect(html).toContain('已忽略 · 错别字 / 笔误');
    expect(html).toContain('展开');
    expect(html).toContain('已忽略 1 条，可展开');
    expect(html).not.toContain('事项（修正）');
    expect(html).not.toContain('取消忽略');
  });

  it('shows an empty-ready message when no issues resolved', () => {
    const html = render({ status: 'ready', issues: [], rejectedCount: 0, accepted: [], ignored: [], message: null });
    expect(html).toContain('本次核稿未发现可采纳的问题。');
  });
});
