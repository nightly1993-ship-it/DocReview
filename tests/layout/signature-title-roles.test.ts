import { afterEach, describe, expect, it, vi } from 'vitest';
import { runInNewContext } from 'node:vm';
import { executeOneShotLayoutApply } from '../../src/wps/one-shot-layout-apply';
import { executeOneShotLiveLayoutRead } from '../../src/wps/one-shot-live-layout-read';
import { officialDocuments } from '../fixtures/official-documents';
import { OA_20261228 } from '../fixtures/wps-build';
import { buildLayoutReport } from '../../src/layout/report';
import { buildLayoutView } from '../../src/ui/layout-view';

const buildFiles = [
  'index-pc.e0da7130.chunk.zh-CN.js', 'doc_application_pc.cb443fd7.chunk.zh-CN.js',
  'doc_rc_handler_pc.c5fd2823.chunk.zh-CN.js', 'uilManager_pc.eecedca4.chunk.zh-CN.js',
];

afterEach(() => {
  delete (globalThis as { __docreviewLiveLayoutV2?: unknown }).__docreviewLiveLayoutV2;
  vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});

// A synthetic notice: two-line title, recipient, body, closing phrase,
// two signature lines, the date and a contact note.
const NOTICE = [
  '关于进一步加强公文格式管理工作的\r', '通知\r', '\r', '各部门：\r', '现将有关事项通知如下。\r',
  '特此通知。\r', '\r', '某某有限公司\r', '某某集团办公室\r', '2026年10月3日\r', '（联系人：张三，电话：12345678）\r',
];

// A monthly report whose title wraps before “……信息月报” (OA 实测, 2026-11-11).
const REPORT = ['某某园区投资有限公司\r', '2026年10月信息月报\r', '\r', '各股东单位：\r', '本月工作情况如下。\r'];

const TITLE_CASES = [
  { ending: '月报', texts: REPORT },
  { ending: '议题', texts: ['某某有限公司董事会\r', '年度预算审议议题\r', '\r', '各位董事：\r', '现将有关事项说明如下。\r'] },
];

interface Command {
  name: string;
  param: { pos: number; len: number; opType: number; value: number | boolean; unit?: number; rule?: number; isAuto?: boolean;
    rgs: { pos: number; len: number }[] };
}

