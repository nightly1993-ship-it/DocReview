import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';
import type { Sidebar } from '../../src/ui/Sidebar';
import {
  createDocumentInvalidated,
  createFinalReadResultFail,
  createFinalReadResultOk,
} from '../../src/wps/read-protocol';

const mocks = vi.hoisted(() => ({ render: vi.fn(), sendMessage: vi.fn(), connect: vi.fn(), disconnect: vi.fn(), removeListener: vi.fn(), addListener: vi.fn(), showReloadNotice: vi.fn(), setInterval: vi.fn() }));
vi.mock('wxt/utils/define-content-script', () => ({ defineContentScript: (value: unknown) => value }));
vi.mock('wxt/browser', () => ({ browser: {
  runtime: {
    sendMessage: mocks.sendMessage,
    onMessage: { addListener: mocks.addListener, removeListener: mocks.removeListener },
    connect: mocks.connect,
  },
  // No storage mock: the sidebar must never touch extension storage
  // (storage.local is restricted to trusted contexts).
} }));
vi.mock('../../src/ui/reload-notice', () => ({ showReloadNotice: mocks.showReloadNotice }));
vi.mock('react-dom/client', () => ({ default: {
  createRoot: () => ({ render: mocks.render, unmount: vi.fn() }),
} }));
vi.mock('wxt/utils/content-script-ui/shadow-root', () => ({
  createShadowRootUi: async (_ctx: unknown, options: {
    onMount: (container: unknown, shadow: unknown, host: unknown) => unknown;
  }) => ({
    mount: () => options.onMount({ style: {}, append: vi.fn() }, {}, { style: {} }),
    remove: vi.fn(),
  }),
}));

import { RequestIdLedger } from '../../src/wps/request-ledger';
import contentScript from '../../entrypoints/wps-reader.content';
import { executeOneShotWrite, type OneShotWriteArgs } from '../../src/wps/one-shot-write';
import { numberedP, numberingDocx } from '../fixtures/numbering-fixtures';
import { parseReviewRequest } from '../../src/review/messages';

const ORIGINAL = '现将有关事顶通知如下。\r请各单位办理。\r标题 空格\r2026年8月 日';
const ISSUES = [
  { ruleId: 'typo-correction', originalText: '事顶', suggestedText: '事项', explanation: '修正笔误' },
  { ruleId: 'typo-correction', originalText: '办理', suggestedText: '执行', explanation: '合成建议' },
  { ruleId: 'official-format', originalText: '2026年8月 日', suggestedText: '2026年8月×日', explanation: '合成日期建议' },
  { ruleId: 'official-format', originalText: ' ', suggestedText: '', explanation: '清理空白' },
];

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

