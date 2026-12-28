import { OA_20261228 } from '../fixtures/wps-build';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { executeOneShotLiveLayoutRead } from '../../src/wps/one-shot-live-layout-read';
import { parseLayoutReportResponse } from '../../src/review/messages';
import { buildLayoutReport } from '../../src/layout/report';
import { buildLayoutView, layoutDiagnostics } from '../../src/ui/layout-view';

const buildFiles = ['index-pc.e0da7130.chunk.zh-CN.js', 'doc_application_pc.cb443fd7.chunk.zh-CN.js',
  'doc_rc_handler_pc.c5fd2823.chunk.zh-CN.js', 'uilManager_pc.eecedca4.chunk.zh-CN.js'];
const defaults: Record<string, unknown> = { horizontal_align_mode: 4, first_line_indent_chars: 200, first_line_indent_abs: 640,
  line_spacing: { rule: 'exact', value: 560 }, para_margin_before: 0, para_margin_after: 0,
  para_lineunit_margin_before: 0, para_lineunit_margin_after: 0, para_margin_before_auto: false, para_margin_after_auto: false,
  widow_control: false, keep_next: false, keep_lines: false, page_break_before: false, list_id: -1, list_level: 0,
  nest_level: 0, para_type: 0, font_name_asia_east: 0, font_name_ascii: 0, font_name_complex: 0,
  font_size_normal: 320, spacing: 0, character_scale: 100, font_color: '#000000' };
function props(values: Record<string, unknown> = {}) {
  return Object.assign(values, {
    getPropVal(this: Record<string, unknown>, key: string): unknown {
      return Object.prototype.hasOwnProperty.call(this, key) ? this[key] : defaults[key];
    },
  });
}
function setup(texts = ['正文甲。\r', '正文乙。\r']) {
  vi.useFakeTimers();
  let offset = 0;
  const ps = texts.map(text => { const p = { good: true, pos: offset, len: text.length, prop: props() }; offset += text.length; return p; });
  const cs = ps.map(p => ({ ...p, prop: props() }));
  const raw = () => texts.join('');
  const section = { getGridHeight: () => 312, getColumnsCount: () => 1 };
  const logic = { specHidden: { prime: { getText: (start: number, len: number) => raw().slice(start, start + len) },
    getText: (start: number, len: number) => ({ text: raw().slice(start, start + len) }) },
  collectPapxs: () => ps, collectChpxs: () => cs };
  const doc = { getMainTextLength: () => raw().length, getDataLogic: () => logic,
    viewSettings: { utils: { isRevisionHiddenChp: (p: Record<string, unknown>) => p.hidden } },
    fonttable: { naked_fonts: { vector: [{ private: { name: '仿宋_GB2312' } }, { private: { name: '黑体' } }] } },
    sections: { getSection: () => section } };
  const app = { data: { doc, api: { isWholeIdle: () => true, hasQueryCommands: () => false },
    typoinfo: { pageCount: 1, stablePageCount: 1, isupdating: false } },
    fontService: { _fontTable: { getFamilyByName: (name: string) => ({ drawName: name, matchFamily: '',
      faces: new Map([[0, { _dataStatus: { data: {}, error: 0 } }]]) }) } } };
  vi.stubGlobal('APP', app);
  vi.spyOn(performance, 'getEntriesByType').mockReturnValue(buildFiles.map(name => ({ name: `https://example.invalid/${name}` })) as PerformanceEntry[]);
  return { texts, ps, cs, doc, logic, app, section };
}
afterEach(() => {
  vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});
const finding = async (id: string) => (await executeOneShotLiveLayoutRead()).items.find(i => i.id === `live-${id}`);

