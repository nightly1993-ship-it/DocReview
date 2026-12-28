import { afterEach, describe, expect, it, vi } from 'vitest';
import { executeOneShotLayoutApply } from '../../src/wps/one-shot-layout-apply';
import { OA_20261228 } from '../fixtures/wps-build';

const files = ['index-pc.e0da7130.chunk.zh-CN.js', 'doc_application_pc.cb443fd7.chunk.zh-CN.js',
  'doc_rc_handler_pc.c5fd2823.chunk.zh-CN.js', 'uilManager_pc.eecedca4.chunk.zh-CN.js'];
type Reply = { cmdName: string; error: number; success: boolean };
type Command = { name: string; param: { pos: number; len: number; mode: number } };

function setup(count = 2, nested = false) {
  const unit = nested ? '外\r内甲\r内乙\r\r\r右\r\r' : '单元格\r\r';
  const text = unit.repeat(count);
  const size = unit.length;
  let currentText = text;
  // Native positions of hidden (tracked-deleted) characters: excluded from Range.Text
  // and the host projection, still present in the raw text.
  const hidden = new Set<number>();
  const visible = (pos: number, len: number) =>
    Array.from(currentText.slice(pos, pos + len)).filter((_, k) => !hidden.has(pos + k)).join('');
  const rows = Array.from({ length: count }, (_, i) => [
    { good: true, pos: i * size, len: size - 1, prop: { nest_level: 1, para_type: 1, font: 12 } as Record<string, unknown> },
    { good: true, pos: i * size + size - 1, len: 1, prop: { nest_level: 1, para_type: 2,
      table_row: { rgdxa: [0, 1000, 2000], tableCells: [{}, {}] } } as Record<string, unknown> },
  ]).flat();
  if (nested) {
    const grid = (width: number) => ({ rgdxa: [0, width / 2, width], tableCells: [{ vertMerge: 0 }, { vertMerge: 0 }] });
    rows.splice(0, rows.length, ...[
      [0, 2, 1, 0], [2, 3, 2, 1], [5, 3, 2, 1], [8, 1, 2, 2], [9, 1, 1, 1], [10, 2, 1, 1], [12, 1, 1, 2],
    ].map(([pos, len, depth, type]) => ({ good: true, pos: pos!, len: len!,
      prop: { nest_level: depth, para_type: type, ...(type === 2 ? { table_row: grid(depth === 2 ? 4000 : 8600) } : {}) } })));
  }
  const chars = Array.from({ length: count }, (_, i) => ({ good: true, pos: i * size, len: size, prop: { font: 12 } }));
  const range = (start: number, end: number) => ({ Start: start, End: end,
    get Text() { return visible(start, end - start); }, Information: () => true });
  const logic = { specHidden: { getText: (pos: number, len: number) => ({ text: visible(pos, len) }),
    prime: { getText: (pos: number, len: number) => currentText.slice(pos, pos + len) } },
    collectPapxs: (pos: number, len: number) => rows.filter(r => r.pos < pos + len && r.pos + r.len > pos),
    collectChpxs: (pos: number, len: number) => chars.filter(r => r.pos < pos + len && r.pos + r.len > pos) };
  const section = { getPageWidth: () => 12000, getPageMargin: () => ({ left: 1500, right: 1500 }),
    getColumnsCount: () => 1, getGutterMargin: () => 0, getMultiPages: () => 0, getTextFlow: () => 0 };
  let blocked = false;
  const callbacks = new Map<string, unknown>();
  const reply: Reply = { cmdName: 'autoAdjustTable', error: 0, success: true };
  const state = { timeout: false, reject: false, wrongWidth: false, replyDelayMs: 150, mutate: () => {}, reply };
  const send = vi.fn((command: Command, callback: (reply: Reply) => void) => {
    if (state.reject) return false;
    expect(blocked).toBe(false);
    blocked = true;
    callbacks.set(command.name, callback);
    if (!state.timeout) setTimeout(() => {
      const row = rows.find(r => r.pos === command.param.pos + size - 1)!;
      (row.prop.table_row as { rgdxa: number[] }).rgdxa = [0, 4500, state.wrongWidth ? 8000 : 9000];
      state.mutate();
      callback(state.reply);
      callbacks.delete(command.name);
      // Real WPS releases the lock after the callback, not before it.
      setTimeout(() => { blocked = false; }, 30);
    }, state.replyDelayMs);
    return true;
  });
  const info = Object.fromEntries(['isInTextbox', 'isTextboxSelected', 'isInHeaderFooter', 'isInFootnoteOrEndnote',
    'isPapxNonEditable', 'isSelectionRangeNonEditable', 'isNonEditableInRestrictedMode',
    'isIncludeUnEditableControl', 'isOutOfEditableArea'].map(k => [k, false]));
  const app = { isReadOnly: () => false, isWebMode: () => false, restrictEditHandler: { isRestrictProtectOn: false },
    openApi: { getTableCount: () => count, getTableRange: (i: number) => ({ pos: (i - 1) * size, len: size }) },
    data: { doc: { getDataLogic: () => logic, getMainTextLength: () => currentText.length,
      getBodyRange: () => ({ begin: 0, end: currentText.length }), contentControls: { collect: (): unknown[] => [] },
      sections: { getSection: () => section } },
    api: { isConnected: () => true, hasBlocking: () => blocked, hasCommands: () => blocked, commandCallbacks: callbacks },
    selection: { selContext: { isInHeaderFooter: false }, selInfo: { getSelectionInfo: () => info } } },
    view: { uilManager: { editHandler: { cmdExecutor: { sendCommandBlock: send } } } } };
  const api = { Application: { ActiveDocument: {
    Content: { Paragraphs: { Count: rows.length, Item: (i: number) => rows[i - 1] ? { Range: range(rows[i - 1]!.pos, rows[i - 1]!.pos + rows[i - 1]!.len) } : undefined } },
    Tables: { Count: count, Item: (i: number) => ({ Range: range((i - 1) * size, i * size), AutoFitBehavior: vi.fn() }) },
  } } };
  vi.useFakeTimers();
  vi.stubGlobal('APP', app); vi.stubGlobal('WPSOpenApi', api);
  vi.spyOn(performance, 'getEntriesByType').mockReturnValue((nested ? OA_20261228 : files).map(name => ({ name: `https://example.invalid/${name}` })) as PerformanceEntry[]);
  const run = async () => { const promise = executeOneShotLayoutApply(); await vi.runAllTimersAsync(); return promise; };
  return { app, api, rows, chars, logic, info, section, send, state, callbacks, run, hidden,
    changeText: () => { currentText = currentText.replace('单', '变'); },
    changeRaw: (at: number, char: string) => { currentText = currentText.slice(0, at) + char + currentText.slice(at + 1); } };
}

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function inheritedPage() {
  const f = setup(1);
  const margins = { top: 1440, bottom: 1440, left: 1800, right: 1800 };
  const page = { Count: 1, Item: () => ({ PageSetup: new Proxy({}, { set: () => { throw new Error('missing margin'); } }) }) };
  Object.assign(f.api.Application.ActiveDocument, { Sections: page });
  Object.assign(f.app.data.doc, { isCompatibilityMode: () => true });
  Object.assign(f.section, { getPageWidth: () => 11906, getPageHeight: () => 16838,
    getPageMargin: () => margins, sepx: { getPropVal: () => margins } });
  const row = f.rows[1]!.prop.table_row as { rgdxa: number[] };
  Object.assign(row, { rgdxa: [-107, 2243, 8413], defCellInnerMarginLeft: 108, defCellInnerMarginRight: 108 });
  const state = { timeout: false, reject: false, inert: false, changeText: false };
  let pending = false;
  const busy = f.app.data.api.hasBlocking;
  f.app.data.api.hasBlocking = () => pending || busy();
  const fit = f.send.getMockImplementation()!;
  f.send.mockImplementation((command, callback) => {
    if (command.name !== 'formatOp') return fit(command, callback);
    if (state.reject) return false;
    f.callbacks.set(command.name, callback);
    pending = true;
    if (!state.timeout) setTimeout(() => {
      callback({ cmdName: 'formatOp', success: true, error: 0 });
      f.callbacks.delete(command.name);
      setTimeout(() => {
        if (!state.inert) {
          for (const key of ['top', 'bottom', 'left', 'right'] as const) {
            margins[key] = Math.floor((command.param as unknown as typeof margins)[key] * 20 + 1e-6);
          }
        }
        if (state.changeText) f.changeText();
        pending = false;
      }, 100);
    }, 20);
    return true;
  });
  f.state.mutate = () => {
    const width = 11906 - margins.left - margins.right;
    row.rgdxa = [-107, 2500, width + 107];
  };
  return { ...f, margins, page, row, marginState: state };
}

