import { describe, expect, it } from 'vitest';

import { buildLayoutView, layoutDiagnostics } from '../../src/ui/layout-view';
import { readDesktopLayout, readParagraph, readSection } from '../../wps-desktop/src/layout/layout-reader';
import {
  evaluateLiveLayout,
  type LayoutParagraphInput,
  type LayoutRunInput,
  type NativeParagraphProps,
  type NativeRunProps,
} from '../../wps-desktop/src/layout/live-rules';
import type { WpsRuntime } from '../../wps-desktop/src/host/wps-runtime';

// ---------------------------------------------------------------------------
// Rules (native units: 1/20 pt, 1/100 character, alignment 1 left 2 centre 3 right 4 justify)
// ---------------------------------------------------------------------------

const base: NativeParagraphProps = {
  horizontal_align_mode: 4, first_line_indent_chars: 200, first_line_indent_abs: 0,
  left_indent_chars: 0, left_indent_abs: 0,
  line_spacing: { rule: 'exact', value: 560 }, para_margin_before: 0, para_margin_after: 0,
  para_margin_before_auto: false, para_margin_after_auto: false, para_lineunit_margin_before: 0,
  para_lineunit_margin_after: 0, widow_control: false, keep_next: false, keep_lines: false,
  page_break_before: false, right_indent_chars: 0, right_indent_abs: 0,
};
const run: NativeRunProps = { font_size_normal: 320, spacing: 0, character_scale: 100, font_color: null, bold: false };
interface ParaPatch { run?: Partial<NativeRunProps>; eastFont?: string; asciiFont?: string; inTable?: boolean; listLabel?: string; numberingUnknown?: boolean; runs?: LayoutRunInput[] }
const para = (text: string, patch: ParaPatch = {}, props: Partial<NativeParagraphProps> = {}): LayoutParagraphInput => ({
  text: `${text}\r`, inTable: patch.inTable ?? false, props: { ...base, ...props },
  runs: patch.runs ?? (text.trim() === '' ? [] : [{
    content: text, props: { ...run, ...patch.run }, eastFont: patch.eastFont ?? '仿宋_GB2312', asciiFont: patch.asciiFont ?? '仿宋_GB2312',
  }]),
  ...(patch.listLabel === undefined ? {} : { listLabel: patch.listLabel }),
  ...(patch.numberingUnknown === true ? { numberingUnknown: true } : {}),
});
const blank = () => para('', {}, {});
const goodDocument = (): LayoutParagraphInput[] => [
  para('关于开展桌面版核稿测试的通知', { run: { ...run, font_size_normal: 440 }, eastFont: '方正小标宋简体' }, { horizontal_align_mode: 2, first_line_indent_chars: 0 }),
  para('各部门：', {}, { horizontal_align_mode: 4, first_line_indent_chars: 0 }),
  para('为检验桌面版核稿功能，现将有关事项通知如下。'),
  para('一、总体要求', { eastFont: '黑体' }, { horizontal_align_mode: 4 }),
  para('（一）工作目标', { eastFont: '楷体_GB2312' }, { horizontal_align_mode: 4 }),
  para('请各部门认真学习贯彻文件精神。'),
  para('特此通知。'),
  blank(), blank(), blank(),
  para('某某办公室', {}, { horizontal_align_mode: 3, first_line_indent_chars: 0, right_indent_chars: 500 }),
  para('2026年10月19日', {}, { horizontal_align_mode: 3, first_line_indent_chars: 0, right_indent_chars: 400 }),
];
const a4 = { pageWidth: 210, pageHeight: 297, top: 37, bottom: 35, left: 28, right: 26, columns: 1 };

const byId = (items: ReturnType<typeof evaluateLiveLayout>) => new Map(items.map((item) => [item.id, item]));

