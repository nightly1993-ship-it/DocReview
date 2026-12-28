import { OA_20261228 } from '../fixtures/wps-build';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { executeOneShotLayoutApply } from '../../src/wps/one-shot-layout-apply';

const buildFiles = [
  'index-pc.e0da7130.chunk.zh-CN.js', 'doc_application_pc.cb443fd7.chunk.zh-CN.js',
  'doc_rc_handler_pc.c5fd2823.chunk.zh-CN.js', 'uilManager_pc.eecedca4.chunk.zh-CN.js',
];
interface Command {
  name: string;
  param: { pos: number; len: number; opType: number; value: number | boolean; unit?: number; rule?: number; isAuto?: boolean;
    rgs: { pos: number; len: number }[] };
}

function setup(texts = ['（一）第一项\r', '（二）第二项\r', '（三）第三项\r']) {
  let offset = 0;
  const rows = texts.map((text) => {
    const row = { good: true, pos: offset, len: text.length, text,
      prop: { para_margin_before: 260, para_margin_after: 260 } as Record<string, unknown> };
    offset += text.length;
    return row;
  });
  const ranges = rows.map((row) => ({ Text: row.text, Start: row.pos, End: row.pos + row.len,
    Font: {}, ParagraphFormat: { SetAlignment: vi.fn(), SetFixedLineSpacing: vi.fn() } }));
  const info: Record<string, unknown> = Object.fromEntries([
    'isInTextbox', 'isTextboxSelected', 'isInHeaderFooter', 'isInFootnoteOrEndnote',
    'isPapxNonEditable', 'isSelectionRangeNonEditable', 'isNonEditableInRestrictedMode',
    'isIncludeUnEditableControl', 'isOutOfEditableArea',
  ].map((key) => [key, false]));
  const logic = {
    specHidden: { getText: vi.fn((pos: number, len: number) => ({ text: rows.map(r => r.text).join('').slice(pos, pos + len) })) },
    collectPapxs: vi.fn((pos: number, len: number) => rows.filter(r => r.pos < pos + len && r.pos + r.len > pos)),
  };
  const write = (command: Command) => {
    const p = command.param;
    const side = p.opType === 104 ? 'before' : 'after';
    for (const row of logic.collectPapxs(p.pos, p.len)) {
      if (p.opType === 115) { row.prop.widow_control = p.value; continue; }
      if (p.opType === 13) { row.prop.line_spacing = { rule: p.rule === 4 ? 'exact' : 'auto', value: Number(p.value) * 20 }; continue; }
      row.prop[`para_margin_${side}`] = 0;
      row.prop[`para_lineunit_margin_${side}`] = 0;
      row.prop[`para_margin_${side}_auto`] = false;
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
    TrackRevisions: false,
    Content: { Paragraphs: { Count: ranges.length, Item: (i: number) => ranges[i - 1] ? { Range: ranges[i - 1] } : undefined } },
    Range: (start: number, end: number) => ({ Text: rows.map(r => r.text).join('').slice(start, end), Start: start, End: end,
      Font: {}, ParagraphFormat: { SetAlignment: vi.fn(), SetFixedLineSpacing: vi.fn() } }),
  } } };
  vi.stubGlobal('APP', app);
  vi.stubGlobal('WPSOpenApi', api);
  vi.spyOn(performance, 'getEntriesByType').mockReturnValue(buildFiles.map(name => ({ name: `https://example.invalid/${name}` })) as PerformanceEntry[]);
  return { rows, ranges, info, logic, executor, write, app, api };
}

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('native spacing fallback', () => {
  it('excludes native table rows before text cleanup even when the table collection is nonempty', async () => {
    const { api, rows, ranges, executor } = setup(['  表内文字\r', '（一）标题\r']);
    rows[0]!.prop.nest_level = 1;
    Object.assign(api.Application.ActiveDocument, { Tables: { Count: 1, Item: () => undefined } });
    const text = ranges[0]!.Text;
    expect(await executeOneShotLayoutApply()).toMatchObject({ ok: true, applied: 1 });
    expect(ranges[0]!.Text).toBe(text);
    expect(ranges[0]!.Font).toEqual({});
    expect(executor.exec.mock.calls.every(([c]) => c.param.pos >= rows[1]!.pos)).toBe(true);
  });
  it.each([['original', buildFiles], ['upgraded', OA_20261228]] as const)('groups equal heading spacing on the %s editor', async (_version, files) => {
    const { rows, ranges, executor } = setup();
    vi.mocked(performance.getEntriesByType).mockReturnValue(files.map(name => ({ name: `https://wps.example/${name}` })) as PerformanceEntry[]);
    const before = ranges.map(r => r.Text);
    const result = await executeOneShotLayoutApply();
    expect(result).toMatchObject({ ok: true, counts: { spacing: { success: 3 } } });
    expect(executor.exec).toHaveBeenCalledTimes(2);
    expect(executor.exec.mock.calls.map(([c]) => [c.param.pos, c.param.len, c.param.opType])).toEqual(
      [[0, rows.reduce((sum, r) => sum + r.len, 0), 104], [0, rows.reduce((sum, r) => sum + r.len, 0), 105]],
    );
    expect(executor.exec.mock.calls.every(([c]) => c.name === 'formatOp' && c.param.value === 0
      && c.param.unit === 0 && c.param.isAuto === false && c.param.rgs.length === 1)).toBe(true);
    expect(ranges.map(r => r.Text)).toEqual(before);
    expect(rows.every(r => r.prop.para_margin_before === 0 && r.prop.para_margin_after === 0)).toBe(true);
  });

  it('verifies and writes a combined body range without repeating members', async () => {
    const { executor } = setup(['测试公文标题\r', '正文第一段。\r', '正文第二段。\r']);
    expect(await executeOneShotLayoutApply()).toMatchObject({ ok: true, counts: { spacing: { success: 3 } } });
    expect(executor.exec).toHaveBeenCalledTimes(2);
    expect(executor.exec.mock.calls[0]?.[0].param.len).toBe('测试公文标题\r正文第一段。\r正文第二段。\r'.length);
  });

  it.each(['unknown-build', 'read-only', 'blocked', 'disconnected', 'missing-host', 'protection', 'content-control'])(
    'leaves spacing incomplete without a native call: %s', async (mode) => {
      const { executor, app } = setup();
      if (mode === 'unknown-build') vi.mocked(performance.getEntriesByType).mockReturnValue([]);
      if (mode === 'read-only') app.isReadOnly = () => true;
      if (mode === 'blocked') app.data.api.hasBlocking = () => true;
      if (mode === 'disconnected') app.data.api.isConnected = () => false;
      if (mode === 'missing-host') vi.stubGlobal('APP', undefined);
      if (mode === 'protection') app.restrictEditHandler.isRestrictProtectOn = true;
      if (mode === 'content-control') app.data.doc.contentControls.collect = () => [{}];
      expect(await executeOneShotLayoutApply()).toMatchObject(mode === 'read-only'
        ? { ok: false, errorCode: 'read-only' }
        : { ok: true, counts: { spacing: { success: 0 } } });
      expect(executor.exec).not.toHaveBeenCalled();
    },
  );

  it.each(['isInTextbox', 'isTextboxSelected', 'isInHeaderFooter', 'isInFootnoteOrEndnote',
    'isPapxNonEditable', 'isSelectionRangeNonEditable', 'isNonEditableInRestrictedMode',
    'isIncludeUnEditableControl', 'isOutOfEditableArea'])(
    'rejects selection context %s', async (key) => {
      const { executor, info } = setup(); info[key] = true;
      await executeOneShotLayoutApply();
      expect(executor.exec).not.toHaveBeenCalled();
    },
  );

  it.each(['nest_level', 'para_type', 'table_row'])('rejects table structure %s', async (key) => {
    const { rows, executor } = setup(); rows[1]!.prop[key] = 1;
    expect(await executeOneShotLayoutApply()).toMatchObject({ ok: true, counts: { spacing: { success: 2 } } });
    expect(executor.exec.mock.calls.some(([c]) => c.param.pos === rows[1]!.pos)).toBe(false);
  });

  it.each(['text', 'partial-boundary', 'moved-range', 'noninteger', 'subdocument', 'unknown-context'])(
    'does not write uncertain range %s', async (mode) => {
      const { ranges, logic, executor, app, info } = setup(['（一）标题\r']);
      if (mode === 'text') logic.specHidden.getText.mockReturnValue({ text: '其他内容\r' });
      if (mode === 'partial-boundary') ranges[0]!.Start = 1;
      if (mode === 'moved-range') {
        let n = 0; Object.defineProperty(ranges[0], 'Start', { get: () => ++n % 2 ? 0 : 1 });
      }
      if (mode === 'noninteger') ranges[0]!.Start = 0.5;
      if (mode === 'subdocument') app.data.doc.getBodyRange = () => ({ begin: 1, end: 20 });
      if (mode === 'unknown-context') delete info.isInTextbox;
      await executeOneShotLayoutApply();
      expect(executor.exec).not.toHaveBeenCalled();
    },
  );

  it.each(['false', 'throw', 'unknown', 'no-model-update', 'text-change', 'host-change', 'first-side-reverted'])(
    'stops on attempted native write failure without fallback or replay: %s', async (mode) => {
      const { executor, write, rows } = setup();
      // Return type intentionally remains unknown at the production boundary.
      executor.exec.mockImplementation(((command: Command) => {
        if (mode === 'false') return false;
        if (mode === 'throw') throw new Error('native failure');
        if (mode === 'unknown') return undefined;
        if (mode === 'no-model-update') return true;
        write(command);
        if (mode === 'text-change') rows[0]!.text = '变动\r';
        if (mode === 'host-change') vi.stubGlobal('APP', {});
        if (mode === 'first-side-reverted' && command.param.opType === 105) rows[0]!.prop.para_margin_before = 260;
        return true;
      }) as typeof write);
      expect(await executeOneShotLayoutApply()).toEqual({ ok: false, errorCode: 'apply-failed', stage: 'group-write@4:s' });
      expect(executor.exec).toHaveBeenCalledTimes(mode === 'first-side-reverted' ? 2 : 1);
    },
  );
});


