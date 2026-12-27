import { afterEach, describe, expect, it, vi } from 'vitest';
import { executeOneShotLayoutApply } from '../../src/wps/one-shot-layout-apply';
import { executeOneShotLiveLayoutRead } from '../../src/wps/one-shot-live-layout-read';
import applySource from '../../src/wps/one-shot-layout-apply.ts?raw';
import liveSource from '../../src/wps/one-shot-live-layout-read.ts?raw';

const buildFiles = ['index-pc.e0da7130.chunk.zh-CN.js', 'doc_application_pc.cb443fd7.chunk.zh-CN.js',
  'doc_rc_handler_pc.c5fd2823.chunk.zh-CN.js', 'uilManager_pc.eecedca4.chunk.zh-CN.js'];

afterEach(() => {
  delete (globalThis as { __docreviewLiveLayoutV2?: unknown }).__docreviewLiveLayoutV2;
  vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});

// One corpus, both paths (2.1.60: the saved-file check was removed).
// Under the 2026-12-02 rule, h1-h4, recipient, and body all use justify
// alignment (SetAlignment=4 / 两端对齐), so role classification and style
// expectations are verified separately.
type Role = 'title' | 'h1' | 'h2' | 'h3' | 'h4' | 'body';
type StyleExpectation = 'title' | 'h1' | 'h2' | 'h3' | 'plain-justify';
const CORPUS: [string, Role, StyleExpectation][] = [
  ['关于做好有关工作的通知', 'title', 'title'],
  ['(一)工作事项', 'h2', 'h2'],
  ['（二）具体安排', 'h2', 'h2'],
  ['十一、其他事项', 'h1', 'h1'],
  ['１．总体要求', 'h3', 'h3'],
  ['1.5亿元资金已全部到位。', 'body', 'plain-justify'],
  ['(3)细化分工', 'h4', 'plain-justify'],
  ['（４）检查落实', 'h4', 'plain-justify'],
  ['一百零一、附则', 'h1', 'h1'],
  ['现将有关事项通知如下。', 'body', 'plain-justify'],
];

const ordinalRegexes = (source: string): Record<'h1' | 'h2' | 'h3' | 'h4', RegExp> => {
  const pick = (label: 'h1' | 'h2' | 'h3' | 'h4'): RegExp => {
    const match = new RegExp(`\\/([^\\n]+)\\/u\\.test\\([^)]+\\)[^\\n]*'${label}'`, 'u').exec(source);
    expect(match?.[1], `${label} rule in source`).toBeDefined();
    return new RegExp(match![1]!, 'u');
  };
  return { h1: pick('h1'), h2: pick('h2'), h3: pick('h3'), h4: pick('h4') };
};

const classifyOrdinal = (rules: Record<'h1' | 'h2' | 'h3' | 'h4', RegExp>, text: string): 'h1' | 'h2' | 'h3' | 'h4' | undefined =>
  rules.h1.test(text) ? 'h1' : rules.h2.test(text) ? 'h2' : rules.h3.test(text) ? 'h3' : rules.h4.test(text) ? 'h4' : undefined;

const styleOfApply = (font: unknown, alignment: unknown, bold: unknown): StyleExpectation | undefined => {
  if (font === '方正小标宋简体' && alignment === 2) return 'title';
  if (alignment !== 4) return undefined;
  if (font === '黑体' && bold === false) return 'h1';
  if (font === '楷体_GB2312' && bold === false) return 'h2';
  if (font === '仿宋_GB2312' && bold === true) return 'h3';
  if (font === '仿宋_GB2312' && bold === undefined) return 'plain-justify';
  return undefined;
};

const styleOfLive = (font: unknown, alignment: unknown): StyleExpectation | undefined => {
  if (font === '方正小标宋简体' && alignment === '居中') return 'title';
  if (alignment !== '两端对齐') return undefined;
  if (font === '黑体不加粗') return 'h1';
  if (font === '楷体_GB2312不加粗') return 'h2';
  if (font === '仿宋_GB2312加粗') return 'h3';
  if (font === '仿宋_GB2312') return 'plain-justify';
  return undefined;
};

