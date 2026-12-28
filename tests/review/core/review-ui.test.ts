import { describe, expect, it } from 'vitest';

import type { RuleId } from '../../../src/domain/review';
import type { ResolvedIssue } from '../../../src/domain/review';
import { RuleCatalog } from '../../../src/review/core/rule-catalog';
import {
  describeChatFailure,
  describeReviewFailure,
  displayManualReason,
  displayReviewText,
  manualReviewReason,
  formatReviewFailure,
  formatWriteFailure,
  reviewFailureDetailKind,
  groupIssuesByTitle,
  ignoredReviewIssues,
  isDocumentOperationCurrent,
  presentGatewayIssues,
  staleWriteDisposition,
  visibleReviewIssues,
} from '../../../src/review/core/review-ui';

function issue(candidateIndex: number, title: string): ResolvedIssue {
  return {
    candidateIndex,
    ruleId: 'typo-correction' as RuleId,
    title,
    basis: 'basis',
    originalText: '原',
    suggestedText: '建',
    explanation: '说',
    normalizedRange: { start: 0, end: 1 },
    rawRange: { start: 0, end: 1 },
  };
}

const issues = [issue(0, 'A'), issue(1, 'B'), issue(2, 'C')];

describe('blank-only review suggestions', () => {
  it.each(['', ' ', '\t', '\r\n\r\n', '\u3000\u00a0'])('requires manual handling for %j', (originalText) => {
    expect(manualReviewReason({ originalText })).toContain('手动修改');
  });

  it('keeps contextual whitespace corrections actionable', () => {
    expect(manualReviewReason({ originalText: '特此 通知。' })).toBeNull();
    expect(manualReviewReason({ originalText: '2026年8月 日' })).toBeNull();
    expect(displayReviewText('特此 通知。')).toBe('特此 通知。');
  });

  it('requires manual handling when the suggestion does not change the original', () => {
    expect(
      manualReviewReason({
        originalText: '废止\n编号',
        suggestedText: '废止\n编号',
      }),
    ).toContain('手动核对');
    expect(
      manualReviewReason({
        originalText: 'ZW-ZN-BF-',
        suggestedText: 'SZW-ZN-BF-',
      }),
    ).toBeNull();
  });

  it('describes invisible whitespace and deletion without modifying source strings', () => {
    expect(displayReviewText(' \r\n\r\n\t\u3000')).toBe('（空格 × 1，全角空格 × 1，换行 × 2，制表符 × 1）');
    expect(displayReviewText('')).toBe('（空文本）');
    expect(displayReviewText('', true)).toBe('（删除原文）');
  });
});

