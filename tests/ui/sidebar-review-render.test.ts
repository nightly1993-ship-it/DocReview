import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import type { DocumentSessionId, RuleId } from '../../src/domain/review';
import type { DocumentSessionSnapshot } from '../../src/document/document-session';
import { MAX_TEXT_UTF16 } from '../../src/review/gateway/gateway-limits';
import type { SidebarReviewState } from '../../src/review/core/review-ui';
import { Sidebar } from '../../src/ui/Sidebar';
import { organizeParagraphReview } from '../../src/review/core/paragraph-review';
import { createOfficialRuleCatalog } from '../../src/review/core/official-rule-catalog';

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
  it('keeps source evidence and stage timings out of the panel and shows only the total time', () => {
    const html = render({ status: 'ready', issues: [{ ...ISSUE, sourceEvidence: {
      initial: { matches: 1, chars: 100, line: 3, tail: 0 },
      current: { matches: 0, chars: 96, line: null, tail: null }, stage: 'accept',
    }, manualReason: '原文已失效' }], rejectedCount: 0, accepted: [], ignored: [], message: null,
    timing: { totalMs: 1500, preparationMs: 100, roundTripMs: 1200, localMs: 5, provider: { response: 1100, parsed: 1110 }, finished: true } });
    expect(html).not.toContain('核稿时曾匹配');
    expect(html).not.toContain('后台解析与校验');
    expect(html).not.toContain('tokens');
    expect(html).toContain('本次核稿用时 2 秒');
    expect(html).toContain('一键接受（0 条）');
  });
  it('counts only pending writable cards for batch accept and exposes stop/progress state', () => {
    const state: SidebarReviewState = { status: 'ready', issues: [ISSUE,
      { ...ISSUE, candidateIndex: 1 }, { ...ISSUE, candidateIndex: 2 },
      { ...ISSUE, candidateIndex: 3, manualReason: '需手动处理' }],
    accepted: [1], ignored: [2], rejectedCount: 0, message: null };
    expect(render(state)).toContain('一键接受（1 条）');
    const html = render({ ...state, batch: { total: 1, completed: 0, manual: 1, status: 'running' } });
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>一键接受（1 条）/u);
    expect(html).toMatch(/<button[^>]*>停止<\/button>/u);
    expect(html).toContain('正在逐条修改：已完成 0 / 1 处');
    const done = render({ ...state, batch: { total: 1, completed: 1, manual: 1, status: 'complete' } });
    expect(done).toContain('已完成：成功修改 1 处；1 条需手动处理。');
  });
  it('shows one combined before/after card per paragraph in document order', () => {
    const text = '首段事顶，应当办理。\n末段错误。';
    const issues = organizeParagraphReview([
      { ...ISSUE, candidateIndex: 0, originalText: '末段错误', suggestedText: '末段正确', explanation: '末段说明' },
      { ...ISSUE, candidateIndex: 1, originalText: '应当', suggestedText: '需要', explanation: '用词说明' },
      { ...ISSUE, candidateIndex: 2, originalText: '事顶', suggestedText: '事项', explanation: '笔误说明' },
    ], text, createOfficialRuleCatalog());
    const html = render({ status: 'ready', issues, rejectedCount: 0, accepted: [], ignored: [], message: null });
    expect(html).toContain('按正文顺序');
    expect(html.replace(/<[^>]*>/gu, '')).toContain('首段事项，需要办理。');
    expect(html).toContain('接受本段修改');
    expect(html).toContain('用词说明');
    expect(html).toContain('笔误说明');
    expect(html.match(/class="docreview-issue"/gu)).toHaveLength(2);
    const visibleText = html.replace(/<[^>]*>/gu, '');
    expect(visibleText.indexOf('首段事项')).toBeLessThan(visibleText.indexOf('末段正确'));
  });
  it('shows blank-only suggestions as manual notes with no active Accept or reveal', () => {
    const html = render({
      status: 'ready', issues: [{ ...ISSUE, originalText: ' \n\n', suggestedText: '' }],
      rejectedCount: 0, accepted: [], ignored: [], message: null,
    });
    expect(html).toContain('空格 × 1，换行 × 2');
    expect(html).toContain('删除原文');
    expect(html).toContain('只涉及空格或空行');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>需手动处理<\/button>/u);
    expect(html).toMatch(/<button[^>]*docreview-issue-locate[^>]*disabled=""/u);
    expect(html).not.toContain('点击定位到原文');
    expect(html).toContain('忽略');
  });
  it('shows a reminder without replacement text once, as a note to check', () => {
    const html = render({
      status: 'ready', issues: [{ ...ISSUE, originalText: '五个园区产业用房', suggestedText: '五个园区产业用房',
        explanation: '名称与上文不完全对应，请核实。' }],
      rejectedCount: 0, accepted: [], ignored: [], message: null,
    });
    expect(html.match(/五个园区产业用房/gu)).toHaveLength(1);
    expect(html).not.toContain('<span class="docreview-issue-label">修改建议</span>');
    // Said once, next to the quote, not repeated as a manual note.
    expect(html.match(/没有给出修改后的文字/gu)).toHaveLength(1);
    expect(html).toContain('点击定位到原文');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>需手动处理<\/button>/u);
  });
  it('keeps trailing source codes out of the manual note', () => {
    const html = render({
      status: 'ready', issues: [{ ...ISSUE, manualReason: '核稿时这段原文曾唯一匹配，现在已找不到。请重新核稿或手动核对。[source-not-found]' }],
      rejectedCount: 0, accepted: [], ignored: [], message: null,
    });
    expect(html).toContain('现在已找不到');
    expect(html).not.toContain('source-not-found');
  });
  it('allows locating nonblank manual cards while keeping Accept disabled', () => {
    const html = render({
      status: 'ready', issues: [{ ...ISSUE, originalText: '采购方式\n根据办法',
        manualReason: '实际修改涉及段落边界或多个段落，当前不能自动接受，请手动核对。' }],
      rejectedCount: 0, accepted: [], ignored: [], message: null,
    });
    expect(html).toContain('点击定位到原文');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>需手动处理<\/button>/u);
    expect(html).toMatch(/<button[^>]*docreview-issue-locate/u);
    expect(html).not.toMatch(/<button[^>]*docreview-issue-locate[^>]*disabled/u);
  });
  it('shows a start button when reviewable', () => {
    const html = render({ status: 'idle', issues: [], rejectedCount: 0, accepted: [], ignored: [], message: null });
    expect(html).toContain('开始核稿');
    expect(html).toContain('与 AI 讨论');
    const aiPanelStart = html.indexOf('id="docreview-panel-review"');
    const layoutPanelStart = html.indexOf('id="docreview-panel-layout"');
    expect(aiPanelStart).toBeGreaterThan(-1);
    expect(layoutPanelStart).toBeGreaterThan(aiPanelStart);
    expect(html.indexOf('开始核稿')).toBeGreaterThan(aiPanelStart);
    expect(html.indexOf('开始核稿')).toBeLessThan(layoutPanelStart);
  });

  it('blocks with a key hint when no key is configured', () => {
    const html = renderToStaticMarkup(
      createElement(Sidebar, {
        snapshot: READY_SNAPSHOT,
        onRetry: noop,
          initialPaneState: 'expanded',
        keyPresent: false,
        review: { status: 'idle', issues: [], rejectedCount: 0, accepted: [], ignored: [], message: null },
      }),
    );
    expect(html).toContain('尚未配置模型，请点击浏览器工具栏中的 DocReview 图标进行设置');
    expect(html).not.toContain('开始核稿');
  });

  it('blocks with a message when the document exceeds the review cap', () => {
    const html = render(
      { status: 'idle', issues: [], rejectedCount: 0, accepted: [], ignored: [], message: null },
      { normalizedText: 'a'.repeat(MAX_TEXT_UTF16 + 1), charCount: MAX_TEXT_UTF16 + 1 },
    );
    expect(html).toContain(`正文超过 ${MAX_TEXT_UTF16} 字，暂不支持核稿。`);
    expect(html).not.toContain('开始核稿');
  });

  it('shows the requesting state', () => {
    const html = render({ status: 'requesting', issues: [], rejectedCount: 0, accepted: [], ignored: [], message: null });
    expect(html).toContain('AI 正在核稿，请稍候…');
    expect(html).not.toContain('docreview-review-thinking');
  });

  it('shows in-flight thinking while requesting', () => {
    const html = render({
      status: 'requesting',
      issues: [],
      rejectedCount: 0,
      accepted: [],
      ignored: [],
      message: null,
      thinkingPreview: '先核对主送机关',
    });
    expect(html).toContain('AI 正在核稿，请稍候…');
    expect(html).toContain('先核对主送机关');
  });

  it('shows the answer phase line once thinking finished', () => {
    const html = render({
      status: 'requesting',
      issues: [],
      rejectedCount: 0,
      accepted: [],
      ignored: [],
      message: null,
      thinkingPreview: '先核对主送机关',
      thinkingAnswerStarted: true,
    });
    expect(html).toContain('AI 正在整理核稿结果…');
    expect(html).not.toContain('AI 正在核稿，请稍候…');
    expect(html).not.toContain('先核对主送机关');
    expect(html).not.toContain('docreview-review-thinking');
  });

  it('renders only the tail window of a long thinking preview', () => {
    const text = '乙'.repeat(3500);
    const html = render({
      status: 'requesting',
      issues: [],
      rejectedCount: 0,
      accepted: [],
      ignored: [],
      message: null,
      thinkingPreview: text,
    });
    expect(html).toContain('乙'.repeat(2000));
    expect(html).not.toContain('乙'.repeat(2001));
  });

  it('shows a failure message', () => {
    const html = render({ status: 'failed', issues: [], rejectedCount: 0, accepted: [], ignored: [], message: 'AI 核稿失败，请检查网络或 API Key 后重试。' });
    expect(html).toContain('AI 核稿失败，请检查网络或 API Key 后重试。');
    expect(html).toMatch(/<button[^>]*>重新核稿<\/button>/u);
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
    expect(html.replace(/<[^>]*>/gu, '')).toContain('事项（修正）');
    expect(html).toContain('测试说明');
    expect(html).toContain('接受');
    expect(html).toContain('忽略');
    expect(html).toContain('点击定位到原文');
    expect(html).toContain('说明');
    expect(html).toContain('docreview-issue-locate');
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
    });
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>已修改<\/button>/u);
    expect(html).toContain('已写入公文正文。');
    expect(html).toContain('disabled=""');
    expect(html).not.toContain('已忽略');
  });

  it('disables text Accept while layout Apply owns the mutation slot', () => {
    const html = renderToStaticMarkup(
      createElement(Sidebar, {
        snapshot: READY_SNAPSHOT,
        onRetry: noop,
          initialPaneState: 'expanded',
        keyPresent: true,
        mutationOwner: 'layout',
        review: {
          status: 'ready',
          issues: [ISSUE],
          rejectedCount: 0,
          accepted: [],
          ignored: [],
          message: null,
        },
      }),
    );
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>接受<\/button>/u);
  });

  it('disables layout Apply while text Accept owns the mutation slot', () => {
    const html = renderToStaticMarkup(
      createElement(Sidebar, {
        snapshot: READY_SNAPSHOT,
        onRetry: noop,
          initialPaneState: 'expanded',
        mutationOwner: 'text',
        review: {
          status: 'ready',
          issues: [ISSUE],
          rejectedCount: 0,
          accepted: [],
          ignored: [],
          message: null,
        },
      }),
    );
    expect(html).toMatch(
      /<button[^>]*docreview-layout-apply[^>]*disabled=""[^>]*>套用标准格式<\/button>/u,
    );
  });

  it.each(['text', 'layout', 'reveal'] as const)(
    'disables reveal and Accept while %s owns the editor',
    (mutationOwner) => {
      const html = renderToStaticMarkup(createElement(Sidebar, {
        snapshot: READY_SNAPSHOT,
        onRetry: noop,
        initialPaneState: 'expanded',
        mutationOwner,
        review: {
          status: 'ready', issues: [ISSUE], rejectedCount: 0,
          accepted: [], ignored: [], message: null,
        },
      }));
      expect(html).toMatch(/<button[^>]*docreview-issue-locate[^>]*disabled=""/u);
      expect(html).toMatch(/<button[^>]*docreview-issue-btn[^>]*disabled=""[^>]*>(接受|定位中…)<\/button>/u);
      expect(html).toMatch(/<button[^>]*docreview-layout-apply[^>]*disabled=""/u);
      expect(html).toMatch(/<button[^>]*disabled=""[^>]*>重新读取<\/button>/u);
    },
  );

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
    expect(html).toContain('已忽略 1 条');
    expect(html).not.toContain('事项（修正）');
    expect(html).not.toContain('取消忽略');
  });

  it('shows an empty-ready message when no issues resolved', () => {
    const html = render({ status: 'ready', issues: [], rejectedCount: 0, accepted: [], ignored: [], message: null });
    expect(html).toContain('未发现需要修改的问题。');
  });

  it('shows the requested model by name in the chat panel', () => {
    const html = renderToStaticMarkup(
      createElement(Sidebar, {
        snapshot: READY_SNAPSHOT,
        onRetry: noop,
          initialPaneState: 'expanded',
        keyPresent: true,
        currentModel: { id: 'gpt-5.6-luna', label: 'GPT-5.6 Luna' },
        review: { status: 'idle', issues: [], rejectedCount: 0, accepted: [], ignored: [], message: null },
      }),
    );
    expect(html).toContain('模型：GPT-5.6 Luna');
    expect(html).not.toContain('gpt-5.6-luna');
  });

  it('keeps the echoed served model id out of the panel text', () => {
    const html = renderToStaticMarkup(
      createElement(Sidebar, {
        snapshot: READY_SNAPSHOT,
        onRetry: noop,
          initialPaneState: 'expanded',
        keyPresent: true,
        currentModel: { id: 'grok-4.5', label: 'Grok 4.5' },
        modelRequests: { review: null, chat: { requested: 'grok-4.5', served: 'grok-4.5' } },
        review: { status: 'idle', issues: [], rejectedCount: 0, accepted: [], ignored: [], message: null },
      }),
    );
    expect(html).toContain('模型：Grok 4.5');
    expect(html).not.toContain('接口返回');
  });

  it('omits the 接口返回 line when no servedModel is available', () => {
    const html = render(
      { status: 'idle', issues: [], rejectedCount: 0, accepted: [], ignored: [], message: null },
    );
    expect(html).not.toContain('接口返回：');
  });

  it('omits the model line when no model info is available', () => {
    const html = render({ status: 'idle', issues: [], rejectedCount: 0, accepted: [], ignored: [], message: null });
    expect(html).not.toContain('模型：');
  });
});