function applyHost(texts: string[], native = true, scripts = buildFiles) {
  let offset = 0;
  const rows = texts.map((text) => {
    const row = { good: true, pos: offset, len: text.length, text, prop: {
      para_margin_before: 0, para_margin_after: 0, para_lineunit_margin_before: 0, para_lineunit_margin_after: 0,
      para_margin_before_auto: false, para_margin_after_auto: false, widow_control: false,
      right_indent_chars: 0, right_indent_abs: 0,
    } as Record<string, unknown> };
    offset += text.length;
    return row;
  });
  const ranges = rows.map((row) => ({ Text: row.text, Start: row.pos, End: row.pos + row.len,
    Font: {} as Record<string, unknown>,
    ParagraphFormat: { SetAlignment: vi.fn(), SetFixedLineSpacing: vi.fn() } as Record<string, unknown> }));
  const info: Record<string, unknown> = Object.fromEntries([
    'isInTextbox', 'isTextboxSelected', 'isInHeaderFooter', 'isInFootnoteOrEndnote',
    'isPapxNonEditable', 'isSelectionRangeNonEditable', 'isNonEditableInRestrictedMode',
    'isIncludeUnEditableControl', 'isOutOfEditableArea',
  ].map((key) => [key, false]));
  const all = () => rows.map(r => r.text).join('');
  const logic = {
    specHidden: { getText: (pos: number, len: number) => ({ text: all().slice(pos, pos + len) }) },
    collectPapxs: (pos: number, len: number) => rows.filter(r => r.pos < pos + len && r.pos + r.len > pos),
  };
  const write = (command: Command): boolean => {
    const p = command.param;
    for (const row of logic.collectPapxs(p.pos, p.len)) {
      if (p.opType === 101 && p.unit === 0) Object.assign(row.prop, { left_indent_abs: Math.round(Number(p.value) * 20), left_indent_chars: 0 });
      if (p.opType === 102 && p.unit === 0) Object.assign(row.prop, { first_line_indent_abs: Math.round(Number(p.value) * 20), first_line_indent_chars: 0 });
      // Inspected executor _setIndent with Unit_ref=4.
      if (p.opType === 103 && p.unit === 4) {
        row.prop.right_indent_chars = Math.round(Number(p.value) * 100);
        row.prop.right_indent_abs = 0;
      }
      if (p.opType === 115) row.prop.widow_control = p.value;
      if (p.opType === 13) row.prop.line_spacing = { rule: p.rule === 4 ? 'exact' : 'auto', value: Number(p.value) * 20 };
      if (p.opType === 104 || p.opType === 105) {
        const side = p.opType === 104 ? 'before' : 'after';
        Object.assign(row.prop, { [`para_margin_${side}`]: 0, [`para_lineunit_margin_${side}`]: 0, [`para_margin_${side}_auto`]: false });
      }
    }
    return true;
  };
  const executor = { exec: vi.fn(write) };
  const doc = { getDataLogic: () => logic, getMainTextLength: () => offset,
    getBodyRange: () => ({ begin: 0, end: offset }), contentControls: { collect: (): unknown[] => [] } };
  const app = {
    isReadOnly: () => false,
    restrictEditHandler: { isRestrictProtectOn: false },
    data: { doc, api: { isConnected: () => true, hasBlocking: () => false },
      selection: { selContext: { isInHeaderFooter: false }, selInfo: { getSelectionInfo: () => info } } },
    view: { uilManager: { editHandler: { cmdExecutor: executor, paraFormat: { docCmdExec: executor } } } },
  };
  const api = { Application: { WhenStacksEmpty: vi.fn(), ActiveDocument: {
    Content: { Paragraphs: { Count: ranges.length, Item: (i: number) => ranges[i - 1] ? { Range: ranges[i - 1] } : undefined } },
    Range: (start: number, end: number) => {
      // Native builds batch consecutive paragraphs. Reflect writes to the shared Range
      // on each fully covered paragraph so assertions can use the same per-line view.
      const covered = ranges.filter(r => start <= r.Start && end >= r.End);
      const Font = new Proxy({}, {
        set(target, key, value) {
          for (const range of covered) Reflect.set(range.Font, key, value);
          return Reflect.set(target, key, value);
        },
      });
      const SetAlignment = (value: number) => {
        for (const r of covered) (r.ParagraphFormat.SetAlignment as (n: number) => void)(value);
      };
      return { Text: all().slice(start, end), Start: start, End: end,
        Font, ParagraphFormat: { SetAlignment, SetFixedLineSpacing: vi.fn() } };
    },
  } } };
  if (native) vi.stubGlobal('APP', app);
  vi.stubGlobal('WPSOpenApi', api);
  vi.spyOn(performance, 'getEntriesByType').mockReturnValue(
    (native ? scripts : []).map(name => ({ name: `https://example.invalid/${name}` })) as PerformanceEntry[]);
  const rightIndentCalls = () => executor.exec.mock.calls.filter(([c]) => c.param.opType === 103)
    .map(([c]) => [rows.findIndex(r => r.pos === c.param.pos), c.param.value, c.param.unit, c.param.len]);
  const alignment = (index: number) => (ranges[index]!.ParagraphFormat.SetAlignment as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0];
  return { rows, ranges, executor, write, rightIndentCalls, alignment };
}

