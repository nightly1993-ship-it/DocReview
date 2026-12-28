import { afterEach, beforeEach, expect, it, vi } from 'vitest';
vi.mock('wxt/utils/define-content-script', () => ({ defineContentScript: (value: unknown) => value }));
import reader from '../../entrypoints/wps-reader-main.content';
import {
  createReadRequest, createFrameAnnounce, createFrameDepart, createFrameReadResultFail, createFrameReadResultOk,
} from '../../src/wps/read-protocol';

const ORIGIN = 'http://192.168.1.2:8089';
const CHILD_ORIGIN = 'http://192.168.1.7:8089';
function harness() {
  const listeners = new Map<string, (event: unknown) => void>();
  const output: unknown[] = [];
  const fakeWindow = {
    location: { origin: ORIGIN }, top: null as unknown, WPSOpenApi: undefined as unknown,
    postMessage: (message: unknown) => output.push(message),
    addEventListener: (type: string, fn: (event: unknown) => void) => listeners.set(type, fn),
    dispatchEvent: vi.fn(),
  };
  fakeWindow.top = fakeWindow;
  vi.stubGlobal('window', fakeWindow);
  vi.stubGlobal('document', { documentElement: { setAttribute: vi.fn() } });
  (reader.main as () => void)();
  const emit = (data: unknown, source: unknown = fakeWindow, origin = ORIGIN) => listeners.get('message')!({ source, origin, data });
  const content = { Text: '合成公文' as string | Promise<string> };
  const ready = () => { fakeWindow.WPSOpenApi = { Application: { ActiveDocument: { Content: content } } }; };
  const read = (id: string) => emit(createReadRequest(id, 1000));
  return { output, emit, content, ready, read };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it.each([CHILD_ORIGIN, 'http://10.20.11.21:65501'])('reads from a registered WPS child at %s through the OA wrapper', async (origin) => {
  const h = harness();
  const wrapper = { postMessage: vi.fn() };
  const editor = { postMessage: vi.fn() };
  h.emit(createFrameAnnounce('wrapper'), wrapper, ORIGIN);
  h.emit(createFrameAnnounce('editor'), editor, origin);
  h.read('nested');
  await vi.advanceTimersByTimeAsync(600);
  expect(editor.postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'frame-read-request' }), origin);
  h.emit(createFrameReadResultFail('nested', 'wrapper', 'no-wps-api'), wrapper, ORIGIN);
  h.emit(createFrameReadResultOk('nested', 'editor', '合成正文'), editor, origin);
  expect(h.output.at(-1)).toMatchObject({ type: 'read-result', requestId: 'nested', ok: true, text: '合成正文' });
});

it('reads an API initialized after the reader started, including retry after failure', async () => {
  const h = harness();
  h.read('initialrequest1');
  await vi.advanceTimersByTimeAsync(600);
  expect(h.output).toContainEqual(expect.objectContaining({ requestId: 'initialrequest1', errorCode: 'no-wps-api' }));
  h.ready();
  h.read('recoveredrequest1');
  await vi.advanceTimersByTimeAsync(600);
  expect(h.output).toContainEqual(expect.objectContaining({ requestId: 'recoveredrequest1', ok: true, text: '合成公文' }));
});

it('waits initially, then makes a fresh immediate read for every unchanged registry', async () => {
  const h = harness(); h.ready(); h.read('firstrequest1');
  await vi.advanceTimersByTimeAsync(599);
  expect(h.output).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(1);
  for (let i = 0; i < 10; i += 1) {
    h.content.Text = `写后合成正文${i}`;
    h.read(`freshrequest${i}`);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.output).toContainEqual(expect.objectContaining({ requestId: `freshrequest${i}`, ok: true, text: h.content.Text }));
  }
});

it('invalidates a published snapshot on late frame arrival and waits on the next read', async () => {
  const h = harness(); h.ready(); h.read('firstrequest1');
  await vi.advanceTimersByTimeAsync(600);
  const child = { postMessage: vi.fn() };
  h.emit(createFrameAnnounce('childinstance1'), child, CHILD_ORIGIN);
  expect(h.output.at(-1)).toMatchObject({ type: 'document-invalidated' });
  h.read('changedrequest1');
  child.postMessage.mockClear();
  await vi.advanceTimersByTimeAsync(599);
  expect(child.postMessage).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(child.postMessage).toHaveBeenCalled();
  h.emit(createFrameReadResultFail('changedrequest1', 'childinstance1', 'no-wps-api'), child, CHILD_ORIGIN);
  await vi.advanceTimersByTimeAsync(0);
  expect(h.output.at(-1)).toMatchObject({ requestId: 'changedrequest1', ok: true });
});

it('fails an immediate read if the registry changes while a branch is pending', async () => {
  const h = harness(); h.ready(); h.read('firstrequest1');
  await vi.advanceTimersByTimeAsync(600);
  let resolve!: (text: string) => void;
  h.content.Text = new Promise<string>(done => { resolve = done; });
  h.read('pendingrequest1');
  const child = { postMessage: vi.fn() };
  h.emit(createFrameAnnounce('lateinstance1'), child, CHILD_ORIGIN);
  expect(h.output.at(-1)).toMatchObject({ requestId: 'pendingrequest1', ok: false, errorCode: 'document-changed' });
  resolve('过期合成正文'); await vi.advanceTimersByTimeAsync(0);
  expect(h.output).not.toContainEqual(expect.objectContaining({ requestId: 'pendingrequest1', ok: true }));
});

