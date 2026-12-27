import { describe, expect, it } from 'vitest';

import { runSelfTest, summarizeSelfTest } from '../../wps-desktop/src/debug/self-test';
import { createMockReviewer } from '../../wps-desktop/src/model/mock-reviewer';
import { buildLayoutReport } from '../../src/layout/report';
import type { WpsRuntime } from '../../wps-desktop/src/host/wps-runtime';
import { FakeDocument, type FakeDocumentOptions } from './fake-wps';

// Word-style text: paragraphs end with \r; each table cell ends with \r\u0007 and each row with \r\u0007.
const HEAD = '关于开展桌面版综合测试的通知\r各部门：\r';
const TAIL = '特此通知。\r\r\r\r某某办公室\r2026年10月19日\r';

function corpus(): Record<string, FakeDocumentOptions> {
  const tableText = '部门\r\u0007要求\r\u0007\r\u0007办公室\r\u0007按排专人提交文挡\r\u0007\r\u0007财务部\r\u0007贯切执行\r\u0007\r\u0007';
  const tablePrefix = `${HEAD}下表列出各部门测试文挡的提交要求。\r`;
  const mixedText = `${HEAD}请各部门认真学习贯切文件精神。\r测试文挡已于2026年10月19日印发。\r${TAIL}`;
  const bold = mixedText.indexOf('认真学习');
  const field = mixedText.indexOf('2026年10月19日印发');
  return {
    '/c/docreview-test-1-plain.docx': {
      text: `${HEAD}为检验桌面版功能，现将本次测试文挡的有关事项通知如下。\r请各部门认真学习贯切文件精神，按排专人负责。\r既使工作繁忙，也要按时完成。\r${TAIL}`,
    },
    '/c/docreview-test-2-table.docx': {
      text: `${tablePrefix}${tableText}请认真部暑落实。\r${TAIL}`,
      tables: [[tablePrefix.length, tablePrefix.length + tableText.length]],
    },
    '/c/docreview-test-3-revisions.docx': {
      // The deleted revision 被删除的 occupies positions but reads as nothing (WPS 12.1).
      text: `${HEAD}本次测试新增的文挡由办公室统一印发。\r请各部门认真学习贯切文件精神。\r${TAIL}`,
      hiddenCodes: [{ at: HEAD.length + 7, count: 4 }],
      revisions: 2,
    },
    '/c/docreview-test-5-mixed.docx': {
      text: mixedText,
      otherFont: [[bold, bold + 4]],
      fields: [[field, field + 11]],
    },
  };
}

function corpusRuntime(documents: Record<string, FakeDocumentOptions>) {
  const docs = Object.entries(documents).map(([fullName, options]) => new FakeDocument({ ...options, fullName }));
  let active: FakeDocument | null = docs[0] ?? null;
  const runtime: WpsRuntime = {
    WpsApplication: () => ({
      Build: 'fake',
      get ActiveDocument() { return active?.asWps() ?? null; },
      Documents: {
        Count: docs.length,
        Item: (index: number) => ({ ...docs[index - 1]!.asWps(), Activate: () => { active = docs[index - 1]!; } }),
      },
    } as never),
    CreateTaskPane: () => { throw new Error('unused'); },
    GetTaskPane: () => null,
    PluginStorage: { getItem: () => null, setItem: () => undefined },
  };
  return { runtime, docs, activeName: () => active?.options.fullName ?? null };
}