describe('live effective formatting', () => {
  it('reads inherited defaults and transports bounded local locators separately from values', async () => {
    setup();
    const live = await executeOneShotLiveLayoutRead();
    expect(live.items.find(i => i.id === 'live-before')?.status).toBe('match');
    expect(live.items.find(i => i.id === 'live-font')?.status).toBe('match');
    expect(live.items.find(i => i.id === 'live-font-resources')?.observed).toContain('就绪1');
    expect(live.items[0]?.details?.[0]?.anchor).toBe('正文甲。');
    expect(JSON.stringify(live.items.map(({ details, ...item }) => ({ ...item, details: details?.map(({ anchor: _anchor, ...d }) => { void _anchor; return d; }) })))).not.toContain('正文甲');
    const layout = { ...buildLayoutReport({}), items: live.items };
    expect(parseLayoutReportResponse({ ok: true, layout })).not.toBeNull();
  });
  it('produces statistics the sidebar view and diagnostics can parse', async () => {
    const { ps } = setup();
    ps[1]!.prop.para_margin_after = 240;
    const live = await executeOneShotLiveLayoutRead();
    const report = { ...buildLayoutReport({}), items: live.items };
    const view = buildLayoutView(report);
    expect(view.source).toBe('live');
    expect(view.problems.map(item => [item.label, item.problem])).toEqual([['段后间距', '第 2 段不符合']]);
    expect(view.problems[0]!.rows[0]?.anchor).toBe('正文乙。');
    const diagnostics = layoutDiagnostics(report) as { live: Record<string, unknown> & { fields: Record<string, unknown> } };
    expect(Object.keys(diagnostics.live.fields)).toHaveLength(12);
    for (const key of ['numberFont', 'numbering', 'fontResources', 'sections', 'pagination', 'keep', 'state']) {
      expect(diagnostics.live[key], key).not.toBeNull();
    }
  });
  it('rechecks every paragraph on every read and sees a format change without a text change', async () => {
    // Audit A-12: rows are no longer reused from a page-global cache.
    const { ps } = setup(); await executeOneShotLiveLayoutRead();
    expect((await finding('state'))?.observed).toContain('本次复查2段；复用0段');
    ps[1]!.prop.para_margin_after = 240;
    const result = await executeOneShotLiveLayoutRead();
    expect(result.items.find(i => i.id === 'live-state')?.observed).toContain('本次复查2段；复用0段');
    expect(result.items.find(i => i.id === 'live-after')).toMatchObject({ status: 'mismatch' });
    expect(result.items.find(i => i.id === 'live-after')?.observed).toContain('不符段号2');
  });
  it('compares effective values when the editor returns a new wrapper on each read', async () => {
    const { logic, ps, cs } = setup();
    logic.collectPapxs = () => ps.map(p => ({ ...p, prop: props({ ...p.prop }) }));
    logic.collectChpxs = () => cs.map(c => ({ ...c, prop: props({ ...c.prop }) }));
    expect((await finding('font'))?.status).toBe('match');
    expect((await finding('state'))?.observed).toContain('本次复查2段');
  });

  it('invalidates dependent recipient classification when the preceding title changes', async () => {
    const { ps, cs } = setup(['公文标题\r', '各单位：\r']);
    ps[0]!.prop.horizontal_align_mode = 2; cs[0]!.prop.font_size_normal = 440;
    Object.assign(ps[1]!.prop, { first_line_indent_chars: 0, first_line_indent_abs: 0 });
    expect((await finding('indent'))?.observed).toContain('符合1段');
    ps[0]!.prop.horizontal_align_mode = 4;
    const result = await executeOneShotLiveLayoutRead();
    expect(result.items.find(i => i.id === 'live-state')?.observed).toContain('本次复查2段；复用0段');
    expect(result.items.find(i => i.id === 'live-indent')?.observed).toContain('不符段号2');
  });

  it('sees an inherited value change on the next read', async () => {
    const { ps } = setup(); await executeOneShotLiveLayoutRead();
    ps[0]!.prop.getPropVal = key => key === 'para_margin_before' ? 12 : defaults[key];
    expect((await finding('before'))?.status).toBe('mismatch');
  });
  it('never turns a missing value in one paragraph into a match', async () => {
    const { ps } = setup(); ps[1]!.prop.getPropVal = key => key === 'para_margin_before_auto' ? undefined : defaults[key];
    expect(await finding('before')).toMatchObject({ status: 'unchecked', observed: expect.stringContaining('无法确认1段') });
  });
  it('excludes hidden revisions while checking visible character runs', async () => {
    const { cs } = setup(['历史正文\r', '正文乙。\r']); cs[0]!.prop.hidden = true; cs[0]!.prop.font_name_asia_east = 1;
    expect(await finding('font')).toMatchObject({ status: 'match', observed: expect.stringContaining('符合1段') });
  });
  it('reports mixed visible fonts including Latin rather than selecting the first run', async () => {
    const { cs } = setup(['正文A。\r']); cs[0]!.prop.font_name_ascii = 1;
    expect((await finding('font'))?.status).toBe('mismatch');
  });
  it('keeps a theme/reserved font index unknown instead of defaulting to the first face', async () => {
    const { cs } = setup(); cs[0]!.prop.font_name_asia_east = 65536;
    expect((await finding('font'))?.status).toBe('unchecked');
  });
  it('does not confuse absolute indent with zero character indent', async () => {
    const { ps } = setup(); ps[0]!.prop.first_line_indent_chars = 0;
    expect((await finding('indent'))?.status).toBe('unchecked');
  });
  it('does not treat a font loading hint as failure or resource readiness as glyph proof', async () => {
    const { app } = setup();
    const base = app.fontService._fontTable.getFamilyByName;
    app.fontService._fontTable.getFamilyByName = name => ({ ...base(name), needLoad: true });
    expect(await finding('font-resources')).toMatchObject({ status: 'unchecked', observed: expect.stringContaining('就绪1') });
  });
  it('reports queued or failed font resources as unknown/failure', async () => {
    const { app } = setup();
    app.fontService._fontTable.getFamilyByName = name => ({ drawName: name, matchFamily: '',
      faces: new Map([[0, { _dataStatus: { data: {}, error: 1 } }]]) });
    expect((await finding('font-resources'))?.status).toBe('mismatch');
  });
  it('skips table paragraphs and reports extra spacing on empty paragraphs', async () => {
    const { ps } = setup(['表内内容\r', '\r', '正文\r']); ps[0]!.prop.nest_level = 1; ps[1]!.prop.para_margin_before = 260;
    expect((await finding('font'))?.observed).toContain('表格跳过1段');
    expect((await finding('pagination'))?.observed).toContain('空段非零段距1');
  });
  it('unknown builds and invalid run coverage return only an unavailable finding', async () => {
    const { cs } = setup(); cs[1]!.pos++;
    expect((await executeOneShotLiveLayoutRead()).items).toHaveLength(1);
    vi.mocked(performance.getEntriesByType).mockReturnValue([]);
    expect((await finding('state'))?.observed).toContain('版本尚未核对');
  });
  it('rejects a document switch during the read', async () => {
    const { ps, app } = setup(); ps[1]!.prop.getPropVal = key => { vi.stubGlobal('APP', { ...app }); return defaults[key]; };
    expect((await finding('state'))?.observed).toContain('读取期间文档发生变化');
  });
  it('keeps nothing on the page global between reads', async () => {
    const before = new Set(Object.keys(globalThis));
    setup(); await executeOneShotLiveLayoutRead();
    expect(Object.keys(globalThis).filter(key => !before.has(key) && key.startsWith('__docreview'))).toEqual([]);
  });
});

