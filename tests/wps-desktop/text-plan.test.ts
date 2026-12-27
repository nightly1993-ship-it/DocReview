import { describe, expect, it } from 'vitest';

import { applyDesktopLayout } from '../../wps-desktop/src/layout/layout-apply';
import { planTextEdits, type PlanParagraph } from '../../wps-desktop/src/layout/text-plan';
import type { WpsRuntime } from '../../wps-desktop/src/host/wps-runtime';

const p = (text: string, patch: Partial<PlanParagraph> = {}): PlanParagraph => ({ text: `${text}\r`, inTable: false, numbered: false, ...patch });
const blank = (spaces = '') => p(spaces);

describe('planTextEdits (extension apply-path text steps)', () => {
  it('removes blank lines above the title, fixes the signature block and trims spaces', () => {
    const paragraphs = [
      blank(), blank('  '),
      p('关于开展桌面版综合测试的通知'), p('各部门：'), p('　　为做好测试工作，现通知如下。'),
      blank(), p('特此通知。'),
      blank(),
      p('某某办公室   '), blank(), p('  2026年10月19日 '), p('（联系人：张三）  '),
    ];
    const plan = planTextEdits(paragraphs);
    expect(plan.summary).toMatchObject({
      titleBlanks: 2, titleGapInserted: 1, titleGapRemoved: 0, closingBlanks: 1, signatureBlanksRemoved: 1, signatureMarksInserted: 2,
      signatureBlocks: { found: 1, compliant: 0, skipped: 0 }, trimmedLines: 3, leadingCleared: 1,
    });
    expect(plan.expectedTexts).toEqual([
      '关于开展桌面版综合测试的通知\r', '\r', '各部门：\r', '为做好测试工作，现通知如下。\r', '特此通知。\r',
      '\r', '\r', '\r', '某某办公室\r', '2026年10月19日\r', '（联系人：张三）\r',
    ]);
    // Bottom-up order: the first edit touches the last paragraph.
    expect(plan.edits[0]).toMatchObject({ at: 11 });
  });

  it('keeps the three lines nearest the body when the signature gap is too wide', () => {
    const paragraphs = [p('标题'), blank(), p('正文内容。'), blank(), blank(), blank(), blank(), blank(), p('某某办公室'), p('2026年10月19日')];
    const plan = planTextEdits(paragraphs);
    expect(plan.edits.filter((edit) => edit.kind === 'delete-paragraph').map((edit) => edit.at)).toEqual([7, 6]);
    expect(plan.expectedTexts).toEqual(['标题\r', '\r', '正文内容。\r', '\r', '\r', '\r', '某某办公室\r', '2026年10月19日\r']);
  });

  it('reports a compliant block and leaves it alone', () => {
    const plan = planTextEdits([p('标题'), blank(), p('正文。'), blank(), blank(), blank(), p('某某办公室'), p('2026年10月19日')]);
    expect(plan.edits).toEqual([]);
    expect(plan.summary.signatureBlocks).toEqual({ found: 1, compliant: 1, skipped: 0 });
  });

  it('does not touch numbered paragraphs, tables, or a block crossing a table', () => {
    const plan = planTextEdits([
      p('标题'), p('  编号段落', { numbered: true }), p('  表内文字\r\u0007', { inTable: true }),
      p('正文。'), p('表', { inTable: true }), p('某某办公室'), p('2026年10月19日'),
    ]);
    expect(plan.summary.signatureBlocks).toEqual({ found: 0, compliant: 0, skipped: 0 });
    expect(plan.edits).toEqual([]);
  });

  it('keeps blank lines above an ordinal first line (not a title)', () => {
    const plan = planTextEdits([blank(), p('一、总体要求'), p('正文。')]);
    expect(plan.summary).toMatchObject({ titleBlanks: 0, titleGapInserted: 0, titleGapRemoved: 0 });
  });

  it('leaves exactly one blank line between the title and the recipient or body', () => {
    const removed = planTextEdits([p('关于测试的通知'), blank(), blank(' '), blank(), p('各部门：'), p('正文。')]);
    expect(removed.summary).toMatchObject({ titleGapInserted: 0, titleGapRemoved: 2 });
    expect(removed.expectedTexts).toEqual(['关于测试的通知\r', '\r', '各部门：\r', '正文。\r']);
    expect(planTextEdits([p('关于测试的通知'), blank(), p('各部门：')]).edits).toEqual([]);
  });

  it('measures the gap below the last line of a multi-line title', () => {
    const plan = planTextEdits([p('关于开展桌面版综合测试工作'), p('有关事项的通知'), p('各部门：'), p('正文。')]);
    expect(plan.edits).toEqual([{ kind: 'insert-marks', at: 2, count: 1 }]);
    expect(plan.expectedTexts.slice(0, 3)).toEqual(['关于开展桌面版综合测试工作\r', '有关事项的通知\r', '\r']);
  });

  it('does not split an auto-numbered paragraph to add the gap', () => {
    const plan = planTextEdits([p('关于测试的通知'), p('总体要求', { numbered: true }), p('正文。')]);
    expect(plan.summary.titleGapInserted).toBe(0);
    expect(plan.edits).toEqual([]);
  });

  it('removes attachment blanks, joins standalone 附件：, and normalizes punctuation/digits', () => {
    const plan = planTextEdits([
      p('关于测试的通知'),
      blank(),
      p('详见(https://example.com)通知,共２项。'),
      p('附件：'),
      blank(),
      p('  1.方案'),
      blank(),
      p('2.台账'),
      p('1.5亿元资金用于建设。'),
    ]);
    expect(plan.summary).toMatchObject({
      attachmentBlanksRemoved: 2,
      attachmentLeadJoined: 1,
      widthFixes: 4,
      leadingCleared: 1,
    });
    expect(plan.expectedTexts).toEqual([
      '关于测试的通知\r',
      '\r',
      '详见（https://example.com）通知，共2项。\r',
      '附件：1.方案\r',
      '2.台账\r',
      '1.5亿元资金用于建设。\r',
    ]);
  });
});