describe('inherited page margins and compatibility table layout', () => {
  it('sets all four in points once, waits for the model, then fits to the new text area', async () => {
    const f = inheritedPage();
    expect(await f.run()).toMatchObject({ ok: true, counts: {
      pageMargins: { success: 4, mismatch: 0, skipped: 0 }, tables: { detected: 1, autofit: 1 },
    } });
    expect(f.send.mock.calls.map(([cmd]) => cmd.name)).toEqual(['formatOp', 'autoAdjustTable']);
    expect(f.send.mock.calls[0]![0].param).toMatchObject({ opType: 200, unit: 0, pos: 0, len: 1, scope: 0, broadcast: true });
    expect(f.margins).toEqual({ top: 2097, bottom: 1984, left: 1587, right: 1474 });
    expect(f.row.rgdxa).toEqual([-107, 2500, 8952]);
    expect(await f.run()).toMatchObject({ ok: true, counts: { tables: { autofit: 1 } } });
    expect(f.send).toHaveBeenCalledTimes(2);
  });

  it.each(['multi', 'readonly', 'control', 'callback', 'invalid'])('does not issue an unsafe margin command: %s', async mode => {
    const f = inheritedPage();
    if (mode === 'multi') f.page.Count = 2;
    if (mode === 'readonly') f.app.isReadOnly = () => true;
    if (mode === 'control') f.app.data.doc.contentControls.collect = () => [{}];
    if (mode === 'callback') f.callbacks.set('formatOp', 'busy');
    if (mode === 'invalid') f.margins.top = NaN;
    expect(await f.run()).toMatchObject(mode === 'readonly'
      ? { ok: false, errorCode: 'read-only' }
      : { ok: true, counts: { pageMargins: { skipped: 4 } } });
    expect(f.send).not.toHaveBeenCalled();
    if (mode === 'callback') expect(f.callbacks.get('formatOp')).toBe('busy');
  });

  it.each(['reject', 'timeout', 'inert', 'changeText'] as const)('locks after %s without a second write', async mode => {
    const f = inheritedPage();
    f.marginState[mode] = true;
    expect(await f.run()).toEqual({ ok: false, errorCode: 'apply-failed', stage: 'margins@0:s' });
    expect(f.send).toHaveBeenCalledTimes(1);
    expect(f.callbacks.size).toBe(0);
  });
});