describe('live check: full-width and half-width (2.1.67)', () => {
  it('flags half-width Chinese punctuation and full-width digits, and accepts numbers and links as written', async () => {
    setup(['各单位,请于２０２６年1月1日前报送.\r', '金额1,234.56元，增长12.5%，时间15:30，范围25～30万元。\r',
      '网址http://a.b/c,d不改，Tom\'s 和 Jerry\'s 不改。\r']);
    const width = await finding('width');
    expect(width).toMatchObject({ status: 'mismatch', expected: '中文标点全角，数字半角' });
    expect(width?.details?.find(d => d.paragraph === 1)).toMatchObject({ status: 'mismatch', observed: '半角标点2处、全角数字或序号点4处' });
    expect(width?.details?.find(d => d.paragraph === 2)).toMatchObject({ status: 'match', observed: '符合' });
    expect(width?.details?.find(d => d.paragraph === 3)).toMatchObject({ status: 'match' });
  });
  it('shows the problem in the sidebar with the paragraph to locate', async () => {
    setup(['正文甲。\r', '他说"同意"(暂定).\r']);
    const live = await executeOneShotLiveLayoutRead();
    const view = buildLayoutView({ ...buildLayoutReport({}), items: live.items });
    const item = view.problems.find(problem => problem.label === '全角半角');
    expect(item?.problem).toBe('第 2 段不符合');
    expect(item?.rows[0]).toMatchObject({ anchor: '他说"同意"(暂定).', observed: '半角标点5处' });
  });
});

describe('live check: attachment note (2.1.67)', () => {
  const indent = async (paragraph: number) => (await finding('indent'))?.details?.find(d => d.paragraph === paragraph);
  it('accepts hanging indents that align numbers and wrapped lines', async () => {
    const { ps } = setup(['正文。\r', '附件：1.总经理办公会议纪要\r', '2.联审联签表\r']);
    Object.assign(ps[1]!.prop, { left_indent_chars: 0, left_indent_abs: 1920, first_line_indent_chars: 0, first_line_indent_abs: -1280 });
    Object.assign(ps[2]!.prop, { left_indent_chars: 0, left_indent_abs: 1920, first_line_indent_chars: 0, first_line_indent_abs: -320 });
    expect(await indent(2)).toMatchObject({ status: 'match' });
    expect(await indent(3)).toMatchObject({ status: 'match' });
  });
  it('flags attachment lines indented like body text', async () => {
    setup(['正文。\r', '附件：1.总经理办公会议纪要\r', '2.联审联签表\r']);
    expect(await indent(2)).toMatchObject({ status: 'mismatch', expected: '附件说明首行左空2字，序号与“1.”对齐，回行与附件名称首字对齐' });
    expect(await indent(3)).toMatchObject({ status: 'mismatch' });
  });
  it('expects the indents measured from the laid-out first line when the layout is readable', async () => {
    const { ps, app } = setup(['正文。\r', '附件：1.总经理办公会议纪要\r', '2.联审联签表\r']);
    const lead = ps[1]!;
    Object.assign(app.data.typoinfo, { collectTextLines: ({ begin }: { begin: number }) => begin === lead.pos ? [{ glyphGroupInfos: [
      { x: 42.67, widths: [21.33, 21.33] }, { x: 85.33, widths: [17.5] }, { x: 102.83, widths: [10.67, 10.67] },
      { x: 124.17, widths: [21.33] }] }] : [] });
    Object.assign(ps[1]!.prop, { left_indent_chars: 0, left_indent_abs: 1863, first_line_indent_chars: 0, first_line_indent_abs: -1223 });
    Object.assign(ps[2]!.prop, { left_indent_chars: 0, left_indent_abs: 1863, first_line_indent_chars: 0, first_line_indent_abs: -321 });
    expect(await indent(2)).toMatchObject({ status: 'match' });
    expect(await indent(3)).toMatchObject({ status: 'match' });
    // The counted values are now 0.2 character off the real “1.” and are flagged.
    Object.assign(ps[2]!.prop, { left_indent_abs: 1920, first_line_indent_abs: -320 });
    expect(await indent(3)).toMatchObject({ status: 'mismatch' });
  });
  it('maps visible offsets on a lead 附件：1.××× paragraph with inline hidden deletions and falls back when a deleted \\r is merged', async () => {
    const { ps, app, logic } = setup(['正文。\r', '  附件：1.总经理办公会议纪要\r', '      2.党委会会议纪要\r']);
    const lead = ps[1]!, second = ps[2]!;
    // Split character runs so the leading spaces on paragraphs 2 and 3 are hidden deleted revisions.
    logic.collectChpxs = () => [
      { good: true, pos: ps[0]!.pos, len: ps[0]!.len, prop: props() },
      { good: true, pos: lead.pos, len: 2, prop: props({ hidden: true }) },
      { good: true, pos: lead.pos + 2, len: lead.len - 2, prop: props() },
      { good: true, pos: second.pos, len: 6, prop: props({ hidden: true }) },
      { good: true, pos: second.pos + 6, len: second.len - 6, prop: props() },
    ];
    Object.assign(app.data.typoinfo, { collectTextLines: ({ begin }: { begin: number }) => begin === lead.pos ? [{ glyphGroupInfos: [
      { x: 42.67, widths: [0, 0, 21.33, 21.33] }, { x: 85.33, widths: [17.5] }, { x: 102.83, widths: [10.67, 10.67] },
      { x: 124.17, widths: [21.33] }] }] : [] });
    Object.assign(lead.prop, { left_indent_chars: 0, left_indent_abs: 1863, first_line_indent_chars: 0, first_line_indent_abs: -1223 });
    Object.assign(second.prop, { left_indent_chars: 0, left_indent_abs: 1863, first_line_indent_chars: 0, first_line_indent_abs: -321 });
    expect(await indent(2)).toMatchObject({ status: 'match' });
    expect(await indent(3)).toMatchObject({ status: 'match' });

    // If the lead paragraph instead holds a merged deleted `\r`, fall back to counted indents (1920 ± 120).
    const merged = setup(['正文。\r', '\r附件：1.总经理办公会议纪要\r', '2.党委会会议纪要\r']);
    merged.logic.collectChpxs = () => [
      { good: true, pos: merged.ps[0]!.pos, len: merged.ps[0]!.len, prop: props() },
      { good: true, pos: merged.ps[1]!.pos, len: 1, prop: props({ hidden: true }) },
      { good: true, pos: merged.ps[1]!.pos + 1, len: merged.ps[1]!.len - 1, prop: props() },
      { good: true, pos: merged.ps[2]!.pos, len: merged.ps[2]!.len, prop: props() },
    ];
    Object.assign(merged.ps[1]!.prop, { left_indent_chars: 0, left_indent_abs: 1920, first_line_indent_chars: 0, first_line_indent_abs: -1280 });
    Object.assign(merged.ps[2]!.prop, { left_indent_chars: 0, left_indent_abs: 1920, first_line_indent_chars: 0, first_line_indent_abs: -320 });
    expect(await indent(2)).toMatchObject({ status: 'match' });
    expect(await indent(3)).toMatchObject({ status: 'match' });
  });
  it('flags 附件： left alone on its line', async () => {
    setup(['正文。\r', '附件：\r', '1.总经理办公会议纪要\r']);
    expect(await indent(2)).toMatchObject({ status: 'mismatch', observed: '第一个附件名称另起一行',
      expected: '第一个附件名称紧接“附件：”（如“附件：1.×××”）' });
  });
});

