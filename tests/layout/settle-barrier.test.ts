import { afterEach, describe, expect, it, vi } from 'vitest';
import { executeOneShotLayoutApply } from '../../src/wps/one-shot-layout-apply';

// 2026-11-05 真机（test 公文，修订开启）：已核对构建的公开接口按顺序逐个执行，
// WhenStacksEmpty 要等整个接口队列清空；等待期间侧栏的正文读取排进队列，二者互等，
// 编辑器公开接口全部卡死，套用 270 秒后锁定。已核对构建改用一次排在写入之后的只读
// 调用（读修订状态）作屏障；其他构建仍用 WhenStacksEmpty。

const buildFiles = ['index-pc.e0da7130.chunk.zh-CN.js', 'doc_application_pc.cb443fd7.chunk.zh-CN.js',
  'doc_rc_handler_pc.c5fd2823.chunk.zh-CN.js', 'uilManager_pc.eecedca4.chunk.zh-CN.js'];

afterEach(() => {
  vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});

function host(verified: boolean) {
  const texts = ['关于做好有关工作的通知\r', '一、总体要求\r', '现将有关事项通知如下。\r'];
  let offset = 0;
  const rows = texts.map(text => { const row = { pos: offset, end: offset + text.length }; offset += text.length; return row; });
  const all = texts.join('');
  const events: string[] = [];
  const holder = (start: number, end: number) => ({
    Text: all.slice(start, end), Start: start, End: end,
    Font: new Proxy({}, { set: (_t, key) => { events.push(`write:${String(key)}`); return true; } }),
    ParagraphFormat: { SetAlignment: vi.fn(), SetFixedLineSpacing: vi.fn() },
  });
  const paragraphs = rows.map(row => holder(row.pos, row.end));
  // A host barrier that would never return while another call waits behind it.
  const whenStacksEmpty = vi.fn(() => new Promise(() => undefined));
  const document = {
    get TrackRevisions() { events.push('barrier-read'); return true; },
    Content: { Paragraphs: { Count: rows.length, Item: (i: number) => paragraphs[i - 1] ? { Range: paragraphs[i - 1] } : undefined } },
    Range: (start: number, end: number) => holder(start, end),
  };
  vi.stubGlobal('WPSOpenApi', { Application: { WhenStacksEmpty: whenStacksEmpty, ActiveDocument: document } });
  vi.spyOn(performance, 'getEntriesByType').mockReturnValue(
    (verified ? buildFiles : []).map(name => ({ name: `https://wps.example/${name}` }) as PerformanceEntry));
  return { events, whenStacksEmpty };
}

describe('apply barrier after batched writes', () => {
  it('reads the revision state behind the writes instead of waiting on WhenStacksEmpty on the verified builds', async () => {
    const { events, whenStacksEmpty } = host(true);
    const outcome = await executeOneShotLayoutApply();
    expect(outcome).toMatchObject({ ok: true });
    expect(whenStacksEmpty).not.toHaveBeenCalled();
    const firstWrite = events.findIndex(event => event.startsWith('write:'));
    expect(firstWrite).toBeGreaterThanOrEqual(0);
    expect(events.slice(firstWrite).includes('barrier-read')).toBe(true);
  });

  it('keeps the host barrier on other builds', async () => {
    vi.useFakeTimers();
    const { whenStacksEmpty } = host(false);
    const pending = executeOneShotLayoutApply();
    await vi.runAllTimersAsync();
    expect(await pending).toMatchObject({ ok: true });
    expect(whenStacksEmpty).toHaveBeenCalled();
  });
});
