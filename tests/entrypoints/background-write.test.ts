import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ frames: vi.fn(), execute: vi.fn(), listener: vi.fn(), connect: vi.fn(), setAccessLevel: vi.fn(), extensionId: 'abcdefghijklmnopabcdefghijklmnop',
  storageChanged: vi.fn(), installed: vi.fn(), permissionsAdded: vi.fn(), getAllPermissions: vi.fn(), removePermissions: vi.fn(),
  localGet: vi.fn(), sessionGet: vi.fn(), sessionSet: vi.fn() }));
// The provider store serializes mutations with Web Locks; give the Node test a
// minimal in-process manager before the Background module creates its store.
vi.hoisted(() => {
  const locks = { request: async (_name: string, _options: unknown, callback: () => unknown) => callback() };
  if (typeof globalThis.navigator === 'undefined') Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true });
  Object.defineProperty(globalThis.navigator, 'locks', { value: locks, configurable: true });
});
vi.mock('wxt/utils/define-background', () => ({ defineBackground: (fn: unknown) => fn }));
vi.mock('wxt/browser', () => ({ browser: {
  storage: { local: { setAccessLevel: mocks.setAccessLevel, get: mocks.localGet, set: vi.fn(async () => undefined), remove: vi.fn(async () => undefined) }, session: { get: mocks.sessionGet, set: mocks.sessionSet },
    onChanged: { addListener: mocks.storageChanged } },
  runtime: { id: mocks.extensionId, onConnect: { addListener: mocks.connect }, onMessage: { addListener: mocks.listener },
    onInstalled: { addListener: mocks.installed },
    getManifest: () => ({ host_permissions: ['https://api.deepseek.com/*', 'http://192.168.1.2:8089/*', 'http://192.168.1.7:8089/*', 'http://10.20.11.21:65501/*'] }) },
  permissions: { onAdded: { addListener: mocks.permissionsAdded }, getAll: mocks.getAllPermissions, remove: mocks.removePermissions },
  webNavigation: { getAllFrames: mocks.frames }, scripting: { executeScript: mocks.execute },
} }));
import background from '../../entrypoints/background';
import { getProviderPreset } from '../../src/review/provider/model-catalog';
import { wpsTargetOf } from '../../src/wps/wps-target';
const EXTENSION_ID = mocks.extensionId;
const WPS_URL = 'http://192.168.1.7:8089/synthetic';
// Identity of the synthetic editor document every mutation is bound to.
const TARGET = wpsTargetOf('SYNTHETICDOC0001', WPS_URL)!;
const message = { type: 'docreview-write', request: { transactionId: 'tx-a', phase: 'write',
  rawStart: 0, rawEnd: 1, originalText: '甲', suggestedText: '乙' }, target: TARGET };
const OA_SENDER = { id: EXTENSION_ID, tab: { id: 1 }, frameId: 0, origin: 'http://192.168.1.2:8089',
  url: 'http://192.168.1.2:8089/spa/document/index.html', documentId: 'doc-1' };
const POPUP_SENDER = { id: EXTENSION_ID, url: `chrome-extension://${EXTENSION_ID}/popup.html`, origin: `chrome-extension://${EXTENSION_ID}` };
const sendFrom = (sender: unknown, body: unknown = message) =>
  new Promise(resolve => mocks.listener.mock.lastCall![0](body, sender, resolve));