describe('skip only model-confirmed zero spacing', () => {
  it.each(['both', 'before', 'point-only', 'auto', 'line-unit'] as const)('%s', async (mode) => {
    const { rows, executor } = setup(['（一）标题\r']);
    for (const row of rows) for (const side of ['before', 'after']) {
      row.prop[`para_margin_${side}`] = 0;
      row.prop[`para_lineunit_margin_${side}`] = 0;
      row.prop[`para_margin_${side}_auto`] = false;
    }
    if (mode === 'before') rows[0]!.prop.para_margin_after = 20;
    if (mode === 'point-only') delete rows[0]!.prop.para_lineunit_margin_after;
    if (mode === 'auto') rows[0]!.prop.para_margin_after_auto = true;
    if (mode === 'line-unit') rows[0]!.prop.para_lineunit_margin_after = 1;
    expect(await executeOneShotLayoutApply()).toMatchObject({ ok: true, counts: { spacing: { success: 1 } } });
    expect(executor.exec).toHaveBeenCalledTimes(mode === 'both' ? 0 : 1);
    if (mode !== 'both') expect(executor.exec.mock.calls[0]?.[0].param.opType).toBe(105);
  });
});

describe('effective spacing and format omissions', () => {
  it('confirms inherited zero spacing in a paragraph containing hidden revisions without issuing commands', async () => {
    const { rows, ranges, logic, executor } = setup(['历史修订当前标题\r']);
    const row = rows[0]!;
    row.prop.getPropVal = (key: string) => key.endsWith('_auto') ? false : key.startsWith('para_') ? 0 : row.prop[key];
    const visible = '当前标题\r';
    ranges[0]!.Text = visible;
    logic.specHidden.getText.mockReturnValue({ text: visible });
    const result = await executeOneShotLayoutApply();
    expect(result).toMatchObject({ ok: true, counts: { spacing: { success: 1 } } });
    expect(executor.exec).not.toHaveBeenCalled();
    expect(ranges[0]!.Text).toBe(visible);
  });
  it('does not dispatch a new native spacing write across hidden revisions', async () => {
    const { ranges, logic, executor } = setup(['历史修订当前标题\r']);
    ranges[0]!.Text = '当前标题\r';
    logic.specHidden.getText.mockReturnValue({ text: '当前标题\r' });
    const result = await executeOneShotLayoutApply();
    expect(result).toMatchObject({ ok: true, counts: { spacing: { success: 0 } } });
    expect(executor.exec).not.toHaveBeenCalled();
  });
  it('omits model-confirmed alignment and line spacing and counts the omitted writes', async () => {
    const { rows, ranges } = setup(['（一）标题\r']);
    Object.assign(rows[0]!.prop, { horizontal_align_mode: 4, line_spacing: { rule: 'exact', value: 560 },
      first_line_indent_chars: 200, widow_control: false });
    const result = await executeOneShotLayoutApply();
    expect(ranges[0]!.ParagraphFormat.SetAlignment).not.toHaveBeenCalled();
    expect(ranges[0]!.ParagraphFormat.SetFixedLineSpacing).not.toHaveBeenCalled();
    expect(result.ok && result.performance?.skippedWrites).toBeGreaterThan(0);
    expect(result).toMatchObject({ ok: true, counts: { alignment: { success: 1 }, lineSpacing: { success: 1 } } });
  });
  it('writes justify alignment when a heading is still legacy left-aligned', async () => {
    const { rows, ranges } = setup(['（一）标题\r']);
    Object.assign(rows[0]!.prop, { horizontal_align_mode: 1, line_spacing: { rule: 'exact', value: 560 },
      first_line_indent_chars: 200, widow_control: false });
    const result = await executeOneShotLayoutApply();
    expect(ranges[0]!.ParagraphFormat.SetAlignment).toHaveBeenCalledWith(4);
    expect(result).toMatchObject({ ok: true, counts: { alignment: { success: 1 } } });
  });
  it('checks alignment again after a different setter changes it', async () => {
    const { rows, ranges } = setup(['（一）标题\r']);
    rows[0]!.prop.horizontal_align_mode = 4;
    ranges[0]!.ParagraphFormat.SetFixedLineSpacing.mockImplementation(() => { rows[0]!.prop.horizontal_align_mode = 1; });
    await executeOneShotLayoutApply();
    expect(ranges[0]!.ParagraphFormat.SetAlignment).toHaveBeenCalledWith(4);
  });
  it('uses two spaced ready samples only when queue, query and layout evidence are all present', async () => {
    vi.useFakeTimers();
    try {
      const { app } = setup(['（一）标题\r']);
      Object.assign(app.data.api, { isWholeIdle: () => true, hasQueryCommands: () => false });
      Object.assign(app.data, { typoinfo: { pageCount: 1, stablePageCount: 1, isTypoEnd: true, isupdating: false } });
      const pending = executeOneShotLayoutApply();
      await vi.runAllTimersAsync();
      const result = await pending;
      expect(result.ok && result.performance?.readySamples).toBeGreaterThan(0);
      if (result.ok) expect(result.performance!.settleDelayMs).toBe(result.performance!.settleCalls * 50);
    } finally { vi.useRealTimers(); }
  });
});


