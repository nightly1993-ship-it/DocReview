import { describe, expect, it } from 'vitest';
import { markStructuralManual, organizeParagraphReview } from '../../../src/review/core/paragraph-review';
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

  // 用户 2026-11-06 决定（S7 实测：2300 字的段落里两处小改整张卡转手动）：超长段落里的建议
  // 不再合成一张超限的卡，而是各自成卡，按各自原文判断上限。
  it('keeps suggestions in an over-long paragraph as separate cards instead of one card over the write limit', () => {
    const cards = organize(`甲${'中'.repeat(2047)}乙`, [issue(0, '甲', '首'), issue(1, '乙', '尾')]);
    expect(cards.map(card => [card.originalText, card.suggestedText, card.manualReason, card.members])).toEqual([
      ['甲', '首', undefined, undefined], ['乙', '尾', undefined, undefined]]);
    expect(batchAcceptCandidates({ issues: cards, accepted: [], ignored: [] })).toHaveLength(2);
  });

  it('still reports conflicting edits in an over-long paragraph as one manual card', () => {
    const cards = organize(`甲${'中'.repeat(2047)}乙`, [issue(0, '甲', '首'), issue(1, '甲', '头')]);
    expect(cards).toHaveLength(1);
    expect(cards[0]!.manualReason).toContain('冲突');
    expect(cards[0]!.originalText).toBe('甲');
  });

  // 用户 2026-11-06 决定（S7b 实测：模型对重复长段另提“删去重复”的大段改写，盖住其中一处错字，
  // 三条合成一张整段冲突卡，明确的错字也要手动改）：超长段里只把互相冲突的几条合成一张冲突卡。
  const long = `甲${'中'.repeat(1030)}乙${'中'.repeat(1030)}丙`;
  it('groups only the conflicting suggestions of an over-long paragraph; the rest stay acceptable', () => {
    const cards = organize(long, [issue(0, '甲中中中中', '首', 'redundant-word'), issue(1, '甲', '首'), issue(2, '乙', '尾')]);
    expect(cards.map(card => [card.originalText, card.suggestedText, card.members?.map(member => member.candidateIndex)])).toEqual([
      ['甲中中中中', '甲中中中中', [0, 1]], ['乙', '尾', undefined]]);
    expect(cards[0]!.manualReason).toContain('冲突');
    expect(cards[0]!.title).toBe('同一处 2 条建议');
    expect(batchAcceptCandidates({ issues: cards, accepted: [], ignored: [] }).map(card => card.candidateIndex)).toEqual([2]);
  });

  it('joins suggestions that conflict only through another one', () => {
    const cards = organize(long, [issue(0, '甲中中', '甲'), issue(1, '甲中中中', '甲中XX'), issue(2, '甲中中中中', '甲中中YY'), issue(3, '乙', '尾')]);
    expect(cards.map(card => card.members?.map(member => member.candidateIndex) ?? card.candidateIndex)).toEqual([[0, 1, 2], 3]);
    expect(cards[0]!.originalText).toBe('甲中中中中');
  });

  it('shows one card for the same change suggested by several rules in an over-long paragraph', () => {
    const cards = organize(long, [issue(0, '甲中', '首中'), issue(1, '甲', '首', 'redundant-word'), issue(2, '乙', '尾')]);
    expect(cards.map(card => [card.candidateIndex, card.originalText, card.suggestedText, card.manualReason])).toEqual([
      [0, '甲中', '首中', undefined], [2, '乙', '尾', undefined]]);
  });

  it('splits a paragraph whose merged result alone would exceed the write limit', () => {
    const cards = organize(`甲${'中'.repeat(1998)}乙`, [issue(0, '甲', '首'.repeat(40)), issue(1, '乙', '尾'.repeat(40))]);
    expect(cards.map(card => [card.candidateIndex, card.members, card.manualReason])).toEqual([[0, undefined, undefined], [1, undefined, undefined]]);
  });

  it('keeps one whole-paragraph conflict card in a paragraph of ordinary length', () => {
    const cards = organize('应当办理此事。', [issue(0, '应当', '必须'), issue(1, '应当', '可以'), issue(2, '此事', '该事')]);
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ originalText: '应当办理此事。', title: '本段 3 条建议' });
    expect(cards[0]!.manualReason).toContain('冲突');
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