describe('desktop live layout rules', () => {
  it('passes a document that follows GB/T 9704 baselines', () => {
    const items = byId(evaluateLiveLayout({ paragraphs: goodDocument(), sections: [a4], pages: 1, elapsedMs: 12 }));
    for (const id of ['live-font', 'live-size', 'live-spacing', 'live-scaling', 'live-color', 'live-indent', 'live-alignment', 'live-line', 'live-before', 'live-after', 'live-widow', 'live-sections']) {
      expect([id, items.get(id)?.status]).toEqual([id, 'match']);
    }
    expect(items.get('live-title-spacing')?.observed).toBe('标题前空0行');
    expect(items.get('live-signature-spacing')).toMatchObject({ status: 'match', observed: '正文后空3行；落款内空0行；结束语前空0行' });
    expect(items.get('live-state')?.observed).toBe('本次复查9段；复用0段；空段3；隐藏修订0字；读取12ms；队列空闲');
  });

  it('flags deviations with paragraph numbers and keeps texts out of the findings', () => {
    const paragraphs = goodDocument();
    paragraphs[2] = para('为检验桌面版核稿功能，现将有关事项通知如下。', { run: { ...run, font_size_normal: 300 }, eastFont: '宋体' }, { line_spacing: { rule: 'other', value: 240 } });
    const items = byId(evaluateLiveLayout({ paragraphs, sections: [{ ...a4, top: 25.4 }], elapsedMs: 1 }));
    expect(items.get('live-size')).toMatchObject({ status: 'mismatch', observed: expect.stringContaining('不符段号3') });
    expect(items.get('live-font')?.status).toBe('mismatch');
    expect(items.get('live-line')?.details?.[0]).toMatchObject({ paragraph: 3, status: 'mismatch', observed: '非固定或未知 / 原始值 240' });
    expect(items.get('live-sections')?.status).toBe('mismatch');
    expect(JSON.stringify([...items.values()])).not.toContain('为检验桌面版');
  });

  it('skips table paragraphs and treats unreadable values as unconfirmed', () => {
    const paragraphs = goodDocument();
    paragraphs.splice(3, 0, para('表格内文字', { inTable: true, eastFont: '宋体' }));
    paragraphs[2] = para('为检验桌面版核稿功能，现将有关事项通知如下。', { run: { ...run, font_size_normal: undefined } });
    const items = byId(evaluateLiveLayout({ paragraphs, sections: [a4], elapsedMs: 1 }));
    expect(items.get('live-font')?.observed).toContain('表格跳过1段');
    expect(items.get('live-font')?.status).toBe('match');
    expect(items.get('live-size')).toMatchObject({ status: 'unchecked', observed: expect.stringContaining('无法确认1段') });
  });

  it('checks blank lines above the title and around the signature block', () => {
    const paragraphs = [blank(), ...goodDocument()];
    paragraphs.splice(8, 1);
    const items = byId(evaluateLiveLayout({ paragraphs, sections: [a4], elapsedMs: 1 }));
    expect(items.get('live-title-spacing')).toMatchObject({ status: 'mismatch', observed: '标题前空1行' });
    expect(items.get('live-signature-spacing')).toMatchObject({ status: 'mismatch', observed: '正文后空2行；落款内空0行；结束语前空0行' });
  });

  it('checks one blank line below the (multi-line) title', () => {
    const missing = byId(evaluateLiveLayout({ paragraphs: goodDocument(), sections: [a4], elapsedMs: 1 }));
    expect(missing.get('live-title-gap')).toMatchObject({ status: 'mismatch', observed: '标题后空0行' });
    const view = buildLayoutView({ templateVersion: 'GBT-9704-2012', unit: 'pt', items: [...missing.values()] });
    expect(view.problems.find((item) => item.label === '标题下方空行')?.problem).toBe('标题与正文之间空 0 行（应为 1 行）');

    const twoLines = goodDocument();
    twoLines.splice(0, 1, para('关于开展桌面版核稿测试工作'), para('有关事项的通知'), blank());
    expect(byId(evaluateLiveLayout({ paragraphs: twoLines, sections: [a4], elapsedMs: 1 })).get('live-title-gap'))
      .toMatchObject({ status: 'match', observed: '标题后空1行' });

    const surplus = goodDocument();
    surplus.splice(1, 0, blank(), blank());
    expect(byId(evaluateLiveLayout({ paragraphs: surplus, sections: [a4], elapsedMs: 1 })).get('live-title-gap')?.status).toBe('mismatch');
  });

  it('uses automatic number labels for heading levels and leaves unknown labels unchecked', () => {
    const paragraphs = goodDocument();
    paragraphs[3] = para('总体要求', { listLabel: '一、', eastFont: '黑体' }, { horizontal_align_mode: 1 });
    paragraphs[4] = para('工作目标', { listLabel: '甲.', eastFont: '黑体' }, { horizontal_align_mode: 1 });
    const items = byId(evaluateLiveLayout({ paragraphs, sections: [a4], elapsedMs: 1 }));
    expect(items.get('live-numbering')?.observed).toBe('编号2段；层级未知1；重启0；疑似重复0；疑似跳号0；计数未知2');
    expect(items.get('live-font')?.status).toBe('unchecked');
  });

  it('produces findings the shared layout view understands', () => {
    const paragraphs = goodDocument();
    paragraphs[5] = para('请各部门认真学习贯彻文件精神。', {}, { horizontal_align_mode: 1 });
    const live = evaluateLiveLayout({ paragraphs, sections: [a4], elapsedMs: 5 });
    const view = buildLayoutView({ templateVersion: 'GBT-9704-2012', unit: 'pt', items: live });
    expect(view.source).toBe('live');
    expect(view.problems.map((item) => item.label)).toContain('对齐方式');
    expect(view.problems.find((item) => item.label === '对齐方式')?.rows[0]?.paragraph).toBe(6);
    const diagnostics = layoutDiagnostics({ templateVersion: 'GBT-9704-2012', unit: 'pt', items: live });
    expect(diagnostics).toMatchObject({ source: 'live', live: { state: { checked: 9, readMs: 5, idle: true } } });
  });

  it('checks run-in heading split, heading bold, table caption, attachments, width fixes and sequence continuity', () => {
    const paragraphs: LayoutParagraphInput[] = [
      para('2026年10月经营分析', { run: { font_size_normal: 440 }, eastFont: '方正小标宋简体', asciiFont: '方正小标宋简体' }, { horizontal_align_mode: 2, first_line_indent_chars: 0 }),
      para('月报', { run: { font_size_normal: 440 }, eastFont: '方正小标宋简体' }, { horizontal_align_mode: 2, first_line_indent_chars: 0 }),
      para('（内部资料）', {}, { horizontal_align_mode: 4 }),
      para('各成员单位：', {}, { horizontal_align_mode: 4, first_line_indent_chars: 0 }),
      para('一、总体要求。详见(https://example.com)通知,共２项。', {
        runs: [
          { content: '一、总体要求。', at: 0, props: { ...run, bold: false }, eastFont: '黑体', asciiFont: '黑体' },
          { content: '详见(https://example.com)通知,共２项。', at: 7, props: { ...run, bold: false }, eastFont: '仿宋_GB2312', asciiFont: '仿宋_GB2312' },
        ],
      }, { horizontal_align_mode: 4 }),
      para('三、跳过二。', { eastFont: '黑体' }, { horizontal_align_mode: 4 }),
      para('1.重点事项。正文不加粗。', {
        runs: [
          { content: '1.重点事项。', at: 0, props: { ...run, bold: true }, eastFont: '仿宋_GB2312', asciiFont: '仿宋_GB2312' },
          { content: '正文不加粗。', at: 7, props: { ...run, bold: false }, eastFont: '仿宋_GB2312', asciiFont: '仿宋_GB2312' },
        ],
      }, { horizontal_align_mode: 4 }),
      para('表1：主要指标汇总', {}, { horizontal_align_mode: 2, first_line_indent_chars: 0 }),
      para('附件：1.方案', {}, { horizontal_align_mode: 4, left_indent_chars: 0, first_line_indent_chars: 0, left_indent_abs: 6 * 320, first_line_indent_abs: -4 * 320 }),
      blank(),
      para('2.台账', {}, { horizontal_align_mode: 4, left_indent_chars: 0, first_line_indent_chars: 0, left_indent_abs: 6 * 320, first_line_indent_abs: -1 * 320 }),
      para('1.5亿元投资用于基础建设。'),
    ];
    const items = byId(evaluateLiveLayout({ paragraphs, sections: [a4], elapsedMs: 3 }));
    expect(items.get('live-font')?.status).toBe('match');
    expect(items.get('live-alignment')?.status).toBe('match');
    expect(items.get('live-indent')?.status).toBe('match');
    expect(items.get('live-width')).toMatchObject({ status: 'mismatch', observed: expect.stringContaining('不符段号5') });
    expect(items.get('live-attachment-spacing')).toMatchObject({ status: 'mismatch', observed: '附件间空1行' });
    expect(items.get('live-sequence')).toMatchObject({ status: 'unchecked', observed: expect.stringContaining('跳号1处') });
  });

  it('checks font colors (auto/black match, red mismatch, undefined unchecked) and unknown-numbering blanks (W05)', () => {
    const paragraphs = goodDocument();
    paragraphs[2] = para('红字正文。', { run: { font_color: '#ff0000' } });
    paragraphs[7] = para('', { numberingUnknown: true });
    const items = byId(evaluateLiveLayout({ paragraphs, sections: [a4], elapsedMs: 1 }));
    expect(items.get('live-color')).toMatchObject({ status: 'mismatch', observed: expect.stringContaining('不符段号3') });
    expect(items.get('live-signature-spacing')).toMatchObject({ status: 'unchecked', observed: '落款区域空段编号状态无法确认' });

    const missing = goodDocument();
    missing[2] = para('未知颜色。', { run: { font_color: undefined } });
    expect(byId(evaluateLiveLayout({ paragraphs: missing, sections: [a4], elapsedMs: 1 })).get('live-color')?.status).toBe('unchecked');
  });

  it('handles repeated bare-domain queries linearly in widthFixes (A-09) and recognizes 议题 and markerOnly', async () => {
    const { widthFixes, endsWithDocumentType } = await import('../../wps-desktop/src/layout/live-rules');
    const hostile = 'a.com?x=1&'.repeat(350);
    const start = performance.now();
    widthFixes(hostile);
    expect(performance.now() - start).toBeLessThan(200);
    expect(endsWithDocumentType('关于调整分工的议题')).toBe(true);
    const withMarker = goodDocument();
    withMarker[7] = { ...blank(), text: '\u000f\r' };
    expect(byId(evaluateLiveLayout({ paragraphs: withMarker, sections: [a4], elapsedMs: 1 })).get('live-signature-spacing')?.status).not.toBe('match');
  });
});

