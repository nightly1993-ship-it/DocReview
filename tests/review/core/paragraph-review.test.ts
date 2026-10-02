import { describe, expect, it } from 'vitest';
import { organizeParagraphReview } from '../../../src/review/core/paragraph-review';
import { createOfficialRuleCatalog } from '../../../src/review/core/official-rule-catalog';
import { batchAcceptCandidates, manualReviewReason, type PresentedIssue } from '../../../src/review/core/review-ui';

const catalog = createOfficialRuleCatalog();
function issue(candidateIndex: number, originalText: string, suggestedText: string, ruleId = 'typo-correction'): PresentedIssue {
  return { candidateIndex, originalText, suggestedText, ruleId, title: ruleId, basis: '依据', explanation: `说明${candidateIndex}` };
}
const organize = (text: string, issues: PresentedIssue[]) => organizeParagraphReview(issues, text, catalog);

describe('paragraph review composition', () => {
  it('keeps an unresolved concern visible separately and excludes it from batch acceptance', () => {
    const text = '预计明年完成。具体事顶如下。';
    const concern = { ...issue(0, '预计明年完成。', '预计明年完成。'), explanation: '请核实此处的具体年份。' };
    const cards = organize(text, [concern, issue(1, '具体事顶如下。', '具体事项如下。')]);
    expect(cards).toHaveLength(2);
    expect(cards[0]?.explanation).toBe(concern.explanation);
    expect(manualReviewReason(cards[0]!)).toContain('手动核对');
    expect(batchAcceptCandidates({ issues: cards, accepted: [], ignored: [] }).map(c => c.candidateIndex)).toEqual([1]);
  });

  it('sorts by local position across categories and places unlocatable notes last', () => {
    const cards = organize('首段错字。\n末段错词。', [
      issue(0, '末段错词', '末段用词'), issue(1, ' ', ''),
      issue(2, '首段错字', '首段文字', 'official-format'), issue(3, '不存在', '替换'),
    ]);
    expect(cards.map((card) => card.candidateIndex)).toEqual([2, 0, 1, 3]);
    expect(cards[3]!.manualReason).toContain('[source-not-found]');
  });

  it('merges overlapping source contexts when their actual edits do not overlap', () => {
    const original = '现将事顶通知如下,请遵照执行。';
    const cards = organize(original, [
      issue(0, original, original.replace(',', '，'), 'punctuation-standard'),
      issue(1, original, original.replace('事顶', '事项')),
    ]);
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ originalText: original, suggestedText: '现将事项通知如下，请遵照执行。' });
    expect(cards[0]!.members).toHaveLength(2);
    expect(cards[0]!.manualReason).toBeUndefined();
  });

  it('deduplicates identical edits from different rules', () => {
    const cards = organize('特此 通知。', [issue(0, '特此 通知。', '特此通知。'), issue(1, '特此 通知。', '特此通知。', 'redundant-word')]);
    expect(cards[0]!.suggestedText).toBe('特此通知。');
    expect(cards[0]!.manualReason).toBeUndefined();
  });

  it('combines length-changing edits from right to left without moving later targets', () => {
    const cards = organize('甲方必必须于2026年8月日办理。', [
      issue(0, '必必须', '必须'), issue(1, '2026年8月日', '2026年8月×日'),
    ]);
    expect(cards[0]!.suggestedText).toBe('甲方必须于2026年8月×日办理。');
  });

  it('rejects incompatible edits at the same location without picking a winner', () => {
    const cards = organize('应当办理。', [issue(0, '应当', '必须'), issue(1, '应当', '可以')]);
    expect(cards).toHaveLength(1);
    expect(cards[0]!.manualReason).toContain('冲突');
    expect(cards[0]!.suggestedText).toBe('应当办理。');
    expect(cards[0]!.members!.map((member) => member.suggestedText)).toEqual(['必须', '可以']);
  });

  it('rejects competing insertions at a shared boundary', () => {
    const cards = organize('甲乙', [issue(0, '甲乙', '甲一乙'), issue(1, '甲乙', '甲二乙')]);
    expect(cards[0]!.manualReason).toContain('冲突');
  });

  it('treats edits to different surrogate halves as a conflict on one character', () => {
    const source = '\uD83D\uDE00';
    const cards = organize(`甲${source}乙`, [
      issue(0, source, '\uD83D\uDE03'), issue(1, source, '\uD83E\uDE00'),
    ]);
    expect(cards[0]!.manualReason).toContain('冲突');
  });

  it('does not combine across paragraph or table-cell boundaries', () => {
    const cards = organize('甲文\n乙文\u0007丙文', [issue(0, '丙文', '丙段'), issue(1, '甲文', '甲段'), issue(2, '乙文', '乙段')]);
    expect(cards.map((card) => card.candidateIndex)).toEqual([1, 2, 0]);
    expect(cards.every((card) => card.members === undefined)).toBe(true);
    expect(organize('甲文\n乙文', [issue(0, '甲文\n乙文', '甲文乙文')])[0]!.boundaryReview).toBe(true);
  });

  it('does not merge ambiguous snippets or unknown rules into an authorized card', () => {
    const cards = organize('甲文字甲文字。乙文字', [issue(0, '甲文字', '甲新字'), issue(1, '乙文字', '乙新字', 'unknown')]);
    expect(cards).toHaveLength(2);
    expect(cards.every((card) => card.members === undefined && card.manualReason !== undefined)).toBe(true);
  });

  it('marks identical original and suggested text as manual', () => {
    const cards = organize('废止\n编号\nZW-ZN-BF-', [
      issue(0, '废止\n编号', '废止\n编号', 'naming-consistency'),
    ]);
    expect(manualReviewReason(cards[0]!)).toContain('手动核对');
  });

  it('authorizes a short identifier that only nested-matches a longer one', () => {
    const cards = organize('编号SZW-ZN-BF-。表ZW-ZN-BF-。', [
      issue(0, 'ZW-ZN-BF-', 'SZW-ZN-BF-', 'naming-consistency'),
    ]);
    expect(cards).toHaveLength(1);
    expect(cards[0]!.manualReason).toBeUndefined();
    expect(cards[0]!.originalText).toBe('ZW-ZN-BF-');
  });

  it('bounds merged paragraphs to the existing write payload limit', () => {
    const cards = organize(`甲${'中'.repeat(2047)}乙`, [issue(0, '甲', '首'), issue(1, '乙', '尾')]);
    expect(cards[0]!.manualReason).toContain('上限');
  });

  it('accepts a heading prefix even when the source quotes the next paragraph', () => {
    const original = '相关背景\n园区提供服务空间。';
    const [card] = organize(original, [issue(0, original, `一、${original}`)]);
    expect(card).toMatchObject({ originalText: '相关背景', suggestedText: '一、相关背景' });
    expect(card!.manualReason).toBeUndefined();
  });

  it('merges the projected heading edit with other corrections in that heading', () => {
    const original = '相关背影\n园区提供服务空间。';
    const [card] = organize(original, [issue(0, original, `一、${original}`), issue(1, '相关背影', '相关背景')]);
    expect(card!.suggestedText).toBe('一、相关背景');
    expect(card!.members).toHaveLength(2);
    expect(card!.manualReason).toBeUndefined();
  });

  it('retains a unique cross-paragraph anchor when the heading itself repeats', () => {
    const source = '相关背景\n第一段正文。';
    const [card] = organize(`${source}\n相关背景\n第二段正文。`, [issue(0, source, `一、${source}`)]);
    expect(card!.originalText).toBe(source);
    expect(card!.suggestedText).toBe(`一、${source}`);
    expect(card!.manualReason).toBeUndefined();
  });

  it('normalizes CRLF context while preserving the paragraph separator', () => {
    const [card] = organize('标题\n正文', [issue(0, '标题\r\n', '一、标题\r\n')]);
    expect(card).toMatchObject({ originalText: '标题', suggestedText: '一、标题' });
    expect(card!.manualReason).toBeUndefined();
  });

  it.each([
    ['标题\n正文', '标题正文'],
    ['标题\n正文', '标题\n\n正文'],
    ['标题\n正文', '一、标题\n新正文'],
  ])('offers bounded boundary changes for live verification in %j', (original, suggestion) => {
    const [card] = organize(original, [issue(0, original, suggestion)]);
    expect(card!.manualReason).toBeUndefined();
    expect(card!.boundaryReview).toBe(true);
  });

  it.each([
    ['标题\u0007正文', '标题正文'],
    ['甲\n乙\n丙\n丁\n戊', '甲乙丙丁戊'],
    ['标题\n正文\n', '标题正文'],
  ])('still refuses structural or unbounded changes in %j', (original, suggestion) => {
    const [card] = organize(original, [issue(0, original, suggestion)]);
    expect(card!.manualReason).toContain('段落边界');
  });
});