const send = () => sendFrom(OA_SENDER);
beforeEach(() => {
  vi.clearAllMocks();
  mocks.frames.mockResolvedValue([{ frameId: 4, url: WPS_URL, documentId: 'SYNTHETICDOC0001' }]);
  (background as unknown as () => void)();
});
describe('dispatched write reply loss', () => {
  it.each([{ reply: [] }, { reply: [{ result: undefined }] }, { reply: [{ result: { malformed: true } }] }])('locks uncertain replies %j', async ({ reply }) => {
    mocks.execute.mockResolvedValue(reply);
    expect(await send()).toEqual({ ok: true, outcome: { ok: false, errorCode: 'verify-failed' } });
    expect(mocks.execute).toHaveBeenCalledTimes(1);
  });
  it('does not infer no mutation when an injected call rejects after dispatch', async () => {
    let changed = false;
    mocks.execute.mockImplementation(async () => { changed = true; throw new Error('lost synthetic reply'); });
    expect(await send()).toEqual({ ok: true, outcome: { ok: false, errorCode: 'verify-failed' } });
    expect(changed).toBe(true);
  });
  it.each([
    ['no editor frame', []],
    ['an editor frame without a document id', [{ frameId: 4, url: WPS_URL }]],
  ])('keeps an unambiguous pre-dispatch refusal separate: %s', async (_name, frames) => {
    mocks.frames.mockResolvedValue(frames);
    expect(await send()).toEqual({ ok: true, outcome: { ok: false, errorCode: 'target-ambiguous' } });
    expect(mocks.execute).not.toHaveBeenCalled();
  });
});