describe('numbering and pagination diagnostics', () => {
  it('detects a sequence gap within one list and reads independently supplied number font', async () => {
    const { ps, app, doc, logic } = setup(['标题甲\r', '标题乙\r']);
    ps.forEach(p => Object.assign(p.prop, { list_id: 3992850220, list_level: 0 }));
    Object.assign(app.data, { autonum: { doc, dataLogic: logic,
      getAutoNumNodeByPos: (pos: number) => { const i = ps.findIndex(p => p.pos === pos); const p = ps[i]!;
        return { pos, end: pos + p.len, isVirtual: false, rawListId: 3992850220, level: 0, index: i ? 3 : 1,
          usingOverride: false, format: { levels: [{ chpx: props({ font_name_asia_east: 1 }) }] } }; },
      formatAutoNumNode: (node: { index: number }) => node.index === 1 ? '一、' : '三、' } });
    expect((await finding('numbering'))?.observed).toContain('疑似跳号1');
    expect((await finding('number-font'))?.observed).toContain('独立字体可读2段');
    expect((await finding('number-font'))?.status).toBe('match');
  });
  it.each([
    ['（一）', 'h2'], ['(一)', 'h2'], ['1.', 'h3'], ['（1）', 'h4'], ['（一)', undefined], ['1.1', undefined], ['一', undefined],
  ] as const)('reads automatic label %s by the same rule as apply', async (label, kind) => {
    const { ps, app, doc, logic } = setup(['工作安排\r']);
    Object.assign(ps[0]!.prop, { list_id: 3992850220, list_level: 0 });
    Object.assign(app.data, { autonum: { doc, dataLogic: logic,
      getAutoNumNodeByPos: () => ({ pos: 0, end: ps[0]!.len, isVirtual: false, rawListId: 3992850220, level: 0, index: 1 }),
      formatAutoNumNode: () => label } });
    const expected = (await finding('font'))?.details?.find(d => d.paragraph === 1)?.expected;
    const fonts = { h1: '黑体不加粗', h2: '楷体_GB2312不加粗', h3: '仿宋_GB2312加粗', h4: '仿宋_GB2312' } as const;
    if (kind === undefined) expect(expected).toBe('仿宋_GB2312');
    else expect(expected).toBe(fonts[kind]);
  });
  it('does not substitute paragraph font for missing automatic-number font', async () => {
    const { ps, app, doc, logic } = setup(['标题甲\r']);
    Object.assign(ps[0]!.prop, { list_id: 3992850220, list_level: 0 });
    Object.assign(app.data, { autonum: { doc, dataLogic: logic,
      getAutoNumNodeByPos: () => ({ pos: 0, end: ps[0]!.len, isVirtual: false, rawListId: 3992850220, level: 0, index: 1 }),
      formatAutoNumNode: () => '一、' } });
    expect((await finding('number-font'))?.observed).toContain('无法确认1段');
    expect((await finding('number-font'))?.status).toBe('unchecked');
  });
  it('checks the upgraded editor with Letter and A4 sections even if public PageSetup is missing', async () => {
    const { doc, section } = setup();
    vi.mocked(performance.getEntriesByType).mockReturnValue(OA_20261228.map(name => ({ name: `https://wps.example/${name}` })) as PerformanceEntry[]);
    const first = { ...section, getPageWidth: () => 12240, getPageHeight: () => 15840,
      getPageMargin: () => ({ top: 2097, bottom: 1984, left: 1587, right: 1474 }) };
    const second = { ...first, getPageWidth: () => 11906, getPageHeight: () => 16838 };
    doc.sections.getSection = (pos = 0) => pos > 0 ? second : first;
    const live = await executeOneShotLiveLayoutRead();
    expect(live.items.find(i => i.id === 'live-sections')).toMatchObject({ status: 'mismatch',
      observed: '节2；不符1节；无法确认0节；第1节215.9×279.4毫米，上37、下35、左28、右26毫米' });
    const view = buildLayoutView({ ...buildLayoutReport({}), items: live.items });
    expect(view.source).toBe('live');
    expect(view.problems.map(i => i.label)).toEqual(['纸张与页边距']);
  });
  it('checks every section rather than assuming the first section applies throughout', async () => {
    const { doc, section } = setup();
    Object.assign(section, { getPageWidth: () => 11906, getPageHeight: () => 16838,
      getPageMargin: () => ({ top: 2097, bottom: 1984, left: 1587, right: 1474 }) });
    const second = { ...section, getPageWidth: () => 20000 };
    doc.sections.getSection = ((pos: number) => pos > 0 ? second : section) as typeof doc.sections.getSection;
    // The non-conforming section's values are shown, not the first section's.
    expect((await finding('sections'))?.observed).toBe('节2；不符1节；无法确认0节；第2节352.8×297毫米，上37、下35、左28、右26毫米');
    expect((await finding('sections'))?.status).toBe('mismatch');
  });
  it('reports the current page setup values of a conforming document', async () => {
    const { section } = setup();
    Object.assign(section, { getPageWidth: () => 11906, getPageHeight: () => 16838,
      getPageMargin: () => ({ top: 2097, bottom: 1984, left: 1587, right: 1474 }) });
    expect(await finding('sections')).toMatchObject({ status: 'match',
      observed: '节1；不符0节；无法确认0节；第1节210×297毫米，上37、下35、左28、右26毫米' });
  });
  it('shows no values for a section whose page setup cannot be read', async () => {
    const { section } = setup();
    Object.assign(section, { getPageWidth: () => 11906, getPageHeight: () => undefined });
    expect(await finding('sections')).toMatchObject({ status: 'unchecked', observed: '节1；不符0节；无法确认1节' });
  });
  it('rejects formatting changes interleaved with a cooperative yield', async () => {
    const { ps } = setup();
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now += 25);
    vi.stubGlobal('scheduler', { yield: async () => { ps[0]!.prop.para_margin_after = 120; } });
    const result = await executeOneShotLiveLayoutRead();
    // If the change precedes reading the first paragraph it is part of the new
    // snapshot; otherwise final evidence verification must reject the old value.
    const after = result.items.find(i => i.id === 'live-after');
    expect(after?.status === 'mismatch' || result.items[0]?.observed?.includes('读取期间格式发生变化')).toBe(true);
  });
});