it('waits again after frame departure and never reuses a timed-out success', async () => {
  const h = harness(); h.ready();
  const child = { postMessage: vi.fn() };
  h.emit(createFrameAnnounce('childinstance1'), child, CHILD_ORIGIN);
  h.read('firstrequest1'); await vi.advanceTimersByTimeAsync(600);
  h.emit(createFrameReadResultFail('firstrequest1', 'childinstance1', 'no-wps-api'), child, CHILD_ORIGIN);
  await vi.advanceTimersByTimeAsync(0);
  h.emit(createFrameDepart('childinstance1'), child, CHILD_ORIGIN);
  h.read('afterdepart1'); await vi.advanceTimersByTimeAsync(599);
  expect(h.output).not.toContainEqual(expect.objectContaining({ requestId: 'afterdepart1' }));
  await vi.advanceTimersByTimeAsync(1);
  h.content.Text = new Promise<string>(() => {});
  h.read('timeoutrequest1'); await vi.advanceTimersByTimeAsync(3000);
  expect(h.output.at(-1)).toMatchObject({ requestId: 'timeoutrequest1', errorCode: 'timeout' });
  h.content.Text = '恢复正文'; h.read('aftertimeout1');
  await vi.advanceTimersByTimeAsync(599);
  expect(h.output).not.toContainEqual(expect.objectContaining({ requestId: 'aftertimeout1' }));
  await vi.advanceTimersByTimeAsync(1);
  expect(h.output.at(-1)).toMatchObject({ requestId: 'aftertimeout1', ok: true, text: '恢复正文' });
});

it('fails closed if the late-initializing host API getter throws', async () => {
  const h = harness();
  Object.defineProperty(window, 'WPSOpenApi', { get: () => { throw new Error('synthetic initialization failure'); } });
  h.read('getterfailure1');
  await vi.advanceTimersByTimeAsync(600);
  expect(h.output.at(-1)).toMatchObject({ requestId: 'getterfailure1', ok: false, errorCode: 'unknown' });
});

it('retires detached preview proxies on the next read, never from a frozen snapshot', async () => {
  const h = harness();
  const old = { postMessage: vi.fn(), closed: false, parent: window as Window | null };
  const editor = { postMessage: vi.fn(), closed: false, parent: window };
  const origin = 'http://10.20.11.21:65501';
  h.emit(createFrameAnnounce('oldpreview'), old, origin);
  h.emit(createFrameAnnounce('neweditor'), editor, origin);
  h.read('frozen');
  await vi.advanceTimersByTimeAsync(600);
  old.closed = true;
  old.parent = null;
  h.emit(createFrameReadResultOk('frozen', 'neweditor', '编辑稿'), editor, origin);
  await vi.advanceTimersByTimeAsync(3000);
  expect(h.output.at(-1)).toMatchObject({ requestId: 'frozen', errorCode: 'timeout' });
  old.postMessage.mockClear();
  h.read('afterchange');
  await vi.advanceTimersByTimeAsync(600);
  expect(old.postMessage).not.toHaveBeenCalled();
  h.emit(createFrameReadResultOk('afterchange', 'oldpreview', '旧稿'), old, origin);
  h.emit(createFrameReadResultOk('afterchange', 'neweditor', '新稿'), editor, origin);
  expect(h.output.at(-1)).toMatchObject({ ok: true, requestId: 'afterchange', text: '新稿' });
});

it.each([
  { closed: true, parent: {} },
  { closed: false, parent: null },
  { closed: true, get parent(): never { throw new Error('inaccessible'); } },
])('does not drop an unresponsive or inaccessible frame on partial evidence %#', async (state) => {
  const h = harness(); h.ready();
  const child = Object.assign(Object.create(state) as object, { postMessage: vi.fn() });
  h.emit(createFrameAnnounce('required'), child, CHILD_ORIGIN);
  h.read('silent');
  await vi.advanceTimersByTimeAsync(3600);
  expect(h.output.at(-1)).toMatchObject({ ok: false, errorCode: 'timeout' });
});

it('requires a new quiet period on detecting a detached editor after a settled read', async () => {
  const h = harness(); h.ready();
  const old = { closed: false, parent: window as Window | null, postMessage: vi.fn() };
  h.emit(createFrameAnnounce('wrapper'), old, ORIGIN);
  h.read('settled');
  await vi.advanceTimersByTimeAsync(600);
  h.emit(createFrameReadResultFail('settled', 'wrapper', 'no-wps-api'), old, ORIGIN);
  expect(h.output.at(-1)).toMatchObject({ requestId: 'settled', ok: true });
  old.closed = true;
  old.parent = null;
  h.read('replaced');
  await vi.advanceTimersByTimeAsync(599);
  expect(h.output.at(-1)).toMatchObject({ requestId: 'settled' });
  await vi.advanceTimersByTimeAsync(1);
  expect(h.output.at(-1)).toMatchObject({ requestId: 'replaced', ok: true });
});