async function applyStyles(corpus: readonly string[] = CORPUS.map(([text]) => text)) {
  const texts = corpus.map(text => `${text}\r`);
  let offset = 0;
  const rows = texts.map(text => { const row = { pos: offset, end: offset + text.length, text }; offset += text.length; return row; });
  const all = texts.join('');
  type Holder = { start: number; end: number; Font: Record<string, unknown>; ParagraphFormat: Record<string, unknown> };
  const holders: Holder[] = [];
  const holder = (start: number, end: number): Holder => {
    const created = { start, end, Text: all.slice(start, end), Start: start, End: end, Font: {},
      ParagraphFormat: { SetAlignment: vi.fn(), SetFixedLineSpacing: vi.fn() } };
    holders.push(created);
    return created;
  };
  const paragraphHolders = rows.map(row => holder(row.pos, row.end));
  vi.stubGlobal('WPSOpenApi', { Application: { WhenStacksEmpty: vi.fn(), ActiveDocument: {
    Content: { Paragraphs: { Count: rows.length, Item: (i: number) => paragraphHolders[i - 1] ? { Range: paragraphHolders[i - 1] } : undefined } },
    Range: (start: number, end: number) => holder(start, end),
  } } });
  vi.spyOn(performance, 'getEntriesByType').mockReturnValue([]);
  expect(await executeOneShotLayoutApply()).toMatchObject({ ok: true });
  return {
    styles: rows.map(row => {
      const covering = holders.filter(h => h.start <= row.pos && h.end >= row.end && h.Font.NameFarEast !== undefined);
      const last = covering.at(-1);
      const aligned = holders.filter(h => h.start <= row.pos && h.end >= row.end
        && ((h.ParagraphFormat.SetAlignment as ReturnType<typeof vi.fn>).mock.calls.length > 0)).at(-1);
      const alignment = (aligned?.ParagraphFormat.SetAlignment as ReturnType<typeof vi.fn> | undefined)?.mock.calls.at(-1)?.[0];
      return last === undefined ? undefined : styleOfApply(last.Font.NameFarEast, alignment, last.Font.Bold);
    }),
    alignments: rows.map(row => {
      const aligned = holders.filter(h => h.start <= row.pos && h.end >= row.end
        && ((h.ParagraphFormat.SetAlignment as ReturnType<typeof vi.fn>).mock.calls.length > 0)).at(-1);
      return (aligned?.ParagraphFormat.SetAlignment as ReturnType<typeof vi.fn> | undefined)?.mock.calls.at(-1)?.[0];
    }),
    fontAt: (index: number, from: number, to: number, field: string) => {
      const row = rows[index]!;
      return holders.filter(h => h.start <= row.pos + from && h.end >= row.pos + to && h.Font[field] !== undefined).at(-1)?.Font[field];
    },
  };
}

async function runLive(corpus: readonly string[] = CORPUS.map(([text]) => text), defaultAlign = 4) {
  vi.useFakeTimers();
  const texts = corpus.map(text => `${text}\r`);
  const defaults: Record<string, unknown> = { horizontal_align_mode: defaultAlign, first_line_indent_chars: 200, first_line_indent_abs: 640,
    line_spacing: { rule: 'exact', value: 560 }, para_margin_before: 0, para_margin_after: 0, para_lineunit_margin_before: 0,
    para_lineunit_margin_after: 0, para_margin_before_auto: false, para_margin_after_auto: false, widow_control: false,
    list_id: -1, list_level: 0, nest_level: 0, para_type: 0, font_name_asia_east: 0, font_name_ascii: 0, font_size_normal: 320,
    spacing: 0, character_scale: 100, bold: false };
  const props = (values: Record<string, unknown> = {}) =>
    Object.assign(values, { getPropVal(this: Record<string, unknown>, key: string): unknown { return this[key] ?? defaults[key]; } });
  let offset = 0;
  const ps = texts.map(text => { const p = { good: true, pos: offset, len: text.length, prop: props() }; offset += text.length; return p; });
  const cs = ps.map(p => ({ ...p, prop: props() }));
  // The live path recognizes the title by its format.
  Object.assign(ps[0]!.prop, { horizontal_align_mode: 2 });
  Object.assign(cs[0]!.prop, { font_size_normal: 440 });
  const raw = () => texts.join('');
  const logic = { specHidden: { prime: { getText: (s: number, l: number) => raw().slice(s, s + l) },
    getText: (s: number, l: number) => ({ text: raw().slice(s, s + l) }) }, collectPapxs: () => ps, collectChpxs: () => cs };
  const doc = { getMainTextLength: () => raw().length, getDataLogic: () => logic,
    viewSettings: { utils: { isRevisionHiddenChp: () => false } },
    fonttable: { naked_fonts: { vector: [{ private: { name: '仿宋_GB2312' } }] } }, sections: { getSection: () => ({}) } };
  vi.stubGlobal('APP', { data: { doc, api: {}, typoinfo: {} }, fontService: { _fontTable: { getFamilyByName: () => ({}) } } });
  vi.spyOn(performance, 'getEntriesByType').mockReturnValue(buildFiles.map(name => ({ name: `https://example.invalid/${name}` })) as PerformanceEntry[]);
  return executeOneShotLiveLayoutRead();
}