describe('visible blank paragraph checks', () => {
  it('checks paragraph properties but no character styles on WPS marker-only lines', async () => {
    const { ps, cs } = setup(['正文甲。\r', '\u000f\r', ' \u000f　\r', '\u000f\r', '正文乙。\r']);
    for (const i of [1, 2, 3]) Object.assign(cs[i]!.prop, { font_size_normal: 500, character_scale: 75 });
    ps[1]!.prop.widow_control = true;
    ps[2]!.prop.para_margin_before = 200;
    ps[3]!.prop.line_spacing = { rule: 'auto', value: 240 };
    const { items } = await executeOneShotLiveLayoutRead();
    for (const id of ['font', 'size', 'scaling']) {
      expect(items.find(i => i.id === 'live-' + id)).toMatchObject({
        status: 'match', observed: expect.stringContaining('符合2段；不符0段；无法确认0段'),
      });
    }
    expect(items.find(i => i.id === 'live-widow')?.observed).toContain('不符段号2');
    expect(items.find(i => i.id === 'live-before')?.observed).toContain('不符段号3');
    expect(items.find(i => i.id === 'live-line')?.observed).toContain('不符段号4');
  });
  it('keeps checking text alongside the marker and does not count it as a removable leading blank', async () => {
    const { cs } = setup(['\u000f\r', '公文标题\r', '\u000f正文\r', '文字\u000f\r']);
    cs[2]!.prop.font_name_asia_east = 1;
    cs[3]!.prop.font_name_asia_east = 999;
    const { items } = await executeOneShotLiveLayoutRead();
    expect(items.find(i => i.id === 'live-font')?.observed).toContain('不符1段；无法确认1段；表格跳过0段；不符段号3');
    expect(items.find(i => i.id === 'live-title-spacing')?.status).not.toBe('mismatch');
  });
  it('includes blank line, spacing and widow faults without diluting font checks', async () => {
    const { ps } = setup(['正文甲。\r', '\r', '　 \t\r']);
    Object.assign(ps[1]!.prop, { line_spacing: { rule: 'auto', value: 240 }, widow_control: true });
    ps[2]!.prop.para_margin_after_auto = true;
    const r = await executeOneShotLiveLayoutRead();
    expect(r.items.find(i => i.id === 'live-line')).toMatchObject({ status: 'mismatch' });
    expect(r.items.find(i => i.id === 'live-line')?.observed).toContain('符合2段；不符1段');
    expect(r.items.find(i => i.id === 'live-widow')?.observed).toContain('不符段号2');
    expect(r.items.find(i => i.id === 'live-after')?.observed).toContain('不符段号3');
    expect(r.items.find(i => i.id === 'live-font')?.observed).toContain('符合1段；不符0段；无法确认0段');
    Object.assign(ps[1]!.prop, { line_spacing: { rule: 'exact', value: 560 }, widow_control: false });
    expect((await finding('line'))?.status).toBe('match');
    expect((await finding('widow'))?.status).toBe('match');
  });
  it('excludes table blanks and fully hidden paragraph marks', async () => {
    const { ps, cs } = setup(['正文甲。\r', '\r', '\r']);
    ps[1]!.prop.nest_level = 1; cs[2]!.prop.hidden = true;
    for (const i of [1, 2]) Object.assign(ps[i]!.prop, { line_spacing: { rule: 'auto', value: 240 }, widow_control: true });
    expect((await finding('line'))?.status).toBe('match');
    expect((await finding('widow'))?.observed).toContain('符合1段；不符0段');
  });
});

