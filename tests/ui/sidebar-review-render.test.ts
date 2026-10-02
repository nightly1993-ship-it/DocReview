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
  it('separates model claims from source evidence and leaves unavailable timing unavailable', () => {
    const html = render({ status: 'ready', issues: [{ ...ISSUE, sourceEvidence: {
      initial: { matches: 1, chars: 100, line: 3, tail: 0 },
      current: { matches: 0, chars: 96, line: null, tail: null }, stage: 'accept',
    }, manualReason: '原文已失效' }], rejectedCount: 0, accepted: [], ignored: [], message: null,
    timing: { totalMs: 1500, preparationMs: 100, roundTripMs: 1200, localMs: 5, provider: { response: 1100, parsed: 1110 }, finished: true } });
    expect(html).toContain('核稿时曾匹配，本次已找不到');
    expect(html).toContain('未取得');
    expect(html).toContain('后台解析与校验');
    expect(html).toContain('0.01 秒');
    expect(html).toContain('一键接受修订（0）');
  });
  it('counts only pending writable cards for batch accept and exposes stop/progress state', () => {
    const state: SidebarReviewState = { status: 'ready', issues: [ISSUE,
      { ...ISSUE, candidateIndex: 1 }, { ...ISSUE, candidateIndex: 2 },
      { ...ISSUE, candidateIndex: 3, manualReason: '需手动处理' }],
    accepted: [1], ignored: [2], rejectedCount: 0, message: null };
    expect(render(state)).toContain('一键接受修订（1）');
    const html = render({ ...state, batch: { total: 1, completed: 0, manual: 1, status: 'running' } });
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>一键接受修订（1）/u);
    expect(html).toContain('停止后续写入');
    expect(html).toContain('已确认写入 0 / 1 处');
    expect(html).toContain('1 处需手动核对');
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
    expect(html).toContain('接受本段全部修改');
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
    expect(html).toContain('缺少可定位的文字上下文');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>需手动处理<\/button>/u);
    expect(html).toMatch(/<button[^>]*docreview-issue-locate[^>]*disabled=""/u);
    expect(html).not.toContain('点击查看公文中的原文');
    expect(html).toContain('忽略');
  });
  it('allows locating nonblank manual cards while keeping Accept disabled', () => {
    const html = render({
      status: 'ready', issues: [{ ...ISSUE, originalText: '采购方式\n根据办法',
        manualReason: '实际修改涉及段落边界或多个段落，当前不能自动接受，请手动核对。' }],
      rejectedCount: 0, accepted: [], ignored: [], message: null,
    });
    expect(html).toContain('点击查看公文中的原文');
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
    expect(html).toContain('请先点击扩展图标，在设置里配置当前模型的凭据');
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
    expect(html).toContain('正在请求 AI 核稿…');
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
    expect(html).toContain('思考完成，正在生成核稿结果…');
    expect(html).not.toContain('正在请求 AI 核稿…');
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
    expect(html).toContain('点击查看公文中的原文');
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
    expect(html).toContain('已写入公文');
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
    expect(html).toContain('已忽略 1 条，可展开');
    expect(html).not.toContain('事项（修正）');
    expect(html).not.toContain('取消忽略');
  });

  it('shows an empty-ready message when no issues resolved', () => {
    const html = render({ status: 'ready', issues: [], rejectedCount: 0, accepted: [], ignored: [], message: null });
    expect(html).toContain('本次核稿未发现可采纳的问题。');
  });

  it('shows the locally-requested model id in the chat panel', () => {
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
    expect(html).toContain('当前请求：GPT-5.6 Luna（gpt-5.6-luna）');
  });

  it('shows the two model lines (request + echoed servedModel) when both exist', () => {
    const html = renderToStaticMarkup(
      createElement(Sidebar, {
        snapshot: READY_SNAPSHOT,
        onRetry: noop,
          initialPaneState: 'expanded',
        keyPresent: true,
        currentModel: { id: 'grok-4.5', label: 'Grok 4.5' },
        servedModel: 'grok-4.5',
        review: { status: 'idle', issues: [], rejectedCount: 0, accepted: [], ignored: [], message: null },
      }),
    );
    expect(html).toContain('当前请求：Grok 4.5（grok-4.5）');
    expect(html).toContain('接口返回：grok-4.5');
  });

  it('omits the 接口返回 line when no servedModel is available', () => {
    const html = render(
      { status: 'idle', issues: [], rejectedCount: 0, accepted: [], ignored: [], message: null },
    );
    expect(html).not.toContain('接口返回：');
  });

  it('omits the model line when no model info is available', () => {
    const html = render({ status: 'idle', issues: [], rejectedCount: 0, accepted: [], ignored: [], message: null });
    expect(html).not.toContain('当前请求：');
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
    expect(html).toContain('检查版式');
    expect(html).toContain('版式检查只读，不会改公文，也不会调用模型。套用标准格式会修改当前编辑内容');
    expect(html).toContain('套用标准格式');
  });

  it('renders merged match/mismatch/unchecked findings with 符合/不符合/未检查', () => {
    const layoutReport = {
      templateVersion: 'GBT-9704-2012',
      unit: 'mm' as const,
      items: [
        {
          id: 'paper',
          label: '纸张',
          expected: 'A4 210 × 297 mm',
          observed: '210.0 × 297.0 mm',
          status: 'match' as const,
        },
        {
          id: 'page',
          label: '页面设置',
          expected: '天头 37 mm，订口 28 mm，下白边 35 mm，右白边 26 mm',
          observed: '天头 37.0 mm，订口 40.0 mm，下白边 35.0 mm，右白边 26.0 mm',
          status: 'mismatch' as const,
        },
        {
          id: 'body',
          label: '正文',
          expected: '仿宋_GB2312，3号（16磅）；首行左空2字，两端对齐；一般每面22行×28字',
          observed: null,
          status: 'unchecked' as const,
          reason: 'not-probed' as const,
          source: 'saved-docx' as const,
        },
        {
          id: 'doc-title',
          label: '公文标题',
          expected: '方正小标宋简体，2号（22磅），居中',
          observed: null,
          status: 'unchecked' as const,
          reason: 'not-probed' as const,
        },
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
    expect(html).toContain('依据 GBT-9704-2012（单位：毫米）');
    expect(html).toContain('纸张');
    expect(html).toContain('页面设置');
    expect(html).toContain('A4 210 × 297 mm');
    expect(html).toContain('符合');
    expect(html).toContain('不符合');
    expect(html).toContain('未检查');
    expect(html).toContain('基于已保存正文');
    expect(html).toContain('当前 210.0 × 297.0 mm → 标准 A4 210 × 297 mm');
    // Unchecked items still show the confirmed standard value, with the
    // reason on a muted sub-line; applying does not alter report status.
    expect(html).toContain('仿宋_GB2312');
    expect(html).toContain('方正小标宋简体');
    expect(html).toContain('本切片未探测，显示未检查');
    expect(html).toContain('套用标准格式');
  });

  it('renders the post-apply warning without changing report statuses', () => {
    const html = renderToStaticMarkup(
      createElement(Sidebar, {
        snapshot: READY_SNAPSHOT,
        onRetry: noop,
          initialPaneState: 'expanded',
        layoutApplyMessage: '已尝试套用 2 个段落；对齐:2/2（sel:2），行距:2/2（pos:2），缩进:2/2，字体:1/2；当前环境无法读取字体，请目视确认。',
        layoutReport: {
          templateVersion: 'GBT-9704-2012',
          unit: 'mm' as const,
          items: [
            {
              id: 'body-font',
              label: '正文 字体与字号',
              expected: '仿宋_GB2312，3号（16磅）',
              observed: null,
              status: 'unchecked' as const,
              reason: 'not-probed' as const,
            },
          ],
        },
        review: { status: 'idle', issues: [], rejectedCount: 0, accepted: [], ignored: [], message: null },
      }),
    );
    expect(html).toContain('对齐:2/2（sel:2）');
    expect(html).toContain('行距:2/2（pos:2）');
    expect(html).toContain('无法读取字体');
    expect(html).toContain('目视确认');
    expect(html).toContain('若检查显示对齐不符，请手动设置并保存复核。');
    expect(html).toContain('未检查');
  });

  it('renders the bounded total duration text when present', () => {
    const html = renderToStaticMarkup(
      createElement(Sidebar, {
        snapshot: READY_SNAPSHOT,
        onRetry: noop,
        initialPaneState: 'expanded',
        layoutApplyMessage:
          '已尝试套用 2 个段落；对齐:2/2（both:2），行距:2/2（obj:2），缩进:2/2，字体:2/2；总用时 12.3 秒；当前环境无法读取字体，请目视确认。',
        layoutReport: {
          templateVersion: 'GBT-9704-2012',
          unit: 'mm' as const,
          items: [
            {
              id: 'body-font',
              label: '正文 字体与字号',
              expected: '仿宋_GB2312，3号（16磅）',
              observed: null,
              status: 'unchecked' as const,
              reason: 'not-probed' as const,
            },
          ],
        },
        review: { status: 'idle', issues: [], rejectedCount: 0, accepted: [], ignored: [], message: null },
      }),
    );
    expect(html).toContain('总用时 12.3 秒');
    expect(html).toContain('目视确认');
  });
});
