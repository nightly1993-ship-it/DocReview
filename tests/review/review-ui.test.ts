import { describe, expect, it } from 'vitest';

import type { RuleId } from '../../src/domain/review';
import type { ResolvedIssue } from '../../src/domain/review';
import { RuleCatalog } from '../../src/review/rule-catalog';
import {
  describeReviewFailure,
  formatReviewFailure,
  groupIssuesByTitle,
  ignoredReviewIssues,
  presentGatewayIssues,
  visibleReviewIssues,
} from '../../src/review/review-ui';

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

describe('describeReviewFailure', () => {
  it('distinguishes key, network and format failures', () => {
    expect(describeReviewFailure('unauthorized')).toContain('API Key');
    expect(describeReviewFailure('timeout')).toContain('超时');
    expect(describeReviewFailure('schema-invalid')).toContain('格式');
    expect(describeReviewFailure('transport-failed')).toContain('网络');
    expect(formatReviewFailure('upstream-failed', 'HTTP 400')).toContain('[upstream-failed]');
    expect(formatReviewFailure('upstream-failed', 'HTTP 400')).toContain('HTTP 400');
    expect(formatReviewFailure('bad-model-output', 'content-not-json length')).toContain(
      '截断',
    );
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
    expect(presented[1]?.basis).toContain('仅供阅读参考');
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