describe('numbering cards (2.1.59)', () => {
  it('places an automatic-number change at its line and never merges it', () => {
    const text = '投资后评价工作总体情况\n国风投项目由\n存在问题';
    const change = { ...issue(0, '二、存在问题', '（二）存在问题', 'official-format'),
      numberingChange: { line: 3, oldLabel: '二、', newLabel: '（二）', rest: '存在问题' } };
    const cards = organize(text, [change, issue(1, '存在问题', '存在的问题'), issue(2, '国风投项目由', '国风投项目由于')]);
    expect(cards.map((card) => card.candidateIndex)).toEqual([2, 0, 1]);
    expect(cards[1]).toEqual(change);
    expect(batchAcceptCandidates({ issues: cards, accepted: [], ignored: [] }).map((card) => card.candidateIndex)).toEqual([2, 1]);
  });

  it('keeps the live-check flag on a merged paragraph card', () => {
    const text = '合规原则：依法办理。';
    const cards = organize(text, [{ ...issue(0, '合规原则', '（一）合规原则', 'official-format'), numberingGuard: true },
      issue(1, '依法办理', '依法处理')]);
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ numberingGuard: true, suggestedText: '（一）合规原则：依法处理。' });
  });
});

// 2026-11-11 用户同意：写入前检查必然拒绝的建议，出卡时就标为需手动（S3、S7 实测先显示「接受」）。
describe('suggestions known to need manual handling when shown', () => {
  const text = '正文甲\n表头\n栏名\n正文乙\n编号段\n正文丙\n正文丁';
  const structure = { tableLines: [2, 3], numberedLines: [5] };
  const mark = (issues: PresentedIssue[], known = structure) => markStructuralManual(organize(text, issues), text, known);

  it('marks a cross-paragraph change that touches a table or a numbered paragraph', () => {
    const cards = mark([issue(0, '表头\n栏名', '表头栏名'), issue(1, '正文乙\n编号段', '正文乙编号段'), issue(2, '正文丙\n正文丁', '正文丙正文丁')]);
    expect(cards.map(card => card.manualReason)).toEqual([
      '这条修改涉及表格，自动修改可能破坏表格结构，请在 WPS 中手动修改。',
      '这条修改涉及自动编号的段落，自动修改可能打乱编号，请在 WPS 中手动修改。',
      undefined]);
    expect(cards[2]!.boundaryReview).toBe(true);
    expect(batchAcceptCandidates({ issues: cards, accepted: [], ignored: [] }).map(card => card.candidateIndex)).toEqual([2]);
  });

  it('reports the table first when both apply to the same lines, like the write gate', () => {
    const [card] = mark([issue(0, '栏名\n正文乙\n编号段', '栏名正文乙编号段')]);
    expect(card!.manualReason).toContain('表格');
  });

  it('leaves single-paragraph changes inside a table acceptable', () => {
    const [card] = mark([issue(0, '栏名', '栏目名')]);
    expect(card!.manualReason).toBeUndefined();
  });

  it('marks a change to an automatic number that sits in a table', () => {
    const change = { ...issue(0, '一、表头', '二、表头', 'official-format'),
      numberingChange: { line: 2, oldLabel: '一、', newLabel: '二、', rest: '表头' } };
    const outside = { ...issue(1, '一、编号段', '二、编号段', 'official-format'),
      numberingChange: { line: 5, oldLabel: '一、', newLabel: '二、', rest: '编号段' } };
    const cards = mark([change, outside]);
    expect(cards.map(card => card.manualReason)).toEqual(['这组编号在表格中，自动修改可能破坏表格，请在 WPS 中手动修改。', undefined]);
  });

  it('changes nothing when the structure is unknown and keeps existing manual reasons', () => {
    const issues = [issue(0, '表头\n栏名', '表头栏名'), issue(1, '不存在', '替换')];
    const plain = organize(text, issues);
    expect(markStructuralManual(plain, text, { tableLines: null, numberedLines: null })).toBe(plain);
    expect(mark(issues)[1]!.manualReason).toContain('[source-not-found]');
  });
});