describe('Sidebar layout section (M7 read and M8 apply)', () => {
  it('shows check and apply buttons before any report', () => {
    const html = renderToStaticMarkup(
      createElement(Sidebar, {
        snapshot: READY_SNAPSHOT,
        onRetry: noop,
          initialPaneState: 'expanded',
        initialTab: 'layout',
        keyPresent: false,
        review: { status: 'idle', issues: [], rejectedCount: 0, accepted: [], ignored: [], message: null },
      }),
    );
    expect(html).toMatch(
      /id="docreview-panel-review"[^>]*hidden=""/u,
    );
    expect(html).toMatch(
      /id="docreview-panel-layout"[^>]*aria-labelledby="docreview-tab-layout"(?![^>]*hidden)/u,
    );
    expect(html).toContain('开始检查');
    expect(html).toContain('套用会直接修改公文，但不会自动保存');
    expect(html).toContain('套用标准格式');
  });

  it('groups saved-version findings: problems first, not-applicable kinds folded away', () => {
    const layoutReport = {
      templateVersion: 'GBT-9704-2012',
      unit: 'mm' as const,
      items: [
        { id: 'paper', label: '纸张', expected: 'A4 210 × 297 mm', observed: '210.0 × 297.0 mm', status: 'match' as const },
        { id: 'page', label: '页面设置', expected: '天头 37 mm，订口 28 mm，下白边 35 mm，右白边 26 mm',
          observed: '天头 37.0 mm，订口 40.0 mm，下白边 35.0 mm，右白边 26.0 mm', status: 'mismatch' as const },
        { id: 'body', label: '正文', expected: '仿宋_GB2312，3号（16磅）', observed: null,
          status: 'unchecked' as const, reason: 'not-probed' as const, source: 'saved-docx' as const },
        { id: 'doc-title', label: '公文标题', expected: '方正小标宋简体，2号（22磅），居中', observed: null,
          status: 'unchecked' as const, reason: 'not-probed' as const },
      ],
    };
    const html = renderToStaticMarkup(
      createElement(Sidebar, {
        snapshot: READY_SNAPSHOT,
        onRetry: noop,
        initialPaneState: 'expanded',
        keyPresent: false,
        layoutReport,
        review: { status: 'idle', issues: [], rejectedCount: 0, accepted: [], ignored: [], message: null },
      }),
    );
    const text = html.replace(/<[^>]*>/gu, '');
    expect(text).toContain('发现 1 项需要调整');
    expect(text).toContain('纸张与页边距需调整');
    expect(text).toContain('当前：210.0 × 297.0 毫米；上 37.0 毫米，左 40.0 毫米，下 35.0 毫米，右 26.0 毫米');
    expect(text).toContain('应为：A4（210 × 297 毫米）；上 37、左 28、下 35、右 26 毫米');
    expect(text).toContain('本文未涉及：公文标题、正文');
    expect(text).toContain('以下按已保存的版本检查');
    expect(text).toContain('重新检查');
    for (const jargon of ['基于已保存正文', '本切片未探测', '未检查', '单位：', 'GBT-9704-2012（']) {
      expect(text).not.toContain(jargon);
    }
  });

  it('shows the apply result message as given, without technical warnings appended', () => {
    const html = renderToStaticMarkup(
      createElement(Sidebar, {
        snapshot: READY_SNAPSHOT,
        onRetry: noop,
        initialPaneState: 'expanded',
        layoutApplyMessage: '已套用标准格式（2 段）。复查结果：已检查的项目均符合要求。',
        layoutReport: { templateVersion: 'GBT-9704-2012', unit: 'mm' as const, items: [] },
        review: { status: 'idle', issues: [], rejectedCount: 0, accepted: [], ignored: [], message: null },
      }),
    );
    expect(html).toContain('已套用标准格式（2 段）。复查结果：已检查的项目均符合要求。');
    expect(html).not.toContain('若检查显示对齐不符');
  });
});