describe('table fit page', () => {
  it('fits all 21 tables serially with explicit ranges and mode 0, preserving cell formatting', async () => {
    const { run, send, rows, chars, callbacks } = setup(21);
    expect(await run()).toMatchObject({ ok: true, counts: { tables: { detected: 21, autofit: 21 } } });
    expect(send).toHaveBeenCalledTimes(21);
    expect(send.mock.calls.map(([c]) => c)).toEqual(Array.from({ length: 21 }, (_, i) => ({ name: 'autoAdjustTable', param: { pos: i * 5, len: 5, mode: 0 } })));
    expect(rows.filter(r => r.prop.para_type === 1).every(r => r.prop.font === 12)).toBe(true);
    expect(chars.every(c => c.prop.font === 12)).toBe(true);
    expect(callbacks.size).toBe(0);
  });

  it('accepts an ordinary paragraph inside a multi-paragraph cell', async () => {
    const { run, rows } = setup(); delete rows[0]!.prop.para_type;
    expect(await run()).toMatchObject({ ok: true, counts: { tables: { autofit: 2 } } });
  });

  it('allows the native width revision on row markers without changing cell formatting', async () => {
    const f = setup(1);
    f.state.mutate = () => { f.rows[1]!.prop.revision = { paraFormat: { historyBag: { table_row: { rgdxa: [0, 1000, 2000] } } } }; };
    expect(await f.run()).toMatchObject({ ok: true, counts: { tables: { autofit: 1 } } });
  });

  it('fits a table whose cells hold tracked-deleted (hidden) text', async () => {
    const f = setup(1); f.hidden.add(1);
    expect(await f.run()).toMatchObject({ ok: true, counts: { tables: { autofit: 1 } } });
    expect(f.send.mock.calls[0]![0].param).toEqual({ pos: 0, len: 5, mode: 0 });
  });

  it('stops when hidden deleted text changes during the fit', async () => {
    const f = setup(1); f.hidden.add(1);
    f.state.mutate = () => { f.changeRaw(1, '变'); };
    expect(await f.run()).toEqual({ ok: false, errorCode: 'apply-failed', stage: 'table-fit@1:s' });
    expect(f.send).toHaveBeenCalledTimes(1);
  });

  it('waits for the permission refresh after a successful reply without resending', async () => {
    const f = setup(1);
    f.state.mutate = () => {
      f.app.isReadOnly = () => true;
      setTimeout(() => { f.app.isReadOnly = () => false; }, 200);
    };
    expect(await f.run()).toMatchObject({ ok: true, counts: { tables: { autofit: 1 } } });
    expect(f.send).toHaveBeenCalledTimes(1);
  });

  it.each(['build', 'readonly', 'web', 'protect', 'offline', 'controls', 'columns', 'gutter', 'multi', 'flow', 'callback', 'text-context', 'count', 'range', 'native-text', 'structure', 'missing-chars', 'char-gap'])(
    'does not dispatch on unsupported preflight: %s', async reason => {
      const f = setup(1);
      if (reason === 'build') vi.mocked(performance.getEntriesByType).mockReturnValue([]);
      if (reason === 'readonly') f.app.isReadOnly = () => true;
      if (reason === 'web') f.app.isWebMode = () => true;
      if (reason === 'protect') f.app.restrictEditHandler.isRestrictProtectOn = true;
      if (reason === 'offline') f.app.data.api.isConnected = () => false;
      if (reason === 'controls') f.app.data.doc.contentControls.collect = () => [{}];
      if (reason === 'columns') f.section.getColumnsCount = () => 2;
      if (reason === 'gutter') f.section.getGutterMargin = () => 1;
      if (reason === 'multi') f.section.getMultiPages = () => 1;
      if (reason === 'flow') f.section.getTextFlow = () => 1;
      if (reason === 'callback') f.callbacks.set('autoAdjustTable', () => {});
      if (reason === 'text-context') f.info.isInTextbox = true;
      if (reason === 'count') f.app.openApi.getTableCount = () => 2;
      if (reason === 'range') f.app.openApi.getTableRange = () => ({ pos: 1, len: 4 });
      if (reason === 'native-text') f.logic.specHidden.getText = () => ({ text: '不同' });
      if (reason === 'structure') f.rows[0]!.pos = 1;
      if (reason === 'missing-chars') f.logic.collectChpxs = () => [];
      if (reason === 'char-gap') f.chars[0]!.len -= 1;
      expect(await f.run()).toMatchObject(reason === 'readonly'
        ? { ok: false, errorCode: 'read-only' }
        : { ok: true, counts: { tables: { autofit: 0 } } });
      expect(f.send).not.toHaveBeenCalled();
    },
  );

  it('skips a nested table while continuing other independently verified tables', async () => {
    const f = setup(2); f.rows[0]!.prop.nest_level = 2;
    expect(await f.run()).toMatchObject({ ok: true, counts: { tables: { detected: 2, autofit: 1 } } });
    expect(f.send).toHaveBeenCalledTimes(1);
    expect(f.send.mock.calls[0]![0].param.pos).toBe(5);
  });

  it('expands the outer grid only once with a fully verified two-level table', async () => {
    const f = setup(1, true);
    // The WPS auto-fit command redistributes space to the column holding
    // the nested table. The ordinary sibling column becomes narrower.
    f.state.mutate = () => { (f.rows[6]!.prop.table_row as { rgdxa: number[] }).rgdxa[1] = 5931; };
    expect(await f.run()).toMatchObject({ ok: true, counts: { tables: { detected: 1, autofit: 1 } } });
    expect(f.rows[3]!.prop.table_row).toMatchObject({ rgdxa: [0, 2000, 4000] });
    expect(f.send).toHaveBeenCalledTimes(1);
    expect(await f.run()).toMatchObject({ ok: true, counts: { tables: { autofit: 1 } } });
    expect(f.send).toHaveBeenCalledTimes(1);
  });

  it.each(['depth', 'shrink', 'merged', 'no-inner-row', 'old-build', 'hidden'])('does not dispatch for an unsafe nested table (%s)', async why => {
    const f = setup(1, true);
    if (why === 'depth') f.rows[1]!.prop.nest_level = 3;
    if (why === 'shrink') f.section.getPageWidth = () => 10000;
    if (why === 'merged') (f.rows[3]!.prop.table_row as { tableCells: { vertMerge: number }[] }).tableCells[0]!.vertMerge = 1;
    if (why === 'no-inner-row') Object.assign(f.rows[3]!.prop, { para_type: 1, table_row: undefined });
    if (why === 'old-build') vi.mocked(performance.getEntriesByType).mockReturnValue(files.map(name => ({ name })) as PerformanceEntry[]);
    if (why === 'hidden') f.hidden.add(2);
    expect(await f.run()).toMatchObject({ ok: true, counts: { tables: { autofit: 0 } } });
    expect(f.send).not.toHaveBeenCalled();
  });

  it('stops without replay if a table command changes the inner grid', async () => {
    const f = setup(1, true);
    f.state.mutate = () => { (f.rows[3]!.prop.table_row as { rgdxa: number[] }).rgdxa[1] = 1950; };
    expect(await f.run()).toMatchObject({ ok: false, errorCode: 'apply-failed' });
    expect(f.send).toHaveBeenCalledTimes(1);
  });

  it('stops without replay when the host narrows a cell containing a nested table', async () => {
    const f = setup(1, true);
    f.state.mutate = () => { (f.rows[6]!.prop.table_row as { rgdxa: number[] }).rgdxa[1] = 4250; };
    expect(await f.run()).toMatchObject({ ok: false, errorCode: 'apply-failed' });
    expect(f.send).toHaveBeenCalledTimes(1);
  });

  it.each(['reject', 'throw', 'timeout', 'error', 'wrong-reply', 'width', 'text', 'paragraph', 'font', 'session', 'moved', 'disconnected'])(
    'stops on an attempted command with unknown/failed result, without replay: %s', async reason => {
      const f = setup(2);
      if (reason === 'reject') f.state.reject = true;
      if (reason === 'throw') f.send.mockImplementation(() => { throw new Error('failed'); });
      if (reason === 'timeout') f.state.timeout = true;
      if (reason === 'error') f.state.reply.error = 1;
      if (reason === 'wrong-reply') f.state.reply.cmdName = 'unrelated';
      if (reason === 'width') f.state.wrongWidth = true;
      if (reason === 'text') f.state.mutate = f.changeText;
      if (reason === 'paragraph') f.state.mutate = () => { f.rows[0]!.prop.font = 16; };
      if (reason === 'font') f.state.mutate = () => { f.chars[0]!.prop.font = 16; };
      if (reason === 'session') f.state.mutate = () => { vi.stubGlobal('APP', { ...f.app }); };
      if (reason === 'moved') f.state.mutate = () => { f.app.openApi.getTableRange = () => ({ pos: 1, len: 4 }); };
      if (reason === 'disconnected') f.state.mutate = () => { f.app.data.api.isConnected = () => false; };
      // Audit A-01: the stop point names the first table, not the last walked paragraph Item.
      expect(await f.run()).toEqual({ ok: false, errorCode: 'apply-failed', stage: 'table-fit@1:s' });
      expect(f.send).toHaveBeenCalledTimes(1);
      expect(f.callbacks.size).toBe(0);
    },
  );

  it('reports the second table when the first one fits and the second does not', async () => {
    const f = setup(2);
    // The width is set before mutate runs, so the first reply arms a wrong width for the second.
    f.state.mutate = () => { f.state.wrongWidth = true; };
    expect(await f.run()).toEqual({ ok: false, errorCode: 'apply-failed', stage: 'table-fit@2:s' });
    expect(f.send).toHaveBeenCalledTimes(2);
  });

  it('skips tables already matching page width within 2 twips without dispatching', async () => {
    const f = setup(2);
    (f.rows[1]!.prop.table_row as { rgdxa: number[] }).rgdxa = [0, 4500, 9002];
    expect(await f.run()).toMatchObject({ ok: true, counts: { tables: { detected: 2, autofit: 2 } } });
    expect(f.send).toHaveBeenCalledTimes(1);
    expect(f.send.mock.calls[0]![0].param.pos).toBe(5);
  });

  it('tolerates slow server autoAdjustTable replies over 20s up to 60s, and still locks past 60s', async () => {
    const slow = setup(1);
    slow.state.replyDelayMs = 25_000;
    expect(await slow.run()).toMatchObject({ ok: true, counts: { tables: { detected: 1, autofit: 1 } } });
    expect(slow.send).toHaveBeenCalledTimes(1);

    const hung = setup(1);
    hung.state.replyDelayMs = 61_000;
    expect(await hung.run()).toEqual({ ok: false, errorCode: 'apply-failed', stage: 'table-fit@1:s' });
    expect(hung.send).toHaveBeenCalledTimes(1);
    expect(hung.callbacks.size).toBe(0);
  });

  it('reads upstream.collectChpxs to avoid styled-cache row-marker pollution, frees pooled runs, and still catches real char edits', async () => {
    const f = setup(1);
    const freed = vi.fn();
    const upstreamChars = [{ good: true, pos: 0, len: 5, prop: { font: 12 } as Record<string, unknown>, free: freed }];
    (f.logic as Record<string, unknown>).upstream = {
      collectChpxs: vi.fn((pos: number, len: number) => upstreamChars.filter(c => c.pos < pos + len && c.pos + c.len > pos)),
    };
    // Simulate WPS's collectChpxs cache bug polluting styled chpx on the row marker after autoAdjustTable.
    f.state.mutate = () => { f.chars[0]!.prop.font = 99; };
    expect(await f.run()).toMatchObject({ ok: true, counts: { tables: { detected: 1, autofit: 1 } } });
    expect(freed).toHaveBeenCalled();

    // Real character-format mutation in upstream must still fail closed.
    const f2 = setup(1);
    const upstreamChars2 = [{ good: true, pos: 0, len: 5, prop: { font: 12 } as Record<string, unknown> }];
    (f2.logic as Record<string, unknown>).upstream = {
      collectChpxs: vi.fn((pos: number, len: number) => upstreamChars2.filter(c => c.pos < pos + len && c.pos + c.len > pos)),
    };
    f2.state.mutate = () => { upstreamChars2[0]!.prop.font = 16; };
    expect(await f2.run()).toEqual({ ok: false, errorCode: 'apply-failed', stage: 'table-fit@1:s' });
    expect(f2.send).toHaveBeenCalledTimes(1);
  });

  it('waits for pending paragraph commands to drain before table fitting so tables are not skipped', async () => {
    const f = setup(2);
    let pending = true;
    const origHasCommands = f.app.data.api.hasCommands;
    const origHasBlocking = f.app.data.api.hasBlocking;
    f.app.data.api.hasCommands = () => pending || origHasCommands();
    f.app.data.api.hasBlocking = () => pending || origHasBlocking();
    setTimeout(() => { pending = false; }, 200);
    expect(await f.run()).toMatchObject({ ok: true, counts: { tables: { detected: 2, autofit: 2 } } });
    expect(f.send).toHaveBeenCalledTimes(2);
  });

  it('reports a min-width clamped over-wide table as unadjusted without locking and continues remaining tables', async () => {
    const f = setup(2);
    // First table starts wider than pageWidth (9000) and WPS clamps it at 9200.
    (f.rows[1]!.prop.table_row as { rgdxa: number[] }).rgdxa = [0, 5000, 10352];
    const origMutate = f.state.mutate;
    let calls = 0;
    f.state.mutate = () => {
      calls += 1;
      if (calls === 1) (f.rows[1]!.prop.table_row as { rgdxa: number[] }).rgdxa = [0, 4600, 9200];
      origMutate();
    };
    expect(await f.run()).toMatchObject({ ok: true, counts: { tables: { detected: 2, autofit: 1 } } });
    expect(f.send).toHaveBeenCalledTimes(2);
    expect(f.callbacks.size).toBe(0);

    // If cell formatting changes while clamped, it must still lock.
    const f2 = setup(1);
    (f2.rows[1]!.prop.table_row as { rgdxa: number[] }).rgdxa = [0, 5000, 10352];
    f2.state.mutate = () => {
      (f2.rows[1]!.prop.table_row as { rgdxa: number[] }).rgdxa = [0, 4600, 9200];
      f2.rows[0]!.prop.font = 16;
    };
    expect(await f2.run()).toEqual({ ok: false, errorCode: 'apply-failed', stage: 'table-fit@1:s' });
  });

  it('A-15: respects a tight deadlineAt instead of waiting 60s for a stalled table command', async () => {
    const f = setup(1);
    f.state.timeout = true;
    const pending = executeOneShotLayoutApply({ deadlineAt: Date.now() + 120 });
    await vi.advanceTimersByTimeAsync(200);
    expect(await pending).toMatchObject({ ok: false, errorCode: 'apply-failed' });
  });
});