// ---------------------------------------------------------------------------
// Reader: WPS desktop object model (Word-compatible units) → native units
// ---------------------------------------------------------------------------

interface FakePara { text: string; format?: Record<string, unknown>; font?: Record<string, unknown>; tables?: number; list?: { ListType: number; ListString: string } }

const wordFormat = {
  Alignment: 3, CharacterUnitFirstLineIndent: 2, FirstLineIndent: 0, LineSpacingRule: 4, LineSpacing: 28,
  SpaceBefore: 0, SpaceAfter: 0, SpaceBeforeAuto: 0, SpaceAfterAuto: false, LineUnitBefore: 0, LineUnitAfter: 0,
  WidowControl: 0, KeepWithNext: false, KeepTogether: 0, PageBreakBefore: false, CharacterUnitRightIndent: 0, RightIndent: 0,
};
const wordFont = { NameFarEast: '仿宋_GB2312', NameAscii: 'Times New Roman', Name: 'Times New Roman', Size: 16, Spacing: 0, Scaling: 100 };
const pageSetup = { PageWidth: 595.3, PageHeight: 841.9, TopMargin: 104.9, BottomMargin: 99.2, LeftMargin: 79.4, RightMargin: 73.7, TextColumns: { Count: 1 } };

function fakeParagraph(p: FakePara) {
  return {
    Format: { ...wordFormat, ...p.format },
    Range: {
      Text: p.text, Font: { ...wordFont, ...p.font }, Tables: { Count: p.tables ?? 0 },
      ListFormat: p.list ?? { ListType: 0, ListString: '' },
    },
  };
}