describe('heading rules are the same in apply and the live check', () => {
  it('classifies every ordinal heading role identically across apply and live check', () => {
    const applyRules = ordinalRegexes(applySource);
    const liveRules = ordinalRegexes(liveSource);
    const expectedOrdinals = CORPUS.map(([, role]) =>
      role === 'h1' || role === 'h2' || role === 'h3' || role === 'h4' ? role : undefined);
    expect(CORPUS.map(([text]) => classifyOrdinal(applyRules, text))).toEqual(expectedOrdinals);
    expect(CORPUS.map(([text]) => classifyOrdinal(liveRules, text))).toEqual(expectedOrdinals);
  });

  const expectedStyles = CORPUS.map(([, , style]) => style);

  it('apply: sets heading/body fonts, h3 bold, and justify alignment on all headings', async () => {
    const { styles, alignments } = await applyStyles();
    expect(styles).toEqual(expectedStyles);
    // Title is centred (2); every heading and body paragraph uses justify (4), never legacy left (1).
    expect(alignments[0]).toBe(2);
    expect(alignments.slice(1).every(a => a === 4)).toBe(true);
    expect(alignments.slice(1)).not.toContain(1);
  });

  it('apply: run-in headings split font/bold at first 。 and stay justified', async () => {
    const { alignments, fontAt } = await applyStyles([
      '关于做好有关工作的通知',
      '一、总体要求。正文内容如下。',
      '1.压实工作责任。成立专班统筹推进。',
    ]);
    expect(alignments).toEqual([2, 4, 4]);
    expect(fontAt(1, 0, 7, 'NameFarEast')).toBe('黑体');
    expect(fontAt(1, 7, 14, 'NameFarEast')).toBe('仿宋_GB2312');
    expect(fontAt(2, 0, 9, 'Bold')).toBe(true);
    expect(fontAt(2, 9, 18, 'Bold')).toBe(false);
  });

  it('live check: expects matching heading/body fonts, h3 bold, and justify alignment', async () => {
    const live = await runLive();
    const detail = (id: string, paragraph: number) =>
      live.items.find(i => i.id === id)?.details?.find(d => d.paragraph === paragraph)?.expected;
    const actual = CORPUS.map((_, index) => styleOfLive(detail('live-font', index + 1), detail('live-alignment', index + 1)));
    expect(actual).toEqual(expectedStyles);
  });

  it('live check: flags legacy left alignment on headings and recipient as mismatch', async () => {
    const live = await runLive([
      '关于做好有关工作的通知',
      '各有关单位：',
      '一、总体要求',
      '（一）具体安排',
      '1.细化分工',
      '（1）检查落实',
    ], 1);
    const alignmentDetails = live.items.find(i => i.id === 'live-alignment')?.details ?? [];
    for (const paragraph of [2, 3, 4, 5, 6]) {
      expect(alignmentDetails.find(d => d.paragraph === paragraph)).toMatchObject({
        status: 'mismatch',
        expected: '两端对齐',
        observed: '左对齐',
      });
    }
  });
});
