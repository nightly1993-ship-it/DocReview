import { describe, expect, it } from 'vitest';
import { refreshAfterNumberingConversion, refreshAfterVerifiedWrite } from '../../../src/review/core/refresh-context';
import type { PresentedIssue } from '../../../src/review/core/review-ui';

const card = (originalText: string, suggestedText: string, extra: Partial<PresentedIssue> = {}): PresentedIssue => ({
  candidateIndex: 1, ruleId: 'typo-correction', title: '合成', basis: '测试', explanation: '测试', originalText, suggestedText, ...extra,
});
function refresh(issue: PresentedIssue, original: string, suggestion: string, full = issue.originalText) {
  const start = full.indexOf(original);
  return refreshAfterVerifiedWrite([issue], { before: full,
    after: full.slice(0, start) + suggestion + full.slice(start + original.length), start,
    original, suggestion, accepted: [0], ignored: [] })[0]!;
}

describe('follow verified edits only in unchanged suggestion context', () => {
  it('keeps a numbering manual card locatable after its quoted next paragraph is corrected', () => {
    const source = '审批程序\n本项预算预算预计100万元';
    const issue = card(source, '五、' + source, { manualReason: '须核对自动编号' });
    const next = refresh(issue, '预算预算', '预算');
    expect(next).toMatchObject({ originalText: '审批程序\n本项预算预计100万元',
      suggestedText: '五、审批程序\n本项预算预计100万元', manualReason: '须核对自动编号', contextRefreshCount: 1 });
    expect(next.sourceEvidence).toMatchObject({ initial: { matches: 1 }, current: { matches: 1 }, stage: 'verified-write' });
  });
  it('refreshes a prefix without changing the requested paragraph join', () => {
    const next = refresh(card('预算预算100万元\n尾段\n结语', '预算预算100万元\n尾段结语'), '预算预算', '预算');
    expect(next).toMatchObject({ originalText: '预算100万元\n尾段\n结语', suggestedText: '预算100万元\n尾段结语' });
    expect(next.manualReason).toBeUndefined();
  });
  it('refuses overlapping changes rather than overwriting an earlier decision', () => {
    const next = refresh(card('甲文本', '甲新文本'), '甲文本', '甲另文本');
    expect(next.originalText).toBe('甲文本');
    expect(next.manualReason).toContain('同一修改范围');
  });
  it('does not follow outside changes or an unverified result', () => {
    const issues = [card('甲文本', '乙文本')];
    expect(refreshAfterVerifiedWrite(issues, { before: '甲文本', after: '陌生变化', start: 0,
      original: '甲', suggestion: '丙', accepted: [], ignored: [] })).toBe(issues);
  });
  it('does not move an ambiguous quote to a guessed occurrence', () => {
    const next = refresh(card('标题\n预算预算', '一、标题\n预算预算'), '预算预算', '预算', '标题\n预算预算\n标题\n预算预算');
    expect(next.originalText).toBe('标题\n预算预算');
    expect(next.contextRefreshCount).toBeUndefined();
  });
  it('does not accept a refreshed quote that becomes ambiguous', () => {
    const next = refresh(card('预算预算\n标题', '预算预算\n新标题'), '预算预算', '预算', '预算预算\n标题\n预算\n标题');
    expect(next.manualReason).toContain('无法保持原修改意图');
  });
  it('preserves Unicode characters in the refreshed flank', () => {
    const next = refresh(card('😀说明\n结语', '😀说明\n新结语'), '😀说明', '😁说明');
    expect(next).toMatchObject({ originalText: '😁说明\n结语', suggestedText: '😁说明\n新结语' });
  });
  it('keeps a reminder without replacement text out of the overlap refusal', () => {
    // A verified edit crossing the start of the quote: nothing was going to be
    // written for this card, so it must not claim an automatic accept stopped.
    const next = refresh(card('甲乙丙丁', '甲乙丙丁'), '言甲', '语申', '前言甲乙丙丁');
    expect(next.manualReason).not.toContain('同一修改范围');
    expect(next.manualReason).toContain('在正文中找不到了');
    expect(next.originalText).toBe('甲乙丙丁');
  });
  it('follows a verified edit inside a reminder quote', () => {
    const next = refresh(card('甲乙乙丙', '甲乙乙丙'), '乙乙', '乙');
    expect(next).toMatchObject({ originalText: '甲乙丙', suggestedText: '甲乙丙', contextRefreshCount: 1 });
    expect(next.manualReason).toBeUndefined();
  });
  it('does not mark an accepted original missing as a new manual issue', () => {
    const issue = card('原文', '新文', { candidateIndex: 0 });
    const next = refresh(issue, '原文', '新文');
    expect(next.manualReason).toBeUndefined();
    expect(next.sourceEvidence?.current.matches).toBe(0);
  });
});

describe('numbering cards after a verified change (2.1.59)', () => {
  const numberingCard = card('二、存在问题', '（二）存在问题', {
    candidateIndex: 2, numberingChange: { line: 3, oldLabel: '二、', newLabel: '（二）', rest: '存在问题' },
  });
  const before = '投资后评价\n国风投项目由\n存在问题';

  it('follows its line when an earlier edit added a line, and stops when the line is gone', () => {
    const moved = refreshAfterVerifiedWrite([numberingCard], { before, after: before.replace('国风投', '国风\n投'),
      start: 6, original: '国风投项目由', suggestion: '国风\n投项目由', accepted: [0], ignored: [] })[0]!;
    expect(moved).toMatchObject({ numberingChange: { line: 4 } });
    expect(moved).not.toHaveProperty('manualReason');
    const lost = refreshAfterVerifiedWrite([numberingCard], { before, after: before.replace('存在问题', '现存问题'),
      start: before.indexOf('存在问题'), original: '存在问题', suggestion: '现存问题', accepted: [0], ignored: [] })[0]!;
    expect(lost.manualReason).toContain('无法确认位置');
  });

  it('after a conversion: numbering cards follow their frozen line, quotes that broke leave the writable set', () => {
    const after = '（一）投资后评价\n国风投项目由\n二、存在问题';
    // Spans into a line whose start received a typed number.
    const crossing = card('国风投项目由\n存在问题', '国风投项目由于\n存在问题', { candidateIndex: 3 });
    // A label typed in front of a quote does not break it.
    const inside = card('投资后评价\n国风投', '投资后评价\n国风头', { candidateIndex: 4 });
    const [frozenCard, broken, kept] = refreshAfterNumberingConversion([numberingCard, crossing, inside],
      { before, after, accepted: [1], ignored: [] });
    expect(frozenCard).toMatchObject({ numberingChange: { line: 3 } });
    expect(frozenCard).not.toHaveProperty('manualReason');
    expect(broken!.manualReason).toBeDefined();
    expect(kept).not.toHaveProperty('manualReason');
  });
});