function fakeLayoutRuntime(paragraphs: FakePara[], options: { mutateDuringRead?: boolean } = {}): WpsRuntime {
  let text = paragraphs.map((p) => p.text).join('');
  let reads = 0;
  const document = {
    FullName: '/x/a.docx',
    get Content() { reads += 1; if (options.mutateDuringRead && reads > 1) text += 'x'; return { Text: text }; },
    Paragraphs: { Count: paragraphs.length, Item: (index: number) => fakeParagraph(paragraphs[index - 1]!) },
    Sections: { Count: 1, Item: () => ({ PageSetup: pageSetup }) },
    ComputeStatistics: () => 1,
  };
  return {
    WpsApplication: () => ({ Build: '12.1', ActiveDocument: document as never }),
    CreateTaskPane: () => { throw new Error('unused'); },
    GetTaskPane: () => null,
    PluginStorage: { getItem: () => null, setItem: () => undefined },
  };
}

describe('automatic number font', () => {
  const numberedDocument = (numberFont: LayoutParagraphInput['numberFont'], label = '一、', heading = '总体要求') => {
    const paragraphs = goodDocument();
    paragraphs[3] = { ...para(heading, { listLabel: label, eastFont: '黑体' }, { horizontal_align_mode: 1 }), numberFont };
    return byId(evaluateLiveLayout({ paragraphs, sections: [a4], elapsedMs: 1 }));
  };
  const hei = { east: '黑体', ascii: '黑体', size: 320 };

  it('passes when the list level sets the heading font at 16 pt', () => {
    expect(numberedDocument({ level: hei, mark: { east: '宋体', ascii: 'Calibri', size: 210 } }).get('live-number-font')).toMatchObject({
      status: 'match', observed: '序号1段；独立字体可读1段；不符0段；无法确认0段；正文匹配不代替序号检查',
    });
  });

  it('flags a level font that differs when the paragraph mark differs too, with the paragraph to locate', () => {
    const item = numberedDocument({ level: { east: '宋体', ascii: '宋体', size: 280 }, mark: { east: '宋体', ascii: 'Calibri', size: 210 } }).get('live-number-font')!;
    expect(item.status).toBe('mismatch');
    expect(item.details).toEqual([{ paragraph: 4, status: 'mismatch', observed: '编号级别宋体 14磅，段落标记宋体 10.5磅', expected: '黑体，16磅' }]);
    const view = buildLayoutView({ templateVersion: 'GBT-9704-2012', unit: 'pt', items: [...numberedDocument({
      level: { east: '宋体', ascii: '宋体', size: 280 }, mark: { east: '宋体', ascii: 'Calibri', size: 210 } }).values()] });
    expect(view.problems.find((entry) => entry.label === '编号字体')).toMatchObject({ problem: '1 处编号的字体或字号不符合', rows: [{ paragraph: 4 }] });
  });

  it('leaves a level that may be unset unconfirmed when the paragraph mark fits', () => {
    const item = numberedDocument({ level: { east: '宋体', ascii: 'Calibri', size: 200 }, mark: hei }).get('live-number-font')!;
    expect(item.status).toBe('unchecked');
    expect(item.details?.[0]).toMatchObject({ paragraph: 4, status: 'unchecked' });
  });

  it('uses the Latin font for ASCII labels and the level of the label', () => {
    const fang = { east: '宋体', ascii: '仿宋_GB2312', size: 320 };
    expect(numberedDocument({ level: fang }, '1.', '具体要求').get('live-number-font')?.status).toBe('match');
    expect(numberedDocument({ level: hei }, '（一）', '工作目标').get('live-number-font')?.status).toBe('unchecked');
    expect(numberedDocument(undefined).get('live-number-font')?.status).toBe('unchecked');
  });
});

