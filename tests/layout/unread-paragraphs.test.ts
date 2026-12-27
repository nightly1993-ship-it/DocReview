import { afterEach, describe, expect, it, vi } from 'vitest';
import { executeOneShotLayoutApply } from '../../src/wps/one-shot-layout-apply';
import { describeLayoutApplyResult } from '../../src/layout/apply-message';

// 2026-11-05/06 真机（320 段长文、修订开启）：套用到第 180 段左右，编辑器把内部文档对象
// 整个换成重新载入的同一公文（APP.data.doc 换了对象）。此后此前取得的公开段落集合对后面的
// 段落读作起止 0、文字为空。2.1.69 前的逻辑当空段跳过，侧栏报“已套用标准格式（178 段）”；
// 第一次修复改为等排版，可新文档早已排完、旧对象永远不就绪，每段空等 8 秒，270 秒后锁定。

const buildFiles = ['index-pc.e0da7130.chunk.zh-CN.js', 'doc_application_pc.cb443fd7.chunk.zh-CN.js',
  'doc_rc_handler_pc.c5fd2823.chunk.zh-CN.js', 'uilManager_pc.eecedca4.chunk.zh-CN.js'];
const TEXTS = ['关于做好有关工作的通知\r', '现将有关事项通知如下。\r', '各单位要认真落实。\r', '请按时报送材料。\r'];