// ---------------------------------------------------------------------------
// Execution against a story model (paragraphs derived from the text)
// ---------------------------------------------------------------------------

/**
 * One chunk per story position. With `tracked`, a write keeps what it replaces as deleted revision
 * text: '' for a character, MARK for a paragraph mark (hidden, but still a paragraph end), as WPS does.
 */
const MARK = '\u0000mark';
function storyRuntime(initial: string, options: { brokenInsert?: boolean; tracked?: boolean } = {}) {
  const chunks = Array.from(initial);
  const show = (chunk: string) => (chunk === MARK ? '' : chunk);
  const between = (a: number, b: number) => chunks.slice(a, b).map(show).join('');
  const bounds = () => {
    const result: [number, number][] = [];
    let start = 0;
    chunks.forEach((chunk, at) => { if (chunk === '\r' || chunk === MARK) { result.push([start, at + 1]); start = at + 1; } });
    return result;
  };
  const range = (a: number, b: number) => ({
    get Text() { return between(a, b); },
    set Text(value: string) {
      const kept = options.tracked ? chunks.slice(a, b).map((chunk) => (chunk === '\r' || chunk === MARK ? MARK : '')) : [];
      chunks.splice(a, b - a, ...Array.from(options.brokenInsert && value.startsWith('\r') ? 'X' : value), ...kept);
    },
    Start: a, End: b,
    Fields: { Count: 0 }, ContentControls: { Count: 0 }, Tables: { Count: 0 },
    Font: {} as Record<string, unknown>, ParagraphFormat: {} as Record<string, unknown>,
    ListFormat: { ListType: 0, ListString: '' },
  });
  const document = {
    FullName: '/x/docreview-test-text.docx', TrackRevisions: options.tracked === true, Revisions: { Count: 0 },
    get Content() { return { Text: between(0, chunks.length) }; },
    Paragraphs: { get Count() { return bounds().length; }, Item: (i: number) => { const [a, b] = bounds()[i - 1]!; return { Range: range(a, b), Format: {} }; } },
    Sections: { Count: 1, Item: () => ({ PageSetup: {} }) },
    Range: (a: number, b: number) => range(a, b),
  };
  const runtime: WpsRuntime = {
    WpsApplication: () => ({ Build: 'fake', ActiveDocument: document as never } as never),
    CreateTaskPane: () => { throw new Error('unused'); },
    GetTaskPane: () => null,
    PluginStorage: { getItem: () => null, setItem: () => undefined },
  };
  return { runtime, text: () => between(0, chunks.length), paragraphs: () => bounds().length };
}

const DOC = '\r\r关于开展桌面版综合测试的通知\r各部门：\r  为做好测试工作，现通知如下。\r\r特此通知。\r\r某某办公室  \r\r 2026年10月19日 \r';
const quick = { pause: async () => undefined };