describe('content coordinator reveal/accept serialization', () => {
  let invalidateCallbacks: (() => void)[];
  let ledger: RequestIdLedger;
  let issues: typeof ISSUES;
  let text: string;
  let listeners: Map<string, (event: unknown) => void>;
  let posted: { requestId: string }[];
  let pauseReads: boolean;
  let readError: boolean;
  let readErrorCode: 'timeout' | 'document-changed';
  /** Answer for one later read only (a transient editor state), after `readsBefore` normal reads. */
  let nextRead: string | null;
  let readsBefore: number;
  let reveal: ReturnType<typeof deferred<unknown>>;
  // Identity the background reports for the WPS editor document (synthetic).
  let wpsTarget: unknown;

  const props = (): ComponentProps<typeof Sidebar> =>
    (mocks.render.mock.lastCall![0] as { props: ComponentProps<typeof Sidebar> }).props;
  const emit = (data: unknown): void => {
    listeners.get('message')!({ origin: window.location.origin, source: window, data });
  };
  const count = (type: string): number => mocks.sendMessage.mock.calls.filter(
    ([message]) => (message as { type: string }).type === type,
  ).length;

  beforeEach(async () => {
    vi.clearAllMocks();
    invalidateCallbacks = [];
    mocks.connect.mockImplementation(() => ({ onMessage: { addListener: vi.fn() }, disconnect: mocks.disconnect }));
    ledger = new RequestIdLedger();
    issues = ISSUES;
    text = ORIGINAL;
    listeners = new Map();
    posted = [];
    pauseReads = false;
    readError = false;
    readErrorCode = 'timeout';
    nextRead = null;
    readsBefore = 0;
    reveal = deferred();
    wpsTarget = { ok: true, target: 'SYNTHETICDOC0001:0123abcd' };
    const fakeWindow = {
      location: { origin: 'http://192.168.1.2:8089' },
      top: null as unknown,
      setTimeout, clearTimeout,
      postMessage: (message: { requestId: string }) => {
        posted.push(message);
        const recorded = ledger.record(message.requestId);
        if (recorded === 'duplicate') return;
        if (recorded === 'capacity-exhausted') {
          queueMicrotask(() => emit(createFinalReadResultFail(message.requestId, 'read-limit-exceeded')));
          return;
        }
        if (!pauseReads) queueMicrotask(() => emit(readError
          ? createFinalReadResultFail(message.requestId, readErrorCode)
          : createFinalReadResultOk(message.requestId, (() => {
            if (nextRead === null || readsBefore-- > 0) return text;
            const once = nextRead; nextRead = null; return once;
          })())));
      },
    };
    fakeWindow.top = fakeWindow;
    vi.stubGlobal('window', fakeWindow);
    vi.stubGlobal('document', {
      documentElement: { getAttribute: () => '1' },
      createElement: () => ({ style: {} }),
    });
    mocks.sendMessage.mockImplementation(async (message: {
      type: string;
      request?: { requestId: string; rawStart: number; rawEnd: number; suggestedText: string };
    }) => {
      if (message.type === 'docreview-has-key') {
        return { ok: true, hasKey: true, modelId: 'test-model', modelLabel: 'Test' };
      }
      if (message.type === 'docreview-wps-target') return wpsTarget;
      if (message.type === 'docreview-numbering-read') return { ok: true, numberingRead: { ok: false, errorCode: 'unverified-editor' } };
      if (message.type === 'docreview-review') {
        return { ok: true, value: { schemaVersion: 1, requestId: message.request!.requestId, issues } };
      }
      if (message.type === 'docreview-reveal') return await reveal.promise;
      if (message.type === 'docreview-write') {
        const request = message.request!;
        text = text.slice(0, request.rawStart) + request.suggestedText + text.slice(request.rawEnd);
        return { ok: true, outcome: { ok: true, textAfter: text } };
      }
      throw new Error('unexpected message');
    });
    const main = contentScript.main as (ctx: unknown) => Promise<void>;
    await main({
      addEventListener: (_target: unknown, type: string, listener: (event: unknown) => void) => {
        listeners.set(type, listener);
      },
      onInvalidated: (cb: () => void) => invalidateCallbacks.push(cb), setTimeout,
      setInterval: mocks.setInterval,
    });
    await vi.waitFor(() => expect(props().snapshot.status).toBe('ready'));
    await props().onStartReview!();
    expect(props().review?.status).toBe('ready');
  });

  afterEach(() => {
    // Dispose this test's page so its pending timers (e.g. the re-check after
    // apply) cannot reach the next test's shared mocks.
    for (const callback of invalidateCallbacks) callback();
    vi.unstubAllGlobals();
  });

  /** Answers the next model request later; every other message keeps its normal answer. */
  function holdNextReview(pending: { promise: Promise<unknown> }): void {
    const original = mocks.sendMessage.getMockImplementation()!;
    let held = false;
    mocks.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'docreview-review' && !held) { held = true; return pending.promise; }
      return original(message);
    });
  }

  function installSavedNumbering(bytes: Uint8Array): void {
    Object.assign(document, { baseURI: window.location.origin, querySelectorAll: () => [{
      getAttribute: () => '/docs/e9/weboffice_wps.jsp?fileid=SYNTHETIC123', contentDocument: null,
    }] });
    Object.assign(window, { fetch: vi.fn(async () => new Response(bytes.slice().buffer, { status: 200 })) });
  }

  it('reads again when the panel opens after the editor loaded late, then keeps retrying while it is open', async () => {
    // 2026-11-03: the OA page shows its form first; the read at page load finds no editor.
    readError = true;
    props().onRetry!();
    await vi.waitFor(() => expect(props().snapshot.status).toBe('failed'));
    const reads = posted.length;
    readError = false;
    props().onPaneVisibilityChange!(true);
    await vi.waitFor(() => expect(props().snapshot.status).toBe('ready'));
    expect(posted.length).toBe(reads + 1);

    vi.useFakeTimers();
    try {
      readError = true;
      props().onRetry!();
      await vi.waitFor(() => expect(props().snapshot.status).toBe('failed'));
      const before = posted.length;
      readError = false;
      await vi.advanceTimersByTimeAsync(3000);
      await vi.waitFor(() => expect(props().snapshot.status).toBe('ready'));
      expect(posted.length).toBe(before + 1);
      // Closed panel: no background retries.
      props().onPaneVisibilityChange!(false);
      readError = true;
      props().onRetry!();
      await vi.waitFor(() => expect(props().snapshot.status).toBe('failed'));
      const closed = posted.length;
      await vi.advanceTimersByTimeAsync(10000);
      expect(posted.length).toBe(closed);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reads again when the editor frame registered while the read ran or after it', async () => {
    // 2026-11-03 实测: the page-load read ended with document-changed and the
    // sidebar stayed on “公文状态已变化” after opening it.
    readError = true;
    readErrorCode = 'document-changed';
    props().onRetry!();
    await vi.waitFor(() => expect(props().snapshot.errorCode).toBe('document-changed'));
    readError = false;
    props().onPaneVisibilityChange!(true);
    await vi.waitFor(() => expect(props().snapshot.status).toBe('ready'));

    vi.useFakeTimers();
    try {
      const before = posted.length;
      emit(createDocumentInvalidated());
      expect(props().snapshot.errorCode).toBe('document-changed');
      await vi.advanceTimersByTimeAsync(3000);
      await vi.waitFor(() => expect(props().snapshot.status).toBe('ready'));
      expect(posted.length).toBe(before + 1);
    } finally {
      vi.useRealTimers();
    }
  });

  // 2026-11-04 用户同意：编辑或套用后“已读取公文，共 N 字”跟着更新。
  it('updates the shown text when the pointer moves over the sidebar after an edit, at most every 3 s', async () => {
    const host = {};
    Object.assign(document, { querySelector: () => host });
    text = `${ORIGINAL}\r补充一句。`;
    const reads = posted.length;
    listeners.get('pointermove')!({ composedPath: () => [host] });
    await vi.waitFor(() => expect(props().snapshot.charCount).toBe(text.length));
    expect(props().review?.status).toBe('ready');
    listeners.get('pointermove')!({ composedPath: () => [host] });
    listeners.get('pointermove')!({ composedPath: () => [{}] });
    await Promise.resolve();
    expect(posted.length).toBe(reads + 1);
  });

  // 2026-11-05 真机：指针移过侧栏触发的正文刷新尚未结束时点「套用标准格式」，读取的公开接口
  // 调用与套用里的 WhenStacksEmpty 在编辑器串行队列中互等，编辑器公开接口全部卡死、页面锁定。
  it('waits for a shown-text read still in flight before dispatching the format apply', async () => {
    const host = {};
    Object.assign(document, { querySelector: () => host });
    text = `${ORIGINAL}\r补充一句。`;
    pauseReads = true;
    listeners.get('pointermove')!({ composedPath: () => [host] });
    await Promise.resolve();
    const inFlight = posted.at(-1)!;
    const original = mocks.sendMessage.getMockImplementation()!;
    mocks.sendMessage.mockImplementation(async message => {
      if (message.type === 'docreview-layout-apply') return { ok: true, applied: 2 };
      if (message.type === 'docreview-layout-live-read') return { ok: false, error: 'api-unsupported' };
      return original(message);
    });
    const applying = props().onApplyLayout!(true);
    await new Promise(resolve => setTimeout(resolve, 40));
    expect(count('docreview-layout-apply')).toBe(0);
    pauseReads = false;
    emit(createFinalReadResultOk(inFlight.requestId, text));
    await applying;
    expect(count('docreview-layout-apply')).toBe(1);
  });

  it('does not send a review when only a picture remains on the fresh read', async () => {
    const sent = count('docreview-review');
    text = '\u0001\r\r';
    await props().onStartReview!();
    expect(count('docreview-review')).toBe(sent);
    expect(props().snapshot.normalizedText).toBe('\u0001\n\n');
    expect(props().review?.status).toBe('idle');
  });

  it('sends fresh text instead of a cached snapshot containing removed test text', async () => {
    text = '合成正文\rtest';
    issues = [];
    props().onRetry();
    await vi.waitFor(() => expect(props().snapshot.status).toBe('ready'));
    expect(props().snapshot.normalizedText).toContain('test');
    text = '合成正文';
    await props().onStartReview!();
    const sent = mocks.sendMessage.mock.calls.filter(([message]) => message.type === 'docreview-review').at(-1)![0];
    expect(sent.request.text).toBe('合成正文');
    expect(props().snapshot.normalizedText).toBe('合成正文');
    expect(props().review?.status).toBe('ready');
  });

  it('never falls back to cached text when the pre-review live read fails', async () => {
    readError = true;
    const sent = count('docreview-review');
    await props().onStartReview!();
    expect(count('docreview-review')).toBe(sent);
    expect(props().review?.status).toBe('failed');
    expect(props().diagnosticErrors?.review).toBe('source-read-failed');
    expect(props().review?.message).toContain('读取公文失败');
  });

  it('cancels the old model request on reread and ignores its late result', async () => {
    const original = mocks.sendMessage.getMockImplementation()!;
    const pending = deferred<unknown>();
    let oldId = '';
    mocks.sendMessage.mockImplementation(message => {
      if (message.type === 'docreview-review' && oldId === '') { oldId = message.request.requestId; return pending.promise; }
      if (message.type === 'docreview-cancel-model') return Promise.resolve({ ok: true, modelRequestActive: false });
      return original(message);
    });
    const first = props().onStartReview!();
    await vi.waitFor(() => expect(oldId).not.toBe(''));
    props().onRetry();
    await vi.waitFor(() => expect(props().snapshot.status).toBe('ready'));
    expect(mocks.sendMessage).toHaveBeenCalledWith({ type: 'docreview-cancel-model', requestId: oldId });
    await props().onStartReview!();
    pending.resolve({ ok: false, error: 'transport-failed' }); await first;
    expect(props().review?.status).toBe('ready');
  });

  /** Runs `hook` just before the n-th live read posted after this call (1-based). */
  const beforeRead = (n: number, hook: () => void): void => {
    const target = window as unknown as { postMessage: (message: { requestId: string }) => void };
    const original = target.postMessage;
    const start = posted.length;
    target.postMessage = (message) => {
      if (posted.length === start + n - 1) hook();
      original(message);
    };
  };

  it('does not send an outdated body after preparation changes it', async () => {
    const sent = count('docreview-review');
    // The document changes between the preparation read and the pre-send read.
    beforeRead(2, () => { text += '合成变动'; });
    await props().onStartReview!();
    expect(count('docreview-review')).toBe(sent);
    expect(props().review?.status).toBe('stale');
  });

  it('does not show a deletion of test when the source changed during model processing', async () => {
    text = '合成正文\rtest';
    props().onRetry();
    await vi.waitFor(() => expect(props().snapshot.status).toBe('ready'));
    const pending = deferred<unknown>();
    holdNextReview(pending);
    const sent = count('docreview-review');
    const action = props().onStartReview!();
    await vi.waitFor(() => expect(count('docreview-review')).toBe(sent + 1));
    const request = mocks.sendMessage.mock.calls.filter(([message]) => message.type === 'docreview-review').at(-1)![0].request;
    text = '合成正文';
    pending.resolve({ ok: true, value: { schemaVersion: 1, requestId: request.requestId,
      issues: [{ ...ISSUES[0], originalText: 'test', suggestedText: '' }] } });
    await action;
    expect(props().review?.status).toBe('stale');
    expect(props().review?.issues).toEqual([]);
    expect(props().snapshot.normalizedText).toBe('合成正文');
    expect(count('docreview-write')).toBe(0);
  });

  it('keeps the newest credential refresh when older responses arrive last', async () => {
    const old = deferred<unknown>();
    const newer = deferred<unknown>();
    const original = mocks.sendMessage.getMockImplementation()!;
    let calls = 0;
    mocks.sendMessage.mockImplementation((message) => message.type === 'docreview-has-key'
      ? (++calls === 1 ? old.promise : newer.promise) : original(message));
    const listener = mocks.addListener.mock.lastCall![0];
    listener({ type: 'docreview-credentials-changed' });
    listener({ type: 'docreview-credentials-changed' });
    newer.resolve({ ok: true, hasKey: true, modelId: 'new-model', modelLabel: 'New' });
    await vi.waitFor(() => expect(props().currentModel?.id).toBe('new-model'));
    old.resolve({ ok: true, hasKey: false });
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(props().keyPresent).toBe(true);
    expect(props().currentModel?.id).toBe('new-model');
  });

  it.each(['single', 'batch'])('keeps the write lock when document changes during %s post-write verification', async (mode) => {
    const original = mocks.sendMessage.getMockImplementation()!;
    mocks.sendMessage.mockImplementation(async (message) => {
      const result = await original(message);
      if (message.type === 'docreview-write') pauseReads = true;
      return result;
    });
    const before = posted.length;
    const accepting = mode === 'single' ? props().onToggleAccept!(0, true) : props().onAcceptAll!(true);
    await vi.waitFor(() => expect(posted.length).toBe(before + 2));
    expect(count('docreview-write')).toBe(1);
    emit(createDocumentInvalidated());
    await accepting;
    expect(count('docreview-write')).toBe(1);
    expect(props().review?.writeLocked).toBe(true);
    expect(props().review?.accepted).toEqual([]);
  });

  it('locks writes when the verification read reply is lost after dispatch', async () => {
    vi.useFakeTimers();
    Object.assign(window, { setTimeout, clearTimeout });
    try {
      const original = mocks.sendMessage.getMockImplementation()!;
      mocks.sendMessage.mockImplementation(async (message) => {
        const result = await original(message);
        if (message.type === 'docreview-write') pauseReads = true;
        return result;
      });
      const accepting = props().onToggleAccept!(0, true);
      await vi.advanceTimersByTimeAsync(31_000);
      await accepting;
      expect(count('docreview-write')).toBe(1);
      expect(props().review?.writeLocked).toBe(true);
      expect(props().review?.accepted).toEqual([]);
    } finally { vi.useRealTimers(); }
  });

  it('clears a fresh-read waiter if posting the request throws', async () => {
    const post = window.postMessage;
    Object.assign(window, { postMessage: () => { throw new Error('closed'); } });
    await props().onToggleAccept!(0, true);
    expect(count('docreview-write')).toBe(0);
    Object.assign(window, { postMessage: post });
    await props().onToggleAccept!(0, true);
    expect(count('docreview-write')).toBe(1);
  });

  it.each([
    ['落款空行:已调整，页边:0/4', '已套用标准格式（2 段）。'],
    ['落款空行:未调整，页边:0/4', '落款前后的空行未能自动调整，请手动处理'],
  ])('tells the user only what the signature blank lines still need (%s)', async (summary, expected) => {
    const original = mocks.sendMessage.getMockImplementation()!;
    mocks.sendMessage.mockImplementation(async message => {
      if (message.type === 'docreview-layout-apply') return { ok: true, applied: 2, summary };
      if (message.type === 'docreview-layout-live-read') return { ok: false, error: 'api-unsupported' };
      return original(message);
    });
    await props().onApplyLayout!(true);
    await vi.waitFor(() => expect(props().layoutApplyMessage).toContain(expected));
    expect(props().layoutApplyMessage).not.toContain('落款空行:');
  });

  it.each([
    ['the dispatch throws', 'throw', true, 'no-response'],
    ['a non-protocol envelope', { strange: true }, true, 'invalid-response'],
    ['a malformed success envelope', { ok: true, applied: -1 }, true, 'invalid-response'],
    ['an apply-failed stop point', { ok: false, error: 'apply-failed', detail: 'table-fit@1:s' }, true, 'table-fit@1:s'],
    ['a lost injection result', { ok: false, error: 'inject-failed' }, true, null],
    ['an unknown error code', { ok: false, error: 'internal-error' }, true, null],
    ['a refusal before anything was written', { ok: false, error: 'no-wps-api' }, false, null],
  ] as const)('page apply branch: %s', async (_name, reply, locked, failure) => {
    // Audit A-05: the page's lock branches were only covered through the pure predicate.
    const original = mocks.sendMessage.getMockImplementation()!;
    mocks.sendMessage.mockImplementation(async message => {
      if (message.type === 'docreview-layout-apply') {
        if (reply === 'throw') throw new Error('worker gone');
        return reply;
      }
      if (message.type === 'docreview-layout-live-read') return { ok: false, error: 'api-unsupported' };
      return original(message);
    });
    await props().onApplyLayout!(true);
    expect(count('docreview-layout-apply')).toBe(1);
    expect(props().review?.writeLocked === true).toBe(locked);
    expect(props().diagnosticExtras?.layoutApplyFailure ?? null).toBe(failure);
    if (locked) expect(props().layoutApplyError).toContain('无法确认套用结果');
    else expect(props().layoutApplyError).not.toContain('无法确认套用结果');
  });

  it('automatically verifies current formatting after apply and pauses refresh while hidden', async () => {
    const original = mocks.sendMessage.getMockImplementation()!;
    const live = { ok: true, layout: { templateVersion: 'GBT-9704-2012', unit: 'unknown', items: [{
      id: 'live-before', label: '实时段前', expected: '0磅', observed: '符合2段', status: 'match', source: 'live-editor',
    }] } };
    mocks.sendMessage.mockImplementation(async message => {
      if (message.type === 'docreview-layout-apply') return { ok: true, applied: 2 };
      if (message.type === 'docreview-layout-live-read') return live;
      return original(message);
    });
    await props().onApplyLayout!(true);
    // Only the paragraph count, plus how many re-checked items still need the
    // user (this fixture leaves the page setup unconfirmed).
    await vi.waitFor(() => expect(props().layoutApplyMessage).toBe('已套用标准格式（2 段）。复查后仍有 1 项需要处理：纸张与页边距，见上方。'));
    expect(props().layoutApplyMessage).not.toContain('无法读取字体');
    expect(props().layoutReport?.items[0]?.source).toBe('live-editor');
    expect(count('docreview-layout-live-read')).toBe(1);
    vi.useFakeTimers();
    try {
      props().onLayoutVisibilityChange!(true);
      await vi.advanceTimersByTimeAsync(3000);
      expect(count('docreview-layout-live-read')).toBe(2);
      Object.assign(document, { hidden:true }); listeners.get('visibilitychange')!({});
      await vi.advanceTimersByTimeAsync(60000);
      expect(count('docreview-layout-live-read')).toBe(2);
      Object.assign(document, { hidden:false }); listeners.get('visibilitychange')!({});
      props().onLayoutVisibilityChange!(false);
      await vi.advanceTimersByTimeAsync(9000);
      expect(count('docreview-layout-live-read')).toBe(2);
    } finally { props().onLayoutVisibilityChange!(false); vi.useRealTimers(); }
  });

  it('retries the re-check after apply while the editor is still laying out (2026-11-05 320-paragraph document)', async () => {
    const original = mocks.sendMessage.getMockImplementation()!;
    const live = { ok: true, layout: { templateVersion: 'GBT-9704-2012', unit: 'unknown', items: [{
      id: 'live-before', label: '实时段前', expected: '0磅', observed: '符合2段', status: 'match', source: 'live-editor',
    }] } };
    let reads = 0;
    mocks.sendMessage.mockImplementation(async message => {
      if (message.type === 'docreview-layout-apply') return { ok: true, applied: 2 };
      if (message.type === 'docreview-layout-live-read') return ++reads === 1 ? { ok: false, error: 'api-unsupported' } : live;
      return original(message);
    });
    await props().onApplyLayout!(true);
    await vi.waitFor(() => expect(props().layoutApplyMessage).toBe('已套用标准格式（2 段）。正在复查格式…'));
    await vi.waitFor(() => expect(props().layoutApplyMessage).toBe('已套用标准格式（2 段）。复查后仍有 1 项需要处理：纸张与页边距，见上方。'), { timeout: 4000 });
    expect(reads).toBe(2);
  }, 10_000);

  it('locates only current unique layout anchors after a fresh read and refuses synthetic clicks', async () => {
    const original = mocks.sendMessage.getMockImplementation()!;
    const anchor = '现将有关事顶通知如下。';
    mocks.sendMessage.mockImplementation(async message => {
      if (message.type === 'docreview-layout-apply') return { ok: true, applied: 2 };
      if (message.type === 'docreview-layout-live-read') return { ok: true, layout: { templateVersion: 'GBT-9704-2012', unit:'unknown', items:[{
        id:'live-before',label:'段前',expected:'0磅',observed:'8磅',status:'mismatch',source:'live-editor',
        details:[{ paragraph:1,observed:'8磅',expected:'0磅',status:'mismatch',anchor }],
      }] } };
      return original(message);
    });
    await props().onApplyLayout!(true);
    await vi.waitFor(() => expect(props().layoutReport?.items[0]?.details?.length).toBe(1));
    await props().onLocateLayout!(anchor,false);
    await props().onLocateLayout!('unapproved anchor',true);
    expect(count('docreview-reveal')).toBe(0);
    text = anchor + '\r' + anchor;
    await props().onLocateLayout!(anchor,true);
    expect(count('docreview-reveal')).toBe(0);
    expect(props().layoutLocateMessage).toContain('无法定位');
    text = ORIGINAL;
    const work = props().onLocateLayout!(anchor,true);
    await vi.waitFor(() => expect(count('docreview-reveal')).toBe(1));
    expect(props().mutationOwner).toBe('reveal');
    reveal.resolve({ ok:true,reveal:{ok:true} }); await work;
    expect(props().mutationOwner).toBeNull();
    expect(props().layoutLocateMessage).toContain('已选中');
    props().onRetry();
    await props().onLocateLayout!(anchor,true);
    expect(count('docreview-reveal')).toBe(1);
  });

  describe('live reading after a format check', () => {
    const liveLayout = { templateVersion: 'GBT-9704-2012', unit: 'unknown', items: [{
      id: 'live-before', label: '实时段前', expected: '0磅', observed: '符合2段', status: 'match', source: 'live-editor',
    }] };
    const unavailableLayout = { templateVersion: 'GBT-9704-2012', unit: 'unknown', items: [{
      id: 'live-state', label: '当前编辑器格式', expected: '读取当前有效格式', observed: '当前格式读取失败，请使用已保存文件检查',
      status: 'unchecked', source: 'live-editor', reason: 'api-unsupported',
    }] };

    /** Runs a format check whose own reply arrives after `delayMs`. */
    const check = async (checkLayout: unknown, delayMs = 0): Promise<void> => {
      // No saved file on this synthetic page: the check reports it unavailable.
      Object.assign(document, { querySelectorAll: () => [] });
      const original = mocks.sendMessage.getMockImplementation()!;
      mocks.sendMessage.mockImplementation(async message => {
        if (message.type === 'docreview-layout-read') {
          await new Promise(resolve => setTimeout(resolve, delayMs));
          return { ok: true, layout: checkLayout };
        }
        if (message.type === 'docreview-layout-live-read') return { ok: true, layout: liveLayout };
        return original(message);
      });
      props().onLayoutVisibilityChange!(true);
      const checking = props().onStartLayout!();
      await vi.advanceTimersByTimeAsync(delayMs);
      await checking;
      expect(props().layoutBusy).toBe(false);
    };

    beforeEach(() => {
      vi.useFakeTimers();
      Object.assign(window, { setTimeout, clearTimeout });
    });
    afterEach(() => {
      props().onLayoutVisibilityChange!(false);
      vi.useRealTimers();
    });

    it('uses the check’s own fresh live reading and re-reads on the backoff schedule', async () => {
      await check(liveLayout);
      expect(props().layoutReport?.items.some(item => item.id === 'live-before')).toBe(true);
      await vi.advanceTimersByTimeAsync(0);
      expect(count('docreview-layout-live-read')).toBe(0);
      await vi.advanceTimersByTimeAsync(3000);
      expect(count('docreview-layout-live-read')).toBe(1);
    });

    it('reads the editor right away when the check had no usable live reading', async () => {
      await check(unavailableLayout);
      await vi.advanceTimersByTimeAsync(0);
      expect(count('docreview-layout-live-read')).toBe(1);
      expect(props().layoutReport?.items.some(item => item.id === 'live-before')).toBe(true);
    });

    it('reads the editor right away when the check’s live reading is no longer fresh', async () => {
      await check(liveLayout, 3_500);
      await vi.advanceTimersByTimeAsync(0);
      expect(count('docreview-layout-live-read')).toBe(1);
    });
  });

  describe('review re-read while a layout locate holds the read channel', () => {
    const anchor = '现将有关事顶通知如下。';
    let modelReply: ReturnType<typeof deferred<unknown>>;

    /** Layout report with a locatable anchor, then a review waiting on the model. */
    const startReviewBehindLocate = async () => {
      const original = mocks.sendMessage.getMockImplementation()!;
      modelReply = deferred();
      mocks.sendMessage.mockImplementation(async message => {
        if (message.type === 'docreview-review') return modelReply.promise;
        if (message.type === 'docreview-layout-apply') return { ok: true, applied: 2 };
        if (message.type === 'docreview-layout-live-read') return { ok: true, layout: { templateVersion: 'GBT-9704-2012', unit: 'unknown', items: [{
          id: 'live-before', label: '段前', expected: '0磅', observed: '8磅', status: 'mismatch', source: 'live-editor',
          details: [{ paragraph: 1, observed: '8磅', expected: '0磅', status: 'mismatch', anchor }],
        }] } };
        return original(message);
      });
      await props().onApplyLayout!(true);
      await vi.waitFor(() => expect(props().layoutReport?.items[0]?.details?.length).toBe(1));
      const sent = count('docreview-review');
      const reviewing = props().onStartReview!();
      await vi.waitFor(() => expect(count('docreview-review')).toBe(sent + 1));
      const requestId = (mocks.sendMessage.mock.calls.filter(([message]) => message.type === 'docreview-review')
        .at(-1)![0] as { request: { requestId: string } }).request.requestId;
      // The locate's read is in flight when the model answers.
      pauseReads = true;
      const locating = props().onLocateLayout!(anchor, true);
      const locateRead = posted.at(-1)!;
      expect(props().mutationOwner).toBe('reveal');
      const readsBefore = posted.length;
      modelReply.resolve({ ok: true, value: { schemaVersion: 1, requestId, issues } });
      for (let tick = 0; tick < 5; tick += 1) await Promise.resolve();
      // The review's re-read waits for the channel instead of failing.
      expect(posted).toHaveLength(readsBefore);
      expect(props().review?.status).toBe('requesting');
      return { reviewing, locating, locateRead, readsBefore };
    };

    it('lets the review re-read after the locate instead of failing the finished review', async () => {
      const { reviewing, locating, locateRead, readsBefore } = await startReviewBehindLocate();
      pauseReads = false;
      emit(createFinalReadResultOk(locateRead.requestId, text));
      await reviewing;
      // Its own request, never the locate's result.
      expect(posted).toHaveLength(readsBefore + 1);
      expect(posted.at(-1)!.requestId).not.toBe(locateRead.requestId);
      expect(props().review?.status).toBe('ready');
      expect(props().diagnosticErrors?.review).toBeNull();
      expect(props().review?.issues.length).toBeGreaterThan(0);
      reveal.resolve({ ok: true, reveal: { ok: true } });
      await locating;
      expect(props().layoutLocateMessage).toContain('已选中');
      expect(props().mutationOwner).toBeNull();
    });

    it('cancels the waiting re-read with the session and starts no read afterwards', async () => {
      const { reviewing, locating, readsBefore } = await startReviewBehindLocate();
      emit(createDocumentInvalidated());
      await reviewing;
      await locating;
      expect(posted).toHaveLength(readsBefore);
      expect(count('docreview-reveal')).toBe(0);
      expect(props().snapshot).toMatchObject({ status: 'failed', errorCode: 'document-changed' });
      expect(props().review?.status).not.toBe('ready');
      expect(props().diagnosticErrors?.review).toBeNull();
    });
  });

  it('discards a late post-apply verification after the document changes', async () => {
    const original = mocks.sendMessage.getMockImplementation()!;
    const pending = deferred<unknown>();
    mocks.sendMessage.mockImplementation(async message => {
      if (message.type === 'docreview-layout-apply') return { ok: true, applied: 2 };
      if (message.type === 'docreview-layout-live-read') return pending.promise;
      return original(message);
    });
    await props().onApplyLayout!(true);
    expect(count('docreview-layout-live-read')).toBe(1);
    emit(createDocumentInvalidated());
    pending.resolve({ ok: true, layout: { templateVersion: 'GBT-9704-2012', unit: 'unknown', items: [{
      id: 'live-before', label: '实时段前', expected: '0磅', observed: '符合2段', status: 'match', source: 'live-editor',
    }] } });
    await Promise.resolve(); await Promise.resolve();
    expect(props().layoutReport).toBeNull();
    expect(props().layoutApplyMessage).toBeNull();
  });

  it.each(['document', 'extension'])('never dispatches layout after %s invalidation during the editor identity check', async (kind) => {
    // 2.1.60: no saved-file preflight remains; the identity check is the last await before dispatch.
    const pending = deferred<unknown>();
    const original = mocks.sendMessage.getMockImplementation()!;
    mocks.sendMessage.mockImplementation(async (message) => message.type === 'docreview-wps-target' ? pending.promise : original(message));
    const checks = count('docreview-wps-target');
    const applying = props().onApplyLayout!(true);
    await vi.waitFor(() => expect(count('docreview-wps-target')).toBe(checks + 1));
    if (kind === 'document') emit(createDocumentInvalidated());
    else invalidateCallbacks.forEach((callback) => callback());
    pending.resolve({ ok: true, target: 'SYNTHETICDOC0001:0123abcd' });
    await applying;
    expect(count('docreview-layout-apply')).toBe(0);
    expect(props().review?.writeLocked).not.toBe(true);
  });

  describe('editor document identity', () => {
    // Code review P1: Chrome keeps a frame's id when it loads another document,
    // so every write, locate and apply is bound to the document the session read.
    const lastMessage = (type: string) => mocks.sendMessage.mock.calls
      .filter(([message]) => (message as { type: string }).type === type).at(-1)?.[0] as Record<string, unknown> | undefined;
    const allowApply = (): void => {
      const original = mocks.sendMessage.getMockImplementation()!;
      mocks.sendMessage.mockImplementation(async message => {
        if (message.type === 'docreview-layout-apply') return { ok: true, applied: 2 };
        if (message.type === 'docreview-layout-live-read') return { ok: false, error: 'api-unsupported' };
        return original(message);
      });
    };

    it('binds writes, locates and applies to the editor document the session read', async () => {
      await props().onToggleAccept!(0, true);
      expect(lastMessage('docreview-write')).toMatchObject({ target: 'SYNTHETICDOC0001:0123abcd' });
      reveal.resolve({ ok: true, reveal: { ok: true } });
      await props().onRevealIssue!(1, true);
      expect(lastMessage('docreview-reveal')).toMatchObject({ target: 'SYNTHETICDOC0001:0123abcd' });
      allowApply();
      await props().onApplyLayout!(true);
      expect(lastMessage('docreview-layout-apply')).toMatchObject({ target: 'SYNTHETICDOC0001:0123abcd' });
    });

    it('says what to do when a located range does not match, keeping the numbers in diagnostics only', async () => {
      // Audit A-02: the sidebar showed the stage, lengths, offset and [range-mismatch].
      const failure = { ok: false, errorCode: 'range-mismatch', stage: 'content', contentLength: 10, rangeLength: 12, divergenceIndex: 3 };
      reveal.resolve({ ok: true, reveal: failure });
      await props().onRevealIssue!(1, true);
      expect(props().review?.revealMessage).toBe('这段原文在编辑器里的位置无法确认，已取消定位。请在公文中手动查找。');
      expect(props().diagnosticErrors?.reveal).toMatchObject({ errorCode: 'range-mismatch', stage: 'content', rangeLength: 12 });
    });

    it('does not write into another document loaded in the editor frame and asks for a re-read', async () => {
      wpsTarget = { ok: true, target: 'SYNTHETICDOC0002:0123abcd' };
      await props().onToggleAccept!(0, true);
      expect(count('docreview-write')).toBe(0);
      expect(props().snapshot).toMatchObject({ status: 'failed', errorCode: 'document-changed' });
      expect(props().review?.writeLocked).not.toBe(true);
      // A re-read records the new document, after which writes go to it.
      props().onRetry();
      await vi.waitFor(() => expect(props().snapshot.status).toBe('ready'));
      await props().onStartReview!();
      await props().onToggleAccept!(0, true);
      expect(lastMessage('docreview-write')).toMatchObject({ target: 'SYNTHETICDOC0002:0123abcd' });
    });

    it('refuses writes, locates and applies while the editor document cannot be identified', async () => {
      wpsTarget = { ok: false, error: 'target-ambiguous' };
      await props().onToggleAccept!(0, true);
      expect(count('docreview-write')).toBe(0);
      expect(props().review?.writeMessage).toContain('无法确认当前公文编辑器');
      reveal.resolve({ ok: true, reveal: { ok: true } });
      await props().onRevealIssue!(1, true);
      expect(count('docreview-reveal')).toBe(0);
      expect(props().review?.revealMessage).toContain('无法确认当前公文编辑器');
      allowApply();
      await props().onApplyLayout!(true);
      expect(count('docreview-layout-apply')).toBe(0);
      expect(props().layoutApplyError).toContain('无法确认当前公文编辑器');
      expect(props().snapshot.status).toBe('ready');
      expect(props().review?.writeLocked).not.toBe(true);
    });

    it('identifies the editor document before the session read and checks it again after', async () => {
      const original = mocks.sendMessage.getMockImplementation()!;
      const order: string[] = [];
      const post = window.postMessage;
      Object.assign(window, { postMessage: (message: { requestId: string }) => { order.push('read'); post(message); } });
      mocks.sendMessage.mockImplementation(async message => {
        if (message.type === 'docreview-wps-target') order.push('identity');
        return original(message);
      });
      props().onRetry();
      await vi.waitFor(() => expect(props().snapshot.status).toBe('ready'));
      expect(order).toEqual(['identity', 'read', 'identity']);
    });

    it('drops a session read during which the editor loaded another document', async () => {
      const original = mocks.sendMessage.getMockImplementation()!;
      const identities = [{ ok: true, target: 'SYNTHETICDOC0001:0123abcd' }, { ok: true, target: 'SYNTHETICDOC0002:0123abcd' }];
      mocks.sendMessage.mockImplementation(async message => message.type === 'docreview-wps-target'
        ? identities.shift() ?? { ok: true, target: 'SYNTHETICDOC0002:0123abcd' } : original(message));
      props().onRetry();
      await vi.waitFor(() => expect(props().snapshot.status).toBe('failed'));
      expect(props().snapshot).toMatchObject({ errorCode: 'document-changed', normalizedText: null });
      // Reading the document now loaded works and binds to it.
      props().onRetry();
      await vi.waitFor(() => expect(props().snapshot.status).toBe('ready'));
      await props().onStartReview!();
      await props().onToggleAccept!(0, true);
      expect(lastMessage('docreview-write')).toMatchObject({ target: 'SYNTHETICDOC0002:0123abcd' });
    });

    it('keeps a read whose editor cannot be identified, but refuses writes until a later read', async () => {
      const original = mocks.sendMessage.getMockImplementation()!;
      const identities: unknown[] = [{ ok: false, error: 'target-ambiguous' }, { ok: true, target: 'SYNTHETICDOC0001:0123abcd' }];
      mocks.sendMessage.mockImplementation(async message => message.type === 'docreview-wps-target'
        ? identities.shift() ?? wpsTarget : original(message));
      props().onRetry();
      await vi.waitFor(() => expect(props().snapshot.status).toBe('ready'));
      const accepted = vi.fn();
      expect(await props().onSendChat!('请核对', accepted)).toBe(false);
      expect(count('docreview-chat')).toBe(0);
      expect(accepted).not.toHaveBeenCalled();
      expect(props().chatError).toContain('无法确认当前公文编辑器');
      await props().onStartReview!();
      await props().onToggleAccept!(0, true);
      expect(count('docreview-write')).toBe(0);
      expect(props().review?.writeMessage).toContain('无法确认当前公文编辑器');
      expect(props().review?.writeLocked).not.toBe(true);
    });

    it('asks for a re-read when the background finds another document, without locking', async () => {
      const original = mocks.sendMessage.getMockImplementation()!;
      let refusals = 0;
      mocks.sendMessage.mockImplementation(async message => {
        // The page's own check still passed; the background's later check did not.
        if (message.type === 'docreview-write') { refusals += 1; return { ok: true, outcome: { ok: false, errorCode: 'target-changed' } }; }
        if (message.type === 'docreview-layout-apply') { refusals += 1; return { ok: false, error: 'target-changed' }; }
        return original(message);
      });
      const reread = async (): Promise<void> => {
        expect(props().snapshot).toMatchObject({ status: 'failed', errorCode: 'document-changed' });
        expect(props().review?.writeLocked).not.toBe(true);
        props().onRetry();
        await vi.waitFor(() => expect(props().snapshot.status).toBe('ready'));
      };
      await props().onToggleAccept!(0, true);
      expect(text).toBe(ORIGINAL);
      await reread();
      await props().onStartReview!();
      reveal.resolve({ ok: true, reveal: { ok: false, errorCode: 'target-changed' } });
      await props().onRevealIssue!(1, true);
      expect(count('docreview-reveal')).toBe(1);
      await reread();
      await props().onApplyLayout!(true);
      expect(refusals).toBe(2);
      await reread();
      expect(props().mutationOwner).toBeNull();
    });

    it('does not locate or apply in another document loaded in the editor frame', async () => {
      wpsTarget = { ok: true, target: 'SYNTHETICDOC0002:0123abcd' };
      reveal.resolve({ ok: true, reveal: { ok: true } });
      await props().onRevealIssue!(0, true);
      expect(count('docreview-reveal')).toBe(0);
      expect(props().snapshot.errorCode).toBe('document-changed');
      props().onRetry();
      await vi.waitFor(() => expect(props().snapshot.status).toBe('ready'));
      wpsTarget = { ok: true, target: 'SYNTHETICDOC0003:0123abcd' };
      allowApply();
      await props().onApplyLayout!(true);
      expect(count('docreview-layout-apply')).toBe(0);
      expect(props().snapshot.errorCode).toBe('document-changed');
      expect(props().review?.writeLocked).not.toBe(true);
    });
  });

  it('times out a lost fresh-read reply and ignores it after the next operation starts', async () => {
    vi.useFakeTimers();
    Object.assign(window, { setTimeout, clearTimeout });
    try {
      pauseReads = true;
      let finished = false;
      const accepting = Promise.resolve(props().onToggleAccept!(0, true)).then(() => { finished = true; });
      const lost = posted.at(-1)!;
      await vi.advanceTimersByTimeAsync(10_001);
      expect(finished).toBe(true);
      await accepting;
      expect(count('docreview-write')).toBe(0);
      expect(props().mutationOwner).toBeNull();
      expect(props().review?.writeLocked).toBe(false);
      const next = props().onRevealIssue!(1, true);
      emit(createFinalReadResultOk(lost.requestId, text));
      await Promise.resolve();
      expect(count('docreview-reveal')).toBe(0);
      emit(createFinalReadResultOk(posted.at(-1)!.requestId, text));
      reveal.resolve({ ok: true });
      await next;
      expect(count('docreview-reveal')).toBe(1);
    } finally { vi.useRealTimers(); }
  });

  it('batch accepts serially with fresh positions after a length-changing edit and skips manual/ignored items', async () => {
    issues = ISSUES.map((issue, index) => index === 0 ? { ...issue, suggestedText: '具体事项' } : issue);
    await props().onStartReview!();
    props().onToggleIgnore!(2);
    await props().onAcceptAll!(true);
    expect(text).toBe(ORIGINAL.replace('事顶', '具体事项').replace('办理', '执行'));
    expect(count('docreview-write')).toBe(2);
    expect(props().review?.accepted).toEqual([0, 1]);
    expect(props().review?.batch).toEqual({ total: 2, completed: 2, manual: 1, status: 'complete' });
    await props().onAcceptAll!(true);
    expect(count('docreview-write')).toBe(2);
  });

  it('skips a suggestion refused before writing because it touches a table, and finishes the batch', async () => {
    // 2026-11-03 实测：一键接受遇到涉及表格的建议时中止，其余可接受的建议未写入。
    const original = mocks.sendMessage.getMockImplementation()!;
    mocks.sendMessage.mockImplementation(async message => {
      if (message.type === 'docreview-write' && message.request?.suggestedText === '执行') {
        return { ok: true, outcome: { ok: false, errorCode: 'boundary-unsupported', reason: 'table' } };
      }
      return original(message);
    });
    await props().onAcceptAll!(true);
    expect(text).toBe(ORIGINAL.replace('事顶', '事项').replace('2026年8月 日', '2026年8月×日'));
    expect(props().review?.accepted).toEqual([0, 2]);
    expect(props().review?.issues.find(issue => issue.candidateIndex === 1)).toHaveProperty('manualReason');
    expect(props().review?.batch).toMatchObject({ total: 3, completed: 2, status: 'complete' });
  });

  it('skips a suggestion refused before writing because deleted revision text lies inside it', async () => {
    // 2026-11-04 实测：带痕迹的公文一键接受遇到“夹有已删除修订”的建议时整批中止。
    const original = mocks.sendMessage.getMockImplementation()!;
    mocks.sendMessage.mockImplementation(async message => {
      if (message.type === 'docreview-write' && message.request?.suggestedText === '执行') {
        return { ok: true, outcome: { ok: false, errorCode: 'range-mismatch', stage: 'revision-overlap' } };
      }
      return original(message);
    });
    await props().onAcceptAll!(true);
    expect(text).toBe(ORIGINAL.replace('事顶', '事项').replace('2026年8月 日', '2026年8月×日'));
    expect(props().review?.accepted).toEqual([0, 2]);
    expect(props().review?.issues.find(issue => issue.candidateIndex === 1)?.manualReason).toContain('已删除的修订记录');
    expect(props().review?.batch).toMatchObject({ total: 3, completed: 2, status: 'complete' });
    expect(props().review?.writeLocked).not.toBe(true);
  });

  it('starts a batch from fresh text rather than rejecting stale whole-document read differences', async () => {
    // The old snapshot is not a reliable baseline for the first transaction.
    // Keep target text intact but simulate a changed non-target read prefix.
    text = '合成读取附加内容\r' + ORIGINAL;
    const fresh = text;
    await props().onAcceptAll!(true);
    expect(props().review?.accepted).toEqual([0, 1, 2]);
    expect(text).toBe(fresh.replace('事顶', '事项').replace('办理', '执行').replace('2026年8月 日', '2026年8月×日'));
    expect(props().review?.batch).toMatchObject({ completed: 3, status: 'complete' });
  });

  it.each(['原目标已被修改', '事顶重复事顶'])('still refuses changed or ambiguous first targets with fresh text: %s', async (replacement) => {
    text = ORIGINAL.replace('事顶', replacement);
    await props().onAcceptAll!(true);
    expect(count('docreview-write')).toBe(0);
    expect(props().review?.batch).toMatchObject({ completed: 0, status: 'failed' });
  });

  it('writes a suspected missing number only with the live numbering check, also in a batch', async () => {
    text = '合法性原则：遵守法律。\r（二）真实性原则：准确核算。\r现将事顶通知如下。';
    issues = [
      { ruleId: 'official-format', originalText: '合法性原则：遵守法律。', suggestedText: '（一）合法性原则：遵守法律。', explanation: '同组后项为（二），疑似缺少（一）。' },
      { ruleId: 'typo-correction', originalText: '事顶', suggestedText: '事项', explanation: '合成笔误' },
    ];
    props().onRetry();
    await vi.waitFor(() => expect(props().snapshot.status).toBe('ready'));
    await props().onStartReview!();
    expect(props().review?.issues[0]).toMatchObject({ numberingGuard: true });
    expect(props().review?.issues[0]).not.toHaveProperty('manualReason');
    reveal.resolve({ ok: true, reveal: { ok: true } });
    await props().onRevealIssue!(0, true);
    expect(count('docreview-reveal')).toBe(1);
    await props().onAcceptAll!(true);
    const writes = mocks.sendMessage.mock.calls.filter(([message]) => message.type === 'docreview-write').map(([message]) => message.request);
    expect(writes.map((request) => request.numberingGuard === true)).toEqual([true, false]);
    expect(text).toContain('（一）合法性原则：遵守法律。\r（二）');
    expect(props().review?.batch).toMatchObject({ total: 2, completed: 2, manual: 0 });
  });

  it('turns a typed number into a manual card when the editor shows an automatic number there', async () => {
    text = '合法性原则：遵守法律。\r（二）真实性原则：准确核算。';
    issues = [{ ruleId: 'official-format', originalText: '合法性原则：遵守法律。', suggestedText: '（一）合法性原则：遵守法律。', explanation: '疑似漏号' }];
    const original = mocks.sendMessage.getMockImplementation()!;
    mocks.sendMessage.mockImplementation(async (message) => message.type === 'docreview-write'
      ? { ok: true, outcome: { ok: false, errorCode: 'boundary-unsupported', reason: 'numbering' } } : original(message));
    props().onRetry();
    await vi.waitFor(() => expect(props().snapshot.status).toBe('ready'));
    await props().onStartReview!();
    await props().onToggleAccept!(0, true);
    expect(props().review?.issues[0]?.manualReason).toContain('自动编号');
    expect(props().review?.writeLocked).toBe(false);
    expect(text).not.toContain('（一）');
  });

  it('W04: guards or blocks a repeated phrase whose standalone hit adds a paragraph-start number', async () => {
    // Case 1: numbering metadata is known on line 1 -> card is manual at review time (0 writes).
    text = '工作安排。\rA工作安排B';
    issues = [{ ruleId: 'official-format', originalText: '工作安排', suggestedText: '一、工作安排', explanation: '补写序号' }];
    const baseImpl = mocks.sendMessage.getMockImplementation()!;
    mocks.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'docreview-numbering-read') {
        return { ok: true, numberingRead: { ok: true, paragraphs: [{ line: 1, level: 0, label: '一、', pattern: '%1、' }] } };
      }
      return await baseImpl(message);
    });
    props().onRetry();
    await vi.waitFor(() => expect(props().snapshot.status).toBe('ready'));
    await props().onStartReview!();
    expect(props().review?.issues[0]?.manualReason).toContain('已有自动编号');
    await props().onToggleAccept!(0, true);
    await props().onAcceptAll!(true);
    expect(count('docreview-write')).toBe(0);

    // Case 2: numbering metadata is unavailable -> single & batch accept must send numberingGuard: true.
    mocks.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'docreview-numbering-read') {
        return { ok: true, numberingRead: { ok: false, errorCode: 'no-wps-api' } };
      }
      if (message.type === 'docreview-write') {
        return { ok: true, outcome: { ok: false, errorCode: 'boundary-unsupported', reason: 'numbering' } };
      }
      return await baseImpl(message);
    });
    await props().onStartReview!();
    expect(props().review?.issues[0]?.manualReason).toBeUndefined();
    expect(props().review?.issues[0]?.numberingGuard).toBe(true);
    await props().onToggleAccept!(0, true);
    const writeReq = mocks.sendMessage.mock.calls.filter(([m]) => m.type === 'docreview-write').at(-1)?.[0].request;
    expect(writeReq).toMatchObject({ originalText: '工作安排。', suggestedText: '一、工作安排。', numberingGuard: true });
    expect(props().review?.issues[0]?.manualReason).toContain('自动编号');
    expect(text).toBe('工作安排。\rA工作安排B');
  });

  it('rejects untrusted batch activation and holds the slot against other operations', async () => {
    await props().onAcceptAll!(false);
    expect(count('docreview-write')).toBe(0);
    pauseReads = true;
    const batch = props().onAcceptAll!(true);
    const reads = posted.length;
    await props().onAcceptAll!(true);
    await props().onToggleAccept!(1, true);
    await props().onRevealIssue!(1, true);
    props().onToggleIgnore!(1);
    props().onRetry();
    expect(posted.length).toBe(reads);
    expect(count('docreview-reveal')).toBe(0);
    expect(props().review?.ignored).toEqual([]);
    props().onStopAcceptAll!(true);
    emit(createFinalReadResultOk(posted.at(-1)!.requestId, text));
    await batch;
    expect(count('docreview-write')).toBe(0);
    expect(props().review?.batch).toMatchObject({ completed: 0, status: 'stopped' });
    expect(props().mutationOwner).toBeNull();
  });

  it('stopping an in-flight batch settles the current write before releasing the slot', async () => {
    const original = mocks.sendMessage.getMockImplementation()!;
    const pending = deferred<void>();
    mocks.sendMessage.mockImplementation(async (message) => {
      const result = await original(message);
      if (message.type === 'docreview-write') await pending.promise;
      return result;
    });
    const batch = props().onAcceptAll!(true);
    await vi.waitFor(() => expect(count('docreview-write')).toBe(1));
    props().onStopAcceptAll!(true);
    expect(props().mutationOwner).toBe('text');
    pending.resolve();
    await batch;
    expect(props().review?.accepted).toEqual([0]);
    expect(props().review?.batch).toMatchObject({ completed: 1, status: 'stopped' });
    expect(text).toBe(ORIGINAL.replace('事顶', '事项'));
    expect(count('docreview-write')).toBe(1);
  });

  it('W02: stopping during the final target confirmation dispatches zero writes', async () => {
    const original = mocks.sendMessage.getMockImplementation()!;
    const targetWait = deferred<void>();
    const targetReached = deferred<void>();
    mocks.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'docreview-wps-target') {
        targetReached.resolve();
        await targetWait.promise;
      }
      return await original(message);
    });
    const batch = props().onAcceptAll!(true);
    await targetReached.promise;
    expect(count('docreview-write')).toBe(0);
    props().onStopAcceptAll!(true);
    targetWait.resolve();
    await batch;
    expect(count('docreview-write')).toBe(0);
    expect(props().review?.accepted).toEqual([]);
    expect(props().review?.batch).toMatchObject({ completed: 0, status: 'stopped' });
    expect(text).toBe(ORIGINAL);
    expect(props().mutationOwner).toBeNull();
  });

  it.each(['range-mismatch', 'uncertain', 'inject-failed', 'verify-failed'] as const)('stops batch at %s without replay or subsequent writes', async (errorCode) => {
    const original = mocks.sendMessage.getMockImplementation()!;
    mocks.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'docreview-write' && count('docreview-write') === 2) {
        if (errorCode === 'uncertain') throw new Error('synthetic lost result');
        return { ok: true, outcome: { ok: false, errorCode, stage: 'context' } };
      }
      return await original(message);
    });
    await props().onAcceptAll!(true);
    expect(props().review?.accepted).toEqual([0]);
    expect(count('docreview-write')).toBe(2);
    expect(props().review?.batch).toMatchObject({ total: 3, completed: 1, status: 'failed' });
    if (errorCode === 'range-mismatch') expect(props().diagnosticErrors?.writeStage).toBe('context');
    if (errorCode !== 'range-mismatch') {
      expect(props().review?.writeLocked).toBe(true);
      await props().onAcceptAll!(true);
      expect(count('docreview-write')).toBe(2);
    }
  });

  it('detects external text changes between batch transactions before dispatching the next write', async () => {
    const barrier = deferred<void>();
    const resume = deferred<void>();
    const timer = window.setTimeout;
    window.setTimeout = ((callback: () => void, delay?: number) => {
      if (delay === 0) {
        barrier.resolve();
        void resume.promise.then(callback);
        return 0;
      }
      return timer(callback, delay);
    }) as typeof window.setTimeout;
    const batch = props().onAcceptAll!(true);
    await barrier.promise;
    text += '\r新增正文';
    resume.resolve();
    await batch;
    expect(count('docreview-write')).toBe(1);
    expect(props().review?.batch).toMatchObject({ completed: 1, status: 'failed' });
    // Audit A-02: plain wording only; lengths and offsets are not shown to users.
    expect(props().review?.writeMessage).toBe('公文在上一条修改之后又有变化，已停止后续修改。请核对公文后重新核稿。');
  });

  it('reads again once when the text differs only for a moment after a batch write', async () => {
    // 2026-11-04 实测：有删除痕迹时，写后紧接着的读取短暂多出被删文字，一键接受误判“又有变化”而停止。
    const original = mocks.sendMessage.getMockImplementation()!;
    let writes = 0;
    mocks.sendMessage.mockImplementation(async (message) => {
      const result = await original(message);
      // The read that confirms the write sees the final text; the next write's own read does not.
      if (message.type === 'docreview-write' && ++writes === 1) { nextRead = `${text}已删除的文字`; readsBefore = 1; }
      return result;
    });
    await props().onAcceptAll!(true);
    expect(props().review?.batch).toMatchObject({ status: 'complete', completed: 3 });
    expect(count('docreview-write')).toBeGreaterThan(1);
    expect(props().review?.writeMessage).not.toBe('公文在上一条修改之后又有变化，已停止后续修改。请核对公文后重新核稿。');
  });

  it('a verified restoration stops the batch and leaves the restored card unaccepted', async () => {
    const original = mocks.sendMessage.getMockImplementation()!;
    mocks.sendMessage.mockImplementation(async (message) => {
      if (message.type !== 'docreview-write') return await original(message);
      if (message.request.phase === 'restore') {
        text = ORIGINAL;
        return { ok: true, outcome: { ok: true, textAfter: text } };
      }
      // Synthetic mismatch after the calibrated write; force the existing protected restore path.
      text = '合成未确认状态';
      return { ok: true, outcome: { ok: true, textAfter: text, restoreRange: { start: 4, end: 6 } } };
    });
    await props().onAcceptAll!(true);
    expect(count('docreview-write')).toBe(2);
    expect(mocks.sendMessage.mock.calls.filter(([m]) => m.type === 'docreview-write').map(([m]) => m.request.phase)).toEqual(['write', 'restore']);
    expect(props().review?.accepted).toEqual([]);
    expect(props().review?.writeStatus).toBe('restored');
    expect(props().review?.batch).toMatchObject({ completed: 0, status: 'failed' });
    expect(text).toBe(ORIGINAL);
  });

  it('document invalidation during a batch read cancels the remaining set', async () => {
    pauseReads = true;
    const batch = props().onAcceptAll!(true);
    emit(createDocumentInvalidated());
    await batch;
    expect(count('docreview-write')).toBe(0);
    expect(props().review?.batch).toBeNull();
    expect(props().review?.accepted).toEqual([]);
  });

  it('a late batch write result after document invalidation locks writes and never advances the set', async () => {
    const original = mocks.sendMessage.getMockImplementation()!;
    const pending = deferred<void>();
    mocks.sendMessage.mockImplementation(async (message) => {
      const result = await original(message);
      if (message.type === 'docreview-write') await pending.promise;
      return result;
    });
    const batch = props().onAcceptAll!(true);
    await vi.waitFor(() => expect(count('docreview-write')).toBe(1));
    emit(createDocumentInvalidated());
    pending.resolve();
    await batch;
    expect(count('docreview-write')).toBe(1);
    expect(props().review?.accepted).toEqual([]);
    expect(props().review?.writeLocked).toBe(true);
  });

  it('reads saved numbering through the actual parser and protects only the duplicate-number card', async () => {
    text = '财务管理\r全面预算管理：抓好预算编制';
    issues = [
      { ruleId: 'typo-correction', originalText: '全面预算管理：抓好预算编制', suggestedText: '（一）全面预算管理：抓好预算编制', explanation: '合成漏号误报' },
      { ruleId: 'typo-correction', originalText: '抓好预算编制', suggestedText: '做好预算编制', explanation: '合成普通改字' },
    ];
    installSavedNumbering(numberingDocx(numberedP('财务管理', '') + numberedP('全面预算管理：抓好预算编制')));
    props().onRetry();
    await vi.waitFor(() => expect(props().snapshot.status).toBe('ready'));
    await props().onStartReview!();
    expect(props().listLabelsMessage).toContain('已识别 1 处自动编号');
    const sent = mocks.sendMessage.mock.calls.filter(([message]) => message.type === 'docreview-review').at(-1)![0];
    expect(parseReviewRequest(sent.request)).toMatchObject({ ok: true, value: {
      text: text.replace(/\r/gu, '\n'), numbering: { paragraphs: [{ line: 2, level: 0, pattern: '（%1）', label: '（一）' }] },
    } });
    expect(JSON.stringify(sent)).not.toContain('SYNTHETIC123');
    expect(props().diagnosticExtras?.numbering).toEqual({ state: 'recognized', paragraphs: 1, labels: 1, source: 'saved', live: 'unverified-editor' });
    expect(props().review?.issues).toHaveLength(2);
    expect(props().review?.issues[0]?.manualReason).toContain('已有自动编号');
    await props().onToggleAccept!(0, true);
    expect(count('docreview-write')).toBe(0);
    reveal.resolve({ ok: true, reveal: { ok: true } });
    await props().onRevealIssue!(0, true);
    expect(count('docreview-reveal')).toBe(1);
    await props().onToggleAccept!(1, true);
    expect(count('docreview-write')).toBe(1);
    expect(text).toBe('财务管理\r全面预算管理：做好预算编制');
  });

  describe('changing an automatic number (2.1.59)', () => {
    const DOC = '投资后评价工作总体情况\r国风投项目由\r存在问题\r三、下一步工作安排';
    const LIVE = { ok: true, numberingRead: { ok: true, paragraphs: [
      { line: 1, level: 0, label: '一、', pattern: '%1、' }, { line: 3, level: 0, label: '二、', pattern: '%1、' },
    ] } };
    let convertReply: (request: { line: number; newLabel: string }) => unknown;
    const frozen = (request: { line: number; newLabel: string }) => {
      const lines = text.split('\r');
      lines[2] = '二、' + lines[2]!;
      lines[request.line - 1] = request.newLabel + lines[request.line - 1]!;
      text = lines.join('\r');
      return { ok: true, numberingConvert: { ok: true, converted: [{ line: 1, label: request.newLabel }, { line: 3, label: '二、' }] } };
    };

    beforeEach(async () => {
      text = DOC;
      issues = [
        { ruleId: 'official-format', originalText: '一、投资后评价', suggestedText: '（一）投资后评价', explanation: '一级标题应统一为（一）' },
        { ruleId: 'typo-correction', originalText: '项目由', suggestedText: '项目由于', explanation: '合成改字' },
      ];
      convertReply = frozen;
      const original = mocks.sendMessage.getMockImplementation()!;
      mocks.sendMessage.mockImplementation(async (message) => {
        if (message.type === 'docreview-numbering-read') return LIVE;
        if (message.type === 'docreview-numbering-convert') return convertReply(message.request);
        return original(message);
      });
      props().onRetry();
      await vi.waitFor(() => expect(props().snapshot.status).toBe('ready'));
      await props().onStartReview!();
    });

    it('sends the live labels and turns the quoted number into a conversion card', () => {
      expect(props().listLabelsMessage).toContain('已识别 2 处自动编号');
      expect(props().diagnosticExtras?.numbering).toEqual({ state: 'recognized', paragraphs: 2, labels: 2, source: 'live' });
      const sent = mocks.sendMessage.mock.calls.filter(([message]) => message.type === 'docreview-review').at(-1)![0];
      expect(sent.request.numbering).toEqual({ source: 'live-editor', paragraphs: LIVE.numberingRead.paragraphs });
      expect(props().review?.issues[0]).toMatchObject({ numberingChange: { line: 1, oldLabel: '一、', newLabel: '（一）', rest: '投资后评价' } });
      expect(props().review?.issues[0]).not.toHaveProperty('manualReason');
    });

    it('converts on its own accept, verifies the frozen text and leaves other cards writable', async () => {
      await props().onToggleAccept!(0, true);
      const request = mocks.sendMessage.mock.calls.filter(([message]) => message.type === 'docreview-numbering-convert').at(-1)![0];
      expect(request).toEqual({ type: 'docreview-numbering-convert', target: 'SYNTHETICDOC0001:0123abcd',
        request: { text: DOC.replaceAll('\r', '\n'), line: 1, oldLabel: '一、', newLabel: '（一）' } });
      expect(text).toBe('（一）投资后评价工作总体情况\r国风投项目由\r二、存在问题\r三、下一步工作安排');
      expect(props().review?.accepted).toEqual([0]);
      expect(props().review?.writeMessage).toContain('其后 1 处同组自动编号已转为文字编号');
      expect(props().diagnosticExtras?.numberingConvert).toEqual({ status: 'verified', converted: 2 });
      await props().onToggleAccept!(1, true);
      expect(text).toContain('国风投项目由于');
    });

    it('edits a number frozen by an earlier conversion as text, with the live check', async () => {
      issues = [
        { ruleId: 'official-format', originalText: '一、投资后评价', suggestedText: '（一）投资后评价', explanation: '统一为（一）' },
        { ruleId: 'official-format', originalText: '二、存在问题', suggestedText: '（二）存在问题', explanation: '统一为（二）' },
      ];
      props().onRetry();
      await vi.waitFor(() => expect(props().snapshot.status).toBe('ready'));
      await props().onStartReview!();
      await props().onToggleAccept!(0, true);
      expect(text).toContain('二、存在问题');
      await props().onToggleAccept!(1, true);
      expect(count('docreview-numbering-convert')).toBe(1);
      const write = mocks.sendMessage.mock.calls.filter(([message]) => message.type === 'docreview-write').at(-1)![0];
      expect(write.request).toMatchObject({ suggestedText: '（二）存在问题', numberingGuard: true });
      expect(text).toBe('（一）投资后评价工作总体情况\r国风投项目由\r（二）存在问题\r三、下一步工作安排');
      expect(props().review?.accepted).toEqual([0, 1]);
    });

    it('waits for a shown-text read still in flight before converting a number (2026-11-05 real host)', async () => {
      const host = {};
      Object.assign(document, { querySelector: () => host });
      await new Promise(resolve => setTimeout(resolve, 3100)); // past the 3 s shown-text spacing
      pauseReads = true;
      listeners.get('pointermove')!({ composedPath: () => [host] });
      await Promise.resolve();
      const inFlight = posted.at(-1)!;
      const accepting = props().onToggleAccept!(0, true);
      await new Promise(resolve => setTimeout(resolve, 40));
      expect(count('docreview-numbering-convert')).toBe(0);
      pauseReads = false;
      emit(createFinalReadResultOk(inFlight.requestId, text));
      await accepting;
      expect(count('docreview-numbering-convert')).toBe(1);
    }, 10_000);

    it('never puts the conversion into a batch', async () => {
      await props().onAcceptAll!(true);
      expect(count('docreview-numbering-convert')).toBe(0);
      expect(count('docreview-write')).toBe(1);
      expect(props().review?.batch).toMatchObject({ total: 1, completed: 1 });
    });

    it('makes the card manual when MAIN refuses before any command', async () => {
      convertReply = () => ({ ok: true, numberingConvert: { ok: false, errorCode: 'numbering-unsupported', reason: 'follow' } });
      await props().onToggleAccept!(0, true);
      expect(props().review?.issues[0]?.manualReason).toContain('分隔方式无法识别');
      expect(props().review?.writeLocked).toBe(false);
      expect(text).toBe(DOC);
    });

    it.each([
      ['MAIN reports an unconfirmed result', () => ({ ok: true, numberingConvert: { ok: false, errorCode: 'verify-failed' } })],
      ['the reread differs from the planned text', (request: { line: number; newLabel: string }) => {
        frozen(request);
        text = text.replace('二、存在问题', '存在问题');
        return { ok: true, numberingConvert: { ok: true, converted: [{ line: 1, label: request.newLabel }, { line: 3, label: '二、' }] } };
      }],
      ['the reply is malformed', () => ({ ok: true, numberingConvert: { ok: true, converted: [{ line: 9, label: '二、' }] } })],
    ])('locks the page when %s', async (_name, reply) => {
      convertReply = reply;
      await props().onToggleAccept!(0, true);
      expect(props().review?.writeLocked).toBe(true);
      expect(props().review?.accepted).toEqual([]);
      expect(props().review?.writeMessage).toContain('可在 WPS 中撤销');
    });

    it('locks if a frozen line differs from its actual automatic label even when the text matches the receipt', async () => {
      convertReply = (request) => {
        frozen(request);
        text = text.replace('二、存在问题', '八、存在问题');
        return { ok: true, numberingConvert: { ok: true, converted: [
          { line: 1, label: request.newLabel }, { line: 3, label: '八、' },
        ] } };
      };
      await props().onToggleAccept!(0, true);
      expect(props().review?.accepted).toEqual([]);
      expect(props().review?.writeLocked).toBe(true);
    });

    it('locks as uncertain when a receipt points at another line with an empty label', async () => {
      convertReply = () => ({ ok: true, numberingConvert: { ok: true, converted: [{ line: 3, label: '' }] } });
      await props().onToggleAccept!(0, true);
      expect(props().review?.writeLocked).toBe(true);
      expect(props().review?.accepted).toEqual([]);
      expect(text).toBe(DOC);
    });

    it('turns a numbering card manual when a duplicate heading prefix appears before accept', async () => {
      text = '投资后评价另一个项目\r' + DOC;
      const before = count('docreview-numbering-convert');
      await props().onToggleAccept!(0, true);
      expect(count('docreview-numbering-convert')).toBe(before);
      expect(props().review?.issues[0]?.manualReason).toContain('无法确认位置');
    });

    it('locates a conversion card by its whole line', async () => {
      reveal.resolve({ ok: true, reveal: { ok: true } });
      await props().onRevealIssue!(0, true);
      const sent = mocks.sendMessage.mock.calls.filter(([message]) => message.type === 'docreview-reveal').at(-1)![0];
      expect(sent.request.originalText).toBe('投资后评价工作总体情况');
    });
  });

  it('explains unsupported numbering structure without leaking document text', async () => {
    text = '合成正文';
    installSavedNumbering(numberingDocx(numberedP(text) + '<w:fldChar/>'));
    props().onRetry();
    await vi.waitFor(() => expect(props().snapshot.status).toBe('ready'));
    await props().onStartReview!();
    expect(props().listLabelsMessage).toContain('暂时无法识别自动编号');
    expect(props().diagnosticExtras?.numbering).toEqual({ state: 'failed', failure: 'complex-content', source: 'saved', live: 'unverified-editor' });
    expect(props().listLabelsMessage).not.toContain('合成正文');
    const sent = mocks.sendMessage.mock.calls.filter(([message]) => message.type === 'docreview-review').at(-1)![0];
    expect(sent.request).not.toHaveProperty('numbering');
  });

  it('does not attach numbering from an unsaved older document; a new number still needs the live check', async () => {
    text = '当前正文';
    issues = [{ ruleId: 'typo-correction', originalText: text, suggestedText: '（一）' + text, explanation: '合成补号' }];
    installSavedNumbering(numberingDocx(numberedP('旧正文')));
    props().onRetry();
    await vi.waitFor(() => expect(props().snapshot.status).toBe('ready'));
    await props().onStartReview!();
    const sent = mocks.sendMessage.mock.calls.filter(([message]) => message.type === 'docreview-review').at(-1)![0];
    expect(sent.request).not.toHaveProperty('numbering');
    expect(props().listLabelsMessage).toContain('对不上');
    await props().onToggleAccept!(0, true);
    const writes = mocks.sendMessage.mock.calls.filter(([message]) => message.type === 'docreview-write');
    expect(writes.map(([message]) => message.request.numberingGuard)).toEqual([true]);
  });

  it('discards saved-numbering reads completed after document invalidation', async () => {
    const pending = deferred<Response>();
    installSavedNumbering(numberingDocx(numberedP('正文')));
    Object.assign(window, { fetch: () => pending.promise });
    const before = count('docreview-review');
    const work = props().onStartReview!();
    await vi.waitFor(() => expect(props().listLabelsMessage).toContain('正在识别'));
    emit(createDocumentInvalidated());
    pending.resolve(new Response(numberingDocx(numberedP('正文')).slice().buffer));
    await work;
    expect(count('docreview-review')).toBe(before);
    expect(props().listLabelsMessage).toBeNull();
  });

  it('locates and accepts forty suggestions then rereads without exhausting the page ledger', async () => {
    issues = Array.from({ length: 40 }, (_, i) => ({
      ruleId: 'typo-correction', originalText: `第${String(i)}项：事顶。`,
      suggestedText: `第${String(i)}项：事项。`, explanation: '合成连续核稿回归',
    }));
    text = issues.map((i) => i.originalText).join('\r');
    props().onRetry();
    await vi.waitFor(() => expect(props().snapshot.status).toBe('ready'));
    await props().onStartReview!();
    reveal.resolve({ ok: true, reveal: { ok: true } });
    for (let i = 0; i < issues.length; i++) {
      await props().onRevealIssue!(i, true);
      await props().onToggleAccept!(i, true);
      expect(props().review?.accepted).toContain(i);
    }
    expect(count('docreview-write')).toBe(40);
    expect(count('docreview-reveal')).toBe(40);
    expect(text).toBe(issues.map((i) => i.suggestedText).join('\r'));
    expect(ledger.size).toBeGreaterThan(32);
    props().onRetry();
    await vi.waitFor(() => expect(props().snapshot.status).toBe('ready'));
  });

  it('explains a read limit during reveal before any selection or write is dispatched', async () => {
    ledger = new RequestIdLedger(0);
    await props().onRevealIssue!(0, true);
    expect(props().review?.revealMessage).toContain('读取上限');
    expect(count('docreview-reveal')).toBe(0);
    expect(count('docreview-write')).toBe(0);
    props().onRetry();
    await vi.waitFor(() => expect(props().snapshot.errorCode).toBe('read-limit-exceeded'));
  });

  it('handles synchronous extension invalidation while opening the review port', async () => {
    mocks.connect.mockImplementationOnce(() => { throw new Error('Extension context invalidated.'); });
    const sent = count('docreview-review');
    await expect(props().onStartReview!()).resolves.toBeUndefined();
    expect(count('docreview-review')).toBe(sent);
    expect(JSON.stringify(props().review)).toContain('刷新页面');
  });

  it('disposes a pending review port and ignores its late answer after invalidation', async () => {
    const pending = deferred<unknown>();
    holdNextReview(pending);
    const action = props().onStartReview!();
    await vi.waitFor(() => expect(count('docreview-review')).toBe(2));
    const disconnected = mocks.disconnect.mock.calls.length;
    invalidateCallbacks.forEach((cb) => cb());
    expect(mocks.disconnect.mock.calls.length).toBe(disconnected + 1);
    expect(mocks.removeListener).toHaveBeenCalledWith(mocks.addListener.mock.calls[0]![0]);
    const renders = mocks.render.mock.calls.length;
    pending.resolve({ ok: true, value: { schemaVersion: 1, requestId: 'late', issues: ISSUES } });
    await action;
    expect(mocks.render).toHaveBeenCalledTimes(renders);
  });

  it('does not open a port when invalidated during the pre-send read', async () => {
    const opened = mocks.connect.mock.calls.length;
    const sent = count('docreview-review');
    const reads = posted.length;
    beforeRead(2, () => { pauseReads = true; });
    const action = props().onStartReview!();
    await vi.waitFor(() => expect(posted.length).toBe(reads + 2));
    invalidateCallbacks.forEach((cb) => cb());
    await action;
    expect(mocks.connect).toHaveBeenCalledTimes(opened);
    expect(count('docreview-review')).toBe(sent);
  });

  it('replaces the sidebar with a static refresh notice after an extension reload', async () => {
    expect(mocks.setInterval).toHaveBeenCalledWith(expect.any(Function), 3_000);
    expect(mocks.showReloadNotice).not.toHaveBeenCalled();
    invalidateCallbacks.forEach((cb) => cb());
    expect(mocks.showReloadNotice).toHaveBeenCalledTimes(1);
    expect(mocks.showReloadNotice).toHaveBeenCalledWith(document);
    invalidateCallbacks.forEach((cb) => cb());
    expect(mocks.showReloadNotice).toHaveBeenCalledTimes(1);
  });

  it('shows no refresh notice when only a newer copy of the script took over', async () => {
    const runtime = (await import('wxt/browser')).browser.runtime as { id?: string };
    runtime.id = 'still-valid-extension';
    try {
      invalidateCallbacks.forEach((cb) => cb());
      expect(mocks.showReloadNotice).not.toHaveBeenCalled();
    } finally {
      delete runtime.id;
    }
  });

  it('gives the chat the review cards numbered as on screen, with their state', async () => {
    // 2026-11-03 实测：问“第6条”时对话看不到核稿建议。
    await props().onStartReview!();
    await props().onToggleAccept!(0, true);
    await vi.waitFor(() => expect(props().review?.accepted).toEqual([0]));
    props().onToggleIgnore!(1);
    await props().onSendChat!('第1条为什么这样改？');
    const chat = mocks.sendMessage.mock.calls.map(([message]) => message as { type: string; messages?: { content: string }[] })
      .find(message => message.type === 'docreview-chat');
    const context = chat?.messages?.map(message => message.content).join('\n') ?? '';
    expect(context).toContain('本次核稿建议（编号与侧栏一致）');
    expect(context).toMatch(/第1条（[^）]*，已修改（已写入公文））\n原文：事顶\n修改建议：事项/u);
    expect(context).toContain('已包含已接受的修改');
    expect(context).not.toContain('未写入编辑器');
    expect(context).toMatch(/第\d条（[^）]*，已忽略）\n原文：办理/u);
  });

  it('blocks all stale sidebar callbacks after context invalidation', async () => {
    const stale = props();
    invalidateCallbacks.forEach((cb) => cb());
    const calls = mocks.sendMessage.mock.calls.length;
    const reads = posted.length;
    stale.onRetry();
    await stale.onStartReview!();
    await stale.onStartLayout!();
    await stale.onApplyLayout!(true);
    await stale.onToggleAccept!(0, true);
    await stale.onRevealIssue!(0, true);
    await stale.onSendChat!('测试');
    expect(mocks.sendMessage).toHaveBeenCalledTimes(calls);
    expect(posted).toHaveLength(reads);
  });

  it('keeps the reveal read waiter and blocks writes until Select finishes', async () => {
    pauseReads = true;
    const locating = props().onRevealIssue!(0, true);
    const pending = posted.at(-1)!;
    const readCount = posted.length;
    await props().onToggleAccept!(0, true);
    await props().onRevealIssue!(1, true);
    props().onRetry();
    await props().onStartReview!();
    await props().onApplyLayout!(true);
    expect(posted).toHaveLength(readCount);
    expect(count('docreview-write')).toBe(0);
    expect(count('docreview-layout-apply')).toBe(0);
    expect(props().mutationOwner).toBe('reveal');

    emit(createFinalReadResultOk(pending.requestId, text));
    await vi.waitFor(() => expect(count('docreview-reveal')).toBe(1));
    await props().onToggleAccept!(0, true);
    expect(count('docreview-write')).toBe(0);
    reveal.resolve({ ok: true, reveal: { ok: true } });
    await locating;
    expect(props().mutationOwner).toBeNull();

    pauseReads = false;
    await props().onToggleAccept!(0, true);
    expect(props().review?.writeStatus).toBe('verified');
    expect(props().review?.revealMessage).toBeNull();
    expect(text).toBe(ORIGINAL.replace('事顶', '事项'));
    await props().onToggleAccept!(1, true);
    expect(props().review?.accepted).toEqual([0, 1]);
    expect(props().review?.writeLocked).toBe(false);
  });

  it('blocks late reveal attempts throughout the Accept fresh read', async () => {
    pauseReads = true;
    const accepting = props().onToggleAccept!(0, true);
    const pending = posted.at(-1)!;
    const readCount = posted.length;
    await props().onRevealIssue!(0, true);
    expect(posted).toHaveLength(readCount);
    expect(count('docreview-reveal')).toBe(0);
    pauseReads = false;
    emit(createFinalReadResultOk(pending.requestId, text));
    await accepting;
    expect(props().review?.writeStatus).toBe('verified');
  });

  it('still accepts when other text changed but the snippet stays unique', async () => {
    reveal.resolve({ ok: true, reveal: { ok: true } });
    await props().onRevealIssue!(0, true);
    text += '用户新增正文。';
    await props().onToggleAccept!(0, true);
    expect(props().review?.writeStatus).toBe('verified');
    expect(count('docreview-write')).toBe(1);
  });

  it('refuses Accept when the original snippet was edited', async () => {
    text = ORIGINAL.replace('事顶', '事项');
    await props().onToggleAccept!(0, true);
    expect(count('docreview-write')).toBe(0);
    expect(props().review?.writeMessage).toContain('找不到这段原文');
    expect(props().review?.issues[0]?.manualReason).toContain('这条建议不能自动修改');
    expect(props().review?.issues[0]?.sourceEvidence).toMatchObject({ initial: { matches: 1 }, current: { matches: 0 }, stage: 'accept' });
    await props().onAcceptAll!(true);
    expect(props().review?.accepted).not.toContain(0);
    expect(props().review?.batch).toMatchObject({ total: 2, completed: 2, manual: 2 });
  });

  it('shows a fabricated test excerpt as unmatched while allowing a real test deletion', async () => {
    issues = [{ ruleId: 'typo-correction', originalText: 'test', suggestedText: '', explanation: '合成删除' }];
    await props().onStartReview!();
    expect(props().review?.issues[0]?.sourceEvidence?.initial.matches).toBe(0);
    await props().onAcceptAll!(true);
    expect(count('docreview-write')).toBe(0);
    text = '合成正文\rtest';
    props().onRetry();
    await vi.waitFor(() => expect(props().snapshot.status).toBe('ready'));
    await props().onStartReview!();
    expect(props().review?.issues[0]?.sourceEvidence?.initial).toMatchObject({ matches: 1, line: 2, tail: 0 });
    await props().onAcceptAll!(true);
    expect(count('docreview-write')).toBe(1);
    expect(text).toBe('合成正文\r');
  });

  it('narrows a number added across a quoted paragraph break to that paragraph and keeps it writable', async () => {
    text = '审批程序\r本项预算预算预计100万元\r结尾';
    const quote = '审批程序\n本项预算预算预计100万元';
    issues = [
      { ...ISSUES[0]!, originalText: quote, suggestedText: '五、' + quote },
      { ...ISSUES[0]!, originalText: '本项预算预算预计100万元', suggestedText: '本项预算预计100万元' },
    ];
    props().onRetry();
    await vi.waitFor(() => expect(props().snapshot.status).toBe('ready'));
    await props().onStartReview!();
    // Writable cards are narrowed to the one paragraph they change.
    expect(props().review!.issues[0]!).toMatchObject({ numberingGuard: true, originalText: '审批程序', suggestedText: '五、审批程序' });
    await props().onToggleAccept!(1, true);
    expect(props().review!.accepted).toEqual([1]);
    expect(props().review!.issues[0]).not.toHaveProperty('manualReason');
    reveal.resolve({ ok: true, reveal: { ok: true } });
    await props().onRevealIssue!(0, true);
    expect(props().review!.revealMessage).toContain('已在公文中选中');
    expect(count('docreview-reveal')).toBe(1);
    await props().onToggleAccept!(0, true);
    const writes = mocks.sendMessage.mock.calls.filter(([message]) => message.type === 'docreview-write');
    expect(writes.map(([message]) => message.request.numberingGuard === true)).toEqual([false, true]);
    expect(text).toBe('五、审批程序\r本项预算预计100万元\r结尾');
  });

  it('uses refreshed contexts for later IDs in the same fixed batch', async () => {
    text = '预算预算100万元\r尾段\r结语';
    issues = [
      { ...ISSUES[0]!, originalText: '预算预算100万元', suggestedText: '预算100万元' },
      { ...ISSUES[0]!, originalText: '预算预算100万元\n尾段\n结语', suggestedText: '预算预算100万元\n尾段结语' },
    ];
    props().onRetry();
    await vi.waitFor(() => expect(props().snapshot.status).toBe('ready'));
    await props().onStartReview!();
    expect(props().review!.issues).toHaveLength(2);
    await props().onAcceptAll!(true);
    expect(props().review!.batch).toMatchObject({ status: 'complete', total: 2, completed: 2, manual: 0 });
    expect(props().review!.accepted).toEqual([0, 1]);
    expect(text.replace(/\r/gu, '\n')).toBe('预算100万元\n尾段结语');
    expect(count('docreview-write')).toBe(2);
    const request = mocks.sendMessage.mock.calls.filter(([m]) => m.type === 'docreview-write').at(-1)![0].request;
    expect(request.originalText).not.toContain('预算预算');
  });

  it('retains only current-request timing and clears diagnostics on reread', async () => {
    const request = mocks.sendMessage.mock.calls.find(([m]) => m.type === 'docreview-review')![0].request;
    const listener = mocks.addListener.mock.calls[0]![0] as (message: unknown) => void;
    listener({ type: 'docreview-review-phase', requestId: 'old', phase: 'response', elapsedMs: 999 });
    expect(props().review?.timing?.provider.response).toBeUndefined();
    listener({ type: 'docreview-review-phase', requestId: request.requestId, phase: 'response', elapsedMs: 200 });
    expect(props().review?.timing?.provider.response).toBe(200);
    expect(props().review?.timing?.finished).toBe(true);
    props().onRetry();
    await vi.waitFor(() => expect(props().snapshot.status).toBe('ready'));
    expect(props().review?.timing).toBeNull();
    listener({ type: 'docreview-review-phase', requestId: request.requestId, phase: 'parsed', elapsedMs: 250 });
    expect(props().review?.timing).toBeNull();
    expect(props().review?.issues).toEqual([]);
  });

  it('still locates when the fresh reread fingerprint differs but the snippet remains', async () => {
    text += '用户新增正文。';
    reveal.resolve({ ok: true, reveal: { ok: true } });
    await props().onRevealIssue!(0, true);
    expect(count('docreview-reveal')).toBe(1);
    expect(props().review?.revealMessage).not.toContain('文档已变化');
    expect(props().review?.revealMessage).toContain('已在公文中选中');
  });

  it('still locates after a raw reread that only changes line endings', async () => {
    text = ORIGINAL.replace(/\r/g, '\n');
    reveal.resolve({ ok: true, reveal: { ok: true } });
    await props().onRevealIssue!(0, true);
    expect(count('docreview-reveal')).toBe(1);
    expect(props().review?.revealMessage).not.toContain('文档已变化');
  });

  it('explains a missing snippet without calling it a changed document', async () => {
    text = ORIGINAL.replace('事顶', '事项');
    await props().onRevealIssue!(0, true);
    expect(count('docreview-reveal')).toBe(0);
    expect(props().review?.revealMessage).toContain('找不到这段原文');
    expect(props().review?.revealMessage).not.toContain('文档已变化');
  });

  it('accepts when only raw line endings changed', async () => {
    text = ORIGINAL.replace(/\r/g, '\n');
    await props().onToggleAccept!(0, true);
    expect(props().review?.writeStatus).toBe('verified');
    expect(count('docreview-write')).toBe(1);
    expect(text).toBe(ORIGINAL.replace(/\r/g, '\n').replace('事顶', '事项'));
  });

  it('releases the slot after a failed reveal without locking Accept', async () => {
    reveal.resolve({ ok: true, reveal: { ok: false, errorCode: 'api-unsupported' } });
    await props().onRevealIssue!(0, true);
    expect(props().mutationOwner).toBeNull();
    await props().onToggleAccept!(0, true);
    expect(props().review?.writeStatus).toBe('verified');
  });

  it('drops a reveal response after document invalidation', async () => {
    const locating = props().onRevealIssue!(0, true);
    await vi.waitFor(() => expect(count('docreview-reveal')).toBe(1));
    emit(createDocumentInvalidated());
    reveal.resolve({ ok: true, reveal: { ok: true } });
    await locating;
    expect(props().review?.revealMessage).toBeNull();
    expect(props().mutationOwner).toBeNull();
    expect(count('docreview-write')).toBe(0);
  });

  it('does not describe a read timeout as changed document text', async () => {
    readError = true;
    await props().onToggleAccept!(0, true);
    expect(props().review?.writeMessage).toContain('未能完成写前全文读取');
    expect(props().review?.writeMessage).not.toContain('文档已变化');
    expect(count('docreview-write')).toBe(0);
    expect(props().review?.writeLocked).toBe(false);
  });

  it('sends the entire unique date context to MAIN instead of a bare space', async () => {
    await props().onToggleAccept!(2, true);
    const [message] = mocks.sendMessage.mock.calls.find(
      ([item]) => (item as { type: string }).type === 'docreview-write',
    )!;
    expect(message).toMatchObject({ request: {
      originalText: '2026年8月 日', suggestedText: '2026年8月×日',
      rawStart: ORIGINAL.indexOf('2026'), rawEnd: ORIGINAL.length,
    } });
    expect(props().review?.writeStatus).toBe('verified');
    expect(text).toBe(ORIGINAL.replace('2026年8月 日', '2026年8月×日'));
  });

  it('blocks blank-only actions before reading or dispatch, and keeps other Accepts usable', async () => {
    const reads = posted.length;
    await props().onRevealIssue!(3, true);
    await props().onToggleAccept!(3, true);
    expect(posted).toHaveLength(reads);
    expect(count('docreview-write')).toBe(0);
    expect(count('docreview-reveal')).toBe(0);
    expect(props().review?.writeMessage).toContain('只涉及空格或空行');
    expect(props().review?.writeLocked).toBe(false);
    await props().onToggleAccept!(0, true);
    expect(props().review?.writeStatus).toBe('verified');
  });

  it('uses the actual MAIN context coordinates for a guarded restore', async () => {
    const send = mocks.sendMessage.getMockImplementation()!;
    mocks.sendMessage.mockImplementation(async (message: { type: string; request?: { phase: string } }) => {
      if (message.type !== 'docreview-write') return await send(message);
      // MAIN succeeded, but the bridge has not observed the change. Its old
      // date coordinates must never be reused for restoration.
      return { ok: true, outcome: { ok: true, textAfter: text, restoreRange: { start: 15, end: 24 } } };
    });
    await props().onToggleAccept!(2, true);
    const writes = mocks.sendMessage.mock.calls.filter(
      ([item]) => (item as { type: string }).type === 'docreview-write',
    );
    expect(writes).toHaveLength(2);
    expect(writes[1]![0]).toMatchObject({ request: {
      phase: 'restore', rawStart: 15, rawEnd: 24,
      originalText: '2026年8月 日', suggestedText: '2026年8月×日',
    } });
    expect(props().review?.writeStatus).toBe('restored');
  });

  it('accepts both paragraph edits with one MAIN write, then freshly locates the later date', async () => {
    const send = mocks.sendMessage.getMockImplementation()!;
    const originalParagraph = '现将有关事顶通知如下。';
    vi.stubGlobal('WPSOpenApi', { Application: { ActiveDocument: {
      Content: { get Text() { return text; } },
      Range: (start: number, end: number) => ({
        get Text() { return text.slice(start, end); },
        set Text(value: string) { text = text.slice(0, start) + value + text.slice(end); },
      }),
    } } });
    mocks.sendMessage.mockImplementation(async (message: { type: string; request: OneShotWriteArgs & { requestId: string } }) => {
      if (message.type === 'docreview-review') {
        return { ok: true, value: { schemaVersion: 1, requestId: message.request.requestId, issues: [
          ISSUES[2],
          { ...ISSUES[0], originalText: originalParagraph, suggestedText: originalParagraph.replace('有关', ''), ruleId: 'redundant-word' },
          { ...ISSUES[0], originalText: originalParagraph, suggestedText: originalParagraph.replace('事顶', '事项') },
        ] } };
      }
      if (message.type === 'docreview-write') return { ok: true, outcome: await executeOneShotWrite(message.request) };
      return await send(message);
    });
    await props().onStartReview!();
    const cards = props().review!.issues;
    expect(cards.map((card) => card.candidateIndex)).toEqual([1, 0]);
    expect(cards[0]!.members).toHaveLength(2);
    expect(cards[0]!.suggestedText).toBe('现将事项通知如下。');
    await props().onToggleAccept!(1, true);
    expect(count('docreview-write')).toBe(1);
    expect(props().review!.writeStatus).toBe('verified');
    expect(props().review!.accepted).toEqual([1]);
    expect(text).toBe(ORIGINAL.replace(originalParagraph, '现将事项通知如下。'));
    await props().onToggleAccept!(0, true);
    expect(count('docreview-write')).toBe(2);
    expect(props().review!.accepted).toEqual([1, 0]);
    expect(text).toContain('2026年8月×日');
    const last = mocks.sendMessage.mock.calls.filter(([item]) => (item as { type: string }).type === 'docreview-write').at(-1)![0];
    expect(last).toMatchObject({ request: { rawStart: ORIGINAL.indexOf('2026') - 2 } });
  });

  it.each([
    { name: 'unbounded paragraph changes', originalText: '标题 空格\n2026年8月 日', suggestedText: '标题\n空格\n日期\n月份\n日', expected: '段落边界' },
    { name: 'ambiguous nonblank text', originalText: '。', suggestedText: '；', expected: '匹配到 2 处' },
  ])('reveals manual $name without authorizing a write', async ({ originalText, suggestedText, expected }) => {
    const send = mocks.sendMessage.getMockImplementation()!;
    mocks.sendMessage.mockImplementation(async (message: { type: string; request: { requestId: string } }) => {
      if (message.type !== 'docreview-review') return await send(message);
      return { ok: true, value: { schemaVersion: 1, requestId: message.request.requestId, issues: [
        { ...ISSUES[0], originalText, suggestedText },
      ] } };
    });
    await props().onStartReview!();
    expect(props().review!.issues[0]!.manualReason).toContain(expected);
    reveal.resolve({ ok: true, reveal: { ok: true } });
    await props().onRevealIssue!(0, true);
    expect(count('docreview-reveal')).toBe(1);
    const [message] = mocks.sendMessage.mock.calls.find(
      ([item]) => (item as { type: string }).type === 'docreview-reveal',
    )!;
    const rawOriginal = originalText.replace(/\n/gu, '\r');
    expect(message).toMatchObject({ request: {
      rawStart: text.indexOf(rawOriginal), rawEnd: text.indexOf(rawOriginal) + rawOriginal.length,
      originalText: rawOriginal,
    } });
    expect(props().review!.revealMessage).toContain(expected === '匹配到 2 处' ? '已跳到第 1 处' : '已在公文中选中');
    expect(props().mutationOwner).toBeNull();
    await props().onToggleAccept!(0, true);
    expect(props().review!.writeMessage).toContain(expected);
    expect(count('docreview-write')).toBe(0);
    expect(text).toBe(ORIGINAL);
  });

  it('turns a boundary capability refusal into a manual card without locking or retrying', async () => {
    const send = mocks.sendMessage.getMockImplementation()!;
    mocks.sendMessage.mockImplementation(async (message: { type: string; request: { requestId: string } }) => {
      if (message.type === 'docreview-review') return { ok: true, value: { schemaVersion: 1,
        requestId: message.request.requestId, issues: [{ ...ISSUES[0],
          originalText: '现将有关事顶通知如下。\n请各单位办理。', suggestedText: '现将有关事项通知如下。请各单位办理。' }] } };
      if (message.type === 'docreview-write') return { ok: true, outcome: { ok: false, errorCode: 'boundary-unsupported' } };
      return await send(message);
    });
    await props().onStartReview!();
    expect(props().review!.issues[0]!.boundaryReview).toBe(true);
    await props().onToggleAccept!(0, true);
    expect(props().review!.issues[0]!.manualReason).toContain('无法确认段落结构');
    expect(props().review!.accepted).toEqual([]);
    expect(props().review!.writeLocked).toBe(false);
    expect(props().diagnosticErrors!.write).toBe('boundary-unsupported');
    expect(text).toBe(ORIGINAL);
    await props().onToggleAccept!(0, true);
    expect(count('docreview-write')).toBe(1);
  });

  it('shows the specific refusal reason and records it for diagnostics', async () => {
    const send = mocks.sendMessage.getMockImplementation()!;
    mocks.sendMessage.mockImplementation(async (message: { type: string; request: { requestId: string } }) => {
      if (message.type === 'docreview-review') return { ok: true, value: { schemaVersion: 1,
        requestId: message.request.requestId, issues: [{ ...ISSUES[0],
          originalText: '现将有关事顶通知如下。\n请各单位办理。', suggestedText: '现将有关事项通知如下。请各单位办理。' }] } };
      if (message.type === 'docreview-write') {
        return { ok: true, outcome: { ok: false, errorCode: 'boundary-unsupported', reason: 'numbering' } };
      }
      return await send(message);
    });
    await props().onStartReview!();
    await props().onToggleAccept!(0, true);
    expect(props().review!.issues[0]!.manualReason).toContain('自动编号');
    expect(props().review!.writeLocked).toBe(false);
    expect(props().diagnosticExtras!.writeReason).toBe('numbering');
    expect(text).toBe(ORIGINAL);
  });

  it('reveals a conflicted paragraph but does not dispatch a write', async () => {
    const send = mocks.sendMessage.getMockImplementation()!;
    mocks.sendMessage.mockImplementation(async (message: { type: string; request: { requestId: string } }) => {
      if (message.type !== 'docreview-review') return await send(message);
      return { ok: true, value: { schemaVersion: 1, requestId: message.request.requestId, issues: [
        ISSUES[0], { ...ISSUES[0], suggestedText: '事项内容' },
      ] } };
    });
    await props().onStartReview!();
    const reads = posted.length;
    await props().onToggleAccept!(0, true);
    expect(posted).toHaveLength(reads);
    expect(count('docreview-write')).toBe(0);
    expect(props().review!.writeMessage).toContain('冲突');
    reveal.resolve({ ok: true, reveal: { ok: true } });
    await props().onRevealIssue!(0, true);
    expect(count('docreview-reveal')).toBe(1);
    expect(props().review!.revealMessage).toContain('已在公文中选中');
    expect(count('docreview-write')).toBe(0);
    expect(text).toBe(ORIGINAL);
  });
  it('drops an obsolete live conclusion when periodic reading fails', async () => {
    vi.useFakeTimers(); Object.assign(window, { setTimeout, clearTimeout });
    Object.assign(document, { querySelectorAll: () => [] });
    const old = mocks.sendMessage.getMockImplementation()!;
    const layout = { templateVersion:'GBT-9704-2012', unit:'unknown', items:[{
      id:'live-before', label:'段前', expected:'0磅', observed:'符合2段', status:'match', source:'live-editor'
    }] };
    mocks.sendMessage.mockImplementation(async message => {
      if (message.type === 'docreview-layout-read') return { ok:true, layout };
      if (message.type === 'docreview-layout-live-read') return { ok:false, error:'inject-failed' };
      return old(message);
    });
    try {
      props().onLayoutVisibilityChange!(true);
      await props().onStartLayout!();
      await vi.advanceTimersByTimeAsync(3000);
      expect(count('docreview-layout-live-read')).toBe(1);
      expect(props().layoutReport?.items.find(x=>x.id==='live-before')).toBeUndefined();
      expect(props().layoutError).toBeNull();
    } finally { props().onLayoutVisibilityChange!(false); vi.useRealTimers(); }
  });

  it('ignores a periodic response older than the latest manual check', async () => {
    vi.useFakeTimers(); Object.assign(window, { setTimeout, clearTimeout });
    Object.assign(document, { querySelectorAll: () => [] });
    const old = mocks.sendMessage.getMockImplementation()!;
    const pending = deferred<unknown>();
    const layout = (status: string) => ({ templateVersion:'GBT-9704-2012', unit:'unknown', items:[{
      id:'live-before',label:'段前',expected:'0磅',observed:status==='match'?'符合2段':'不符2段',status,source:'live-editor'
    }] });
    let manual = 0;
    mocks.sendMessage.mockImplementation(async message => {
      if(message.type==='docreview-layout-read') return {ok:true,layout:layout(++manual===1?'match':'mismatch')};
      if(message.type==='docreview-layout-live-read') return pending.promise;
      return old(message);
    });
    try {
      props().onLayoutVisibilityChange!(true);
      await props().onStartLayout!();
      await vi.advanceTimersByTimeAsync(3000);
      expect(count('docreview-layout-live-read')).toBe(1);
      await props().onStartLayout!();
      expect(props().layoutReport?.items.find(x=>x.id==='live-before')?.status).toBe('mismatch');
      pending.resolve({ok:true,layout:layout('match')});
      await vi.advanceTimersByTimeAsync(0);
      expect(props().layoutReport?.items.find(x=>x.id==='live-before')?.status).toBe('mismatch');
    } finally { props().onLayoutVisibilityChange!(false); vi.useRealTimers(); }
  });

  it('W08: rejects a document switch while waiting for fresh chat text', async () => {
    pauseReads = true;
    const before = posted.length;
    const accepted = vi.fn();
    const pending = props().onSendChat!('请核对', accepted);
    await vi.waitFor(() => expect(posted.length).toBe(before + 1));
    wpsTarget = { ok: true, target: 'SYNTHETICDOC0002:0123abcd' };
    emit(createFinalReadResultOk(posted.at(-1)!.requestId, '另一份公文\r'));
    expect(await pending).toBe(false);
    expect(count('docreview-chat')).toBe(0);
    expect(accepted).not.toHaveBeenCalled();
    expect(props().snapshot.errorCode).toBe('document-changed');
  });

  it('W08: does not roll back a newer accepted edit while the post-read identity check is pending', async () => {
    const original = mocks.sendMessage.getMockImplementation()!;
    const reached = deferred<void>();
    const release = deferred<void>();
    let checks = 0;
    mocks.sendMessage.mockImplementation(async message => {
      if (message.type === 'docreview-wps-target' && ++checks === 2) {
        reached.resolve();
        await release.promise;
      }
      return original(message);
    });
    const accepted = vi.fn();
    const chat = props().onSendChat!('请核对', accepted);
    await reached.promise;
    try {
      await props().onToggleAccept!(0, true);
      expect(text).toBe(ORIGINAL.replace('事顶', '事项'));
    } finally { release.resolve(); }
    expect(await chat).toBe(false);
    expect(count('docreview-chat')).toBe(0);
    expect(accepted).not.toHaveBeenCalled();
    expect(props().snapshot.rawText).toBe(text);
  });

  it('W08: does not accept the draft when the new snapshot cannot be committed', async () => {
    const { DocumentSession } = await import('../../src/document/document-session');
    const commit = vi.spyOn(DocumentSession.prototype, 'commitSnapshot').mockResolvedValueOnce(false);
    try {
      text = '改动后的正文\r';
      const accepted = vi.fn();
      expect(await props().onSendChat!('请核对', accepted)).toBe(false);
      expect(commit).toHaveBeenCalledWith(text);
      expect(count('docreview-chat')).toBe(0);
      expect(accepted).not.toHaveBeenCalled();
    } finally { commit.mockRestore(); }
  });

  it('W08: performs a fresh read before chat, reflects manual edits/deletions, and flags stale review suggestions', async () => {
    const originalSend = mocks.sendMessage.getMockImplementation()!;
    mocks.sendMessage.mockImplementation(async (message: { type: string }) => {
      if (message.type === 'docreview-chat') return { ok: true, text: '已按最新正文回复' };
      return originalSend(message);
    });
    await props().onStartReview!();
    const readsBefore = posted.length;
    // Simulate user manually editing and deleting sensitive words in WPS after review.
    text = '更新后的最新正文，不含敏感词\r';
    const onAccepted = vi.fn();
    const ok = await props().onSendChat!('请根据最新正文回答', onAccepted);
    expect(ok).toBe(true);
    expect(onAccepted).toHaveBeenCalledTimes(1);
    expect(posted.length).toBeGreaterThan(readsBefore);
    const chatReq = mocks.sendMessage.mock.calls
      .map(([message]) => message as { type: string; messages?: { role: string; content: string }[] })
      .find((message) => message.type === 'docreview-chat');
    const body = chatReq?.messages?.map((m) => m.content).join('\n') ?? '';
    expect(body).toContain('更新后的最新正文，不含敏感词');
    expect(body).not.toContain('请办理重要事顶');
    expect(body).toContain('仅对应核稿时的旧版本正文');
  });

  it('W08/W10: preserves user draft when editor target changes, fresh read fails, or a write is active', async () => {
    // 1. Active mutation blocks chat without accepting/clearing draft.
    await props().onStartReview!();
    pauseReads = true;
    const revealFlight = props().onRevealIssue!(0, true);
    const revealRead = posted.at(-1)!;
    const acceptedDuringMutation = vi.fn();
    expect(await props().onSendChat!('修改中提问', acceptedDuringMutation)).toBe(false);
    expect(acceptedDuringMutation).not.toHaveBeenCalled();
    expect(count('docreview-chat')).toBe(0);
    expect(props().chatError).toContain('正在操作公文');
    pauseReads = false;
    reveal.resolve({ ok: true, reveal: { ok: true } });
    emit(createFinalReadResultOk(revealRead.requestId, text));
    await revealFlight;

    // 2. Fresh read failure preserves draft and reports error.
    pauseReads = true;
    const readsBeforeFail = posted.length;
    const acceptedOnReadFail = vi.fn();
    const readFailPromise = props().onSendChat!('读取失败时的问题', acceptedOnReadFail);
    await vi.waitFor(() => expect(posted.length).toBe(readsBeforeFail + 1));
    emit(createFinalReadResultFail(posted.at(-1)!.requestId, 'no-wps-api'));
    expect(await readFailPromise).toBe(false);
    expect(acceptedOnReadFail).not.toHaveBeenCalled();
    expect(count('docreview-chat')).toBe(0);
    expect(props().chatError).toContain('读不到当前公文');
    pauseReads = false;

    // 3. Editor target change invalidates session without sending chat or clearing draft.
    wpsTarget = { ok: true, target: 'SYNTHETICDOC0002:0123abcd' };
    const acceptedOnTargetChange = vi.fn();
    expect(await props().onSendChat!('切文档后提问', acceptedOnTargetChange)).toBe(false);
    expect(acceptedOnTargetChange).not.toHaveBeenCalled();
    expect(count('docreview-chat')).toBe(0);
    expect(props().snapshot.status).toBe('failed');
    expect(props().snapshot.errorCode).toBe('document-changed');
  });

  it('W09: marks failed chat turns and keeps full-history + write-locked chat within Background parseChatRequest cap', async () => {
    const { parseChatRequest } = await import('../../src/review/messages');
    const { CHAT_UNCERTAIN_NOTE, MAX_CHAT_WIRE_MESSAGES } = await import('../../src/review/core/chat');
    await props().onStartReview!();

    // Send 6 successful Q&A pairs (= 12 turns), then 1 failing chat turn.
    const originalSend = mocks.sendMessage.getMockImplementation()!;
    let failNextChat = false;
    let uncertainWrite = false;
    const capturedChats: { role: string; content: string }[][] = [];
    mocks.sendMessage.mockImplementation(async (message: { type: string; messages?: { role: string; content: string }[] }) => {
      if (message.type === 'docreview-chat') {
        capturedChats.push(message.messages ?? []);
        if (failNextChat) {
          failNextChat = false;
          return { ok: false, error: 'upstream-failed' };
        }
        return { ok: true, text: '已收到回答' };
      }
      if (message.type === 'docreview-write' && uncertainWrite) {
        return { ok: false, error: 'internal-error' };
      }
      return originalSend(message);
    });

    for (let i = 1; i <= 6; i += 1) {
      expect(await props().onSendChat!(`历史问题${i}`)).toBe(true);
    }
    failNextChat = true;
    expect(await props().onSendChat!('这条会失败')).toBe(false);
    expect(props().chat?.at(-1)).toEqual({ role: 'user', text: '这条会失败', failed: true });

    // Trigger writeLocked = true via an uncertain write response.
    uncertainWrite = true;
    await props().onToggleAccept!(0, true);
    expect(props().review?.writeLocked).toBe(true);

    // Send another question under writeLocked + review suggestions + 12 prior turns + 1 failed turn.
    expect(await props().onSendChat!('写锁后的问题')).toBe(true);
    const lastWire = capturedChats.at(-1)!;
    expect(lastWire.length).toBeLessThanOrEqual(MAX_CHAT_WIRE_MESSAGES);
    expect(parseChatRequest(lastWire).ok).toBe(true);
    expect(lastWire.some((m) => m.content === CHAT_UNCERTAIN_NOTE)).toBe(true);
    expect(lastWire.some((m) => m.content.includes('这条会失败'))).toBe(false);
  });

  it('A-16: holds every after-apply retry until a slow text write completes', async () => {
    vi.useFakeTimers();
    Object.assign(window, { setTimeout, clearTimeout });
    Object.assign(document, { querySelectorAll: () => [], hidden: false });
    const original = mocks.sendMessage.getMockImplementation()!;
    const writing = deferred<void>();
    mocks.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'docreview-layout-apply') return { ok: true, applied: 2 };
      if (message.type === 'docreview-layout-live-read') return { ok: false, error: 'api-unsupported' };
      if (message.type === 'docreview-write') await writing.promise;
      return original(message);
    });
    try {
      props().onLayoutVisibilityChange!(true);
      await props().onApplyLayout!(true);
      await vi.advanceTimersByTimeAsync(0);
      expect(count('docreview-layout-live-read')).toBe(1);
      const accepting = props().onToggleAccept!(0, true);
      await vi.advanceTimersByTimeAsync(6_500);
      expect(count('docreview-write')).toBe(1);
      await props().onStartLayout!();
      expect(count('docreview-layout-read')).toBe(0);
      expect(count('docreview-layout-live-read')).toBe(1);
      writing.resolve();
      await accepting;
      await vi.advanceTimersByTimeAsync(2_000);
      expect(count('docreview-layout-live-read')).toBe(2);
    } finally {
      writing.resolve();
      props().onLayoutVisibilityChange!(false);
      vi.useRealTimers();
    }
  });

  it('W11: manual check cancels pending after-apply retry, finishes status, and restores 3/6/12/20s backoff', async () => {
    vi.useFakeTimers();
    Object.assign(window, { setTimeout, clearTimeout });
    Object.assign(document, { querySelectorAll: () => [], hidden: false });
    const original = mocks.sendMessage.getMockImplementation()!;
    const freshLive = {
      templateVersion: 'GBT-9704-2012',
      unit: 'unknown',
      items: [{
        id: 'live-before',
        label: '段前',
        expected: '0磅',
        observed: '符合2段',
        status: 'match',
        source: 'live-editor',
      }],
    };
    let liveCalls = 0;
    mocks.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'docreview-layout-apply') return { ok: true, applied: 2 };
      if (message.type === 'docreview-layout-live-read') {
        liveCalls += 1;
        // First after-apply live read fails -> arms 2s retry timer + "正在复查格式…"
        if (liveCalls === 1) return { ok: false, error: 'api-unsupported' };
        return { ok: true, layout: freshLive };
      }
      if (message.type === 'docreview-layout-read') {
        return { ok: true, layout: freshLive };
      }
      return original(message);
    });
    try {
      props().onLayoutVisibilityChange!(true);
      await props().onApplyLayout!(true);
      await vi.advanceTimersByTimeAsync(0);
      expect(props().layoutApplyMessage).toBe('已套用标准格式（2 段）。正在复查格式…');
      expect(liveCalls).toBe(1);

      // 100ms later (before 2s retry fires), user runs a manual check that returns fresh live results.
      await vi.advanceTimersByTimeAsync(100);
      await props().onStartLayout!();
      expect(props().layoutApplyMessage).not.toContain('正在复查格式');
      expect(props().layoutApplyMessage).toContain('复查后仍有 1 项需要处理');

      // Advancing past 2s must NOT fire the cancelled after-apply retry; instead backoff fires at 3s, 6s, 12s, 20s.
      await vi.advanceTimersByTimeAsync(2_500);
      expect(liveCalls).toBe(1);

      await vi.advanceTimersByTimeAsync(500); // t = 3,000 ms since manual check
      expect(liveCalls).toBe(2);

      await vi.advanceTimersByTimeAsync(5_999);
      expect(liveCalls).toBe(2);
      await vi.advanceTimersByTimeAsync(1); // +6,000 ms
      expect(liveCalls).toBe(3);

      await vi.advanceTimersByTimeAsync(11_999);
      expect(liveCalls).toBe(3);
      await vi.advanceTimersByTimeAsync(1); // +12,000 ms
      expect(liveCalls).toBe(4);

      await vi.advanceTimersByTimeAsync(19_999);
      expect(liveCalls).toBe(4);
      await vi.advanceTimersByTimeAsync(1); // +20,000 ms
      expect(liveCalls).toBe(5);
    } finally {
      props().onLayoutVisibilityChange!(false);
      vi.useRealTimers();
    }
  });

  it('W11: settles recheck on manual failure, ignores late after-apply replies, and respects panel/tab hide', async () => {
    vi.useFakeTimers();
    Object.assign(window, { setTimeout, clearTimeout });
    Object.assign(document, { querySelectorAll: () => [], hidden: false });
    const original = mocks.sendMessage.getMockImplementation()!;
    const lateLive = deferred<unknown>();
    let liveCalls = 0;
    let manualFail = true;
    const freshLive = {
      templateVersion: 'GBT-9704-2012',
      unit: 'unknown',
      items: [{
        id: 'live-before',
        label: '段前',
        expected: '0磅',
        observed: '符合2段',
        status: 'match',
        source: 'live-editor',
      }],
    };
    mocks.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'docreview-layout-apply') return { ok: true, applied: 2 };
      if (message.type === 'docreview-layout-live-read') {
        liveCalls += 1;
        if (liveCalls === 1) return lateLive.promise;
        return { ok: true, layout: freshLive };
      }
      if (message.type === 'docreview-layout-read') {
        return manualFail ? { ok: false, error: 'inject-failed' } : { ok: true, layout: freshLive };
      }
      return original(message);
    });
    try {
      props().onLayoutVisibilityChange!(true);
      await props().onApplyLayout!(true);
      await vi.advanceTimersByTimeAsync(0);
      expect(liveCalls).toBe(1);

      // Manual check runs while first after-apply live read is still in flight, and fails.
      await props().onStartLayout!();
      expect(props().layoutApplyMessage).toBe('已套用标准格式（2 段）。暂时无法复查当前格式，请稍后点「重新检查」。');

      // Late reply from the superseded after-apply read arrives and must be ignored.
      lateLive.resolve({ ok: true, layout: freshLive });
      await vi.advanceTimersByTimeAsync(0);
      expect(props().layoutReport).toBeNull();
      expect(props().layoutApplyMessage).toBe('已套用标准格式（2 段）。暂时无法复查当前格式，请稍后点「重新检查」。');

      // Next manual check succeeds; hiding panel or document pauses timers cleanly without leaking duplicates.
      manualFail = false;
      await props().onStartLayout!();
      expect(props().layoutReport?.items[0]?.id).toBe('live-before');

      Object.assign(document, { hidden: true });
      listeners.get('visibilitychange')!({});
      await vi.advanceTimersByTimeAsync(30_000);
      expect(liveCalls).toBe(1);

      Object.assign(document, { hidden: false });
      listeners.get('visibilitychange')!({});
      props().onLayoutVisibilityChange!(false);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(liveCalls).toBe(1);

      // Re-showing panel starts exactly one 3s backoff timer.
      props().onLayoutVisibilityChange!(true);
      await vi.advanceTimersByTimeAsync(3_000);
      expect(liveCalls).toBe(2);
    } finally {
      props().onLayoutVisibilityChange!(false);
      vi.useRealTimers();
    }
  });

  it('discards a changed document before committing a different post-review snapshot', async () => {
    const original = mocks.sendMessage.getMockImplementation()!;
    mocks.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'docreview-review') {
        wpsTarget = { ok: true, target: 'SYNTHETICDOC0002:0123abcd' };
        text = '合成的第二篇内容。';
      }
      return original(message);
    });
    await props().onStartReview!();
    expect(props().snapshot).toMatchObject({ errorCode: 'document-changed', normalizedText: null });
  });

  it('honors a target-changed reply even when the separate target lookup is still cached', async () => {
    const before = count('docreview-review');
    const original = mocks.sendMessage.getMockImplementation()!;
    mocks.sendMessage.mockImplementation(async (message) => message.type === 'docreview-numbering-read'
      ? { ok: true, numberingRead: { ok: false, errorCode: 'target-changed' } } : original(message));
    await props().onStartReview!();
    expect(count('docreview-review')).toBe(before);
    expect(props().snapshot).toMatchObject({ status: 'failed', errorCode: 'document-changed' });
  });

  it('stops review immediately on target-changed without submitting the new document text', async () => {
    const before = count('docreview-review');
    const original = mocks.sendMessage.getMockImplementation()!;
    const post = window.postMessage.bind(window);
    window.postMessage = (message: unknown, targetOrigin?: string | WindowPostMessageOptions) => {
      wpsTarget = { ok: true, target: 'SYNTHETICDOC0002:0123abcd' };
      text = '第二个独立测试样本。';
      return post(message, typeof targetOrigin === 'string' ? targetOrigin : '*');
    };
    mocks.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'docreview-numbering-read') {
        return { ok: true, numberingRead: { ok: false, errorCode: 'target-changed' } };
      }
      return original(message);
    });
    await props().onStartReview!();
    expect(count('docreview-review')).toBe(before);
    expect(props().snapshot).toMatchObject({ status: 'failed', errorCode: 'document-changed' });
  });

  it('re-reads PageSetup after apply when live-editor omits sections so stale margins never stick', async () => {
    const { buildLayoutReport } = await import('../../src/layout/report');
    for (const compliant of [true, false]) {
      const original = mocks.sendMessage.getMockImplementation()!;
      let corrected = false;
      const make = (full: boolean) => {
        const layout = buildLayoutReport(full ? {
          pageWidth: 210,
          pageHeight: 297,
          topMargin: corrected === compliant ? 37 : 10,
          bottomMargin: 35,
          leftMargin: 28,
          rightMargin: 26,
        } : {});
        return {
          ok: true,
          layout: {
            ...layout,
            items: [
              ...layout.items,
              { id: 'live-before', label: '实时段前', expected: '0磅', observed: '符合2段', status: 'match', source: 'live-editor' },
            ],
          },
        };
      };
      mocks.sendMessage.mockImplementation(async (message) => {
        if (message.type === 'docreview-layout-read') return make(true);
        if (message.type === 'docreview-layout-apply') { corrected = true; return { ok: true, applied: 2 }; }
        if (message.type === 'docreview-layout-live-read') return make(false);
        return original(message);
      });
      await props().onStartLayout!();
      await props().onApplyLayout!(true);
      await vi.waitFor(() => expect(count('docreview-layout-live-read')).toBe(1));
      const status = props().layoutReport?.items.find((item) => item.id === 'page')?.status;
      expect(status).toBe(compliant ? 'match' : 'mismatch');
      mocks.sendMessage.mockClear();
    }
  });

  it('rejects oversized chat drafts visibly without calling onAccepted or truncating', async () => {
    const original = mocks.sendMessage.getMockImplementation()!;
    mocks.sendMessage.mockImplementation(async (message) =>
      message.type === 'docreview-chat' ? { ok: true, text: '回复' } : original(message),
    );
    const accepted = vi.fn();
    expect(await props().onSendChat!('甲'.repeat(4000) + '只看最后一行', accepted)).toBe(false);
    expect(accepted).not.toHaveBeenCalled();
    expect(count('docreview-chat')).toBe(0);
    expect(props().chatError).toContain('4000');

    const okText = '甲'.repeat(3998) + '😀';
    expect(okText.length).toBe(4000);
    expect(await props().onSendChat!(okText, accepted)).toBe(true);
    expect(accepted).toHaveBeenCalledTimes(1);
    const sent = mocks.sendMessage.mock.calls.find(([m]) => m.type === 'docreview-chat')?.[0];
    expect(sent?.messages.at(-1).content).toBe(okText);
  });

  it('A-01: edits only the frozen second line even when another line contains the only standalone short quote', async () => {
    text = '总则\rA10方案\r见三、A1';
    issues = [
      { ruleId: 'typo-correction', originalText: '三、A1', suggestedText: '二、A1', explanation: '引用' },
      { ruleId: 'official-format', originalText: '一、总则', suggestedText: '（一）总则', explanation: '首项' },
      { ruleId: 'official-format', originalText: '二、A1', suggestedText: '（二）A1', explanation: '次项' },
    ];
    const original = mocks.sendMessage.getMockImplementation()!;
    mocks.sendMessage.mockImplementation(async message => {
      if (message.type === 'docreview-numbering-read') return { ok: true, numberingRead: { ok: true, paragraphs: [
        { line: 1, level: 0, label: '一、' }, { line: 2, level: 0, label: '二、' },
      ] } };
      if (message.type === 'docreview-numbering-convert') {
        text = text.replace('总则\rA10方案', '（一）总则\r二、A10方案');
        return { ok: true, numberingConvert: { ok: true, converted: [
          { line: 1, label: '（一）' }, { line: 2, label: '二、' },
        ] } };
      }
      return original(message);
    });
    props().onRetry();
    await vi.waitFor(() => expect(props().snapshot.status).toBe('ready'));
    await props().onStartReview!();
    await props().onToggleAccept!(0, true);
    await props().onToggleAccept!(1, true);
    expect(text).toBe('（一）总则\r二、A10方案\r见二、A1');
    await props().onToggleAccept!(2, true);
    expect(count('docreview-numbering-convert')).toBe(1);
    expect(mocks.sendMessage.mock.calls.filter(([m]) => m.type === 'docreview-write').at(-1)?.[0].request)
      .toMatchObject({ rawStart: 6, originalText: '二、A10方案', suggestedText: '（二）A10方案', numberingGuard: true });
    expect(text).toBe('（一）总则\r（二）A10方案\r见二、A1');
    expect(props().review?.accepted).toEqual([0, 1, 2]);
  });

  it('A-19: leaves the page writable after a confirmed pre-injection payload rejection', async () => {
    const original = mocks.sendMessage.getMockImplementation()!;
    mocks.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'docreview-write') {
        return { ok: false, error: 'payload-invalid' };
      }
      return original(message);
    });
    props().onRetry();
    await vi.waitFor(() => expect(props().snapshot.status).toBe('ready'));
    await props().onStartReview!();
    await vi.waitFor(() => expect(props().review?.status).toBe('ready'));
    await props().onToggleAccept!(0, true);
    expect(count('docreview-write')).toBe(1);
    expect(props().review?.writeLocked).toBe(false);
    expect(props().review?.writeStatus).toBe('failed');
  });

  it.each([true, false])('A-03: handles pure deletion with a zero-width restore range (verified %s)', async verified => {
    text = '第一句。删除我。第三句。';
    issues = [{
      ruleId: 'typo-correction',
      originalText: '删除我。',
      suggestedText: '',
      explanation: 'pure delete',
    }];
    const original = mocks.sendMessage.getMockImplementation()!;
    let restoreCalls = 0;
    mocks.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'docreview-write') {
        if (message.request.phase === 'restore') {
          restoreCalls += 1;
          return { ok: true, outcome: { ok: true, textAfter: text } };
        }
        if (verified) text = '第一句。第三句。';
        return { ok: true, outcome: { ok: true, textAfter: '第一句。第三句。', restoreRange: { start: 4, end: 4 } } };
      }
      return original(message);
    });
    props().onRetry();
    await vi.waitFor(() => expect(props().snapshot.status).toBe('ready'));
    await props().onStartReview!();
    await vi.waitFor(() => expect(props().review?.status).toBe('ready'));
    await props().onToggleAccept!(0, true);
    expect(count('docreview-write')).toBe(1);
    expect(restoreCalls).toBe(0);
    expect(props().review?.writeLocked).toBe(!verified);
    expect(props().review?.writeStatus).toBe(verified ? 'verified' : 'uncertain');
  });

  it('A-06: a delayed target check cannot roll a completed write back to an older preview', async () => {
    const host = {};
    Object.assign(document, { querySelector: () => host });
    const original = mocks.sendMessage.getMockImplementation()!;
    const pending = deferred<unknown>();
    let delayed = false;
    mocks.sendMessage.mockImplementation(async message => {
      if (message.type === 'docreview-wps-target' && !delayed) {
        delayed = true;
        return pending.promise;
      }
      return original(message);
    });
    nextRead = '过时的预览。';
    readsBefore = 0;
    listeners.get('pointermove')!({ composedPath: () => [host] });
    await vi.waitFor(() => expect(delayed).toBe(true));
    await props().onToggleAccept!(0, true);
    expect(count('docreview-write')).toBe(1);
    expect(props().snapshot.rawText).toBe(ORIGINAL.replace('事顶', '事项'));
    pending.resolve(wpsTarget);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(props().snapshot.rawText).toBe(ORIGINAL.replace('事顶', '事项'));
  });

  it('A-16: a build without live support does not trigger repeated verification attempts', async () => {
    vi.useFakeTimers();
    Object.assign(window, { setTimeout, clearTimeout });
    const original = mocks.sendMessage.getMockImplementation()!;
    const layout = { templateVersion: 'GBT-9704-2012', unit: 'unknown', items: [{
      id: 'live-state', label: '当前编辑器格式', expected: '读取当前有效格式',
      observed: '当前编辑器版本尚未核对，暂不支持实时检查', status: 'unchecked', source: 'live-editor', reason: 'api-unsupported',
    }] };
    mocks.sendMessage.mockImplementation(async message => {
      if (message.type === 'docreview-layout-apply') return { ok: true, applied: 2 };
      if (message.type === 'docreview-layout-live-read' || message.type === 'docreview-layout-read') return { ok: true, layout };
      return original(message);
    });
    try {
      await props().onApplyLayout!(true);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(count('docreview-layout-live-read')).toBe(1);
      expect(props().layoutApplyMessage).toContain('暂时无法复查');
    } finally {
      vi.useRealTimers();
    }
  });

  it('A-06: invalidates session instead of committing switched document text in refreshShownText', async () => {
    const host = {};
    Object.assign(document, { querySelector: () => host });
    const original = mocks.sendMessage.getMockImplementation()!;
    let switched = false;
    mocks.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'docreview-wps-target' && switched) {
        return { ok: true, target: 'SWITCHED00000001:deadbeef' };
      }
      return original(message);
    });
    text = `${ORIGINAL}\r`;
    props().onRetry();
    await vi.waitFor(() => expect(props().snapshot.status).toBe('ready'));
    await new Promise(resolve => setTimeout(resolve, 3100));
    switched = true;
    text = '另一份公文的新内容。';
    listeners.get('pointermove')!({ composedPath: () => [host] });
    await vi.waitFor(() => expect(props().snapshot).toMatchObject({ status: 'failed', errorCode: 'document-changed' }));
    expect(props().snapshot.rawText).not.toBe('另一份公文的新内容。');
  }, 10_000);
});
