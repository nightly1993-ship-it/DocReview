import { afterEach, describe, expect, it, vi } from 'vitest';
import { executeOneShotLayoutApply } from '../../src/wps/one-shot-layout-apply';
import { executeOneShotLiveLayoutRead } from '../../src/wps/one-shot-live-layout-read';
import { classifyParagraph } from '../../src/layout/classify';

const buildFiles = ['index-pc.e0da7130.chunk.zh-CN.js', 'doc_application_pc.cb443fd7.chunk.zh-CN.js',
  'doc_rc_handler_pc.c5fd2823.chunk.zh-CN.js', 'uilManager_pc.eecedca4.chunk.zh-CN.js'];

afterEach(() => {
  delete (globalThis as { __docreviewLiveLayoutV2?: unknown }).__docreviewLiveLayoutV2;
  vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});

// One corpus, three paths. "heading-3/4" share the apply style, so the
// comparison uses the kinds every path can tell apart.
type Kind = 'title' | 'h1' | 'h2' | 'h34' | 'body';
const CORPUS: [string, Kind][] = [
  ['关于做好有关工作的通知', 'title'],
  ['(一)工作事项', 'h2'],
  ['（二）具体安排', 'h2'],
  ['十一、其他事项', 'h1'],
  ['１．总体要求', 'h34'],
  ['1.5亿元资金已全部到位。', 'body'],
  ['(3)细化分工', 'h34'],
  ['（４）检查落实', 'h34'],
  ['一百零一、附则', 'h1'],
  ['现将有关事项通知如下。', 'body'],
];

const kindFromStyle = (font: unknown, alignment: unknown): Kind | undefined =>
  font === '方正小标宋简体' ? 'title' : font === '黑体' ? 'h1' : font === '楷体_GB2312' ? 'h2'
    : font === '仿宋_GB2312' ? (alignment === 4 || alignment === '两端对齐' ? 'body' : 'h34') : undefined;

async function applyKinds(): Promise<(Kind | undefined)[]> {
  const texts = CORPUS.map(([text]) => `${text}\r`);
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
  expect(await executeOneShotLayoutApply([], true)).toMatchObject({ ok: true });
  // Group writes land on a combined range; take the last write covering each paragraph.
  return rows.map(row => {
    const covering = holders.filter(h => h.start <= row.pos && h.end >= row.end && h.Font.NameFarEast !== undefined);
    const last = covering.at(-1);
    const calls = (last?.ParagraphFormat.SetAlignment as ReturnType<typeof vi.fn> | undefined)?.mock.calls;
    return last === undefined ? undefined : kindFromStyle(last.Font.NameFarEast, calls?.at(-1)?.[0]);
  });
}

async function liveKinds(): Promise<(Kind | undefined)[]> {
  vi.useFakeTimers();
  const texts = CORPUS.map(([text]) => `${text}\r`);
  const defaults: Record<string, unknown> = { horizontal_align_mode: 4, first_line_indent_chars: 200, first_line_indent_abs: 640,
    line_spacing: { rule: 'exact', value: 560 }, para_margin_before: 0, para_margin_after: 0, para_lineunit_margin_before: 0,
    para_lineunit_margin_after: 0, para_margin_before_auto: false, para_margin_after_auto: false, widow_control: false,
    list_id: -1, list_level: 0, nest_level: 0, para_type: 0, font_name_asia_east: 0, font_name_ascii: 0, font_size_normal: 320,
    spacing: 0, character_scale: 100 };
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
  const live = await executeOneShotLiveLayoutRead();
  const detail = (id: string, paragraph: number) => live.items.find(i => i.id === id)?.details?.find(d => d.paragraph === paragraph)?.expected;
  return texts.map((_, index) => kindFromStyle(detail('live-font', index + 1), detail('live-alignment', index + 1)));
}

function savedKinds(): Kind[] {
  return CORPUS.map(([text], index) => {
    const kind = classifyParagraph(text, index === 0 ? 1 : 3, index === 0 ? 22 : 16, undefined);
    return kind === 'h3' || kind === 'h4' ? 'h34' : kind;
  });
}

describe('heading rules are the same in apply, live check and saved check', () => {
  const expected = CORPUS.map(([, kind]) => kind);
  it('apply', async () => { expect(await applyKinds()).toEqual(expected); });
  it('live check', async () => { expect(await liveKinds()).toEqual(expected); });
  it('saved check', () => { expect(savedKinds()).toEqual(expected); });
});