describe('editor document binding (code review P1) and injection deadlines', () => {
  const WPS_FRAME = { frameId: 4, url: 'http://192.168.1.7:8089/synthetic', documentId: 'SYNTHETICDOC0001' };
  const NEW_FRAME = { frameId: 5, url: 'http://10.20.11.21:65501/weboffice/office/w/synthetic', documentId: 'SYNTHETICDOC0002' };
  const reveal = { type: 'docreview-reveal', request: { rawStart: 0, rawEnd: 1, originalText: '甲' } };
  const targetOf = async () => (await sendFrom(OA_SENDER, { type: 'docreview-wps-target' })) as { ok: boolean; target?: string };

  it('reports an opaque identity of the editor document without its address', async () => {
    mocks.frames.mockResolvedValue([WPS_FRAME]);
    const reply = await targetOf();
    expect(reply).toEqual({ ok: true, target: expect.stringMatching(/^SYNTHETICDOC0001:[0-9a-f]{8}$/u) });
    expect(JSON.stringify(reply)).not.toContain('192.168');
    mocks.frames.mockResolvedValue([{ ...WPS_FRAME, url: `${WPS_FRAME.url}#page=2` }]);
    expect(await targetOf()).toEqual(reply);
    mocks.frames.mockResolvedValue([WPS_FRAME, { ...WPS_FRAME, frameId: 5 }]);
    expect(await targetOf()).toEqual({ ok: false, error: 'target-ambiguous' });
  });

  it.each([WPS_FRAME, NEW_FRAME])('injects a bound write into $documentId only', async (frame) => {
    mocks.frames.mockResolvedValue([{ frameId: 0, url: OA_SENDER.url }, frame]);
    const { target } = await targetOf();
    expect(target).toBe(wpsTargetOf(frame.documentId, frame.url));
    mocks.execute.mockResolvedValue([{ result: { ok: true, textAfter: '乙' } }]);
    expect(await sendFrom(OA_SENDER, { ...message, target })).toEqual({ ok: true, outcome: { ok: true, textAfter: '乙' } });
    expect(mocks.execute.mock.calls[0]![0].target).toEqual({ tabId: 1, documentIds: [frame.documentId] });
  });

  it.each([
    ['both editor origins', [WPS_FRAME, NEW_FRAME]],
    ['another port', [{ ...NEW_FRAME, url: 'http://10.20.11.21:65502/synthetic' }]],
    ['another protocol', [{ ...NEW_FRAME, url: 'https://10.20.11.21:65501/synthetic' }]],
    ['a blob URL with the editor origin', [{ ...NEW_FRAME, url: 'blob:http://10.20.11.21:65501/synthetic' }]],
  ] as const)('rejects ambiguous or unapproved editor targets with %s', async (_case, frames) => {
    mocks.frames.mockResolvedValue(frames);
    expect(await targetOf()).toEqual({ ok: false, error: 'target-ambiguous' });
    expect(await send()).toEqual({ ok: true, outcome: { ok: false, errorCode: 'target-ambiguous' } });
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it('injects every MAIN call into the one editor frame, never all frames', async () => {
    // Audit A-05: only the write's target shape was tested.
    mocks.frames.mockResolvedValue([WPS_FRAME]);
    const { target } = await targetOf();
    mocks.execute.mockResolvedValue([{ result: undefined }]);
    await sendFrom(OA_SENDER, { ...reveal, target });
    await sendFrom(OA_SENDER, { type: 'docreview-layout-apply', target });
    await sendFrom(OA_SENDER, { type: 'docreview-numbering-read', text: '甲', target });
    await sendFrom(OA_SENDER, { type: 'docreview-numbering-convert', target,
      request: { text: '一、甲', line: 1, oldLabel: '一、', newLabel: '二、' } });
    await sendFrom(OA_SENDER, { type: 'docreview-layout-read' });
    await sendFrom(OA_SENDER, { type: 'docreview-layout-live-read' });
    const targets = mocks.execute.mock.calls.map(([call]) => call.target as Record<string, unknown>);
    // Four bound calls, then the full check (live formats + page values) and the live-only read.
    expect(targets).toHaveLength(7);
    for (const injected of targets) expect(injected).toEqual({ tabId: 1, documentIds: ['SYNTHETICDOC0001'] });
    for (const injected of targets) expect(injected).not.toHaveProperty('allFrames');
    for (const [call] of mocks.execute.mock.calls) expect(call.world).toBe('MAIN');
  });

  it.each([
    [{ ok: true, applied: 2 }, { ok: true, applied: 2 }],
    [{ ok: false, errorCode: 'apply-failed', stage: 'table-fit@1:s' }, { ok: false, error: 'apply-failed', detail: 'table-fit@1:s' }],
    [{ ok: false, errorCode: 'read-only' }, { ok: false, error: 'read-only' }],
    [{ ok: false, errorCode: 'read-only', stage: 'margins@0:s' }, { ok: false, error: 'inject-failed' }],
    [{ ok: false, errorCode: 'no-wps-api' }, { ok: false, error: 'no-wps-api' }],
    [{ ok: false, errorCode: 'apply-failed', stage: '正文@1:s' }, { ok: false, error: 'inject-failed' }],
    [{ ok: false, errorCode: 'apply-failed' }, { ok: false, error: 'inject-failed' }],
    [{ ok: false, errorCode: 'target-changed' }, { ok: false, error: 'inject-failed' }],
    [{ ok: false, errorCode: 'no-wps-api', detail: 'x' }, { ok: false, error: 'inject-failed' }],
    [{ ok: true, applied: -1 }, { ok: false, error: 'inject-failed' }],
  ])('forwards a MAIN apply result only after it parses: %j', async (result, reply) => {
    // Audit A-08: apply results used to pass through unchecked.
    mocks.frames.mockResolvedValue([WPS_FRAME]);
    const { target } = await targetOf();
    mocks.execute.mockResolvedValue([{ result }]);
    expect(await sendFrom(OA_SENDER, { type: 'docreview-layout-apply', target })).toEqual(reply);
  });

  it('forwards only a known MAIN code from the page-values read', async () => {
    mocks.frames.mockResolvedValue([WPS_FRAME]);
    mocks.execute.mockResolvedValueOnce([{ result: { items: [] } }]).mockResolvedValueOnce([{ result: { ok: false, errorCode: 'smuggled text' } }]);
    expect(await sendFrom(OA_SENDER, { type: 'docreview-layout-read' })).toEqual({ ok: false, error: 'inject-failed' });
    mocks.execute.mockResolvedValueOnce([{ result: { items: [] } }]).mockResolvedValueOnce([{ result: { ok: false, errorCode: 'api-unsupported' } }]);
    expect(await sendFrom(OA_SENDER, { type: 'docreview-layout-read' })).toEqual({ ok: false, error: 'api-unsupported' });
  });

  it.each([
    ['loaded another document', { ...WPS_FRAME, documentId: 'SYNTHETICDOC0002' }],
    ['switched editor origins', { ...WPS_FRAME, url: NEW_FRAME.url }],
    ['switched files in place', { ...WPS_FRAME, url: 'http://192.168.1.7:8089/another' }],
  ])('refuses a bound write, locate and apply after the frame %s', async (_name, frame) => {
    mocks.frames.mockResolvedValue([WPS_FRAME]);
    const { target } = await targetOf();
    mocks.frames.mockResolvedValue([frame]);
    // "Another document" is told apart from "cannot tell", so the page re-reads.
    expect(await sendFrom(OA_SENDER, { ...message, target })).toEqual({ ok: true, outcome: { ok: false, errorCode: 'target-changed' } });
    expect(await sendFrom(OA_SENDER, { ...reveal, target })).toEqual({ ok: true, reveal: { ok: false, errorCode: 'target-changed' } });
    expect(await sendFrom(OA_SENDER, { type: 'docreview-layout-apply', target })).toEqual({ ok: false, error: 'target-changed' });
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it('refuses a write, restore, locate or apply that does not name the editor document', async () => {
    const unbound = { type: message.type, request: message.request };
    expect(await sendFrom(OA_SENDER, unbound)).toEqual({ ok: false, error: 'payload-invalid' });
    expect(await sendFrom(OA_SENDER, { ...unbound, request: { ...unbound.request, phase: 'restore' } }))
      .toEqual({ ok: false, error: 'payload-invalid' });
    expect(await sendFrom(OA_SENDER, reveal)).toEqual({ ok: false, error: 'payload-invalid' });
    expect(await sendFrom(OA_SENDER, { type: 'docreview-layout-apply' })).toEqual({ ok: false, error: 'payload-invalid' });
    expect(mocks.frames).not.toHaveBeenCalled();
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it('treats a write or apply that never settles as unconfirmed and a read as failed, without retrying', async () => {
    vi.useFakeTimers();
    try {
      mocks.frames.mockResolvedValue([WPS_FRAME]);
      mocks.execute.mockImplementation(() => new Promise(() => undefined));
      const write = sendFrom(OA_SENDER, message);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(await write).toEqual({ ok: true, outcome: { ok: false, errorCode: 'verify-failed' } });
      let applied: unknown;
      void sendFrom(OA_SENDER, { type: 'docreview-layout-apply', target: TARGET }).then((reply) => { applied = reply; });
      await vi.advanceTimersByTimeAsync(269_999);
      expect(applied).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      expect(applied).toEqual({ ok: false, error: 'inject-failed' });
      const read = sendFrom(OA_SENDER, { type: 'docreview-layout-read' });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(await read).toEqual({ ok: false, error: 'inject-failed' });
      expect(mocks.execute).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('background sender policy and storage access', () => {
  it('restricts extension storage to trusted contexts on start', () => {
    expect(mocks.setAccessLevel).toHaveBeenCalledWith({ accessLevel: 'TRUSTED_CONTEXTS' });
  });

  it.each([
    ['popup', POPUP_SENDER],
    ['OA sub-frame', { ...OA_SENDER, frameId: 3 }],
    ['WPS origin', { ...OA_SENDER, origin: 'http://192.168.1.7:8089' }],
    ['new WPS origin', { ...OA_SENDER, origin: 'http://10.20.11.21:65501' }],
    ['no documentId', { ...OA_SENDER, documentId: undefined }],
    ['another extension', { ...OA_SENDER, id: 'zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz' }],
  ])('refuses a write from %s before touching any frame', async (_name, sender) => {
    expect(await sendFrom(sender)).toEqual({ ok: false, error: 'payload-invalid' });
    expect(mocks.frames).not.toHaveBeenCalled();
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it('refuses settings actions from the OA page', async () => {
    expect(await sendFrom(OA_SENDER, { type: 'docreview-oauth', providerId: 'p1' }))
      .toEqual({ ok: false, error: 'payload-invalid' });
  });

  it('disconnects progress ports that are not from the OA top document', () => {
    const onConnect = mocks.connect.mock.lastCall![0] as (port: unknown) => void;
    const port = (sender: unknown) => ({ name: 'docreview-review-progress', sender,
      disconnect: vi.fn(), onDisconnect: { addListener: vi.fn() } });
    const bad = port({ ...OA_SENDER, frameId: 2 });
    onConnect(bad);
    expect(bad.disconnect).toHaveBeenCalledTimes(1);
    const unknown = { ...port(OA_SENDER), name: 'other-port' };
    onConnect(unknown);
    expect(unknown.disconnect).toHaveBeenCalledTimes(1);
    const good = port(OA_SENDER);
    onConnect(good);
    expect(good.disconnect).not.toHaveBeenCalled();
    expect(good.onDisconnect.addListener).toHaveBeenCalledTimes(1);
  });
});

describe('background origin pruning (⑦)', () => {
  const OPENAI = getProviderPreset('preset-openai')!.profile;
  const granted = ['https://api.deepseek.com/*', 'http://192.168.1.2:8089/*', 'http://192.168.1.7:8089/*',
    'http://10.20.11.21:65501/*', 'https://api.openai.com/*', 'https://old.example.test/*', 'https://*/*'];

  async function profileChange(sessionData: Record<string, unknown> = {}, stored: { profiles: unknown } = { profiles: [OPENAI] }) {
    vi.useFakeTimers();
    try {
      mocks.localGet.mockImplementation(async (key: unknown) => key === 'providerProfiles' || (Array.isArray(key) && key.includes('providerProfiles'))
        ? { providerProfiles: stored.profiles, activeProviderId: 'preset-openai' } : {});
      mocks.sessionGet.mockImplementation(async (key: unknown) => key === null ? sessionData : { [key as string]: sessionData[key as string] });
      mocks.getAllPermissions.mockResolvedValue({ origins: granted });
      mocks.removePermissions.mockResolvedValue(true);
      const onChanged = mocks.storageChanged.mock.lastCall![0] as (changes: Record<string, unknown>, area: string) => void;
      onChanged({ providerProfiles: { newValue: [OPENAI] } }, 'local');
      await vi.advanceTimersByTimeAsync(2_500);
    } finally {
      vi.useRealTimers();
    }
  }

  it('revokes only the exact origin no saved profile needs after a profile change', async () => {
    await profileChange();
    expect(mocks.removePermissions).toHaveBeenCalledWith({ origins: ['https://old.example.test/*'] });
  });

  it('keeps everything while a Device Code authorization is pending', async () => {
    await profileChange({ 'deviceAuthPending:preset-chatgpt-codex': { any: 1 } });
    expect(mocks.removePermissions).not.toHaveBeenCalled();
  });

  it('protects origins granted moments ago', async () => {
    await profileChange({ recentOriginGrants: { 'https://old.example.test/*': Date.now() } });
    expect(mocks.removePermissions).not.toHaveBeenCalled();
  });

  it.each([['null', null], ['an object', { id: 'x' }], ['a string', 'profiles'], ['a missing key', undefined]])(
    'keeps every grant when the stored profile list is %s', async (_name, stored) => {
      // Audit A-03: a non-list used to parse as "no profiles" and revoke every exact grant.
      await profileChange({}, { profiles: stored });
      expect(mocks.removePermissions).not.toHaveBeenCalled();
    },
  );

  it('records two close grants without losing either', async () => {
    // Audit A-17: concurrent read-modify-write of the grant record.
    let stored: Record<string, number> = {};
    mocks.sessionGet.mockImplementation(async () => {
      const snapshot = { recentOriginGrants: { ...stored } };
      await Promise.resolve();
      return snapshot;
    });
    mocks.sessionSet.mockImplementation(async (values: { recentOriginGrants: Record<string, number> }) => {
      stored = values.recentOriginGrants;
    });
    const onAdded = mocks.permissionsAdded.mock.lastCall![0] as (permissions: { origins: string[] }) => void;
    onAdded({ origins: ['https://a.example.test/*'] });
    onAdded({ origins: ['https://b.example.test/*'] });
    await vi.waitFor(() => expect(Object.keys(stored).sort()).toEqual(['https://a.example.test/*', 'https://b.example.test/*']));
  });
});

describe('MAIN injection deadline propagation (W03)', () => {
  const WPS_FRAME = { frameId: 4, url: WPS_URL, documentId: 'SYNTHETICDOC0001' };

  it('refuses late Text assignment when Range resolves after Background times out', async () => {
    vi.useFakeTimers();
    try {
      let docText = '甲';
      let assignments = 0;
      let releaseFinalRange!: () => void;
      let rangeCalls = 0;
      const makeRange = (s: number, e: number) => ({
        get Text() { return docText.slice(s, e); },
        set Text(value: string) {
          assignments += 1;
          docText = docText.slice(0, s) + value + docText.slice(e);
        },
      });
      vi.stubGlobal('WPSOpenApi', {
        Application: {
          ActiveDocument: {
            Content: { get Text() { return docText; } },
            Range: (s: number, e: number) => {
              rangeCalls += 1;
              if (rangeCalls >= 4) {
                return new Promise((resolve) => {
                  releaseFinalRange = () => resolve(makeRange(s, e));
                });
              }
              return makeRange(s, e);
            },
          },
        },
      });
      mocks.frames.mockResolvedValue([WPS_FRAME]);
      let injectedPromise!: Promise<unknown>;
      mocks.execute.mockImplementation(({ func, args }: { func: (...a: unknown[]) => Promise<unknown>; args?: unknown[] }) => {
        injectedPromise = func(...(args ?? []));
        return injectedPromise.then((result) => [{ result }]);
      });
      const replyPromise = sendFrom(OA_SENDER, message);
      await vi.advanceTimersByTimeAsync(60_005);
      expect(await replyPromise).toEqual({ ok: true, outcome: { ok: false, errorCode: 'verify-failed' } });
      expect(assignments).toBe(0);
      // Now resolve the hanging Range after the 60s timeout: MAIN must abort without writing.
      releaseFinalRange();
      expect(await injectedPromise).toEqual({ ok: false, errorCode: 'verify-failed' });
      expect(assignments).toBe(0);
      expect(docText).toBe('甲');
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it('stops split-write before assigning a second hunk once the deadline passes', async () => {
    vi.useFakeTimers();
    try {
      let docText = '一二三四五六七八';
      let assignments = 0;
      let releaseSecondHunk!: () => void;
      const makeRange = (s: number, e: number) => ({
        get Text() { return docText.slice(s, e); },
        set Text(value: string) {
          assignments += 1;
          docText = docText.slice(0, s) + value + docText.slice(e);
        },
      });
      vi.stubGlobal('WPSOpenApi', {
        Application: {
          ActiveDocument: {
            Content: { get Text() { return docText; } },
            Range: (s: number, e: number) => {
              if (assignments === 1 && s === 0 && e === 1) {
                return new Promise((resolve) => {
                  releaseSecondHunk = () => resolve(makeRange(s, e));
                });
              }
              return makeRange(s, e);
            },
          },
        },
      });
      mocks.frames.mockResolvedValue([WPS_FRAME]);
      let injectedPromise!: Promise<unknown>;
      mocks.execute.mockImplementation(({ func, args }: { func: (...a: unknown[]) => Promise<unknown>; args?: unknown[] }) => {
        injectedPromise = func(...(args ?? []));
        return injectedPromise.then((result) => [{ result }]);
      });
      const splitMsg = {
        type: 'docreview-write',
        request: {
          transactionId: 'tx-split',
          phase: 'write',
          rawStart: 0,
          rawEnd: 8,
          originalText: '一二三四五六七八',
          suggestedText: '甲二三四五六七乙',
        },
        target: TARGET,
      };
      const replyPromise = sendFrom(OA_SENDER, splitMsg);
      await vi.advanceTimersByTimeAsync(60_005);
      expect(await replyPromise).toEqual({ ok: true, outcome: { ok: false, errorCode: 'verify-failed' } });
      expect(assignments).toBe(1);
      releaseSecondHunk();
      expect(await injectedPromise).toEqual({ ok: false, errorCode: 'verify-failed' });
      expect(assignments).toBe(1);
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it('passes deadline to numbering convert and layout apply and aborts before writing once expired', async () => {
    vi.useFakeTimers();
    try {
      const execCalls: unknown[] = [];
      let styleWrites = 0;
      const makeStyleRange = (text: string, start: number) => ({
        Text: text,
        Start: start,
        End: start + text.length,
        Font: new Proxy({}, {
          set(target: Record<string, unknown>, prop: string, val: unknown) {
            styleWrites += 1;
            target[prop] = val;
            return true;
          },
        }),
        ParagraphFormat: {
          SetAlignment: () => { styleWrites += 1; },
          SetFixedLineSpacing: () => { styleWrites += 1; },
        },
      });
      let releaseDoc!: () => void;
      vi.stubGlobal('WPSOpenApi', {
        Application: {
          get ActiveDocument() {
            return new Promise((resolve) => {
              releaseDoc = () => resolve({
                TrackRevisions: false,
                Content: {
                  Paragraphs: {
                    Count: 1,
                    Item: (i: number) => i === 1 ? { Range: makeStyleRange('正文内容。\r', 0) } : undefined,
                  },
                },
                Range: () => makeStyleRange('正文内容。\r', 0),
              });
            });
          },
        },
      });
      mocks.frames.mockResolvedValue([WPS_FRAME]);
      let applyPromise!: Promise<unknown>;
      mocks.execute.mockImplementationOnce(({ func, args }: { func: (...a: unknown[]) => Promise<unknown>; args?: unknown[] }) => {
        applyPromise = func(...(args ?? []));
        return applyPromise.then((result) => [{ result }]);
      });
      const applyReply = sendFrom(OA_SENDER, { type: 'docreview-layout-apply', target: TARGET });
      await vi.advanceTimersByTimeAsync(270_005);
      expect(await applyReply).toEqual({ ok: false, error: 'inject-failed' });
      releaseDoc();
      expect(await applyPromise).toMatchObject({ ok: false, errorCode: 'apply-failed' });
      expect(styleWrites).toBe(0);

      // Numbering convert also receives deadlineAt and stops before issuing any command.
      const buildSpy = vi.spyOn(performance, 'getEntriesByType').mockReturnValue([
        'index-pc.e0da7130.chunk.zh-CN.js',
        'doc_application_pc.cb443fd7.chunk.zh-CN.js',
        'doc_rc_handler_pc.c5fd2823.chunk.zh-CN.js',
        'uilManager_pc.eecedca4.chunk.zh-CN.js',
      ].map((name) => ({ name: `https://example.invalid/${name}` })) as PerformanceEntry[]);
      try {
        let releaseConvertDoc!: () => void;
        vi.stubGlobal('WPSOpenApi', {
          Application: {
            get ActiveDocument() {
              return new Promise((resolve) => {
                releaseConvertDoc = () => resolve({ TrackRevisions: false, Range: () => ({ Text: '甲' }) });
              });
            },
          },
        });
        vi.stubGlobal('APP', { view: { uilManager: { editHandler: { cmdExecutor: { exec: (cmd: unknown) => { execCalls.push(cmd); return true; } } } } } });
        let convertPromise!: Promise<unknown>;
        mocks.execute.mockImplementationOnce(({ func, args }: { func: (...a: unknown[]) => Promise<unknown>; args?: unknown[] }) => {
          convertPromise = func(...(args ?? []));
          return convertPromise.then((result) => [{ result }]);
        });
        const convertReply = sendFrom(OA_SENDER, {
          type: 'docreview-numbering-convert',
          target: TARGET,
          request: { text: '甲', line: 1, oldLabel: '一、', newLabel: '二、' },
        });
        await vi.advanceTimersByTimeAsync(270_005);
        expect(await convertReply).toEqual({ ok: true, numberingConvert: { ok: false, errorCode: 'verify-failed' } });
        releaseConvertDoc();
        expect(await convertPromise).toEqual({ ok: false, errorCode: 'verify-failed' });
        expect(execCalls).toHaveLength(0);
      } finally {
        buildSpy.mockRestore();
      }
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it('completes write and post-write verification normally within the deadline', async () => {
    let docText = '甲';
    const makeRange = (s: number, e: number) => ({
      get Text() { return docText.slice(s, e); },
      set Text(value: string) {
        docText = docText.slice(0, s) + value + docText.slice(e);
      },
    });
    vi.stubGlobal('WPSOpenApi', {
      Application: {
        ActiveDocument: {
          Content: { get Text() { return docText; } },
          Range: (s: number, e: number) => makeRange(s, e),
        },
      },
    });
    try {
      mocks.frames.mockResolvedValue([WPS_FRAME]);
      mocks.execute.mockImplementation(({ func, args }: { func: (...a: unknown[]) => Promise<unknown>; args?: unknown[] }) =>
        func(...(args ?? [])).then((result) => [{ result }]),
      );
      expect(await sendFrom(OA_SENDER, message)).toEqual({
        ok: true,
        outcome: { ok: true, textAfter: '乙', restoreRange: { start: 0, end: 1 } },
      });
      expect(docText).toBe('乙');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('rejects a numberingConvert receipt whose target or labels do not match the request', async () => {
    mocks.frames.mockResolvedValue([WPS_FRAME]);
    const req = {
      type: 'docreview-numbering-convert',
      target: TARGET,
      request: { text: '甲\n乙\n丙', line: 1, oldLabel: '一、', newLabel: '（一）' },
    };
    for (const bad of [
      { ok: true, converted: [{ line: 3, label: '' }] },
      { ok: true, converted: [{ line: 1, label: '二、' }] },
      { ok: true, converted: [{ line: 1, label: '（一）' }, { line: 3, label: '' }] },
    ]) {
      mocks.execute.mockResolvedValueOnce([{ result: bad }]);
      expect(await sendFrom(OA_SENDER, req)).toEqual({ ok: true, numberingConvert: { ok: false, errorCode: 'verify-failed' } });
    }
    mocks.execute.mockResolvedValueOnce([{ result: { ok: true, converted: [{ line: 1, label: '' }, { line: 3, label: '二、' }] } }]);
    expect(await sendFrom(OA_SENDER, {
      ...req,
      request: { text: '甲\n乙\n丙', line: 1, oldLabel: '一、', newLabel: '' },
    })).toEqual({ ok: true, numberingConvert: { ok: true, converted: [{ line: 1, label: '' }, { line: 3, label: '二、' }] } });
  });

  it('A-03: rejects background-only error codes forged by MAIN across write, reveal, and numbering calls', async () => {
    mocks.frames.mockResolvedValue([WPS_FRAME]);
    for (const forged of ['target-changed', 'target-ambiguous', 'inject-failed'] as const) {
      mocks.execute.mockResolvedValueOnce([{ result: { ok: false, errorCode: forged } }]);
      expect(await sendFrom(OA_SENDER, message)).toEqual({ ok: true, outcome: { ok: false, errorCode: 'verify-failed' } });

      mocks.execute.mockResolvedValueOnce([{ result: { ok: false, errorCode: forged } }]);
      expect(await sendFrom(OA_SENDER, {
        type: 'docreview-numbering-convert',
        target: TARGET,
        request: { text: '一、甲', line: 1, oldLabel: '一、', newLabel: '二、' },
      })).toEqual({ ok: true, numberingConvert: { ok: false, errorCode: 'verify-failed' } });

      mocks.execute.mockResolvedValueOnce([{ result: { ok: false, errorCode: forged } }]);
      expect(await sendFrom(OA_SENDER, {
        type: 'docreview-numbering-read',
        target: TARGET,
        text: '甲',
      })).toEqual({ ok: true, numberingRead: { ok: false, errorCode: 'inject-failed' } });

      mocks.execute.mockResolvedValueOnce([{ result: { ok: false, errorCode: forged } }]);
      expect(await sendFrom(OA_SENDER, {
        type: 'docreview-reveal',
        target: TARGET,
        request: { rawStart: 0, rawEnd: 1, originalText: '甲' },
      })).toEqual({ ok: true, reveal: { ok: false, errorCode: 'api-unsupported' } });
    }
  });
});