describe('desktop layout reader', () => {
  it('converts Word units into the native units of the shared rules', () => {
    const input = readParagraph(fakeParagraph({ text: '正文。\r' }));
    expect(input).toMatchObject({
      text: '正文。\r', inTable: false,
      runs: [{ content: '正文。', eastFont: '仿宋_GB2312', asciiFont: 'Times New Roman', props: { font_size_normal: 320, spacing: 0, character_scale: 100 } }],
      props: {
        horizontal_align_mode: 4, first_line_indent_chars: 200, first_line_indent_abs: 0,
        line_spacing: { rule: 'exact', value: 560 }, para_margin_before_auto: false, para_margin_after_auto: false,
        widow_control: false, keep_lines: false,
      },
    });
    expect(input.listLabel).toBeUndefined();
  });

  it('marks mixed values unreadable and reads tables and list labels', () => {
    const mixed = readParagraph(fakeParagraph({ text: '混合\r', font: { Size: 9999999, NameFarEast: '' }, format: { Alignment: 4 } }));
    expect(mixed.runs[0]?.props.font_size_normal).toBeUndefined();
    expect(mixed.runs[0]?.eastFont).toBeUndefined();
    expect(mixed.props.horizontal_align_mode).toBe(5);
    expect(readParagraph(fakeParagraph({ text: '格\r\u0007', tables: 1 })).inTable).toBe(true);
    const listLevel = { Font: { NameFarEast: '黑体', NameAscii: '黑体', Size: 16 } };
    const numbered = {
      Format: { ...wordFormat }, Range: {
        Text: '总体要求\r', Font: { ...wordFont }, Tables: { Count: 0 }, End: 9,
        ListFormat: { ListType: 4, ListString: '一、', ListLevelNumber: 1, ListTemplate: { ListLevels: { Item: (n: number) => (n === 1 ? listLevel : undefined) } } },
      },
    };
    const document = { Range: (a: number, b: number) => ({ Font: a === 8 && b === 9 ? { NameFarEast: '宋体', NameAscii: 'Calibri', Size: 10.5 } : {} }) };
    expect(readParagraph(numbered, document).numberFont).toEqual({
      level: { east: '黑体', ascii: '黑体', size: 320 }, mark: { east: '宋体', ascii: 'Calibri', size: 210 },
    });
    expect(readParagraph(fakeParagraph({ text: '总体要求\r', list: { ListType: 2, ListString: '一、' } })).listLabel).toBe('一、');
  });

  it('converts Word Font.Color BGR integers and wdColorAutomatic without number() truncation', () => {
    expect(readParagraph(fakeParagraph({ text: '自动\r', font: { Color: -16777216 } })).runs[0]?.props.font_color).toBeNull();
    expect(readParagraph(fakeParagraph({ text: '白色\r', font: { Color: 0xffffff } })).runs[0]?.props.font_color).toBe('#ffffff');
    // BGR 0x0000ff = red (#ff0000)
    expect(readParagraph(fakeParagraph({ text: '红色\r', font: { Color: 0x0000ff } })).runs[0]?.props.font_color).toBe('#ff0000');
    expect(readParagraph(fakeParagraph({ text: '未知\r', list: { ListType: 9999999, ListString: '' } })).numberingUnknown).toBe(true);
  });

  it('excludes the paragraph mark when reading the text format', () => {
    // The whole paragraph reads mixed only because of the mark; the visible text is uniform.
    const paragraph = { Format: wordFormat, Range: { Text: '第1条。\r', Start: 10, End: 15, Font: { ...wordFont, NameFarEast: '', Size: 9999999 }, Tables: { Count: 0 }, ListFormat: { ListType: 0, ListString: '' } } };
    const ranges: [number, number][] = [];
    const document = { Range: (start: number, end: number) => { ranges.push([start, end]); return { Font: wordFont }; } };
    const input = readParagraph(paragraph, document);
    expect(ranges).toEqual([[10, 14]]);
    expect(input.runs).toEqual([{ content: '第1条。', props: { font_size_normal: 320, spacing: 0, character_scale: 100 }, eastFont: '仿宋_GB2312', asciiFont: 'Times New Roman' }]);
  });

  it('falls back to per-character runs merged by format, skipping whitespace', () => {
    const chars = [['请', 16], ['各', 16], [' ', 12], ['\u0013', 9999999], ['部', 22], ['门', 22], ['\u0015', 9999999], ['\r', 10]] as const;
    const visible = {
      Font: { ...wordFont, Size: 9999999 },
      Characters: { Count: chars.length, Item: (i: number) => ({ Text: chars[i - 1]![0], Font: { ...wordFont, Size: chars[i - 1]![1] } }) },
    };
    const paragraph = { Format: wordFormat, Range: { Text: '请各 部门\r', Start: 0, End: 6, Font: wordFont, Tables: { Count: 0 }, ListFormat: { ListType: 0, ListString: '' } } };
    const input = readParagraph(paragraph, { Range: () => visible });
    expect(input.runs.map((r) => [r.content, r.props.font_size_normal])).toEqual([['请各', 320], ['部门', 440]]);
    const items = evaluateLiveLayout({ paragraphs: [input], sections: [], elapsedMs: 0 });
    expect(items.find((item) => item.id === 'live-size')?.details?.[0]).toMatchObject({ status: 'mismatch', observed: '16磅、22磅' });
  });

  it('narrows field characters that span hidden code or end marks to the visible character', () => {
    // From the WPS Mac probe: '2' covers the field code before it (1–6), '日' the field end mark after it (6–8).
    const items = [
      { Text: '测', Start: 0, End: 1, Font: { ...wordFont, Size: 16 } },
      { Text: '2', Start: 1, End: 6, Font: { ...wordFont, Size: 9999999, NameFarEast: '' } },
      { Text: '日', Start: 6, End: 8, Font: { ...wordFont, Size: 9999999, NameFarEast: '' } },
      { Text: '印', Start: 8, End: 9, Font: { ...wordFont, Size: 16 } },
    ];
    const narrow: Record<string, { Text: string; Font: Record<string, unknown> }> = {
      '5-6': { Text: '2', Font: { ...wordFont, Size: 10.5, NameFarEast: '宋体' } },
      '6-7': { Text: '日', Font: { ...wordFont, Size: 10.5, NameFarEast: '宋体' } },
      '7-8': { Text: '\u0015', Font: { ...wordFont, Size: 9 } },
    };
    const visible = { Font: { ...wordFont, Size: 9999999 }, Characters: { Count: items.length, Item: (i: number) => items[i - 1] } };
    const document = { Range: (a: number, b: number) => (a === 0 && b === 9 ? visible : narrow[`${a}-${b}`] ?? { Text: '' }) };
    const paragraph = { Format: wordFormat, Range: { Text: '测2日印\r', Start: 0, End: 10, Font: wordFont, Tables: { Count: 0 }, ListFormat: { ListType: 0, ListString: '' } } };
    const input = readParagraph(paragraph, document);
    expect(input.runs.map((r) => [r.content, r.props.font_size_normal, r.eastFont])).toEqual([
      ['测', 320, '仿宋_GB2312'], ['2日', 210, '宋体'], ['印', 320, '仿宋_GB2312'],
    ]);
  });

  it('reads sections in millimetres', () => {
    const section = readSection({ PageSetup: pageSetup });
    expect(section.pageWidth).toBeCloseTo(210, 0);
    expect(section.top).toBeCloseTo(37, 0);
    expect(section.columns).toBe(1);
  });

  it('builds the full report: PageSetup cards plus live findings', async () => {
    const report = await readDesktopLayout(fakeLayoutRuntime([{ text: '各部门：\r', format: { Alignment: 0, CharacterUnitFirstLineIndent: 0 } }, { text: '正文。\r' }]),
      { pause: async () => undefined });
    const ids = report.items.map((item) => item.id);
    expect(ids).toEqual(expect.arrayContaining(['paper', 'page', 'live-font', 'live-sections', 'live-state']));
    expect(report.items.find((item) => item.id === 'paper')?.status).toBe('match');
    expect(buildLayoutView(report).source).toBe('live');
  });

  it('reports a document that changed during the read', async () => {
    const report = await readDesktopLayout(fakeLayoutRuntime([{ text: '正文。\r' }], { mutateDuringRead: true }), { pause: async () => undefined });
    expect(report.items.find((item) => item.id === 'live-state')?.observed).toBe('读取期间文档发生变化，请重新检查');
    expect(buildLayoutView(report).source).toBe('unavailable');
  });

  it('fails closed outside WPS', async () => {
    const report = await readDesktopLayout(null);
    expect(buildLayoutView(report).source).toBe('unavailable');
  });
});