it('reports exact nonzero spacing and blank-paragraph context, prioritizing anomalies', async () => {
  const { ps } = setup(['正文甲。\r', '\r', '正文乙。\r']);
  ps[1]!.prop.para_margin_before = 160;
  const live = await executeOneShotLiveLayoutRead();
  const item = live.items.find(i => i.id === 'live-before');
  expect(item?.details?.[0]).toMatchObject({ paragraph: 2, status: 'mismatch', observed: '8磅 / 0行 / 自动关闭' });
  const locators = live.items.flatMap(i => i.details ?? []).filter(d => d.anchor);
  expect(locators.filter(d => d.paragraph === 2)).toEqual([expect.objectContaining({anchor:'正文甲。\n\n正文乙。'})]);
  expect(new Set(locators.map(d => d.paragraph)).size).toBe(locators.length);
});

it('gives a paragraph whose text also occurs elsewhere its neighbours as locator', async () => {
  // 2026-11-03 实测：落款单位名也是标题开头，按本段文字定位总是“有重复内容”。
  const { ps } = setup(['深圳湾公司关于报告\r', '正文。\r', '深圳湾公司\r', '正文乙。\r']);
  ps[2]!.prop.para_margin_before = 160;
  ps[1]!.prop.para_margin_before = 160;
  const live = await executeOneShotLiveLayoutRead();
  const rows = live.items.flatMap(i => i.details ?? []).filter(d => d.anchor);
  expect(rows.find(d => d.paragraph === 3)?.anchor).toBe('正文。\n深圳湾公司\n正文乙。');
  expect(rows.find(d => d.paragraph === 2)?.anchor).toBe('正文。');
});

// 2026-11-04 用户决定删除附件之间的空行：检查标出，最后一个附件之后的空行不算。
it('reports blank lines between attachments as 附件空行', async () => {
  setup(['正文甲。\r', '附件：1.总经理办公会议纪要\r', '\r', '2.联审联签表\r', '\r', '正文乙。\r']);
  const live = await executeOneShotLiveLayoutRead();
  expect(live.items.find(i => i.id === 'live-attachment-spacing')).toMatchObject({ status: 'mismatch', observed: '附件间空1行' });
  const view = buildLayoutView({ ...buildLayoutReport({}), items: live.items });
  expect(view.problems.find(item => item.key === 'live-attachment-spacing')?.problem).toBe('附件之间空 1 行（应不空行）');
  setup(['正文甲。\r', '附件：1.总经理办公会议纪要\r', '2.联审联签表\r', '\r']);
  expect((await executeOneShotLiveLayoutRead()).items.find(i => i.id === 'live-attachment-spacing')).toMatchObject({ status: 'match' });
});

// 2026-11-04 用户同意：前后也是空段的空段（如文末连续空行）借最近的非空段定位。
it('gives a blank paragraph between other blanks a locator through the nearest text', async () => {
  const { ps } = setup(['正文甲。\r', '\r', '\r', '\r']);
  ps[2]!.prop.para_margin_before = 160;
  const live = await executeOneShotLiveLayoutRead();
  const locator = live.items.flatMap(i => i.details ?? []).find(d => d.paragraph === 3 && d.anchor);
  expect(locator?.anchor).toBe('正文甲。\n\n\n\n');
});

// 2026-11-11 用户要求：格式检查与套用对表格宽度的结论一致（S3 实测：套用提示“1 个表格未能自动
// 调整宽度”，复查却显示全部符合）。
describe('live check: table width', () => {
  // 正文 / 单元格甲 / 单元格乙（或嵌套表内的段落）/ 行标记 / 结尾；版心宽 11906-1587-1474=8845 缇。
  const tableDoc = (grid: unknown, nested = false) => {
    const built = setup(['正文。\r', '单元格甲\r', '单元格乙\r', '\r', '结尾。\r']);
    Object.assign(built.section, { getPageWidth: () => 11906, getPageMargin: () => ({ left: 1587, right: 1474 }) });
    built.ps[1]!.prop.nest_level = 1;
    built.ps[2]!.prop.nest_level = nested ? 2 : 1;
    Object.assign(built.ps[3]!.prop, { nest_level: 1, para_type: 2, table_row: { rgdxa: grid } });
    return built;
  };
  it('A-29: accepts omitted para_type on a known cell but still requires an explicit row grid', async () => {
    const table = tableDoc([0, 4000, 8845]);
    Reflect.deleteProperty(table.ps[1]!.prop, 'para_type');
    expect(await finding('tables')).toMatchObject({ status: 'match' });
    Reflect.deleteProperty(table.ps[3]!.prop, 'para_type');
    expect(await finding('tables')).toMatchObject({ status: 'unchecked' });
  });
  it('accepts a table as wide as the text area and reports nothing when there is no table', async () => {
    tableDoc([0, 4000, 8845]);
    expect(await finding('tables')).toMatchObject({ status: 'match', observed: '表格1个；符合1个；不符0个；无法确认0个' });
    vi.unstubAllGlobals(); vi.useRealTimers();
    setup();
    expect(await finding('tables')).toBeUndefined();
  });
  it.each([
    [true, -107, 8952, 108, 'match'],
    [false, -107, 8952, 108, 'mismatch'],
    [true, -107, 8952, undefined, 'mismatch'],
    [true, -107, 8952, 80, 'mismatch'],
    [true, -107, 9052, 108, 'mismatch'],
    [true, -70, 8952, 108, 'mismatch'],
  ] as const)('checks both cell edges for compatibility=%s, grid %i to %i, padding %s', async (legacy, first, last, right, status) => {
    const t = tableDoc([first, 2400, last]);
    Object.assign(t.doc, { isCompatibilityMode: () => legacy });
    Object.assign(t.ps[3]!.prop.table_row as object, { defCellInnerMarginLeft: 108, defCellInnerMarginRight: right });
    expect(await finding('tables')).toMatchObject({ status });
  });
  it('flags a table wider or narrower than the text area, also when it holds a nested table', async () => {
    for (const [grid, nested, shown] of [[[0, 9500], false, '宽约168毫米'], [[0, 6000], false, '宽约106毫米'], [[100, 9600], true, '宽约168毫米']] as const) {
      tableDoc(grid, nested);
      const live = await executeOneShotLiveLayoutRead();
      const tables = live.items.find(i => i.id === 'live-tables');
      expect(tables).toMatchObject({ status: 'mismatch', observed: '表格1个；符合0个；不符1个；无法确认0个' });
      expect(tables?.details).toEqual([{ paragraph: 2, status: 'mismatch', observed: shown, expected: '与版心同宽（约156毫米）', anchor: '单元格甲' }]);
      const view = buildLayoutView({ ...buildLayoutReport({}), items: live.items });
      const shownItem = view.problems.find(item => item.label === '表格宽度');
      expect(shownItem).toMatchObject({ problem: '1 个表格的宽度与版心不一致' });
      expect(shownItem?.rows[0]).toMatchObject({ paragraph: 2, anchor: '单元格甲' });
      expect(parseLayoutReportResponse({ ok: true, layout: { ...buildLayoutReport({}), items: live.items } })).not.toBeNull();
      vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
    }
  });
  it('leaves a table whose row grid cannot be read for the user to confirm', async () => {
    tableDoc(undefined);
    const live = await executeOneShotLiveLayoutRead();
    expect(live.items.find(i => i.id === 'live-tables')).toMatchObject({ status: 'unchecked', observed: '表格1个；符合0个；不符0个；无法确认1个' });
    const view = buildLayoutView({ ...buildLayoutReport({}), items: live.items });
    expect(view.uncertain.find(item => item.label === '表格宽度')?.problem).toBe('1 个表格的宽度无法自动确认，请人工核对');
  });
});

