import { afterEach, describe, expect, it, vi } from 'vitest';
import { executeOneShotLiveLayoutRead } from '../../src/wps/one-shot-live-layout-read';
import { parseLayoutReportResponse } from '../../src/review/messages';
import { buildLayoutReport, mergeDocxParagraphMetrics } from '../../src/layout/report';
import { buildLayoutView, layoutDiagnostics } from '../../src/ui/layout-view';
import { automaticHeading } from '../../src/layout/automatic-heading';

const buildFiles = ['index-pc.e0da7130.chunk.zh-CN.js', 'doc_application_pc.cb443fd7.chunk.zh-CN.js',
  'doc_rc_handler_pc.c5fd2823.chunk.zh-CN.js', 'uilManager_pc.eecedca4.chunk.zh-CN.js'];
const defaults: Record<string, unknown> = { horizontal_align_mode: 4, first_line_indent_chars: 200, first_line_indent_abs: 640,
  line_spacing: { rule: 'exact', value: 560 }, para_margin_before: 0, para_margin_after: 0,
  para_lineunit_margin_before: 0, para_lineunit_margin_after: 0, para_margin_before_auto: false, para_margin_after_auto: false,
  widow_control: false, keep_next: false, keep_lines: false, page_break_before: false, list_id: -1, list_level: 0,
  nest_level: 0, para_type: 0, font_name_asia_east: 0, font_name_ascii: 0, font_name_complex: 0,
  font_size_normal: 320, spacing: 0, character_scale: 100 };
function props(values: Record<string, unknown> = {}) {
  return Object.assign(values, { getPropVal(this: Record<string, unknown>, key: string): unknown { return this[key] ?? defaults[key]; } });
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
  delete (globalThis as { __docreviewLiveLayoutV2?: unknown }).__docreviewLiveLayoutV2;
  return { texts, ps, cs, doc, logic, app, section };
}
afterEach(() => {
  delete (globalThis as { __docreviewLiveLayoutV2?: unknown }).__docreviewLiveLayoutV2;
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
    expect(mergeDocxParagraphMetrics(layout, []).items).toEqual(live.items);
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
    expect(Object.keys(diagnostics.live.fields)).toHaveLength(10);
    for (const key of ['numberFont', 'numbering', 'fontResources', 'sections', 'pagination', 'keep', 'state']) {
      expect(diagnostics.live[key], key).not.toBeNull();
    }
  });
  it('rechecks only the changed paragraph even when text did not change', async () => {
    const { ps } = setup(); await executeOneShotLiveLayoutRead();
    expect((await finding('state'))?.observed).toContain('复用2段');
    ps[1]!.prop.para_margin_after = 240;
    const result = await executeOneShotLiveLayoutRead();
    expect(result.items.find(i => i.id === 'live-state')?.observed).toContain('本次复查1段；复用1段');
    expect(result.items.find(i => i.id === 'live-after')).toMatchObject({ status: 'mismatch' });
    expect(result.items.find(i => i.id === 'live-after')?.observed).toContain('不符段号2');
  });
  it('compares effective values when the editor returns a new wrapper on each read', async () => {
    const { logic, ps, cs } = setup();
    logic.collectPapxs = () => ps.map(p => ({ ...p, prop: props({ ...p.prop }) }));
    logic.collectChpxs = () => cs.map(c => ({ ...c, prop: props({ ...c.prop }) }));
    expect((await finding('font'))?.status).toBe('match');
    expect((await finding('state'))?.observed).toContain('复用2段');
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

  it('invalidates cache when an inherited value changes', async () => {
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
  it('expires its own memory cache', async () => {
    setup(); await executeOneShotLiveLayoutRead();
    await vi.advanceTimersByTimeAsync(30100);
    expect((globalThis as { __docreviewLiveLayoutV2?: unknown }).__docreviewLiveLayoutV2).toBeUndefined();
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
  it.each(['（一）', '(一)', '1.', '（1）', '（一)', '1.1', '一'])('reads automatic label %s by the same rule as apply and the saved check', async (label) => {
    const { ps, app, doc, logic } = setup(['工作安排\r']);
    Object.assign(ps[0]!.prop, { list_id: 3992850220, list_level: 0 });
    Object.assign(app.data, { autonum: { doc, dataLogic: logic,
      getAutoNumNodeByPos: () => ({ pos: 0, end: ps[0]!.len, isVirtual: false, rawListId: 3992850220, level: 0, index: 1 }),
      formatAutoNumNode: () => label } });
    const expected = (await finding('font'))?.details?.find(d => d.paragraph === 1)?.expected;
    const fonts = { h1: '黑体', h2: '楷体_GB2312', h3: '仿宋_GB2312', h4: '仿宋_GB2312' } as const;
    const kind = automaticHeading(label);
    if (kind === undefined) expect(expected).not.toBe('楷体_GB2312');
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