describe('widow control and blank paragraph repair', () => {
  it.each(['deleted', 'visible-mark', 'gap', 'no-deletion', 'no-mark', 'bad-range', 'read-error', 'visible-projection'])(
    'only excludes a proven fully deleted paragraph from unread counts: %s', async mode => {
      const { ranges, rows, logic, app, executor } = setup(['旧\r段\r']);
      const row = rows[0]!;
      const range = ranges[0]!;
      range.Text = '';
      if (mode === 'read-error') Object.defineProperty(range, 'Text', { get: () => { throw new Error('unavailable'); } });
      if (mode === 'bad-range') range.End--;
      const deleted = { hidden: true, revision: { delete: {} } };
      const mark = { hidden: mode !== 'visible-mark', revision: mode === 'no-deletion' ? {} : { delete: {} } };
      Object.assign(app.data.doc, { viewSettings: { utils: { isRevisionHiddenChp: (prop: typeof deleted) => prop.hidden } } });
      Object.assign(logic.specHidden, { prime: { getText: (at: number, len: number) => mode === 'no-mark' ? '。' : row.text.slice(at, at + len) } });
      if (mode !== 'visible-projection') logic.specHidden.getText.mockReturnValue({ text: '' });
      Object.assign(logic, { collectChpxs: () => [
        { good: true, pos: 0, len: mode === 'gap' ? 2 : 3, prop: deleted },
        { good: true, pos: 3, len: 1, prop: mark },
      ] });
      const result = await executeOneShotLayoutApply();
      expect(result).toMatchObject({ ok: true, applied: 0 });
      if (!result.ok) throw new Error('apply failed');
      if (mode === 'deleted') expect(result.summary ?? '').not.toContain('段落读取');
      else expect(result.summary).toContain('段落读取:未完成1段');
      expect(executor.exec).not.toHaveBeenCalled();
      expect(range.Font).toEqual({});
    },
  );
  it.each(['stable', 'no-snapshot', 'numbered', 'changed'])('preserves a marker-only paragraph during apply: %s', async mode => {
    const { ranges, rows, logic, executor, write } = setup([' \u000f\r']);
    rows[0]!.prop.list_id = mode === 'numbered' ? 1 : -1;
    const chars = [{ good: true, pos: 0, len: 3, prop: { font_size_normal: 320 } }];
    if (mode !== 'no-snapshot') {
      Object.assign(logic.specHidden, { prime: { getText: () => rows[0]!.text } });
      Object.assign(logic, { collectChpxs: () => chars });
    }
    executor.exec.mockImplementation(command => {
      if (mode === 'changed') chars[0]!.prop.font_size_normal = 400;
      return write(command);
    });
    const result = await executeOneShotLayoutApply();
    if (mode === 'changed') expect(result).toMatchObject({ ok: false, errorCode: 'apply-failed' });
    else expect(result).toMatchObject({ ok: true, applied: 0 });
    expect(executor.exec.mock.calls.map(([c]) => c.param.opType)).toEqual(
      mode === 'stable' ? [13, 104, 105] : mode === 'changed' ? [13] : []);
    expect(ranges[0]!.Text).toBe(' \u000f\r');
    expect(ranges[0]!.Font).toEqual({});
    expect(ranges[0]!.ParagraphFormat.SetAlignment).not.toHaveBeenCalled();
  });
  it('writes real widow state even when public spacing already succeeds, without adding a fake property', async () => {
    const { rows, ranges, executor } = setup(['（一）标题\r']);
    rows[0]!.prop.widow_control = true;
    Object.assign(ranges[0]!.ParagraphFormat, { SetSpaceBefore: vi.fn(), SetSpaceAfter: vi.fn() });
    expect(await executeOneShotLayoutApply()).toMatchObject({ ok: true });
    expect(rows[0]!.prop.widow_control).toBe(false);
    expect(ranges[0]!.ParagraphFormat).not.toHaveProperty('WidowControl');
    expect(executor.exec.mock.calls.filter(([c]) => c.param.opType === 115)).toHaveLength(1);
  });
  it('turns off widow control once per verified group, preserving other pagination flags', async () => {
    const { rows, executor } = setup();
    for (const r of rows) Object.assign(r.prop, { widow_control: true, keep_next: true, keep_lines: false, page_break_before: true });
    expect(await executeOneShotLayoutApply()).toMatchObject({ ok: true });
    expect(rows.every(r => r.prop.widow_control === false && r.prop.keep_next === true && r.prop.page_break_before === true)).toBe(true);
    expect(executor.exec.mock.calls.filter(([c]) => c.param.opType === 115)).toHaveLength(1);
  });
  it.each([
    ['original', buildFiles, '前\u0003选项\u0004后。\r'],
    ['upgraded', OA_20261228, '前\u0003选项\u0004后。\r'],
    ['index only', OA_20261228, '没有边界标记。\r'],
  ] as const)(
    'isolates content controls without blocking widow repair in adjacent body paragraphs on %s', async (_version, files, text) => {
      const { rows, app, executor } = setup(['第一段。\r', text, '第三段。\r', '第四段。\r']);
      vi.mocked(performance.getEntriesByType).mockReturnValue(files.map(name => ({ name: `https://wps.example/${name}` })) as PerformanceEntry[]);
      for (const row of rows) row.prop.widow_control = true;
      const control = rows[1]!;
      const touches = (pos: number, len: number) => pos < control.pos + control.len && pos + len > control.pos;
      app.data.doc.contentControls.collect = (pos = 0, len = 0) => touches(pos, len) ? [{}] : [];
      const result = await executeOneShotLayoutApply();
      expect(result.ok).toBe(true);
      expect(rows.map(row => row.prop.widow_control)).toEqual([false, true, false, false]);
      expect(executor.exec.mock.calls.every(([c]) => !touches(c.param.pos, c.param.len))).toBe(true);
      expect(executor.exec.mock.calls.filter(([c]) => c.param.opType === 115)).toHaveLength(2);
    },
  );
  it('formats whitespace-only paragraphs without changing text, fonts, indent or alignment', async () => {
    const { rows, ranges, executor } = setup(['（一）标题\r', '\r', '　 \t\r', '（二）标题\r']);
    for (const r of rows) Object.assign(r.prop, { widow_control: true, line_spacing: { rule: 'auto', value: 240 } });
    const before = ranges.map(r => r.Text);
    expect(await executeOneShotLayoutApply()).toMatchObject({ ok: true, applied: 2 });
    for (const i of [1, 2]) {
      expect(rows[i]!.prop).toMatchObject({ widow_control: false, line_spacing: { rule: 'exact', value: 560 },
        para_margin_before: 0, para_margin_after: 0 });
      expect(ranges[i]!.Font).toEqual({});
      expect(ranges[i]!.ParagraphFormat.SetAlignment).not.toHaveBeenCalled();
    }
    expect(ranges.map(r => r.Text)).toEqual(before);
    expect(executor.exec.mock.calls.filter(([c]) => c.param.opType === 13)).toHaveLength(2);
  });
  it.each(['table', 'control', 'protected', 'unknown-build', 'moved', 'hidden'])('does not format an unsafe blank: %s', async mode => {
    const { rows, ranges, app, logic, executor, api } = setup(['\r']);
    rows[0]!.prop.widow_control = true;
    if (mode === 'table') rows[0]!.prop.nest_level = 1;
    if (mode === 'control') app.data.doc.contentControls.collect = () => [{}];
    if (mode === 'protected') app.restrictEditHandler.isRestrictProtectOn = true;
    if (mode === 'unknown-build') vi.mocked(performance.getEntriesByType).mockReturnValue([]);
    if (mode === 'moved') {
      let reads = 0;
      api.Application.ActiveDocument.Content.Paragraphs.Item = i => {
        if (i !== 1) return undefined;
        if (++reads > 1) ranges[0]!.Start = 1;
        return { Range: ranges[0]! };
      };
    }
    if (mode === 'hidden') { ranges[0]!.Text = ''; logic.specHidden.getText.mockReturnValue({ text: '' }); }
    await executeOneShotLayoutApply();
    expect(executor.exec).not.toHaveBeenCalled();
  });
  it.each(['rejected', 'no-effect', 'throws', 'mutated-range'])('locks after an unconfirmed widow command without replay: %s', async mode => {
    const { rows, executor, write, ranges } = setup();
    rows.forEach(r => { r.prop.widow_control = true; });
    executor.exec.mockImplementation(c => {
      if (c.param.opType !== 115) return write(c);
      if (mode === 'throws') throw new Error('rejected');
      if (mode === 'mutated-range') { c.param.pos++; return true; }
      return mode !== 'rejected';
    });
    const before = ranges.map(r => r.Text);
    expect(await executeOneShotLayoutApply()).toEqual({ ok: false, errorCode: 'apply-failed', stage: 'group-write@4:s' });
    expect(executor.exec).toHaveBeenCalledTimes(1);
    expect(ranges.map(r => r.Text)).toEqual(before);
  });
  it.each(['stable', 'changed-characters', 'missing-snapshot'])('fixes the line spacing of a blank holding deleted revision text: %s', async mode => {
    // 2.1.67: a visible blank line whose deleted text is hidden in the final view.
    const { rows, ranges, logic, executor, write } = setup(['已删除的文字\r']);
    rows[0]!.prop.line_spacing = undefined;
    ranges[0]!.Text = '\r';
    logic.specHidden.getText.mockReturnValue({ text: '\r' });
    const chars = [{ good: true, pos: 0, len: rows[0]!.len, prop: { font_size_normal: 320, revision: { deleted: true } } }];
    if (mode !== 'missing-snapshot') {
      Object.assign(logic.specHidden, { prime: { getText: () => rows[0]!.text } });
      Object.assign(logic, { collectChpxs: () => chars });
    }
    executor.exec.mockImplementation(c => {
      const result = write(c);
      if (mode === 'changed-characters') chars[0]!.prop.font_size_normal = 400;
      return result;
    });
    const result = await executeOneShotLayoutApply();
    expect(result.ok).toBe(mode !== 'changed-characters');
    const lineCommands = executor.exec.mock.calls.filter(([c]) => c.param.opType === 13);
    expect(lineCommands).toHaveLength(mode === 'missing-snapshot' ? 0 : 1);
    if (mode === 'stable') expect(rows[0]!.prop.line_spacing).toEqual({ rule: 'exact', value: 560 });
    expect(ranges[0]!.Text).toBe('\r');
  });
  it.each(['stable', 'changed-characters', 'missing-snapshot'])('guards paragraph-only widow changes across hidden revisions: %s', async mode => {
    const { rows, ranges, logic, executor, write } = setup(['历史修订当前标题\r']);
    rows[0]!.prop.widow_control = true;
    ranges[0]!.Text = '当前标题\r';
    logic.specHidden.getText.mockReturnValue({ text: '当前标题\r' });
    const chars = [{ good: true, pos: 0, len: rows[0]!.len, prop: { font_size_normal: 320, revision: { deleted: true } } }];
    if (mode !== 'missing-snapshot') {
      Object.assign(logic.specHidden, { prime: { getText: () => rows[0]!.text } });
      Object.assign(logic, { collectChpxs: () => chars });
    }
    executor.exec.mockImplementation(c => {
      const result = write(c);
      if (mode === 'changed-characters') chars[0]!.prop.font_size_normal = 400;
      return result;
    });
    const result = await executeOneShotLayoutApply();
    expect(result.ok).toBe(mode !== 'changed-characters');
    expect(executor.exec).toHaveBeenCalledTimes(mode === 'missing-snapshot' ? 0 : mode === 'stable' ? 3 : 1);
    if (mode === 'stable') expect(rows[0]!.prop.widow_control).toBe(false);
    expect(ranges[0]!.Text).toBe('当前标题\r');
  });
});


