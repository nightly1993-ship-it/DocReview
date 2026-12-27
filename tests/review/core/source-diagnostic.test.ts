import { describe, expect, it } from 'vitest';
import { describeSourceLocationFailure } from '../../../src/review/core/source-diagnostic';

describe('source-location failure explanation', () => {
  it('does not blame the model when the quote was previously matched', () => {
    const message = describeSourceLocationFailure('更新后的正文', '旧的正文', true);
    expect(message).toContain('核稿后这段原文已有改动');
    expect(message).not.toContain('引用上下文');
    expect(message).not.toContain('AI 摘录');
  });
  it('reports exact overlapping occurrences', () => {
    expect(describeSourceLocationFailure('甲甲甲甲', '甲甲')).toContain('匹配到 3 处');
    expect(describeSourceLocationFailure('甲甲甲甲', '甲甲')).toContain('[source-ambiguous]');
  });

  it('does not treat a nested identifier as a second hit', () => {
    expect(
      describeSourceLocationFailure('编号SZW-ZN-BF-；表ZW-ZN-BF-', 'ZW-ZN-BF-'),
    ).not.toContain('匹配到');
  });
  it('distinguishes absent text from whitespace-only differences', () => {
    expect(describeSourceLocationFailure('设计\n\n服务', '设计\n服务')).toContain('忽略空白后有 1 处相似文本');
    expect(describeSourceLocationFailure('甲 乙\n甲乙', '甲\t乙')).toContain('忽略空白后有 2 处相似文本');
    expect(describeSourceLocationFailure('设计服务。', '设计服务！')).not.toContain('忽略空白');
    expect(describeSourceLocationFailure('设计服务。', '设计服务！')).toContain('[source-not-found]');
  });
});