describe('applyDesktopLayout text phase', () => {
  it('executes the plan bottom-up and then writes formats', async () => {
    const { runtime, text } = storyRuntime(DOC);
    const result = await applyDesktopLayout(runtime, quick);
    expect(result.status).toBe('applied');
    expect(result.text).toMatchObject({ status: 'done', summary: { titleBlanks: 2, titleGapInserted: 1, closingBlanks: 1, signatureMarksInserted: 2, signatureBlanksRemoved: 1 } });
    expect(text()).toBe('关于开展桌面版综合测试的通知\r\r各部门：\r为做好测试工作，现通知如下。\r特此通知。\r\r\r\r某某办公室\r2026年10月19日\r');
  });

  it('stops and reports failure when a write does not read back as planned', async () => {
    const { runtime } = storyRuntime(DOC, { brokenInsert: true });
    const result = await applyDesktopLayout(runtime, quick);
    expect(result.status).toBe('failed');
    expect(result.text?.status).toBe('failed');
  });

  it('runs with track changes on: deleted paragraphs stay hidden in Paragraphs and are skipped', async () => {
    const { runtime, text, paragraphs } = storyRuntime(DOC, { tracked: true });
    const result = await applyDesktopLayout(runtime, quick);
    expect(result.status).toBe('applied');
    expect(result.text).toMatchObject({ status: 'done', summary: { titleBlanks: 2, closingBlanks: 1, signatureBlanksRemoved: 1 } });
    expect(text()).toBe('关于开展桌面版综合测试的通知\r\r各部门：\r为做好测试工作，现通知如下。\r特此通知。\r\r\r\r某某办公室\r2026年10月19日\r');
    // The deleted blank lines are still paragraphs in WPS, only hidden.
    expect(paragraphs()).toBeGreaterThan(text().split('\r').length - 1);
  });

  it('skips the text steps when deleted revision text sits inside a paragraph it would edit', async () => {
    const { runtime, text } = storyRuntime(DOC, { tracked: true });
    // An earlier tracked edit leaves hidden deleted text inside the signature line.
    const document = runtime.WpsApplication().ActiveDocument as unknown as { Range(a: number, b: number): { Text: string } };
    const at = DOC.indexOf('某某');
    document.Range(at, at + 1).Text = '某';
    const result = await applyDesktopLayout(runtime, quick);
    expect(result.text).toMatchObject({ status: 'skipped', reason: 'structure' });
    expect(text()).toBe(DOC);
  });

  it('does nothing to text when the document already complies', async () => {
    const compliant = '关于开展桌面版综合测试的通知\r\r各部门：\r为做好测试工作。\r特此通知。\r\r\r\r某某办公室\r2026年10月19日\r';
    const { runtime, text } = storyRuntime(compliant);
    const result = await applyDesktopLayout(runtime, quick);
    expect(result).toMatchObject({ status: 'applied', text: { status: 'none' } });
    expect(text()).toBe(compliant);
  });

  it('executes attachment join, attachment blank removal, width fixes and run-in heading split end-to-end', async () => {
    const doc = '关于测试的通知\r\r一、总体要求。详见(https://example.com)通知,共２项。\r附件：\r\r  1.方案\r\r2.台账\r';
    const { runtime, text } = storyRuntime(doc);
    const result = await applyDesktopLayout(runtime, quick);
    expect(result).toMatchObject({
      status: 'applied',
      text: { status: 'done', summary: { attachmentBlanksRemoved: 2, attachmentLeadJoined: 1, widthFixes: 4, leadingCleared: 1 } },
    });
    expect(text()).toBe('关于测试的通知\r\r一、总体要求。详见（https://example.com）通知，共2项。\r附件：1.方案\r2.台账\r');
  });

  it('marks closing blocks with >=4 blanks as skipped and treats NBSP/markerOnly as barriers (A-13)', () => {
    const plan = planTextEdits([
      { text: '关于通知\r', inTable: false, numbered: false },
      { text: '正文。\r', inTable: false, numbered: false },
      { text: '\r', inTable: false, numbered: false },
      { text: '\r', inTable: false, numbered: false },
      { text: '\r', inTable: false, numbered: false },
      { text: '\r', inTable: false, numbered: false },
      { text: '特此通知。\r', inTable: false, numbered: false },
      { text: '\r', inTable: false, numbered: false },
      { text: '\r', inTable: false, numbered: false },
      { text: '\r', inTable: false, numbered: false },
      { text: '某某单位\r', inTable: false, numbered: false },
      { text: '2026年10月19日\r', inTable: false, numbered: false },
    ]);
    expect(plan.summary.signatureBlocks.skipped).toBe(1);
    expect(plan.summary.signatureBlocks.compliant).toBe(0);

    const barrierPlan = planTextEdits([
      { text: '关于通知\r', inTable: false, numbered: false },
      { text: '\u00a0\r', inTable: false, numbered: false },
      { text: '\u000f\r', inTable: false, numbered: false },
      { text: '正文。\r', inTable: false, numbered: false },
    ]);
    expect(barrierPlan.summary.titleGapInserted).toBe(0);
    expect(barrierPlan.summary.titleBlanks).toBe(0);

    const unknownPlan = planTextEdits([
      { text: '\r', inTable: false, numbered: false, numberingUnknown: true },
      { text: '关于通知\r', inTable: false, numbered: false },
    ]);
    expect(unknownPlan.summary.titleBlanks).toBe(0);
  });
});