it('formats the newly inserted recipient gap in the same apply', async () => {
  const { rows, ranges, app, api, logic, executor } = setup(['公文标题\r', '各单位：\r', '正文。\r']);
  Object.assign(logic.specHidden, {
    prime: { getText: (pos: number, len: number) => rows.map(r => r.text).join('').slice(pos, pos + len) },
  });
  for (const r of rows) r.prop.widow_control = true;
  const recipient = ranges[1]!;
  Object.defineProperty(recipient, 'Text', { configurable: true, get: () => rows[1]!.text,
    set: (text: string) => {
      expect(text).toBe('\r各单位：\r');
      const original = { ...rows[1]!, prop: { ...rows[1]!.prop } };
      rows[1]!.text = '\r'; rows[1]!.len = 1;
      rows.splice(2, 0, original);
      ranges.splice(2, 0, { Text: original.text, Start: 0, End: 0, Font: {},
        ParagraphFormat: { SetAlignment: vi.fn(), SetFixedLineSpacing: vi.fn() } });
      let pos = 0;
      rows.forEach((r, i) => { r.pos = pos; ranges[i]!.Start = pos; pos += r.len; ranges[i]!.End = pos; });
    } });
  app.data.doc.getMainTextLength = () => rows.reduce((n, r) => n + r.len, 0);
  app.data.doc.getBodyRange = () => ({ begin: 0, end: app.data.doc.getMainTextLength() });
  Object.defineProperty(api.Application.ActiveDocument.Content.Paragraphs, 'Count', { get: () => rows.length });
  expect(await executeOneShotLayoutApply()).toMatchObject({ ok: true });
  expect(rows[1]!.text).toBe('\r');
  expect(rows[1]!.prop).toMatchObject({ line_spacing: { rule: 'exact', value: 560 }, widow_control: false });
  expect(executor.exec.mock.calls.filter(([c]) => c.param.opType === 13)).toHaveLength(1);
});