// 2026-11-11 用户要求：格式检查提示序号重号、跳号和中途重新起头（S4、S4b 实测：此前全靠 AI，
// 而 AI 两次给的编号建议不一致）。按显示的序号核对，手打与自动编号一并看。
describe('live check: number sequence', () => {
  it('recognizes typed headings after a WPS page break without moving paragraph numbers', async () => {
    setup(['\u000f一、情况\r', '\u000f　（一）范围\r', '\u000f1.内容\r', '\u000f（1）准备\r',
      '\u000f1.5万元。\r', '二、安排\r', '正文\u000f三、说明\r', '\u000f四、反馈\r']);
    const sequence = await finding('sequence');
    expect(sequence?.observed).toBe('序号6处；重复0处；跳号1处；倒序或重新起头0处；起始非一0处');
    expect(sequence?.details).toEqual([expect.objectContaining({ paragraph: 8, expected: '“三、”' })]);
  });

  it('does not carry an attachment list across a page break', async () => {
    setup(['正文。\r', '附件：1.清单\r', '\u000f1.工作情况\r', '2.计划\r']);
    expect(await finding('sequence')).toMatchObject({ status: 'match', observed: expect.stringContaining('序号2处') });
  });

  it('flags duplicates, gaps and restarts among typed headings and shows them for locating', async () => {
    setup(['一、总体要求\r', '正文。\r', '二、主要任务\r', '二、保障措施\r', '四、工作要求\r', '一、其他事项\r']);
    const live = await executeOneShotLiveLayoutRead();
    const sequence = live.items.find(i => i.id === 'live-sequence');
    expect(sequence).toMatchObject({ status: 'unchecked', observed: '序号5处；重复1处；跳号1处；倒序或重新起头1处；起始非一0处' });
    expect(sequence?.details?.map(d => [d.paragraph, d.observed, d.expected])).toEqual([
      [4, '“二、”与前面重复', '“三、”'],
      [5, '“四、”前缺“三、”', '“三、”'],
      [6, '“一、”排在“四、”之后', '“五、”'],
    ]);
    const view = buildLayoutView({ ...buildLayoutReport({}), items: live.items });
    const item = view.uncertain.find(entry => entry.label === '序号连续性');
    expect(item?.problem).toBe('序号疑似重号 1 处、跳号 1 处、倒序或中途重新起头 1 处，请人工核对');
    expect(item?.rows.map(row => row.paragraph)).toEqual([4, 5, 6]);
    expect(view.problems.map(entry => entry.label)).not.toContain('序号连续性');
    expect(parseLayoutReportResponse({ ok: true, layout: { ...buildLayoutReport({}), items: live.items } })).not.toBeNull();
  });
  it('uses the number the editor shows for automatic numbering, mixed with typed numbers', async () => {
    // 自动“一、” / 手打“二、” / 自动“二、”（与手打重号，S4b）。
    const { ps, app, doc, logic } = setup(['总体要求\r', '二、主要任务\r', '保障措施\r']);
    for (const i of [0, 2]) Object.assign(ps[i]!.prop, { list_id: 3992850220, list_level: 0 });
    Object.assign(app.data, { autonum: { doc, dataLogic: logic,
      getAutoNumNodeByPos: (pos: number) => { const p = ps.find(row => row.pos === pos)!;
        return { pos, end: pos + p.len, isVirtual: false, rawListId: 3992850220, level: 0, index: pos === 0 ? 1 : 2 }; },
      formatAutoNumNode: (node: { index: number }) => node.index === 1 ? '一、' : '二、' } });
    const sequence = await finding('sequence');
    expect(sequence?.observed).toBe('序号3处；重复1处；跳号0处；倒序或重新起头0处；起始非一0处');
    expect(sequence?.details?.[0]).toMatchObject({ paragraph: 3, observed: '“二、”与前面重复' });
    // The per-list item no longer repeats what the sequence item reports.
    const live = await executeOneShotLiveLayoutRead();
    const view = buildLayoutView({ ...buildLayoutReport({}), items: live.items });
    expect(view.uncertain.map(entry => entry.label)).not.toContain('自动编号');
  });
  it('flags a second-level list that does not start at one, and lets lower levels restart under a new parent', async () => {
    setup(['一、甲\r', '（三）乙\r', '（四）丙\r', '1.丁\r', '2.戊\r', '二、己\r', '（一）庚\r', '1.辛\r']);
    const sequence = await finding('sequence');
    expect(sequence?.observed).toBe('序号8处；重复0处；跳号0处；倒序或重新起头0处；起始非一1处');
    expect(sequence?.details).toEqual([expect.objectContaining({ paragraph: 2, observed: '从“（三）”开始', expected: '“（一）”' })]);
  });
  it('does not flag item lists that restart, attachment names, or numbering after an attachment title', async () => {
    setup(['1.甲\r', '2.乙\r', '正文。\r', '1.丙\r', '（1）丁\r']);
    expect(await finding('sequence')).toMatchObject({ status: 'match', observed: '序号4处；重复0处；跳号0处；倒序或重新起头0处；起始非一0处' });
    vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
    setup(['一、甲\r', '二、乙\r', '附件：1.表一\r', '2.表二\r', '附件1\r', '一、丙\r']);
    expect(await finding('sequence')).toMatchObject({ status: 'match', observed: '序号3处；重复0处；跳号0处；倒序或重新起头0处；起始非一0处' });
    vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
    setup(['正文甲。\r', '正文乙。\r']);
    expect(await finding('sequence')).toBeUndefined();
  });

  it('checks font colour: accepts #000000 and auto (null), flags non-black and keeps unreadable unknown (2026-12-10)', async () => {
    const { cs } = setup(['黑字。\r', '自动。\r', '深灰。\r', '未知。\r']);
    cs[0]!.prop.font_color = '#000000';
    cs[1]!.prop.font_color = null;
    cs[2]!.prop.font_color = '#333333';
    cs[3]!.prop.font_color = undefined;
    const live = await executeOneShotLiveLayoutRead();
    const color = live.items.find(i => i.id === 'live-color');
    expect(color).toMatchObject({ status: 'mismatch', observed: '符合2段；不符1段；无法确认1段；表格跳过0段；不符段号3' });
    expect(color?.details?.find(d => d.paragraph === 3)).toMatchObject({ status: 'mismatch', observed: '#333333', expected: '黑色或自动' });
    expect(color?.details?.find(d => d.paragraph === 4)).toMatchObject({ status: 'unchecked', observed: '未知' });
    const view = buildLayoutView({ ...buildLayoutReport({}), items: live.items });
    expect(view.problems.find(p => p.label === '字体颜色')).toMatchObject({ problem: '第 3 段不符合；另有 1 段无法确认' });
    expect(parseLayoutReportResponse({ ok: true, layout: { ...buildLayoutReport({}), items: live.items } })).not.toBeNull();
  });

  it('A-08: skips unsafe font assertions when a paragraph holds an astral surrogate pair', async () => {
    setup(['生僻字𠀀测试。\r']);
    const live = await executeOneShotLiveLayoutRead();
    const font = live.items.find(i => i.id === 'live-font');
    expect(font?.status).toBe('unchecked');
  });
});