describe('describeReviewFailure', () => {
  it('only explains the issue limit when schema validation confirmed it', () => {
    expect(reviewFailureDetailKind('too-many-issues')).toBe('too-many-issues');
    expect(formatReviewFailure('schema-invalid', 'too-many-issues')).toContain('超过 100 条');
    expect(formatReviewFailure('schema-invalid', 'too-many-issues;extra')).not.toContain('100 条');
    expect(formatReviewFailure('upstream-failed', 'too-many-issues')).not.toContain('100 条');
  });
  it('distinguishes key, network and format failures', () => {
    expect(describeReviewFailure('unauthorized')).toContain('Key');
    expect(describeReviewFailure('timeout')).toContain('超时');
    expect(describeReviewFailure('schema-invalid')).toContain('格式');
    expect(describeReviewFailure('transport-failed')).toContain('网络');
    // Codes and raw details stay in diagnostics; the sentence is plain language.
    expect(formatReviewFailure('upstream-failed', 'HTTP 400')).not.toMatch(/\[|HTTP 400|upstream/u);
    expect(reviewFailureDetailKind('HTTP 400')).toBe('http-400');
    expect(formatReviewFailure('bad-model-output', 'content-not-json length')).toContain('长度上限');
    expect(reviewFailureDetailKind('content-not-json length')).toBe('length');
    expect(reviewFailureDetailKind('content-not-json')).toBe('content-not-json');
    expect(reviewFailureDetailKind('content-not-json; chars=2010; shape=prose')).toBe('content-not-json');
    expect(formatReviewFailure('bad-model-output', 'content-not-json; chars=2010; shape=prose')).toBe(
      'AI 返回的结果格式不正确，请重新核稿。',
    );
    // A-22: context-window overflow must classify as context-length, not length.
    expect(reviewFailureDetailKind('maximum context length exceeded')).toBe('context-length');
    expect(reviewFailureDetailKind('length-cap')).toBe('length');
    expect(reviewFailureDetailKind('content-length mismatch')).toBe('other');
  });

  it('distinguishes an interrupted response from receive caps and connection failures', () => {
    expect(formatReviewFailure('transport-failed', 'response-interrupted; receivedBytes=300')).toContain('连接中断');
    const overflow = formatReviewFailure('bad-model-output', 'response-too-large; scope=stream; received=33; limit=32; unit=bytes');
    expect(overflow).toContain('过长');
    expect(overflow).not.toMatch(/received|limit|bytes/u);
    expect(overflow).not.toContain('检查本机网络');
    expect(overflow).not.toContain('关闭思考');
    expect(formatReviewFailure('transport-failed', 'response-unavailable; receivedBytes=0')).toContain('无法读取 AI 返回的结果');
  });

  it('uses neutral current-model wording, never hardcodes a vendor name', () => {
    for (const reason of [
      'rate-limited',
      'transport-failed',
      'upstream-failed',
      'gateway-failed',
    ] as const) {
      expect(describeReviewFailure(reason)).not.toMatch(/DeepSeek|GLM|OpenAI|Claude|Grok|Kimi/u);
    }
  });
});

describe('plain-language failure text', () => {
  it('turns local failure tokens into the next step without exposing the token', () => {
    const invalidated = formatReviewFailure('transport-failed', 'extension-invalidated;review');
    expect(invalidated).toContain('刷新页面');
    expect(invalidated).not.toContain('extension-invalidated');
    expect(formatReviewFailure('timeout', 'watchdog;seconds=90')).toContain('长时间没有收到核稿进度');
    expect(formatReviewFailure('source-read-failed', 'source-read;code=timeout')).toContain('重新读取');
    expect(reviewFailureDetailKind('watchdog;seconds=90')).toBe('watchdog');
    expect(reviewFailureDetailKind('free text from a provider')).toBe('other');
    expect(reviewFailureDetailKind(undefined)).toBeNull();
  });

  it('keeps chat and write failures free of codes and explains out-of-range max_tokens clearly', () => {
    expect(describeChatFailure('unauthorized')).toContain('Key');
    expect(describeChatFailure('transport-failed', 'response-interrupted; x=1')).toContain('接收 AI 回复时出错');
    expect(describeChatFailure('anything-else')).toBe('对话失败，请稍后重试。');
    expect(formatWriteFailure('range-mismatch')).not.toMatch(/\[|range-mismatch/u);
    expect(formatWriteFailure(null)).toBe('修改失败，请重试。');

    for (const detail of [
      'Range of max_tokens should be [1, 131072]',
      "Invalid 'max_completion_tokens': integer above maximum value. Expected a value <= 65536",
      'max_tokens exceeds maximum completion length',
    ]) {
      expect(reviewFailureDetailKind(detail), detail).toBe('max-tokens-range');
      const reviewMsg = formatReviewFailure('upstream-failed', detail);
      const chatMsg = describeChatFailure('upstream-failed', detail);
      expect(reviewMsg).toBe('当前设置的输出上限超出该模型支持范围，请在设置中调低输出上限后重试。');
      expect(chatMsg).toBe(reviewMsg);
      expect(reviewMsg).not.toContain('提高输出上限');
    }
  });

  it('drops only a trailing source code from a manual note', () => {
    expect(displayManualReason('原文匹配到 2 处，请手动核对。[source-ambiguous]')).toBe('原文匹配到 2 处，请手动核对。');
    expect(displayManualReason('须核对[注]中的编号。')).toBe('须核对[注]中的编号。');
  });
});

describe('document operation identity guard', () => {
  it('requires both the captured generation and exact session object', () => {
    const firstSession = {};
    const nextSession = {};
    expect(
      isDocumentOperationCurrent(3, firstSession, 3, firstSession),
    ).toBe(true);
    expect(
      isDocumentOperationCurrent(3, firstSession, 4, firstSession),
    ).toBe(false);
    expect(
      isDocumentOperationCurrent(3, firstSession, 3, nextSession),
    ).toBe(false);
  });

  it('fails closed only when a stale result crosses a dispatched WPS mutation', () => {
    expect(staleWriteDisposition('before-write', false)).toBe('discard');
    expect(staleWriteDisposition('write-result', false)).toBe('uncertain');
    expect(staleWriteDisposition('verified-commit', false)).toBe('discard');
    expect(staleWriteDisposition('restore-result', false)).toBe('uncertain');
    expect(staleWriteDisposition('write-result', true)).toBe('continue');
  });
});

describe('ignored issue partitioning', () => {
  it('keeps all issues pending when none are ignored', () => {
    expect(visibleReviewIssues(issues, []).map((item) => item.title)).toEqual([
      'A',
      'B',
      'C',
    ]);
    expect(ignoredReviewIssues(issues, [])).toEqual([]);
  });

  it('moves ignored issues to the collapsed list in original order', () => {
    expect(visibleReviewIssues(issues, [2, 0]).map((item) => item.title)).toEqual([
      'B',
    ]);
    expect(ignoredReviewIssues(issues, [2, 0]).map((item) => item.title)).toEqual([
      'A',
      'C',
    ]);
  });

  it('presents every schema-valid issue, even with an unknown rule id', () => {
    const catalog = RuleCatalog.create([
      {
        ruleId: 'typo-correction' as RuleId,
        title: '错别字 / 笔误',
        basis: '本地依据',
      },
    ]);
    expect(catalog.ok).toBe(true);
    if (!catalog.ok) return;
    const presented = presentGatewayIssues(
      [
        {
          ruleId: 'typo-correction',
          originalText: '原',
          suggestedText: '建',
          explanation: '说',
        },
        {
          ruleId: 'not-in-catalog',
          originalText: '甲',
          suggestedText: '乙',
          explanation: '丙',
        },
      ],
      catalog.value,
    );
    expect(presented).toHaveLength(2);
    expect(presented[0]?.title).toBe('错别字 / 笔误');
    expect(presented[1]?.title).toBe('AI 建议');
    expect(presented[1]?.basis).toBe('仅供参考');
  });

  it('groups issues by title and keeps first-seen order', () => {
    const grouped = groupIssuesByTitle([
      issue(0, '标点符号规范'),
      issue(1, '公文格式用语'),
      issue(2, '标点符号规范'),
    ]);
    expect(grouped.map((group) => group.title)).toEqual([
      '标点符号规范',
      '公文格式用语',
    ]);
    expect(grouped[0]?.items).toHaveLength(2);
    expect(grouped[1]?.items).toHaveLength(1);
  });
});

describe('documents without body text (2026-11-11)', () => {
  it('treats blank lines and table-cell marks as no body', async () => {
    const { hasBodyText, describeIdleBlock } = await import('../../../src/review/core/review-ui');
    for (const text of ['\n', ' \n\u3000\n', '\u0007\u0007\n', '', null, undefined]) expect(hasBodyText(text)).toBe(false);
    for (const text of ['正文\n', '\n\n1', '\u0001\n']) expect(hasBodyText(text)).toBe(true);
    expect(describeIdleBlock(true, 1, 20000, false)).toBe('公文没有正文，无法核稿。');
    expect(describeIdleBlock(true, 1, 20000)).toBeNull();
    expect(describeIdleBlock(false, 1, 20000, false)).toContain('尚未配置模型');
  });
});