describe('apply: multi-line titles and the signature block', () => {
  it('formats every title line as the document title', async () => {
    const host = applyHost(NOTICE, false);
    expect(await executeOneShotLayoutApply()).toMatchObject({ ok: true });
    for (const index of [0, 1]) {
      expect(host.ranges[index]!.Font).toMatchObject({ NameFarEast: '方正小标宋简体', Size: 22 });
      expect(host.alignment(index)).toBe(2);
    }
    expect(host.ranges[3]!.Font.NameFarEast).toBe('仿宋_GB2312');
  });

  it.each(TITLE_CASES)('formats a second line ending in $ending as a title', async ({ texts }) => {
    const host = applyHost(texts, false);
    expect(await executeOneShotLayoutApply()).toMatchObject({ ok: true });
    for (const index of [0, 1]) {
      expect(host.ranges[index]!.Font).toMatchObject({ NameFarEast: '方正小标宋简体', Size: 22 });
      expect(host.alignment(index)).toBe(2);
    }
    // 主送机关：两端对齐（SetAlignment 4，用户 2026-12-02 决定）。
    expect(host.alignment(3)).toBe(4);
  });

  it('right-aligns the date 4 characters in and centers each signature line on it', async () => {
    const host = applyHost(NOTICE);
    expect(await executeOneShotLayoutApply()).toMatchObject({ ok: true });
    expect(host.rightIndentCalls()).toEqual([
      [7, 4.25, 4, NOTICE[7]!.length], [8, 3.75, 4, NOTICE[8]!.length], [9, 4, 4, NOTICE[9]!.length],
    ]);
    expect(host.rows.slice(7, 10).map(r => r.prop.right_indent_chars)).toEqual([425, 375, 400]);
    for (const index of [7, 8, 9]) {
      expect(host.alignment(index)).toBe(3);
      expect(host.ranges[index]!.ParagraphFormat.CharacterUnitFirstLineIndent).toBe(0);
    }
    // 联系人: justify aligned, 2 characters in. 特此通知 stays in the body group.
    expect(host.alignment(10)).toBe(4);
    expect(host.ranges[10]!.ParagraphFormat.CharacterUnitFirstLineIndent).toBe(2);
    expect(host.ranges.map(r => r.Text)).toEqual(NOTICE);
  });

  it('keeps closing phrases, dated sentences and a third line above the date out of the signature', async () => {
    const texts = ['关于做好有关工作的通知\r', '定于2026年10月3日召开\r', '特此通知\r', '某某公司\r', '某某集团\r', '某某办公室\r', '2026年10月3日\r'];
    const native = applyHost(texts);
    expect(await executeOneShotLayoutApply()).toMatchObject({ ok: true });
    expect(native.rightIndentCalls().map(([index]) => index)).toEqual([4, 5, 6]);
    vi.restoreAllMocks(); vi.unstubAllGlobals();
    // Without native commands the roles are still recognized; alignment shows them.
    const plain = applyHost(texts, false);
    expect(await executeOneShotLayoutApply()).toMatchObject({ ok: true });
    // Nothing on an unverified editor proves "not in a table", so body lines
    // are written one by one; only the signature block is right-aligned.
    const body = [1, 2, 3].map(index => plain.alignment(index));
    expect(new Set(body).size).toBe(1);
    expect(body[0]).not.toBe(3);
    expect([4, 5, 6].map(index => plain.alignment(index))).toEqual([3, 3, 3]);
  });

  it('does not send the native right-indent command on an unverified editor', async () => {
    const host = applyHost(NOTICE, false);
    expect(await executeOneShotLayoutApply()).toMatchObject({ ok: true });
    expect(host.executor.exec).not.toHaveBeenCalled();
    expect(host.alignment(9)).toBe(3);
    expect(host.ranges[9]!.ParagraphFormat.CharacterUnitFirstLineIndent).toBe(0);
  });

  it('stops without replay when the editor refuses the right indent', async () => {
    const host = applyHost(NOTICE);
    host.executor.exec.mockImplementation((command: Command) => command.param.opType === 103 ? false : host.write(command));
    expect(await executeOneShotLayoutApply()).toEqual({ ok: false, errorCode: 'apply-failed', stage: 'paragraph@8:s' });
    expect(host.executor.exec.mock.calls.filter(([c]) => c.param.opType === 103)).toHaveLength(1);
  });

  it('works when serialized into a fresh MAIN world', async () => {
    const host = applyHost(NOTICE);
    const globals = globalThis as unknown as { APP: unknown; WPSOpenApi: unknown; performance: unknown };
    const injected = runInNewContext(`(${executeOneShotLayoutApply.toString()})`, {
      WPSOpenApi: globals.WPSOpenApi, APP: globals.APP, performance: globals.performance, URL, setTimeout, clearTimeout, Promise,
    }) as typeof executeOneShotLayoutApply;
    expect(await injected()).toMatchObject({ ok: true });
    expect(host.rightIndentCalls().map(([index, value]) => [index, value])).toEqual([[7, 4.25], [8, 3.75], [9, 4]]);
  });

  it('skips a model-confirmed right indent', async () => {
    const host = applyHost(NOTICE);
    host.rows[9]!.prop.right_indent_chars = 400;
    expect(await executeOneShotLayoutApply()).toMatchObject({ ok: true });
    expect(host.rightIndentCalls().map(([index]) => index)).toEqual([7, 8]);
  });
});

