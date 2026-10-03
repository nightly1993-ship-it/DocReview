import { afterEach, describe, expect, it, vi } from 'vitest';
import { runInNewContext } from 'node:vm';
import { executeOneShotLayoutApply } from '../../src/wps/one-shot-layout-apply';
import { executeOneShotLiveLayoutRead } from '../../src/wps/one-shot-live-layout-read';
import {
  documentRoles, isDateLine, isSignatureCandidate, isTitleContinuation, lineWidth, signatureRightIndent,
} from '../../src/layout/classify';
import { buildLayoutReport, mergeDocxParagraphMetrics } from '../../src/layout/report';
import { buildLayoutView } from '../../src/ui/layout-view';
import type { ParagraphMetrics } from '../../src/layout/values';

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

describe('role rules shared by check and apply', () => {
  it('recognizes only standalone dates, plain signature lines and title continuations', () => {
    expect(isDateLine('2026年10月3日')).toBe(true);
    expect(isDateLine('二〇二六年十月三日')).toBe(true);
    expect(isDateLine('定于2026年10月3日召开')).toBe(false);
    expect(isSignatureCandidate('某某有限公司')).toBe(true);
    expect(isSignatureCandidate('特此通知')).toBe(false);
    expect(isSignatureCandidate('现将有关事项通知如下。')).toBe(false);
    expect(isTitleContinuation('关于进一步加强公文格式管理工作的', '通知')).toBe(true);
    expect(isTitleContinuation('关于印发工作方案的通知', '（征求意见稿）')).toBe(false);
    expect(isTitleContinuation('在全体会议上的讲话', '张三')).toBe(false);
  });

  it('centers a signature on the date, which sits 4 characters from the right', () => {
    expect(lineWidth('2026年10月3日')).toBe(6.5);
    expect(signatureRightIndent('某某有限公司', '2026年10月3日')).toBe(4.25);
    expect(signatureRightIndent('某某集团办公室', '2026年10月3日')).toBe(3.75);
    expect(signatureRightIndent('某某省某某市某某区某某街道某某社区居民委员会', '2026年10月3日')).toBe(0);
  });

  it('assigns saved-document roles from complete lines only', () => {
    const texts = NOTICE.map(text => text.replace('\r', ''));
    const kinds = texts.map((text, index) => text === '' ? undefined : index === 0 ? 'title' as const : 'body' as const);
    const roles = documentRoles(texts.map(prefix => ({ prefix })), kinds);
    expect(Object.fromEntries(roles)).toEqual({ 0: 'title', 1: 'title', 3: 'recipient', 7: 'signature', 8: 'signature', 9: 'date', 10: 'note' });
  });
});

interface Command {
  name: string;
  param: { pos: number; len: number; opType: number; value: number | boolean; unit?: number; rule?: number; isAuto?: boolean;
    rgs: { pos: number; len: number }[] };
}

function applyHost(texts: string[], native = true) {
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
    Range: (start: number, end: number) => ({ Text: all().slice(start, end), Start: start, End: end,
      Font: {}, ParagraphFormat: { SetAlignment: vi.fn(), SetFixedLineSpacing: vi.fn() } }),
  } } };
  if (native) vi.stubGlobal('APP', app);
  vi.stubGlobal('WPSOpenApi', api);
  vi.spyOn(performance, 'getEntriesByType').mockReturnValue(
    (native ? buildFiles : []).map(name => ({ name: `https://example.invalid/${name}` })) as PerformanceEntry[]);
  const rightIndentCalls = () => executor.exec.mock.calls.filter(([c]) => c.param.opType === 103)
    .map(([c]) => [rows.findIndex(r => r.pos === c.param.pos), c.param.value, c.param.unit, c.param.len]);
  const alignment = (index: number) => (ranges[index]!.ParagraphFormat.SetAlignment as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0];
  return { rows, ranges, executor, write, rightIndentCalls, alignment };
}

