import { afterEach, describe, expect, it, vi } from 'vitest';
import { executeOneShotLayoutApply } from '../../src/wps/one-shot-layout-apply';

const files = ['index-pc.e0da7130.chunk.zh-CN.js', 'doc_application_pc.cb443fd7.chunk.zh-CN.js',
  'doc_rc_handler_pc.c5fd2823.chunk.zh-CN.js', 'uilManager_pc.eecedca4.chunk.zh-CN.js'];
type Reply = { cmdName: string; error: number; success: boolean };
type Command = { name: string; param: { pos: number; len: number; mode: number } };

function setup(count = 2) {
  const text = Array.from({ length: count }, () => '单元格\r\r').join('');
  const size = '单元格\r\r'.length;
  let currentText = text;
  const rows = Array.from({ length: count }, (_, i) => [
    { good: true, pos: i * size, len: size - 1, prop: { nest_level: 1, para_type: 1, font: 12 } as Record<string, unknown> },
    { good: true, pos: i * size + size - 1, len: 1, prop: { nest_level: 1, para_type: 2,
      table_row: { rgdxa: [0, 1000, 2000], tableCells: [{}, {}] } } as Record<string, unknown> },
  ]).flat();
  const chars = Array.from({ length: count }, (_, i) => ({ good: true, pos: i * size, len: size, prop: { font: 12 } }));
  const range = (start: number, end: number) => ({ Start: start, End: end,
    get Text() { return currentText.slice(start, end); }, Information: () => true });
  const logic = { specHidden: { getText: (pos: number, len: number) => ({ text: currentText.slice(pos, pos + len) }) },
    collectPapxs: (pos: number, len: number) => rows.filter(r => r.pos < pos + len && r.pos + r.len > pos),
    collectChpxs: (pos: number, len: number) => chars.filter(r => r.pos < pos + len && r.pos + r.len > pos) };
  const section = { getPageWidth: () => 12000, getPageMargin: () => ({ left: 1500, right: 1500 }),
    getColumnsCount: () => 1, getGutterMargin: () => 0, getMultiPages: () => 0, getTextFlow: () => 0 };
  let blocked = false;
  const callbacks = new Map<string, unknown>();
  const reply: Reply = { cmdName: 'autoAdjustTable', error: 0, success: true };
  const state = { timeout: false, reject: false, wrongWidth: false, mutate: () => {}, reply };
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
    }, 150);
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
  vi.spyOn(performance, 'getEntriesByType').mockReturnValue(files.map(name => ({ name: `https://example.invalid/${name}` })) as PerformanceEntry[]);
  const run = async (scan = true) => { const promise = executeOneShotLayoutApply(['单元格'], scan); await vi.runAllTimersAsync(); return promise; };
  return { app, api, rows, chars, logic, info, section, send, state, callbacks, run,
    changeText: () => { currentText = currentText.replace('单', '变'); } };
}

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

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

  it('waits for the permission refresh after a successful reply without resending', async () => {
    const f = setup(1);
    f.state.mutate = () => {
      f.app.isReadOnly = () => true;
      setTimeout(() => { f.app.isReadOnly = () => false; }, 200);
    };
    expect(await f.run()).toMatchObject({ ok: true, counts: { tables: { autofit: 1 } } });
    expect(f.send).toHaveBeenCalledTimes(1);
  });

  it.each(['build', 'scan', 'readonly', 'web', 'protect', 'offline', 'controls', 'columns', 'gutter', 'multi', 'flow', 'callback', 'text-context', 'count', 'range', 'native-text', 'structure', 'missing-chars', 'char-gap'])(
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
      expect(await f.run(reason !== 'scan')).toMatchObject({ ok: true, counts: { tables: { autofit: 0 } } });
      expect(f.send).not.toHaveBeenCalled();
    },
  );

  it('skips a nested table while continuing other independently verified tables', async () => {
    const f = setup(2); f.rows[0]!.prop.nest_level = 2;
    expect(await f.run()).toMatchObject({ ok: true, counts: { tables: { detected: 2, autofit: 1 } } });
    expect(f.send).toHaveBeenCalledTimes(1);
    expect(f.send.mock.calls[0]![0].param.pos).toBe(5);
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
      expect(await f.run()).toMatchObject({ ok: false, errorCode: 'apply-failed' });
      expect(f.send).toHaveBeenCalledTimes(1);
      expect(f.callbacks.size).toBe(0);
    },
  );
});