it('protects a floating picture whose anchor is absent from visible text', async () => {
  const { logic } = setup(['正文。\r', '首轮进度\u0001复核节点\r', '下一段。\r']);
  const get = logic.specHidden.getText;
  logic.specHidden.getText = (start, len) => ({ text: get(start, len).text.replaceAll('\u0001', '') });
  const live = await executeOneShotLiveLayoutRead();
  expect(live.items.find(i => i.id === 'live-inline-objects')?.observed).toBe('跳过1段；段号2');
  expect(live.items.find(i => i.id === 'live-font')?.details?.map(d => d.paragraph)).toEqual([1, 3]);
});

it('reports inline object paragraphs for manual inspection without font or spacing alarms', async () => {
  setup(['标题通知\r', '\u0001\r', '同行文字\ufffc和图像\r', '图后文字。\r']);
  const live = await executeOneShotLiveLayoutRead();
  for (const check of ['live-font', 'live-alignment', 'live-line', 'live-width']) {
    expect(live.items.find(i => i.id === check)?.details?.map(d => d.paragraph).sort()).toEqual([1, 4]);
  }
  const layout = { ...buildLayoutReport({}), items: live.items };
  expect(parseLayoutReportResponse({ ok: true, layout })).not.toBeNull();
  expect(buildLayoutView(layout).uncertain.find(item => item.key === 'live-inline-objects')?.problem).toContain('第 2、3 段');
});

it('lists a native fraction and two OLE paragraphs even when math markers are invisible', async () => {
  const { logic } = setup(['通报\r', '\u001a22+17+27\u001b72\u001b\r', '复核材料\r', '\u0001汇总表\r', '\u0001签名复核单\r', '落款\r']);
  const get = logic.specHidden.getText;
  logic.specHidden.getText = (start, len) => ({ text: get(start, len).text.replaceAll('\u001a', '').replaceAll('\u001b', '') });
  const live = await executeOneShotLiveLayoutRead();
  expect(live.items.find(i => i.id === 'live-inline-objects')?.observed).toBe('跳过3段；段号2、4、5');
  expect(live.items.find(i => i.id === 'live-line')?.details?.map(d => d.paragraph)).toEqual([1, 3, 6]);
  const view = buildLayoutView({ ...buildLayoutReport({}), items: live.items });
  expect(view.uncertain.find(item => item.key === 'live-inline-objects')?.problem).toContain('公式');
});