describe('self-test over the synthetic corpus (simulated WPS text model)', () => {
  it('reviews and accepts the corpus documents with the expected guards', async () => {
    const { runtime, docs, activeName } = corpusRuntime(corpus());
    const results = await runSelfTest({
      runtime,
      reviewer: createMockReviewer(activeName),
      readLayout: async () => buildLayoutReport({}),
      pause: async () => undefined,
    });
    const byName = Object.fromEntries(results.map((result) => [result.name, result]));

    // Plain: three paragraphs of typos; the two in one paragraph form one merged card.
    expect(byName['docreview-test-1-plain.docx']).toMatchObject({
      activated: true, typosBefore: 4, typosAfter: 0,
      review: { phase: 'ready', cards: 4, manual: 1 },
      reveals: { tried: 3, selected: 3 },
      accepts: { tried: 3, verified: 3, locked: false },
    });
    expect(docs[0]!.text).toContain('请各部门认真学习贯彻文件精神，安排专人负责。');

    // Table: the paragraph before the table and after it are fixed; cells are refused as structure.
    const table = byName['docreview-test-2-table.docx']!;
    expect(table.typosBefore).toBe(5);
    expect(table.typosAfter).toBe(3);
    expect(table.accepts?.outcomes['refused:complex-structure']).toBe(2);
    // Jumps are read-only, so cells can be selected even where writes are refused.
    expect(table.reveals?.selected).toBe(table.reveals?.tried);
    expect(docs[1]!.text).toContain('部门\r\u0007要求\r\u0007\r\u0007办公室\r\u0007按排专人提交文挡');

    // Existing revisions: writes go through around the hidden deleted text, no lock.
    const revisions = byName['docreview-test-3-revisions.docx']!;
    expect(revisions.accepts).toMatchObject({ verified: revisions.accepts?.tried, locked: false });
    expect(revisions.typosAfter).toBe(0);

    // Mixed formatting and a field: the minimal one-character spans avoid both.
    expect(byName['docreview-test-5-mixed.docx']).toMatchObject({ typosBefore: 2, typosAfter: 0, accepts: { locked: false } });
    expect(docs[3]!.text).toContain('2026年10月19日印发');
  });

  it('skips real documents entirely', async () => {
    const { runtime, docs, activeName } = corpusRuntime({ '/x/关于审议公司议案.docx': { text: `${HEAD}文挡\r` } });
    const results = await runSelfTest({ runtime, reviewer: createMockReviewer(activeName), readLayout: async () => buildLayoutReport({}), pause: async () => undefined });
    expect(results).toEqual([]);
    expect(docs[0]!.writes).toBe(0);
  });

  it('summarizes one line per document and flags leftovers', () => {
    const apply = { status: 'applied', reason: null, paragraphs: 7, blanks: 4, skippedTables: 0, ms: 120, text: 'done', numberFonts: 0, numberFontsFailed: 0,
      titleBlanks: 2, titleGap: 1, closingBlanks: 1, signatureMarks: 2, signatureBlanks: 1, trimmed: 3, leading: 1 };
    const summary = summarizeSelfTest([
      { name: 'docreview-test-8-spacing.docx', activated: true, typosBefore: 1, typosAfter: 0, apply, afterApply: { problems: [], uncertain: [], passed: 14 } },
      { name: 'docreview-test-2-table.docx', activated: true, typosBefore: 2, typosAfter: 1, apply, afterApply: { problems: ['缩进'], uncertain: [], passed: 13 } },
      { name: 'docreview-test-3-table.docx', activated: true, typosBefore: 3, typosAfter: 3,
        accepts: { tried: 2, verified: 0, outcomes: { 'refused:complex-structure': 2 }, ms: 5, locked: false },
        apply: { ...apply, status: 'refused', reason: 'revisions', text: null }, afterApply: { problems: ['缩进'], uncertain: [], passed: 13 } },
    ]);
    expect(summary.split('\n')).toEqual([
      '共 3 份，异常 1 份，按设计拦下 1 份',
      '✓ 8-spacing 错字1→0 套用applied 文本done(上2 下1 结1 落+2-1 空3/1) 120ms 复查符合',
      '✗ 2-table 错字2→1 套用applied 文本done(上2 下1 结1 落+2-1 空3/1) 120ms 复查缩进',
      '○ 3-table 错字3→3 接受0/2 套用refused:revisions 文本-(上2 下1 结1 落+2-1 空3/1) 120ms 复查缩进 （按设计拦下）',
    ]);
  });
});