describe('apply: multi-line titles and the signature block', () => {
  it('formats every title line as the document title', async () => {
    const host = applyHost(NOTICE, false);
    expect(await executeOneShotLayoutApply([], true)).toMatchObject({ ok: true });
    for (const index of [0, 1]) {
      expect(host.ranges[index]!.Font).toMatchObject({ NameFarEast: '方正小标宋简体', Size: 22 });
      expect(host.alignment(index)).toBe(2);
    }
    expect(host.ranges[3]!.Font.NameFarEast).toBe('仿宋_GB2312');
  });

  it('right-aligns the date 4 characters in and centers each signature line on it', async () => {
    const host = applyHost(NOTICE);
    expect(await executeOneShotLayoutApply([], true)).toMatchObject({ ok: true });
    expect(host.rightIndentCalls()).toEqual([
      [7, 4.25, 4, NOTICE[7]!.length], [8, 3.75, 4, NOTICE[8]!.length], [9, 4, 4, NOTICE[9]!.length],
    ]);
    expect(host.rows.slice(7, 10).map(r => r.prop.right_indent_chars)).toEqual([425, 375, 400]);
    for (const index of [7, 8, 9]) {
      expect(host.alignment(index)).toBe(3);
      expect(host.ranges[index]!.ParagraphFormat.CharacterUnitFirstLineIndent).toBe(0);
    }
    // 联系人: left aligned, 2 characters in. 特此通知 stays in the body group.
    expect(host.alignment(10)).toBe(1);
    expect(host.ranges[10]!.ParagraphFormat.CharacterUnitFirstLineIndent).toBe(2);
    expect(host.ranges.map(r => r.Text)).toEqual(NOTICE);
  });

  it('keeps closing phrases, dated sentences and a third line above the date out of the signature', async () => {
    const texts = ['关于做好有关工作的通知\r', '定于2026年10月3日召开\r', '特此通知\r', '某某公司\r', '某某集团\r', '某某办公室\r', '2026年10月3日\r'];
    const native = applyHost(texts);
    expect(await executeOneShotLayoutApply([], true)).toMatchObject({ ok: true });
    expect(native.rightIndentCalls().map(([index]) => index)).toEqual([4, 5, 6]);
    vi.restoreAllMocks(); vi.unstubAllGlobals();
    // Without native commands the roles are still recognized; alignment shows them.
    const plain = applyHost(texts, false);
    expect(await executeOneShotLayoutApply([], true)).toMatchObject({ ok: true });
    // Body lines are written together as one group; only the signature block is right-aligned.
    expect([1, 2, 3].map(index => plain.alignment(index))).toEqual([undefined, undefined, undefined]);
    expect([4, 5, 6].map(index => plain.alignment(index))).toEqual([3, 3, 3]);
  });

  it('does not send the native right-indent command on an unverified editor', async () => {
    const host = applyHost(NOTICE, false);
    expect(await executeOneShotLayoutApply([], true)).toMatchObject({ ok: true });
    expect(host.executor.exec).not.toHaveBeenCalled();
    expect(host.alignment(9)).toBe(3);
    expect(host.ranges[9]!.ParagraphFormat.CharacterUnitFirstLineIndent).toBe(0);
  });

  it('stops without replay when the editor refuses the right indent', async () => {
    const host = applyHost(NOTICE);
    host.executor.exec.mockImplementation((command: Command) => command.param.opType === 103 ? false : host.write(command));
    expect(await executeOneShotLayoutApply([], true)).toEqual({ ok: false, errorCode: 'apply-failed' });
    expect(host.executor.exec.mock.calls.filter(([c]) => c.param.opType === 103)).toHaveLength(1);
  });

  it('works when serialized into a fresh MAIN world', async () => {
    const host = applyHost(NOTICE);
    const globals = globalThis as unknown as { APP: unknown; WPSOpenApi: unknown; performance: unknown };
    const injected = runInNewContext(`(${executeOneShotLayoutApply.toString()})`, {
      WPSOpenApi: globals.WPSOpenApi, APP: globals.APP, performance: globals.performance, URL, setTimeout, clearTimeout, Promise,
    }) as typeof executeOneShotLayoutApply;
    expect(await injected([], true)).toMatchObject({ ok: true });
    expect(host.rightIndentCalls().map(([index, value]) => [index, value])).toEqual([[7, 4.25], [8, 3.75], [9, 4]]);
  });

  it('skips a model-confirmed right indent', async () => {
    const host = applyHost(NOTICE);
    host.rows[9]!.prop.right_indent_chars = 400;
    expect(await executeOneShotLayoutApply([], true)).toMatchObject({ ok: true });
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

function liveHost(texts: string[]) {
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
  vi.spyOn(performance, 'getEntriesByType').mockReturnValue(buildFiles.map(name => ({ name: `https://example.invalid/${name}` })) as PerformanceEntry[]);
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
    Object.assign(ps[3]!.prop, { horizontal_align_mode: 1, first_line_indent_chars: 0, first_line_indent_abs: 0 });
    for (const [index, right] of [[7, 425], [8, 375], [9, 400]] as const) {
      Object.assign(ps[index]!.prop, { horizontal_align_mode: 3, first_line_indent_chars: 0, first_line_indent_abs: 0, right_indent_chars: right });
    }
    Object.assign(ps[10]!.prop, { horizontal_align_mode: 1 });
    const live = await executeOneShotLiveLayoutRead();
    for (const id of ['live-indent', 'live-alignment']) expect(live.items.find(i => i.id === id)?.status).toBe('match');
    expect(await liveDetail('indent', 8)).toMatchObject({ observed: '首行0字，右4.25字', expected: '首行0字，右空4.25字（以成文日期为准居中）' });
  });

  it('flags a signature still pushed into place with a first-line indent', async () => {
    const { ps } = liveHost(NOTICE);
    Object.assign(ps[3]!.prop, { horizontal_align_mode: 1, first_line_indent_chars: 0, first_line_indent_abs: 0 });
    Object.assign(ps[7]!.prop, { horizontal_align_mode: 3, first_line_indent_chars: 1900, first_line_indent_abs: 6080 });
    expect(await liveDetail('indent', 8)).toMatchObject({ status: 'mismatch' });
    expect(await liveDetail('alignment', 11)).toMatchObject({ status: 'mismatch', expected: '左对齐' });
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
    expect(live.items.find(i => i.id === 'live-signature-spacing')).toMatchObject({ status: 'mismatch', observed: '正文后空1行；落款内空0行' });
    const view = buildLayoutView({ ...buildLayoutReport({}), items: live.items });
    expect(view.problems.find(item => item.label === '落款空行')?.problem).toBe('落款单位与正文之间空 1 行（应为 3 行）');
  });

  it('accepts three blank lines before the signature and none inside it', async () => {
    const texts = [...NOTICE.slice(0, 6), '\r', '\r', '\r', ...NOTICE.slice(7)];
    liveHost(texts);
    const live = await executeOneShotLiveLayoutRead();
    expect(live.items.find(i => i.id === 'live-signature-spacing')).toMatchObject({ status: 'match', observed: '正文后空3行；落款内空0行' });
  });

  it('treats an unformatted second title line as part of the title', async () => {
    const { ps, cs } = liveHost(NOTICE);
    Object.assign(ps[1]!.prop, { horizontal_align_mode: 4, first_line_indent_chars: 200, first_line_indent_abs: 640 });
    Object.assign(cs[1]!.prop, { font_size_normal: 320, font_name_asia_east: 0, font_name_ascii: 0 });
    expect(await liveDetail('alignment', 2)).toMatchObject({ status: 'mismatch', expected: '居中' });
    expect(await liveDetail('size', 2)).toMatchObject({ status: 'mismatch', expected: '22磅' });
  });
});

describe('saved check: roles stay out of the body card', () => {
  const metric = (prefix: string, extra: Partial<ParagraphMetrics> = {}): ParagraphMetrics => ({
    prefix, fontName: '仿宋_GB2312', size: 16, alignment: 3, firstLineIndent: 2, firstLineIndentUnit: 'character',
    lineSpacing: 28, spaceBefore: 0, spaceAfter: 0, spacing: 0, scaling: 100, widowControl: false, ...extra,
  });
  it('counts the second title line as title and does not judge the signature block as body', () => {
    const title = { fontName: '方正小标宋简体', size: 22, alignment: 1, firstLineIndent: 0 };
    const signature = { alignment: 2, firstLineIndent: 0 };
    const paragraphs = [
      metric('关于进一步加强公文格式管理工作的', title), metric('通知', { ...title, alignment: 3, fontName: '仿宋_GB2312', size: 16 }),
      metric(''), metric('各部门：', { firstLineIndent: 0, alignment: 0 }), metric('现将有关事项通知如下。'),
      metric('某某有限公司', signature), metric('2026年10月3日', signature), metric('（联系人：张三）', { alignment: 0 }),
    ];
    const report = mergeDocxParagraphMetrics(buildLayoutReport({}), paragraphs, false);
    expect(report.items.find(i => i.id === 'body')?.status).toBe('match');
    expect(report.items.find(i => i.id === 'doc-title')?.status).toBe('mismatch');
  });
});