const liveDefaults: Record<string, unknown> = { horizontal_align_mode: 4, first_line_indent_chars: 200, first_line_indent_abs: 640,
  line_spacing: { rule: 'exact', value: 560 }, para_margin_before: 0, para_margin_after: 0,
  para_lineunit_margin_before: 0, para_lineunit_margin_after: 0, para_margin_before_auto: false, para_margin_after_auto: false,
  widow_control: false, keep_next: false, keep_lines: false, page_break_before: false, list_id: -1, list_level: 0,
  nest_level: 0, para_type: 0, right_indent_chars: 0, right_indent_abs: 0, font_name_asia_east: 0, font_name_ascii: 0,
  font_name_complex: 0, font_size_normal: 320, spacing: 0, character_scale: 100 };
function liveProps(values: Record<string, unknown> = {}) {
  return Object.assign(values, { getPropVal(this: Record<string, unknown>, key: string): unknown { return this[key] ?? liveDefaults[key]; } });
}

function liveHost(texts: string[], scripts = buildFiles) {
  vi.useFakeTimers();
  let offset = 0;
  const ps = texts.map(text => { const p = { good: true, pos: offset, len: text.length, prop: liveProps() }; offset += text.length; return p; });
  const cs = ps.map(p => ({ ...p, prop: liveProps() }));
  const raw = () => texts.join('');
  const logic = { specHidden: { prime: { getText: (start: number, len: number) => raw().slice(start, start + len) },
    getText: (start: number, len: number) => ({ text: raw().slice(start, start + len) }) },
  collectPapxs: () => ps, collectChpxs: () => cs };
  const section = { getGridHeight: () => 312, getColumnsCount: () => 1 };
  const doc = { getMainTextLength: () => raw().length, getDataLogic: () => logic,
    viewSettings: { utils: { isRevisionHiddenChp: (p: Record<string, unknown>) => p.hidden } },
    fonttable: { naked_fonts: { vector: [{ private: { name: '仿宋_GB2312' } }, { private: { name: '方正小标宋简体' } }] } },
    sections: { getSection: () => section } };
  vi.stubGlobal('APP', { data: { doc, api: { isWholeIdle: () => true, hasQueryCommands: () => false },
    typoinfo: { pageCount: 1, stablePageCount: 1, isupdating: false } },
  fontService: { _fontTable: { getFamilyByName: (name: string) => ({ drawName: name, matchFamily: '',
    faces: new Map([[0, { _dataStatus: { data: {}, error: 0 } }]]) }) } } });
  vi.spyOn(performance, 'getEntriesByType').mockReturnValue(scripts.map(name => ({ name: `https://example.invalid/${name}` })) as PerformanceEntry[]);
  // Format the title like the apply path does: centered, 22 pt, 小标宋.
  for (const index of [0, 1]) {
    Object.assign(ps[index]!.prop, { horizontal_align_mode: 2, first_line_indent_chars: 0, first_line_indent_abs: 0 });
    Object.assign(cs[index]!.prop, { font_size_normal: 440, font_name_asia_east: 1, font_name_ascii: 1 });
  }
  return { ps, cs };
}
const liveDetail = async (id: string, paragraph: number) =>
  (await executeOneShotLiveLayoutRead()).items.find(i => i.id === `live-${id}`)?.details?.find(d => d.paragraph === paragraph);