afterEach(() => {
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

type Holder = { Text: string; Start: number; End: number; Font: object; ParagraphFormat: object };

function publicHost(rangeFor: (index: number, holder: (start: number, end: number) => Holder) => Holder | undefined,
  pastEndEmpty = false) {
  let offset = 0;
  const rows = TEXTS.map(text => { const row = { pos: offset, end: offset + text.length }; offset += text.length; return row; });
  const all = TEXTS.join('');
  const writes: number[] = [];
  const holder = (start: number, end: number): Holder => ({
    Text: all.slice(start, end), Start: start, End: end,
    Font: new Proxy({}, { set: () => { writes.push(start); return true; } }),
    ParagraphFormat: { SetAlignment: vi.fn(() => { writes.push(start); }), SetFixedLineSpacing: vi.fn(() => { writes.push(start); }) },
  });
  const fetches = new Map<number, number>();
  vi.stubGlobal('WPSOpenApi', { Application: { WhenStacksEmpty: vi.fn(), ActiveDocument: {
    TrackRevisions: false,
    Content: { Paragraphs: { Count: rows.length, Item: (i: number) => {
      const row = rows[i - 1];
      fetches.set(i, (fetches.get(i) ?? 0) + 1);
      // 2026-11-06 真机：文末之后的各项仍返回段落，范围读作空。
      if (!row) return pastEndEmpty ? { Range: empty() } : undefined;
      return { Range: rangeFor(i, holder) ?? holder(row.pos, row.end) };
    } } },
    Range: (start: number, end: number) => holder(start, end),
  } } });
  vi.spyOn(performance, 'getEntriesByType').mockReturnValue(
    buildFiles.map(name => ({ name: `https://wps.example/${name}` }) as PerformanceEntry));
  return { rows, writes, fetches };
}

const empty = (): Holder => ({ Text: '', Start: 0, End: 0, Font: {}, ParagraphFormat: {} });

describe('paragraphs whose public range reads empty', () => {
  it('stops writing at once when the editor replaced its document and reports where it stopped', async () => {
    let replaced = false;
    const { writes, fetches } = publicHost((index) => {
      if (index < 3) return undefined;
      // The editor reloads the document while paragraph 3 is fetched.
      if (!replaced) { replaced = true; (globalThis as unknown as { APP: { data: { doc: object } } }).APP.data.doc = {}; }
      return empty();
    });
    const executor = { exec: vi.fn(() => true) };
    const rows = TEXTS.map((text, i) => ({ good: true, pos: TEXTS.slice(0, i).join('').length, len: text.length, text, prop: {} }));
    const logic = {
      specHidden: { getText: (pos: number, len: number) => ({ text: TEXTS.join('').slice(pos, pos + len) }) },
      collectPapxs: (pos: number, len: number) => rows.filter(r => r.pos < pos + len && r.pos + r.len > pos),
    };
    const doc = { getDataLogic: () => logic, getMainTextLength: () => TEXTS.join('').length,
      getBodyRange: () => ({ begin: 0, end: TEXTS.join('').length }), contentControls: { collect: (): unknown[] => [] } };
    vi.stubGlobal('APP', { isReadOnly: () => false, restrictEditHandler: { isRestrictProtectOn: false },
      data: { doc, api: { isConnected: () => true, hasBlocking: () => false } },
      view: { uilManager: { editHandler: { cmdExecutor: executor, paraFormat: { docCmdExec: executor } } } } });
    let writesAtReplace = -1, execAtReplace = -1;
    const started = Date.now();
    const pending = executeOneShotLayoutApply();
    const watch = setInterval(() => { if (replaced && writesAtReplace < 0) { writesAtReplace = writes.length; execAtReplace = executor.exec.mock.calls.length; } }, 0);
    const outcome = await pending;
    clearInterval(watch);
    expect(Date.now() - started).toBeLessThan(3_000);
    expect(outcome).toMatchObject({ ok: true });
    if (!outcome.ok) throw new Error('apply failed');
    const stoppedAt = Number(/编辑器重载:第(\d+)段/u.exec(outcome.summary ?? '')?.[1]);
    expect(stoppedAt).toBeGreaterThanOrEqual(1);
    expect(stoppedAt).toBeLessThanOrEqual(3);
    expect(fetches.get(4)).toBeUndefined();
    expect(fetches.get(3)).toBe(1);
    if (writesAtReplace >= 0) {
      expect(writes.length).toBe(writesAtReplace);
      expect(executor.exec.mock.calls.length).toBe(execAtReplace);
    }
    expect(outcome.summary ?? '').not.toContain('段落读取');
    expect(describeLayoutApplyResult(outcome))
      .toContain(`编辑器在套用过程中重新载入了公文，第 ${String(stoppedAt)} 段起未套用完，请再点一次「套用标准格式」。`);
  });

  it('counts a paragraph that reads empty without a document change instead of treating it as blank', async () => {
    const { fetches } = publicHost(index => (index === 4 ? empty() : undefined));
    const started = Date.now();
    const outcome = await executeOneShotLayoutApply();
    expect(Date.now() - started).toBeLessThan(3_000);
    expect(outcome).toMatchObject({ ok: true, applied: 3 });
    if (!outcome.ok) throw new Error('apply failed');
    expect(fetches.get(4)).toBe(1);
    expect(outcome.summary).toContain('段落读取:未完成1段');
    expect(outcome.summary).not.toContain('编辑器重载');
    expect(describeLayoutApplyResult(outcome)).toContain('另有 1 段读取不到，未套用，请稍后再点「套用标准格式」。');
  });

  it('ends the walk at the empty items after the last paragraph instead of counting them as unread', async () => {
    const { fetches } = publicHost(() => undefined, true);
    const started = Date.now();
    const outcome = await executeOneShotLayoutApply();
    expect(Date.now() - started).toBeLessThan(3_000);
    expect(outcome).toMatchObject({ ok: true, applied: 4 });
    if (!outcome.ok) throw new Error('apply failed');
    expect(outcome.summary ?? '').not.toContain('段落读取');
    expect(Math.max(...fetches.keys())).toBeLessThanOrEqual(6);
    expect(describeLayoutApplyResult(outcome)).toBe('已套用标准格式（4 段）。');
  });

  // 2026-11-06 真机（S6，修订关闭）：套用前删了几段后，删段前取得的段落集合仍按旧段数
  // 返回文末之后的旧项，范围越过文档末尾；旧逻辑去核对它的编号，误报“第 27 段自动编号无法确认”。
  it('stops at items lying past the document end instead of reporting their numbering', async () => {
    const all = TEXTS.join('');
    let offset = 0;
    const rows = TEXTS.map(text => { const row = { pos: offset, end: offset + text.length }; offset += text.length; return row; });
    const holder = (start: number, end: number, text?: string) => ({
      Text: text ?? all.slice(start, end), Start: start, End: end, Font: {},
      ParagraphFormat: { SetAlignment: vi.fn(), SetFixedLineSpacing: vi.fn() },
    });
    const fetches = new Map<number, number>();
    vi.stubGlobal('WPSOpenApi', { Application: { WhenStacksEmpty: vi.fn(), ActiveDocument: {
      TrackRevisions: false,
      Content: { Paragraphs: { Count: rows.length + 2, Item: (i: number) => {
        fetches.set(i, (fetches.get(i) ?? 0) + 1);
        const row = rows[i - 1];
        if (row) return { Range: holder(row.pos, row.end) };
        // Stale items: beyond the end of the current document.
        return i <= rows.length + 2 ? { Range: holder(all.length, all.length + 6, '已删除的段落\r') } : undefined;
      } } },
      Range: (start: number, end: number) => holder(start, end),
    } } });
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue(
      buildFiles.map(name => ({ name: `https://wps.example/${name}` }) as PerformanceEntry));
    const papx = rows.map(r => ({ good: true, pos: r.pos, len: r.end - r.pos, prop: { list_id: -1 } }));
    const logic = {
      specHidden: { getText: (pos: number, len: number) => ({ text: all.slice(pos, pos + len) }), prime: { getText: (pos: number, len: number) => all.slice(pos, pos + len) } },
      collectPapxs: (pos: number, len: number) => papx.filter(r => r.pos < pos + len && r.pos + r.len > pos),
      collectChpxs: (): unknown[] => [],
    };
    const doc = { getDataLogic: () => logic, getMainTextLength: () => all.length,
      getBodyRange: () => ({ begin: 0, end: all.length }), contentControls: { collect: (): unknown[] => [] } };
    const executor = { exec: vi.fn(() => true) };
    vi.stubGlobal('APP', { isReadOnly: () => false, restrictEditHandler: { isRestrictProtectOn: false },
      data: { doc, api: { isConnected: () => true, hasBlocking: () => false } },
      view: { uilManager: { editHandler: { cmdExecutor: executor, paraFormat: { docCmdExec: executor } } } } });
    const outcome = await executeOneShotLayoutApply();
    expect(outcome).toMatchObject({ ok: true });
    if (!outcome.ok) throw new Error('apply failed');
    expect(outcome.summary ?? '').not.toContain('未能确认');
    expect(outcome.summary ?? '').not.toContain('编号未确认');
    expect(describeLayoutApplyResult(outcome)).not.toContain('自动编号无法确认层级');
    expect(fetches.get(rows.length + 2)).toBeUndefined();
  });

  it('A-14: stops at EOF even when stale Paragraphs.Count exceeds real count by 4', async () => {
    const all = TEXTS.join('');
    let offset = 0;
    const rows = TEXTS.map(text => { const row = { pos: offset, end: offset + text.length }; offset += text.length; return row; });
    const holder = (start: number, end: number, text?: string) => ({
      Text: text ?? all.slice(start, end), Start: start, End: end, Font: {},
      ParagraphFormat: { SetAlignment: vi.fn(), SetFixedLineSpacing: vi.fn() },
    });
    vi.stubGlobal('WPSOpenApi', { Application: { WhenStacksEmpty: vi.fn(), ActiveDocument: {
      TrackRevisions: false,
      Content: { Paragraphs: { Count: rows.length + 4, Item: (i: number) => {
        const row = rows[i - 1];
        if (row) return { Range: holder(row.pos, row.end) };
        return { Range: holder(all.length, all.length + 6, '已删除的段落\r') };
      } } },
      Range: (start: number, end: number) => holder(start, end),
    } } });
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue(
      buildFiles.map(name => ({ name: `https://wps.example/${name}` }) as PerformanceEntry));
    const papx = rows.map(r => ({ good: true, pos: r.pos, len: r.end - r.pos, prop: { list_id: -1 } }));
    const logic = {
      specHidden: { getText: (pos: number, len: number) => ({ text: all.slice(pos, pos + len) }), prime: { getText: (pos: number, len: number) => all.slice(pos, pos + len) } },
      collectPapxs: (pos: number, len: number) => papx.filter(r => r.pos < pos + len && r.pos + r.len > pos),
      collectChpxs: (): unknown[] => [],
    };
    const doc = { getDataLogic: () => logic, getMainTextLength: () => all.length,
      getBodyRange: () => ({ begin: 0, end: all.length }), contentControls: { collect: (): unknown[] => [] } };
    const executor = { exec: vi.fn(() => true) };
    vi.stubGlobal('APP', { isReadOnly: () => false, restrictEditHandler: { isRestrictProtectOn: false },
      data: { doc, api: { isConnected: () => true, hasBlocking: () => false } },
      view: { uilManager: { editHandler: { cmdExecutor: executor, paraFormat: { docCmdExec: executor } } } } });
    const outcome = await executeOneShotLayoutApply();
    expect(outcome).toMatchObject({ ok: true });
    if (!outcome.ok) throw new Error('apply failed');
    expect(outcome.summary ?? '').not.toContain('未能确认');
    expect(outcome.summary ?? '').not.toContain('编号未确认');
  });
});