it.each(['rejected', 'no-effect', 'later-reset'])('does not report a successful blank format when a command is unconfirmed: %s', async mode => {
  const { rows, executor, write } = setup(['\r']);
  rows[0]!.prop.widow_control = true;
  executor.exec.mockImplementation(c => {
    if (c.param.opType === 13 && mode !== 'later-reset') return mode !== 'rejected';
    const accepted = write(c);
    if (c.param.opType === 105) rows[0]!.prop.line_spacing = { rule: 'auto', value: 240 };
    return accepted;
  });
  expect(await executeOneShotLayoutApply()).toEqual({ ok: false, errorCode: 'apply-failed', stage: 'paragraph@1:s' });
  expect(executor.exec.mock.calls.filter(([c]) => c.param.opType === 13)).toHaveLength(1);
});

// A facade receipt is not proof of an effective zero in the editor model.
describe('effective spacing despite successful public receipts', () => {
  it.each(['before', 'after', 'line-unit', 'auto'])('repairs the remaining model value: %s', async mode => {
    const { rows, ranges, executor } = setup(['（一）标题\r']);
    const prop = rows[0]!.prop;
    Object.assign(prop, { para_margin_before: 0, para_margin_after: 0, para_lineunit_margin_before: 0,
      para_lineunit_margin_after: 0, para_margin_before_auto: false, para_margin_after_auto: false });
    if (mode === 'before') prop.para_margin_before = 160;
    if (mode === 'after') prop.para_margin_after = 160;
    if (mode === 'line-unit') prop.para_lineunit_margin_before = 100;
    if (mode === 'auto') prop.para_margin_before_auto = true;
    Object.assign(ranges[0]!.ParagraphFormat, { SetSpaceBefore: vi.fn(), SetSpaceAfter: vi.fn() });
    expect(await executeOneShotLayoutApply()).toMatchObject({ ok: true, counts: { spacing: { success: 1 } } });
    expect(prop).toMatchObject({ para_margin_before: 0, para_margin_after: 0, para_lineunit_margin_before: 0,
      para_lineunit_margin_after: 0, para_margin_before_auto: false, para_margin_after_auto: false });
    expect(executor.exec.mock.calls.map(([c]) => c.param.opType)).toEqual([mode === 'after' ? 105 : 104]);
  });
  it.each(['stable', 'missing', 'changed-text', 'changed-format', 'no-effect'])('verifies revision-bearing spacing with character preservation: %s', async mode => {
    const { rows, ranges, logic, executor, write } = setup(['历史修订当前标题\r']);
    ranges[0]!.Text = '当前标题\r';
    logic.specHidden.getText.mockReturnValue({ text: '当前标题\r' });
    Object.assign(ranges[0]!.ParagraphFormat, { SetSpaceBefore: vi.fn(), SetSpaceAfter: vi.fn() });
    let raw = rows[0]!.text;
    const chars = [{ good: true, pos: 0, len: rows[0]!.len, prop: { font_size_normal: 320, revision: { deleted: true } } }];
    if (mode !== 'missing') {
      Object.assign(logic.specHidden, { prime: { getText: () => raw } });
      Object.assign(logic, { collectChpxs: () => chars });
    }
    executor.exec.mockImplementation(c => {
      if (mode === 'no-effect') return true;
      const accepted = write(c);
      if (mode === 'changed-text') raw = '替' + raw.slice(1);
      if (mode === 'changed-format') chars[0]!.prop.font_size_normal = 400;
      return accepted;
    });
    const result = await executeOneShotLayoutApply();
    if (mode === 'missing') {
      expect(result).toMatchObject({ ok: true, counts: { spacing: { success: 0 } } });
      expect(executor.exec).not.toHaveBeenCalled();
    } else if (mode === 'stable') {
      expect(result).toMatchObject({ ok: true, counts: { spacing: { success: 1 } } });
      expect(executor.exec.mock.calls.map(([c]) => c.param.opType)).toEqual([104, 105]);
    } else {
      expect(result).toEqual({ ok: false, errorCode: 'apply-failed', stage: 'paragraph@1:s' });
      expect(executor.exec).toHaveBeenCalledTimes(1);
    }
  });
});


it('checks effective spacing after the final role-specific setters in a mixed group', async () => {
  const { rows, ranges, api } = setup(['公文标题\r', '正文第一段。\r', '正文第二段。\r']);
  const normalize = (start: number, end: number) => {
    for (const row of rows.filter(r => r.pos >= start && r.pos < end)) row.prop.para_margin_before = 160;
  };
  ranges.forEach(r => r.ParagraphFormat.SetAlignment.mockImplementation(() => normalize(r.Start, r.End)));
  const original = api.Application.ActiveDocument.Range;
  api.Application.ActiveDocument.Range = (start, end) => {
    const range = original(start, end);
    range.ParagraphFormat.SetAlignment.mockImplementation(() => normalize(start, end));
    return range;
  };
  expect(await executeOneShotLayoutApply()).toMatchObject({ ok: true, counts: { spacing: { success: 3 } } });
  expect(rows.every(r => r.prop.para_margin_before === 0 && r.prop.para_margin_after === 0)).toBe(true);
});