describe('live check: roles of the signature block', () => {
  it('expects the right indent and alignment set by the apply path', async () => {
    const { ps } = liveHost(NOTICE);
    Object.assign(ps[3]!.prop, { horizontal_align_mode: 4, first_line_indent_chars: 0, first_line_indent_abs: 0 });
    for (const [index, right] of [[7, 425], [8, 375], [9, 400]] as const) {
      Object.assign(ps[index]!.prop, { horizontal_align_mode: 3, first_line_indent_chars: 0, first_line_indent_abs: 0, right_indent_chars: right });
    }
    Object.assign(ps[10]!.prop, { horizontal_align_mode: 4 });
    const live = await executeOneShotLiveLayoutRead();
    for (const id of ['live-indent', 'live-alignment']) expect(live.items.find(i => i.id === id)?.status).toBe('match');
    expect(await liveDetail('indent', 8)).toMatchObject({ observed: '首行0字，右4.25字', expected: '首行0字，右空4.25字（以成文日期为准居中），行首行尾无空格' });
  });

  it('flags a signature still pushed into place with a first-line indent', async () => {
    const { ps } = liveHost(NOTICE);
    Object.assign(ps[3]!.prop, { horizontal_align_mode: 4, first_line_indent_chars: 0, first_line_indent_abs: 0 });
    Object.assign(ps[7]!.prop, { horizontal_align_mode: 3, first_line_indent_chars: 1900, first_line_indent_abs: 6080 });
    Object.assign(ps[10]!.prop, { horizontal_align_mode: 1 });
    expect(await liveDetail('indent', 8)).toMatchObject({ status: 'mismatch' });
    expect(await liveDetail('alignment', 11)).toMatchObject({ status: 'mismatch', expected: '两端对齐' });
  });

  it('works when serialized into a fresh MAIN world', async () => {
    const { ps } = liveHost(NOTICE);
    Object.assign(ps[9]!.prop, { horizontal_align_mode: 3, first_line_indent_chars: 0, first_line_indent_abs: 0, right_indent_chars: 400 });
    const globals = globalThis as unknown as { APP: unknown; performance: unknown };
    const injected = runInNewContext(`(${executeOneShotLiveLayoutRead.toString()})`, {
      APP: globals.APP, performance: globals.performance, URL, setTimeout, clearTimeout, Date, Map, Set, JSON, Math, Number, Object, Array, Promise,
    }) as typeof executeOneShotLiveLayoutRead;
    const live = await injected();
    expect(live.items.find(i => i.id === 'live-indent')?.details?.find(d => d.paragraph === 10)).toMatchObject({ status: 'match' });
  });

  it('reports the blank lines before and inside the signature block', async () => {
    liveHost(NOTICE);
    const live = await executeOneShotLiveLayoutRead();
    expect(live.items.find(i => i.id === 'live-signature-spacing')).toMatchObject({ status: 'mismatch', observed: '正文后空1行；落款内空0行；结束语前空0行' });
    const view = buildLayoutView({ ...buildLayoutReport({}), items: live.items });
    expect(view.problems.find(item => item.label === '落款空行')?.problem).toBe('落款单位与正文之间空 1 行（应为 3 行）');
  });

  it('accepts three blank lines before the signature and none inside it', async () => {
    const texts = [...NOTICE.slice(0, 6), '\r', '\r', '\r', ...NOTICE.slice(7)];
    liveHost(texts);
    const live = await executeOneShotLiveLayoutRead();
    expect(live.items.find(i => i.id === 'live-signature-spacing')).toMatchObject({ status: 'match', observed: '正文后空3行；落款内空0行；结束语前空0行' });
  });

  it('W05: distinguishes unreadable numbering from a confirmed automatic list', async () => {
    const { ps } = liveHost(NOTICE);
    Object.defineProperty(ps[6]!.prop, 'hasAutoNum', { get() { throw new Error('unavailable'); } });
    const live = await executeOneShotLiveLayoutRead();
    const view = buildLayoutView({ ...buildLayoutReport({}), items: live.items });
    expect(view.uncertain.find(item => item.label === '落款空行')?.problem).toContain('无法确认落款区域空段的编号状态');
  });

  it('W05: flags a numbered blank inside the signature block as unchecked instead of an ordinary blank', async () => {
    const texts = [...NOTICE.slice(0, 6), '\r', '\r', '\r', '某某有限公司\r', '\r', '2026年10月3日\r'];
    const { ps } = liveHost(texts);
    Object.assign(ps[10]!.prop, { list_id: 7, list_level: 0 });
    const live = await executeOneShotLiveLayoutRead();
    expect(live.items.find(i => i.id === 'live-signature-spacing')).toMatchObject({
      status: 'unchecked',
      observed: '正文后空3行；落款内空0行；结束语前空0行；含自动编号空段1行',
    });
    const view = buildLayoutView({ ...buildLayoutReport({}), items: live.items });
    expect(view.uncertain.find(item => item.label === '落款空行')).toMatchObject({
      status: 'unchecked',
      problem: '落款区域存在带自动编号的空段，需在 WPS 中手动核对',
    });
  });

  it('reports blank and whitespace-only paragraphs above the document title (2.1.63)', async () => {
    liveHost(['\r', ' \u3000\r', ...NOTICE]);
    const live = await executeOneShotLiveLayoutRead();
    expect(live.items.find(i => i.id === 'live-title-spacing')).toMatchObject({ status: 'mismatch', observed: '标题前空2行' });
    const view = buildLayoutView({ ...buildLayoutReport({}), items: live.items });
    expect(view.problems.find(item => item.label === '标题上方空行')).toMatchObject({
      problem: '标题上方空 2 行（应无空行）', expected: '标题上方不空行' });
  });

  it('accepts a title on the first line and skips a document that starts with a heading', async () => {
    liveHost(NOTICE);
    expect((await executeOneShotLiveLayoutRead()).items.find(i => i.id === 'live-title-spacing'))
      .toMatchObject({ status: 'match', observed: '标题前空0行' });
    vi.restoreAllMocks(); vi.unstubAllGlobals();
    liveHost(['\r', '一、工作情况\r', ...NOTICE.slice(4)]);
    expect((await executeOneShotLiveLayoutRead()).items.find(i => i.id === 'live-title-spacing')).toBeUndefined();
  });

  it.each([0, 1, 2, 5, 10])('checks %i space-only paragraphs between a split title and recipient', async count => {
    liveHost(['关于审议\r', '年度预算议题\r', ...Array<string>(count).fill(' \r'), '公司领导：\r', '正文。\r']);
    const live = await executeOneShotLiveLayoutRead();
    expect(live.items.find(i => i.id === 'live-title-gap')).toMatchObject({
      status: count === 1 ? 'match' : 'mismatch', observed: '标题后空' + count + '行',
    });
    const view = buildLayoutView({ ...buildLayoutReport({}), items: live.items });
    const gap = view.problems.find(i => i.key === 'live-title-gap');
    expect(gap?.problem).toBe(count === 1 ? undefined : '标题与抬头之间空 ' + count + ' 行（应为 1 行）');
  });

  it('checks the visible title after a fully deleted table but does not cross a visible table', async () => {
    const { ps, cs } = liveHost(['旧表格\r', '关于年度预算的议题\r', ' \r', ' \r', '公司领导：\r']);
    Object.assign(ps[0]!.prop, { nest_level: 1, para_type: 1 });
    cs[0]!.prop.hidden = true;
    expect((await executeOneShotLiveLayoutRead()).items.find(i => i.id === 'live-title-gap'))
      .toMatchObject({ status: 'mismatch', observed: '标题后空2行' });
    cs[0]!.prop.hidden = false;
    expect((await executeOneShotLiveLayoutRead()).items.find(i => i.id === 'live-title-gap')).toBeUndefined();
  });

  it('does not count a numbered paragraph as a title gap', async () => {
    const { ps } = liveHost(['预算议题\r', '\r', '\r', '公司领导：\r']);
    ps[1]!.prop.list_id = 7;
    expect((await executeOneShotLiveLayoutRead()).items.find(i => i.id === 'live-title-gap')).toBeUndefined();
  });

  it('reports blank lines between the body and the closing phrase', async () => {
    const texts = [...NOTICE.slice(0, 5), '\r', ' \r', '特此通知。\r', '\r', '\r', '\r', ...NOTICE.slice(7)];
    liveHost(texts);
    const live = await executeOneShotLiveLayoutRead();
    expect(live.items.find(i => i.id === 'live-signature-spacing')).toMatchObject({ status: 'mismatch', observed: '正文后空3行；落款内空0行；结束语前空2行' });
    const view = buildLayoutView({ ...buildLayoutReport({}), items: live.items });
    expect(view.problems.find(item => item.label === '落款空行')).toMatchObject({
      problem: '结束语与正文之间空 2 行（应紧接正文）',
      expected: '结束语紧接正文；落款单位与正文之间空 3 行；落款单位、成文日期、联系人之间不空行',
    });
  });

  it('flags spaces at either end of the signature, date and contact lines', async () => {
    const texts = [...NOTICE.slice(0, 6), '\r', '\r', '\r', '某某有限公司   \r', '某某集团办公室\r', '\u3000\u30002026年10月3日  \r', '（联系人：张三，电话：12345678） \r'];
    const { ps } = liveHost(texts);
    // Everything else already as the apply path sets it; the targets ignore the spaces.
    Object.assign(ps[3]!.prop, { horizontal_align_mode: 4, first_line_indent_chars: 0, first_line_indent_abs: 0 });
    for (const [index, right] of [[9, 425], [10, 375], [11, 400]] as const) {
      Object.assign(ps[index]!.prop, { horizontal_align_mode: 3, first_line_indent_chars: 0, first_line_indent_abs: 0, right_indent_chars: right });
    }
    Object.assign(ps[12]!.prop, { horizontal_align_mode: 4 });
    const live = await executeOneShotLiveLayoutRead();
    const indent = live.items.find(i => i.id === 'live-indent');
    expect(indent?.status).toBe('mismatch');
    expect(indent?.details?.find(d => d.paragraph === 10)).toMatchObject({ status: 'mismatch',
      observed: '首行0字，右4.25字，行首或行尾有空格', expected: '首行0字，右空4.25字（以成文日期为准居中），行首行尾无空格' });
    expect(indent?.details?.find(d => d.paragraph === 11)).toMatchObject({ status: 'match' });
    expect(indent?.details?.find(d => d.paragraph === 12)).toMatchObject({ status: 'mismatch', observed: '首行0字，右4字，行首或行尾有空格' });
    expect(indent?.details?.find(d => d.paragraph === 13)).toMatchObject({ status: 'mismatch', expected: '2字，行首行尾无空格' });
    expect(live.items.find(i => i.id === 'live-alignment')?.status).toBe('match');
  });

  it('treats an unformatted second title line as part of the title', async () => {
    const { ps, cs } = liveHost(NOTICE);
    Object.assign(ps[1]!.prop, { horizontal_align_mode: 4, first_line_indent_chars: 200, first_line_indent_abs: 640 });
    Object.assign(cs[1]!.prop, { font_size_normal: 320, font_name_asia_east: 0, font_name_ascii: 0 });
    expect(await liveDetail('alignment', 2)).toMatchObject({ status: 'mismatch', expected: '居中' });
    expect(await liveDetail('size', 2)).toMatchObject({ status: 'mismatch', expected: '22磅' });
  });

  it.each(TITLE_CASES)('checks a second line ending in $ending as a title', async ({ texts }) => {
    const { ps, cs } = liveHost(texts);
    Object.assign(ps[1]!.prop, { horizontal_align_mode: 4, first_line_indent_chars: 200, first_line_indent_abs: 640 });
    Object.assign(cs[1]!.prop, { font_size_normal: 320, font_name_asia_east: 0, font_name_ascii: 0 });
    expect(await liveDetail('alignment', 2)).toMatchObject({ status: 'mismatch', expected: '居中' });
  });

  it('keeps the recipient window open past a non-title line, like the apply path (2026-11-11)', async () => {
    const texts = ['关于加强公文格式管理工作的通知\r', '某发〔2026〕1号\r', '\r', '各部门：\r', '现将有关事项通知如下。\r', '工作要求：\r'];
    const { ps, cs } = liveHost(texts);
    Object.assign(ps[1]!.prop, { horizontal_align_mode: 4, first_line_indent_chars: 200, first_line_indent_abs: 640 });
    Object.assign(cs[1]!.prop, { font_size_normal: 320, font_name_asia_east: 0, font_name_ascii: 0 });
    Object.assign(ps[3]!.prop, { horizontal_align_mode: 4, first_line_indent_chars: 0, first_line_indent_abs: 0 });
    expect(await liveDetail('indent', 4)).toMatchObject({ status: 'match', expected: '0字' });
    expect(await liveDetail('alignment', 4)).toMatchObject({ status: 'match', expected: '两端对齐' });
    // Only the first colon line after the title is the recipient.
    expect(await liveDetail('alignment', 6)).toMatchObject({ expected: '两端对齐' });
  });

  it('expects justify alignment on h1-h4 (including run-in headings), recipient, note, body and attachment', async () => {
    const texts = [
      '关于年度经营分析的报告\r',
      '公司领导：\r',
      '一、总体经营情况\r',
      '（一）主要指标完成情况\r',
      '1.营收增长。本季度实现营业收入稳步增长。\r',
      '（1）租金收入。核心园区出租率持续保持高位。\r',
      '附件：1.经营指标明细表\r',
      '表1 经营数据表\r',
      '某某有限公司\r',
      '2026年12月2日\r',
      '（联系人：张三，电话：12345678）\r',
    ];
    const host = applyHost(texts, false);
    expect(await executeOneShotLayoutApply()).toMatchObject({ ok: true });
    expect(host.alignment(0)).toBe(2); // title -> center
    for (const idx of [1, 2, 3, 4, 5, 6, 10]) expect(host.alignment(idx)).toBe(4); // recipient, h1-h4, attachment, note -> justify
    expect(host.alignment(7)).toBe(2); // caption -> center
    expect(host.alignment(8)).toBe(3); // signature -> right
    expect(host.alignment(9)).toBe(3); // date -> right

    vi.restoreAllMocks(); vi.unstubAllGlobals();
    const { ps } = liveHost(texts);
    // All non-title paragraphs left-aligned (1) should flag h1-h4, recipient, attachment, note as needing 两端对齐.
    for (let i = 1; i < ps.length; i += 1) ps[i]!.prop.horizontal_align_mode = 1;
    for (const pNum of [2, 3, 4, 5, 6, 7, 11]) {
      expect(await liveDetail('alignment', pNum)).toMatchObject({ status: 'mismatch', expected: '两端对齐' });
    }
    expect(await liveDetail('alignment', 8)).toMatchObject({ status: 'mismatch', expected: '居中' });
    expect(await liveDetail('alignment', 9)).toMatchObject({ status: 'mismatch', expected: '右对齐' });
    expect(await liveDetail('alignment', 10)).toMatchObject({ status: 'mismatch', expected: '右对齐' });
  });
});

