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
    getManifest: () => ({ host_permissions: ['https://api.deepseek.com/*', 'http://192.168.1.2:8089/*', 'http://192.168.1.7:8089/*'] }) },
  permissions: { onAdded: { addListener: mocks.permissionsAdded }, getAll: mocks.getAllPermissions, remove: mocks.removePermissions },
  webNavigation: { getAllFrames: mocks.frames }, scripting: { executeScript: mocks.execute },
} }));
import background from '../../entrypoints/background';
import { getProviderPreset } from '../../src/review/provider/model-catalog';
const EXTENSION_ID = mocks.extensionId;
const message = { type: 'docreview-write', request: { transactionId: 'tx-a', phase: 'write',
  rawStart: 0, rawEnd: 1, originalText: '甲', suggestedText: '乙' } };
const OA_SENDER = { id: EXTENSION_ID, tab: { id: 1 }, frameId: 0, origin: 'http://192.168.1.2:8089',
  url: 'http://192.168.1.2:8089/spa/document/index.html', documentId: 'doc-1' };
const POPUP_SENDER = { id: EXTENSION_ID, url: `chrome-extension://${EXTENSION_ID}/popup.html`, origin: `chrome-extension://${EXTENSION_ID}` };
const sendFrom = (sender: unknown, body: unknown = message) =>
  new Promise(resolve => mocks.listener.mock.lastCall![0](body, sender, resolve));
const send = () => sendFrom(OA_SENDER);
beforeEach(() => {
  vi.clearAllMocks();
  mocks.frames.mockResolvedValue([{ frameId: 4, url: 'http://192.168.1.7:8089/synthetic' }]);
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
  it('keeps an unambiguous pre-dispatch refusal separate', async () => {
    mocks.frames.mockResolvedValue([]);
    expect(await send()).toEqual({ ok: true, outcome: { ok: false, errorCode: 'target-ambiguous' } });
    expect(mocks.execute).not.toHaveBeenCalled();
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
    'https://api.openai.com/*', 'https://old.example.test/*', 'https://*/*'];

  async function profileChange(sessionData: Record<string, unknown> = {}) {
    vi.useFakeTimers();
    try {
      mocks.localGet.mockImplementation(async (key: unknown) => key === 'providerProfiles' || (Array.isArray(key) && key.includes('providerProfiles'))
        ? { providerProfiles: [OPENAI], activeProviderId: 'preset-openai' } : {});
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
});