describe('upgraded OA: synthetic official documents', () => {
  it.each(officialDocuments)('checks and applies the same roles in $kind', async ({ lines, ending, opening }) => {
    const texts = lines.map(line => line + '\r');
    const { ps, cs } = liveHost(texts, OA_20261228);
    // A bad wrap must be reported on the second title line, not on the first body line.
    ps[1]!.prop.horizontal_align_mode = 1;
    cs[1]!.prop.font_size_normal = 320;
    const before = await executeOneShotLiveLayoutRead();
    const detail = (id: string, line: number) =>
      before.items.find(i => i.id === 'live-' + id)?.details?.find(d => d.paragraph === line);
    expect(detail('alignment', 2)).toMatchObject({ status: 'mismatch', expected: '居中' });
    expect(detail('size', 2)).toMatchObject({ status: 'mismatch', expected: '22磅' });
    expect(detail('alignment', 4)).toMatchObject({ status: 'match', expected: '两端对齐' });
    const date = lines.length - (lines.at(-1)!.startsWith('（联系人') ? 2 : 1);
    const signature = lines.length - ending.length + 3;
    expect(detail('alignment', date + 1)).toMatchObject({ status: 'mismatch', expected: '右对齐' });

    const host = applyHost(texts, true, OA_20261228);
    const work = executeOneShotLayoutApply();
    await vi.runAllTimersAsync();
    expect(await work).toMatchObject({ ok: true });
    expect(host.ranges.map(r => r.Text)).toEqual(texts);
    for (const i of [0, 1]) {
      expect(host.ranges[i]!.Font).toMatchObject({ NameFarEast: '方正小标宋简体', Size: 22 });
      expect(host.alignment(i)).toBe(2);
    }
    expect(host.alignment(3)).toBe(4);
    if (opening.length === 5) expect(host.ranges[3]!.ParagraphFormat.CharacterUnitFirstLineIndent).toBe(0);
    for (let i = signature; i <= date; i++) expect(host.alignment(i)).toBe(3);
    expect(host.rows[date]!.prop.right_indent_chars).toBe(400);
    for (const [i, line] of lines.entries()) {
      if (line.startsWith('附件')) expect(host.alignment(i)).toBe(4);
      if (line.startsWith('附件：1.')) {
        expect(host.rows[i]!.prop).toMatchObject({ left_indent_abs: 1920, first_line_indent_abs: -1280 });
        expect(host.rows[i + 1]!.prop).toMatchObject({ left_indent_abs: 1920, first_line_indent_abs: -320 });
      }
      if (line.includes('表1：')) expect(host.alignment(i)).toBe(2);
      if (line === '一、工作安排') expect(host.ranges[i]!.Font.NameFarEast).toBe('黑体');
      if (line === '（一）前期准备') expect(host.ranges[i]!.Font.NameFarEast).toBe('楷体_GB2312');
    }
    // Replay only recorded formatting properties into the independent read model.
    const verify = liveHost(texts, OA_20261228);
    for (const i of [0, 1, 3, date]) {
      verify.ps[i]!.prop.horizontal_align_mode = host.alignment(i);
      verify.cs[i]!.prop.font_size_normal = Number(host.ranges[i]!.Font.Size) * 20;
    }
    const after = await executeOneShotLiveLayoutRead();
    for (const id of ['live-size', 'live-alignment']) {
      const rows = after.items.find(item => item.id === id)?.details;
      for (const i of [0, 1, 3, date]) expect(rows?.find(row => row.paragraph === i + 1)?.status).toBe('match');
    }
  });
});
