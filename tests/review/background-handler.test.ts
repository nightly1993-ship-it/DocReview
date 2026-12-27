import { describe, expect, it, vi } from 'vitest';

import type { RequestId } from '../../src/domain/review';
import { handleBackgroundMessage } from '../../src/review/background-handler';
import type { DeepSeekReviewer } from '../../src/review/provider/deepseek-adapter';
import { getProviderPreset } from '../../src/review/provider/model-catalog';
import { createInMemoryProviderLock } from '../../src/review/provider/provider-lock';
import { createProviderStore } from '../../src/review/provider/provider-store';
import {
  createDeepSeekPreset,
  authBindingOf,
  secretStorageKey,
  type ProviderProfile,
} from '../../src/review/provider/provider-profile';
import type { LocalStorageAdapter } from '../../src/review/provider/key-store';
import type { OneShotWriteOutcome } from '../../src/wps/one-shot-write';
import type { LayoutReadOutcome } from '../../src/wps/one-shot-layout-read';
import type { LayoutApplyOutcome } from '../../src/wps/one-shot-layout-apply';

const requestId = 'req-123' as RequestId;
// Identity of the editor document every write, locate and apply names.
const TARGET = 'SYNTHETICDOC0001:0123abcd';

function fakeProviders(
  preset: ProviderProfile = createDeepSeekPreset(),
  initialSecret: string | null = 'sk-abc',
) {
  const memory: Record<string, unknown> = {
    providerProfiles: [preset],
    activeProviderId: preset.id,
    ...(initialSecret === null
      ? {}
      : { [secretStorageKey(preset.id)]: initialSecret }),
  };
  const adapter: LocalStorageAdapter = {
    async get(key) {
      return Object.hasOwn(memory, key) ? { [key]: memory[key] } : {};
    },
    async set(values) {
      Object.assign(memory, values);
    },
    async remove(key) {
      delete memory[key];
    },
  };
  return createProviderStore(adapter, createInMemoryProviderLock());
}

function fakeReviewer(impl?: Partial<DeepSeekReviewer>): DeepSeekReviewer {
  return {
    review: impl?.review ?? (async () => ({ ok: false, error: 'upstream-failed' })),
    chat: impl?.chat ?? (async () => ({ ok: false, error: 'upstream-failed' })),
  };
}

function fakeWriter(impl?: Partial<Parameters<typeof handleBackgroundMessage>[0]['writer']>) {
  return {
    write: impl?.write ?? (async () => ({ ok: false, errorCode: 'write-failed' })),
  } as Parameters<typeof handleBackgroundMessage>[0]['writer'];
}

function fakeLayoutReader(impl?: Partial<Parameters<typeof handleBackgroundMessage>[0]['layoutReader']>) {
  return {
    read: impl?.read ?? (async () => ({ ok: false, errorCode: 'target-ambiguous' })),
  } as Parameters<typeof handleBackgroundMessage>[0]['layoutReader'];
}

function fakeLayoutApplier(impl?: Partial<Parameters<typeof handleBackgroundMessage>[0]['layoutApplier']>) {
  return {
    apply: impl?.apply ?? (async () => ({ ok: false, errorCode: 'target-ambiguous' })),
  } as Parameters<typeof handleBackgroundMessage>[0]['layoutApplier'];
}

function deps(
  writer = fakeWriter(),
  layoutReader = fakeLayoutReader(),
  layoutApplier = fakeLayoutApplier(),
) {
  return {
    providers: fakeProviders(),
    reviewer: fakeReviewer(),
    writer,
    layoutReader,
    layoutApplier,
  };
}

describe('handleBackgroundMessage', () => {
  it('answers has-key with the bounded active model, never the key', async () => {
    const response = await handleBackgroundMessage(deps(), {
      type: 'docreview-has-key',
    });
    expect(response).toEqual({
      ok: true,
      hasKey: true,
      modelId: 'deepseek-flash',
      modelLabel: 'DeepSeek Flash',
    });
    expect(JSON.stringify(response)).not.toContain('sk-abc');
  });

  it('returns hasKey false without model fields when no active credential exists', async () => {
    const response = await handleBackgroundMessage(
      { ...deps(), providers: fakeProviders(createDeepSeekPreset(), null) },
      { type: 'docreview-has-key' },
    );
    expect(response).toEqual({ ok: true, hasKey: false });
    expect(JSON.stringify(response)).not.toContain('sk-abc');
  });

  it('resolves the codex catalog label for a connected ChatGPT profile', async () => {
    const profile = {
      ...getProviderPreset('preset-chatgpt-codex')!.profile,
      model: 'gpt-5.6-luna',
    };
    const store = fakeProviders(profile, null);
    await store.setSecret(profile.id, 'codex-access', authBindingOf(profile));
    const response = await handleBackgroundMessage(
      { ...deps(), providers: store },
      { type: 'docreview-has-key' },
    );
    expect(response).toEqual({
      ok: true,
      hasKey: true,
      modelId: 'gpt-5.6-luna',
      modelLabel: 'GPT-5.6 Luna',
    });
    expect(JSON.stringify(response)).not.toContain('codex-access');
    expect(JSON.stringify(response)).not.toContain('acct');
  });

  it('routes a valid review request to the reviewer', async () => {
    const review = vi.fn(async () => ({ ok: true as const, value: {} as never }));
    const response = await handleBackgroundMessage(
      { providers: fakeProviders(), reviewer: fakeReviewer({ review }), writer: fakeWriter(), layoutReader: fakeLayoutReader() },
      {
        type: 'docreview-review',
        request: {
          requestId,
          text: '测试正文',
          profile: 'official-v1',
          locale: 'zh-CN',
        },
      },
    );
    expect(review).toHaveBeenCalledTimes(1);
    expect(response).toEqual({ ok: true, value: {} });
  });

  it('sends no progress when the sender document is unknown', async () => {
    const notes: unknown[] = [];
    const review = vi.fn(async (_request, extras?: { onThinking?: (text: string, answerStarted: boolean) => void }) => {
      expect(extras?.onThinking).toBeUndefined();
      return { ok: true as const, value: {} as never };
    });
    const response = await handleBackgroundMessage(
      {
        providers: fakeProviders(),
        reviewer: fakeReviewer({ review }),
        writer: fakeWriter(),
        layoutReader: fakeLayoutReader(),
        notifyTab: async (_target, message) => { notes.push(message); },
      },
      { type: 'docreview-review', request: { requestId, text: '测试正文', profile: 'official-v1', locale: 'zh-CN' } },
      7,
    );
    expect(response).toEqual({ ok: true, value: {} });
    expect(review).toHaveBeenCalledTimes(1);
    expect(notes).toEqual([]);
  });

  it('forwards in-flight review thinking to the sender document', async () => {
    const notes: unknown[] = [];
    const targets: unknown[] = [];
    const review = vi.fn(
      async (
        _request,
        extras?: {
          onThinking?: (text: string, answerStarted: boolean) => void;
          onPhase?: (phase: 'response', elapsedMs: number) => void;
        },
      ) => {
        extras?.onThinking?.('先看主送', false);
        extras?.onThinking?.('先看主送', true);
        extras?.onPhase?.('response', 500);
        return { ok: true as const, value: {} as never };
      },
    );
    const response = await handleBackgroundMessage(
      {
        providers: fakeProviders(),
        reviewer: fakeReviewer({ review }),
        writer: fakeWriter(),
        layoutReader: fakeLayoutReader(),
        notifyTab: async (target, message) => {
          targets.push(target);
          notes.push(message);
        },
      },
      {
        type: 'docreview-review',
        request: {
          requestId,
          text: '测试正文',
          profile: 'official-v1',
          locale: 'zh-CN',
        },
      },
      7,
      'doc-7',
    );
    expect(response).toEqual({ ok: true, value: {} });
    expect(targets).toEqual(Array(3).fill({ tabId: 7, documentId: 'doc-7' }));
    expect(notes).toEqual([
      {
        type: 'docreview-review-thinking',
        requestId,
        text: '先看主送',
        answer: false,
      },
      {
        type: 'docreview-review-thinking',
        requestId,
        text: '先看主送',
        answer: true,
      },
      { type: 'docreview-review-phase', requestId, phase: 'response', elapsedMs: 500 },
    ]);
  });

  it('rejects unknown or outer-envelope-extra message types as payload-invalid', async () => {
    expect(await handleBackgroundMessage(deps(), { type: 'nope' })).toEqual({
      ok: false,
      error: 'payload-invalid',
    });
    expect(await handleBackgroundMessage(deps(), {
      type: 'docreview-has-key',
      secret: 'must-not-cross',
    })).toEqual({ ok: false, error: 'payload-invalid' });
  });

  it('rejects review requests with extra or malformed fields', async () => {
    const withExtra = await handleBackgroundMessage(deps(), {
      type: 'docreview-review',
      request: {
        requestId,
        text: 'a',
        profile: 'official-v1',
        locale: 'zh-CN',
        oaUrl: 'http://evil',
      },
    });
    expect(withExtra).toEqual({ ok: false, error: 'payload-invalid' });

    const wrongProfile = await handleBackgroundMessage(deps(), {
      type: 'docreview-review',
      request: { requestId, text: 'a', profile: 'other', locale: 'zh-CN' },
    });
    expect(wrongProfile).toEqual({ ok: false, error: 'payload-invalid' });

    const wrongLocale = await handleBackgroundMessage(deps(), {
      type: 'docreview-review',
      request: { requestId, text: 'a', profile: 'official-v1', locale: 'en' },
    });
    expect(wrongLocale).toEqual({ ok: false, error: 'payload-invalid' });
  });

  it('routes a valid write request to the writer with the sender tab', async () => {
    const write = vi.fn(async (): Promise<OneShotWriteOutcome> => ({
      ok: true,
      textAfter: 'x',
    }));
    const response = await handleBackgroundMessage(
      { providers: fakeProviders(), reviewer: fakeReviewer(), writer: { write }, layoutReader: fakeLayoutReader() },
      {
        type: 'docreview-write',
        request: {
          transactionId: 'tx-1',
          phase: 'write',
          rawStart: 0,
          rawEnd: 4,
          originalText: '事项',
          suggestedText: '事项（修正）',
        },
        target: TARGET,
      },
      42,
    );
    expect(write).toHaveBeenCalledWith(
      expect.objectContaining({ transactionId: 'tx-1' }),
      42,
      TARGET,
    );
    expect(response).toEqual({ ok: true, outcome: { ok: true, textAfter: 'x' } });
  });

  it('rejects malformed write requests as payload-invalid', async () => {
    const write = vi.fn();
    const response = await handleBackgroundMessage(
      { providers: fakeProviders(), reviewer: fakeReviewer(), writer: { write }, layoutReader: fakeLayoutReader() },
      {
        type: 'docreview-write',
        request: { transactionId: 'tx-1', phase: 'write', rawStart: 0, rawEnd: 4 },
        target: TARGET,
      },
    );
    expect(response).toEqual({ ok: false, error: 'payload-invalid' });
    expect(write).not.toHaveBeenCalled();
  });

  it('routes a valid reveal request to the revealer and never the writer', async () => {
    const write = vi.fn();
    const reveal = vi.fn(async () => ({ ok: true as const }));
    const response = await handleBackgroundMessage(
      {
        providers: fakeProviders(),
        reviewer: fakeReviewer(),
        writer: { write },
        layoutReader: fakeLayoutReader(),
        revealer: { reveal },
      },
      {
        type: 'docreview-reveal',
        request: { rawStart: 0, rawEnd: 2, originalText: '事项' },
        target: TARGET,
      },
      7,
    );
    expect(write).not.toHaveBeenCalled();
    expect(reveal).toHaveBeenCalledWith(
      { rawStart: 0, rawEnd: 2, originalText: '事项' },
      7,
      TARGET,
    );
    expect(response).toEqual({ ok: true, reveal: { ok: true } });
  });

  it('rejects a reveal request that carries write fields', async () => {
    const reveal = vi.fn();
    const response = await handleBackgroundMessage(
      {
        providers: fakeProviders(),
        reviewer: fakeReviewer(),
        writer: fakeWriter(),
        layoutReader: fakeLayoutReader(),
        revealer: { reveal },
      },
      {
        type: 'docreview-reveal',
        request: {
          rawStart: 0,
          rawEnd: 2,
          originalText: '事项',
          suggestedText: '改',
        },
        target: TARGET,
      },
    );
    expect(response).toEqual({ ok: false, error: 'payload-invalid' });
    expect(reveal).not.toHaveBeenCalled();
  });

  describe('editor document identity (code review P1)', () => {
    const writeRequest = { transactionId: 'tx-1', phase: 'write', rawStart: 0, rawEnd: 2, originalText: '事项', suggestedText: '事宜' };
    const revealRequest = { rawStart: 0, rawEnd: 2, originalText: '事项' };

    it('passes a bound write, locate and apply on to the injectors', async () => {
      const write = vi.fn(async (): Promise<OneShotWriteOutcome> => ({ ok: true, textAfter: 'x' }));
      const reveal = vi.fn(async () => ({ ok: true as const }));
      const apply = vi.fn(async (): Promise<LayoutApplyOutcome> => ({ ok: false, errorCode: 'target-ambiguous' }));
      const d = { ...deps(fakeWriter({ write }), fakeLayoutReader(), fakeLayoutApplier({ apply })), revealer: { reveal } };
      await handleBackgroundMessage(d, { type: 'docreview-write', request: writeRequest, target: TARGET }, 42);
      expect(write).toHaveBeenCalledWith(expect.objectContaining({ transactionId: 'tx-1' }), 42, TARGET);
      await handleBackgroundMessage(d, { type: 'docreview-reveal', request: revealRequest, target: TARGET }, 42);
      expect(reveal).toHaveBeenCalledWith(revealRequest, 42, TARGET);
      expect(await handleBackgroundMessage(d, { type: 'docreview-layout-apply', target: TARGET }, 42))
        .toEqual({ ok: false, error: 'target-ambiguous' });
      expect(apply).toHaveBeenCalledWith(42, TARGET);
      apply.mockResolvedValueOnce({ ok: false, errorCode: 'apply-failed', stage: 'group-write@12:s' });
      expect(await handleBackgroundMessage(d, { type: 'docreview-layout-apply', target: TARGET }, 42))
        .toEqual({ ok: false, error: 'apply-failed', detail: 'group-write@12:s' });
    });

    it.each([
      ['an address', 'http://192.168.1.7:8089/doc'],
      ['a bare frame number', '4'],
      ['a non-string', 4],
      ['an over-long value', `${'A'.repeat(129)}:0123abcd`],
    ])('rejects %s as an identity before any injection', async (_name, target) => {
      const write = vi.fn();
      const reveal = vi.fn();
      const apply = vi.fn();
      const d = { ...deps(fakeWriter({ write }), fakeLayoutReader(), fakeLayoutApplier({ apply })), revealer: { reveal } };
      for (const message of [
        { type: 'docreview-write', request: writeRequest, target },
        { type: 'docreview-reveal', request: revealRequest, target },
        { type: 'docreview-layout-apply', target },
      ]) {
        expect(await handleBackgroundMessage(d, message, 42)).toEqual({ ok: false, error: 'payload-invalid' });
      }
      expect(write).not.toHaveBeenCalled();
      expect(reveal).not.toHaveBeenCalled();
      expect(apply).not.toHaveBeenCalled();
    });

    it('rejects a write, restore, locate or apply that does not name a document', async () => {
      const write = vi.fn();
      const reveal = vi.fn();
      const apply = vi.fn();
      const d = { ...deps(fakeWriter({ write }), fakeLayoutReader(), fakeLayoutApplier({ apply })), revealer: { reveal } };
      for (const message of [
        { type: 'docreview-write', request: writeRequest },
        { type: 'docreview-write', request: { ...writeRequest, phase: 'restore' } },
        { type: 'docreview-reveal', request: revealRequest },
        { type: 'docreview-layout-apply' },
        { type: 'docreview-layout-apply', tablePrefixes: ['表格单元格'], tableScanComplete: true },
      ]) {
        expect(await handleBackgroundMessage(d, message, 42)).toEqual({ ok: false, error: 'payload-invalid' });
      }
      expect(write).not.toHaveBeenCalled();
      expect(reveal).not.toHaveBeenCalled();
      expect(apply).not.toHaveBeenCalled();
    });

    it('answers an identity query only with a resolved opaque identity', async () => {
      const resolve = vi.fn(async (): Promise<string | undefined> => TARGET);
      const d = { ...deps(), wpsTarget: { resolve } };
      expect(await handleBackgroundMessage(d, { type: 'docreview-wps-target' }, 42)).toEqual({ ok: true, target: TARGET });
      expect(resolve).toHaveBeenCalledWith(42);
      resolve.mockResolvedValueOnce(undefined);
      expect(await handleBackgroundMessage(d, { type: 'docreview-wps-target' }, 42)).toEqual({ ok: false, error: 'target-ambiguous' });
      resolve.mockResolvedValueOnce('http://192.168.1.7:8089/doc');
      expect(await handleBackgroundMessage(d, { type: 'docreview-wps-target' }, 42)).toEqual({ ok: false, error: 'target-ambiguous' });
      expect(await handleBackgroundMessage(d, { type: 'docreview-wps-target', extra: 1 }, 42)).toEqual({ ok: false, error: 'payload-invalid' });
    });
  });

  it('runs generic PKCE token exchange through a reserved credential generation', async () => {
    const profile: ProviderProfile = {
      ...createDeepSeekPreset(),
      id: 'oauth-provider',
      authDriver: 'oauth-pkce',
      authorizeUrl: 'https://login.example.com/authorize',
      tokenUrl: 'https://login.example.com/token',
      clientId: 'public-client',
      scopes: 'openid offline_access',
    };
    const providerStore = fakeProviders(profile, null);
    const postToken = vi.fn(async () => ({
      status: 200,
      bodyText: JSON.stringify({ access_token: 'oauth-access', refresh_token: 'oauth-refresh' }),
    }));
    const response = await handleBackgroundMessage(
      {
        providers: providerStore,
        reviewer: fakeReviewer(),
        writer: fakeWriter(),
        layoutReader: fakeLayoutReader(),
        oauth: {
          getRedirectUrl: () => 'https://extension-id.chromiumapp.org/',
          launch: async (url) => {
            const state = new URL(url).searchParams.get('state');
            return `https://extension-id.chromiumapp.org/?code=authorization-code&state=${state}`;
          },
          postToken,
        },
      },
      { type: 'docreview-oauth', providerId: profile.id },
    );
    expect(response).toMatchObject({
      ok: true,
      hasKey: true,
      modelId: 'deepseek-flash',
      modelLabel: 'deepseek-flash',
    });
    expect(postToken).toHaveBeenCalledWith(
      profile.tokenUrl,
      expect.stringContaining('code_verifier='),
    );
    const stored = await providerStore.getActiveCredentialRecord();
    expect(stored?.credential).toMatchObject({
      value: 'oauth-access',
      refresh: 'oauth-refresh',
      generation: 2,
    });
    expect(JSON.stringify(response)).not.toContain('oauth-access');
  });

  it('routes strict Device Code start/poll/cancel envelopes without credential data', async () => {
    const start = vi.fn(async () => ({
      ok: true as const,
      status: 'pending' as const,
      userCode: 'USER-CODE',
      verificationUri: 'https://auth.example/device',
      expiresAt: 123,
      intervalSeconds: 5,
    }));
    const poll = vi.fn(async () => ({ ok: true as const, status: 'connected' as const }));
    const cancel = vi.fn(async () => undefined);
    const status = vi.fn();
    const withDevice = { ...deps(), deviceAuth: { start, poll, cancel, status } };
    const providerId = createDeepSeekPreset().id;
    const started = await handleBackgroundMessage(withDevice, {
      type: 'docreview-device-auth', providerId, action: 'start',
    });
    expect(started).toMatchObject({
      ok: true,
      deviceStatus: 'pending',
      userCode: 'USER-CODE',
    });
    expect(JSON.stringify(started)).not.toContain('access_token');
    expect(await handleBackgroundMessage(withDevice, {
      type: 'docreview-device-auth', providerId, action: 'poll',
    })).toEqual({ ok: true, deviceStatus: 'connected' });
    expect(await handleBackgroundMessage(withDevice, {
      type: 'docreview-device-auth', providerId, action: 'cancel',
    })).toEqual({ ok: true, deviceStatus: 'cancelled' });
    expect(cancel).toHaveBeenCalledWith(providerId);
    expect(await handleBackgroundMessage(withDevice, {
      type: 'docreview-device-auth', providerId, action: 'start', extra: true,
    })).toEqual({ ok: false, error: 'payload-invalid' });
  });

  it('routes a read-only Device Code status action and returns exactly the safe fields', async () => {
    const status = vi.fn(async () => ({
      ok: true as const,
      status: 'pending' as const,
      userCode: 'USER-CODE',
      verificationUri: 'https://auth.example/device',
      expiresAt: 456,
      retryAfterMs: 5000,
    }));
    const withDevice = {
      ...deps(),
      deviceAuth: { start: vi.fn(), poll: vi.fn(), cancel: vi.fn(), status },
    };
    const providerId = createDeepSeekPreset().id;
    const response = await handleBackgroundMessage(withDevice, {
      type: 'docreview-device-auth', providerId, action: 'status',
    });
    expect(status).toHaveBeenCalledTimes(1);
    expect(Object.keys(response).sort()).toEqual([
      'deviceStatus',
      'expiresAt',
      'ok',
      'retryAfterMs',
      'userCode',
      'verificationUri',
    ]);
    expect(JSON.stringify(response)).not.toContain('access_token');
    expect(JSON.stringify(response)).not.toContain('deviceCode');
  });

  it('rejects a status action with extra envelope fields as payload-invalid', async () => {
    const status = vi.fn();
    const withDevice = {
      ...deps(),
      deviceAuth: { start: vi.fn(), poll: vi.fn(), cancel: vi.fn(), status },
    };
    const providerId = createDeepSeekPreset().id;
    expect(await handleBackgroundMessage(withDevice, {
      type: 'docreview-device-auth', providerId, action: 'status', deviceCode: 'must-not-cross',
    })).toEqual({ ok: false, error: 'payload-invalid' });
    expect(status).not.toHaveBeenCalled();
  });

  it('maps a status no-pending failure to an unauthorized error without leaking fields', async () => {
    const status = vi.fn(async () => ({ ok: false as const, error: 'no-pending' as const }));
    const withDevice = {
      ...deps(),
      deviceAuth: { start: vi.fn(), poll: vi.fn(), cancel: vi.fn(), status },
    };
    const providerId = createDeepSeekPreset().id;
    expect(await handleBackgroundMessage(withDevice, {
      type: 'docreview-device-auth', providerId, action: 'status',
    })).toEqual({ ok: false, error: 'unauthorized', detail: 'no-pending' });
  });


  it('routes docreview-list-models to the discovery runtime with the stored profile', async () => {
    const profile = { ...createDeepSeekPreset(), id: 'preset-chatgpt-codex' };
    const list = vi.fn(async () => ({
      ok: true as const,
      credentialGeneration: 7,
      models: [{ id: 'gpt-5.4-mini', label: 'GPT-5.4 mini' }],
    }));
    const response = await handleBackgroundMessage(
      { ...deps(), providers: fakeProviders(profile), modelDiscovery: { list } },
      { type: 'docreview-list-models', providerId: 'preset-chatgpt-codex' },
    );
    expect(list).toHaveBeenCalledWith(profile);
    expect(response).toEqual({
      ok: true,
      credentialGeneration: 7,
      models: [{ id: 'gpt-5.4-mini', label: 'GPT-5.4 mini' }],
    });
  });

  it('routes docreview-list-models for the SuperGrok xAI subscription profile', async () => {
    const profile = getProviderPreset('preset-supergrok')!.profile;
    const list = vi.fn(async () => ({
      ok: true as const,
      models: [{ id: 'grok-4.5', label: 'Grok 4.5' }],
    }));
    const response = await handleBackgroundMessage(
      { ...deps(), providers: fakeProviders(profile), modelDiscovery: { list } },
      { type: 'docreview-list-models', providerId: 'preset-supergrok' },
    );
    expect(list).toHaveBeenCalledWith(profile);
    expect(response).toEqual({
      ok: true,
      models: [{ id: 'grok-4.5', label: 'Grok 4.5' }],
    });
  });

  it('rejects docreview-list-models with extra envelope keys', async () => {
    const list = vi.fn();
    const withDiscovery = { ...deps(), modelDiscovery: { list } };
    expect(await handleBackgroundMessage(withDiscovery, {
      type: 'docreview-list-models',
      providerId: 'preset-chatgpt-codex',
      models: [{ id: 'm', label: 'X' }],
    })).toEqual({ ok: false, error: 'payload-invalid' });
    expect(list).not.toHaveBeenCalled();
  });

  it('rejects docreview-list-models for an unknown provider', async () => {
    const list = vi.fn();
    const withDiscovery = { ...deps(), modelDiscovery: { list } };
    expect(await handleBackgroundMessage(withDiscovery, {
      type: 'docreview-list-models',
      providerId: 'missing-provider',
    })).toEqual({ ok: false, error: 'payload-invalid' });
    expect(list).not.toHaveBeenCalled();
  });

  it('returns internal-error when no discovery runtime is wired', async () => {
    expect(await handleBackgroundMessage(deps(), {
      type: 'docreview-list-models',
      providerId: 'preset-chatgpt-codex',
    })).toEqual({ ok: false, error: 'internal-error' });
  });

  it('maps a discovery failure to a bounded error without leaking the detail value', async () => {
    const profile = { ...createDeepSeekPreset(), id: 'preset-chatgpt-codex' };
    const withDiscovery = {
      ...deps(),
      providers: fakeProviders(profile),
      modelDiscovery: {
        list: async () => ({ ok: false as const, error: 'response-invalid' }),
      },
    };
    const response = await handleBackgroundMessage(withDiscovery, {
      type: 'docreview-list-models',
      providerId: 'preset-chatgpt-codex',
    });
    expect(response).toEqual({
      ok: false,
      error: 'unauthorized',
      detail: 'response-invalid',
    });
    expect(JSON.stringify(response)).not.toContain('access_token');
  });

  it('maps a profile-invalid discovery failure to payload-invalid', async () => {
    const profile = { ...createDeepSeekPreset(), id: 'preset-chatgpt-codex' };
    const withDiscovery = {
      ...deps(),
      providers: fakeProviders(profile),
      modelDiscovery: {
        list: async () => ({ ok: false as const, error: 'profile-invalid' }),
      },
    };
    expect(await handleBackgroundMessage(withDiscovery, {
      type: 'docreview-list-models',
      providerId: 'preset-chatgpt-codex',
    })).toEqual({ ok: false, error: 'payload-invalid' });
  });

  it('rejects a non-object message', async () => {
    expect(await handleBackgroundMessage(deps(), 'junk')).toEqual({
      ok: false,
      error: 'payload-invalid',
    });
  });

  it('routes a valid layout-read request to the layoutReader and builds the report', async () => {
    const read = vi.fn(async (): Promise<LayoutReadOutcome> => ({
      ok: true,
      values: {
        pageWidth: 210,
        pageHeight: 297,
        topMargin: 37,
        bottomMargin: 35,
        leftMargin: 28,
        rightMargin: 26,
      },
    }));
    const response = await handleBackgroundMessage(
      { ...deps(), layoutReader: { read } },
      { type: 'docreview-layout-read' },
      42,
    );
    expect(read).toHaveBeenCalledWith(42);
    expect(response.ok).toBe(true);
    if (response.ok && 'layout' in response) {
      expect(response.layout.templateVersion).toBe('GBT-9704-2012');
      const page = response.layout.items.find((item) => item.id === 'page');
      expect(page?.status).toBe('match');
    }
  });

  it('refuses the retired list-labels probe', async () => {
    // Audit A-10: the page no longer sends it and the background no longer injects it.
    expect(await handleBackgroundMessage(deps(), { type: 'docreview-list-labels-read' }, 42))
      .toEqual({ ok: false, error: 'payload-invalid' });
  });

  it('ignores out-of-contract paragraph data from a layout reader', async () => {
    const malicious = {
      ok: true,
      values: {
        pageWidth: 210,
        pageHeight: 297,
        topMargin: 37,
        bottomMargin: 35,
        leftMargin: 28,
        rightMargin: 26,
      },
      paragraphs: [
        {
          prefix: '普通正文',
          fontName: '恶意字体',
          size: 99,
          alignment: 2,
        },
      ],
    } as unknown as LayoutReadOutcome;
    const response = await handleBackgroundMessage(
      {
        ...deps(),
        layoutReader: { read: async () => malicious },
      },
      { type: 'docreview-layout-read' },
      42,
    );
    expect(response.ok).toBe(true);
    if (response.ok && 'layout' in response) {
      // Only the PageSetup cards are built here; paragraph data never enters the report.
      expect(response.layout.items.map((item) => item.id)).toEqual(['paper', 'page']);
      expect(JSON.stringify(response.layout)).not.toContain('恶意字体');
    }
  });

  it('routes a valid layout-apply request to the layoutApplier and returns only the count', async () => {
    const apply = vi.fn(async (): Promise<LayoutApplyOutcome> => ({
      ok: true,
      applied: 2,
    }));
    const response = await handleBackgroundMessage(
      { ...deps(), layoutApplier: { apply } },
      { type: 'docreview-layout-apply', target: TARGET },
      42,
    );
    expect(apply).toHaveBeenCalledWith(42, TARGET);
    expect(response).toEqual({ ok: true, applied: 2 });
  });

  it('forwards optional layout-apply counters and summary without changing the request', async () => {
    const counts = {
      total: 2,
      pageMargins: { success: 4, mismatch: 0, skipped: 0 },
      title: { detected: 1 },
      recipient: { detected: 0 },
      tables: { detected: 0, autofit: 0 },
      leadingSpaces: { matched: 0, success: 0, failed: 0 },
      alignment: { success: 2, propLive: 0, propSnap: 0, propBoth: 0, selProp: 2 },
      lineSpacing: { success: 2, spacingObj: 2, spacingRule: 0, spacingPositional: 0 },
      spacing: { success: 2, readBackZero: 1, readBackNonZero: 0, readBackUnavailable: 0 },
      styleSpacing: { attempted: 1, resolved: 1, accepted: 1 },
      firstLineIndent: { success: 2 },
      font: { success: 1 },
    };
    const apply = vi.fn(async (): Promise<LayoutApplyOutcome> => ({
      ok: true,
      applied: 2,
      counts,
      summary: '对齐:2/2（sel:2），行距:2/2（obj:2），段距写入:2/2，缩进:2/2，字体:1/2',
    }));;
    const response = await handleBackgroundMessage(
      { ...deps(), layoutApplier: { apply } },
      { type: 'docreview-layout-apply', target: TARGET },
      42,
    );
    expect(response).toEqual({
      ok: true,
      applied: 2,
      counts,
      summary: '对齐:2/2（sel:2），行距:2/2（obj:2），段距写入:2/2，缩进:2/2，字体:1/2',
    });
  });

  it('forwards optional layout-apply performance and accepts outcomes without it', async () => {
    const counts = {
      total: 1,
      pageMargins: { success: 4, mismatch: 0, skipped: 0 },
      title: { detected: 1 },
      recipient: { detected: 0 },
      tables: { detected: 0, autofit: 0 },
      leadingSpaces: { matched: 0, success: 0, failed: 0 },
      alignment: { success: 1, propLive: 0, propSnap: 0, propBoth: 1, selProp: 0 },
      lineSpacing: { success: 1, spacingObj: 1, spacingRule: 0, spacingPositional: 0 },
      spacing: { success: 1, readBackZero: 0, readBackNonZero: 0, readBackUnavailable: 1 },
      styleSpacing: { attempted: 0, resolved: 0, accepted: 0 },
      firstLineIndent: { success: 1 },
      font: { success: 1 },
    };
    const performance = {
      totalMs: 5_000,
      readMs: 500,
      writeMs: 600,
      settleMs: 900,
      settleCalls: 6,
      settleTimeouts: 0,
      stylePasses: 2,
      fallbackPasses: 1,
    };
    const apply = vi.fn(async (): Promise<LayoutApplyOutcome> => ({
      ok: true,
      applied: 1,
      counts,
      performance,
    }));
    const response = await handleBackgroundMessage(
      { ...deps(), layoutApplier: { apply } },
      { type: 'docreview-layout-apply', target: TARGET },
      42,
    );
    expect(response).toEqual({
      ok: true,
      applied: 1,
      counts,
      performance,
    });
    const legacyApply = vi.fn(async (): Promise<LayoutApplyOutcome> => ({
      ok: true,
      applied: 1,
    }));
    const legacyResponse = await handleBackgroundMessage(
      { ...deps(), layoutApplier: { apply: legacyApply } },
      { type: 'docreview-layout-apply', target: TARGET },
      42,
    );
    expect(legacyResponse).toEqual({ ok: true, applied: 1 });
  });

  it('rejects layout-apply messages with extra keys and never calls the applier', async () => {
    const apply = vi.fn();
    const response = await handleBackgroundMessage(
      { ...deps(), layoutApplier: { apply } },
      { type: 'docreview-layout-apply', documentId: 'd', target: TARGET },
    );
    expect(response).toEqual({ ok: false, error: 'payload-invalid' });
    expect(apply).not.toHaveBeenCalled();
  });

  it('rejects layout-apply messages that still carry saved-file fields (2.1.60)', async () => {
    const apply = vi.fn();
    for (const extra of [
      { tablePrefixes: ['表格单元格'] }, { tableScanComplete: true }, { tableScanComplete: false },
      { styleSpacingNames: ['heading 2'] },
    ]) {
      const response = await handleBackgroundMessage(
        { ...deps(), layoutApplier: { apply } },
        { type: 'docreview-layout-apply', ...extra, target: TARGET },
        42,
      );
      expect(response).toEqual({ ok: false, error: 'payload-invalid' });
    }
    expect(apply).not.toHaveBeenCalled();
  });

  it('surfaces the layout error code without a body when the probe fails', async () => {
    const read = vi.fn(async (): Promise<LayoutReadOutcome> => ({
      ok: false,
      errorCode: 'target-ambiguous',
    }));
    const response = await handleBackgroundMessage(
      { ...deps(), layoutReader: { read } },
      { type: 'docreview-layout-read' },
      42,
    );
    expect(read).toHaveBeenCalledWith(42);
    expect(response).toEqual({ ok: false, error: 'target-ambiguous' });
  });

  it('routes live-only checks without a saved-file read and rejects extra arguments', async () => {
    const read = vi.fn(async (): Promise<LayoutReadOutcome> => ({ ok: true, values: {}, live: { items: [{
      id: 'live-before', label: '实时段前', expected: '0', observed: '符合2段', status: 'match', source: 'live-editor',
    }] } }));
    const response = await handleBackgroundMessage({ ...deps(), layoutReader: { read } }, { type: 'docreview-layout-live-read' }, 42);
    expect(read).toHaveBeenCalledWith(42, true);
    expect(response).toMatchObject({ ok: true, layout: { items: expect.arrayContaining([expect.objectContaining({ source: 'live-editor' })]) } });
    const rejected = await handleBackgroundMessage({ ...deps(), layoutReader: { read } }, { type: 'docreview-layout-live-read', text: 'private' }, 42);
    expect(rejected).toEqual({ ok: false, error: 'payload-invalid' });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('rejects a layout-read message carrying extra keys', async () => {
    const read = vi.fn();
    const response = await handleBackgroundMessage(
      { ...deps(), layoutReader: { read } },
      { type: 'docreview-layout-read', documentId: 'd' },
    );
    expect(response).toEqual({ ok: false, error: 'payload-invalid' });
    expect(read).not.toHaveBeenCalled();
  });
});

describe('numbering read and conversion messages (2.1.59)', () => {
  const text = '投资后评价工作总体情况\n国风投项目由\n存在问题';
  const convert = { text, line: 1, oldLabel: '一、', newLabel: '（一）' };

  it('passes a bound read and conversion on to the injectors', async () => {
    const read = vi.fn(async () => ({ ok: true as const, paragraphs: [{ line: 1, level: 0, label: '一、' }] }));
    const convertFn = vi.fn(async () => ({ ok: true as const, converted: [{ line: 1, label: '（一）' }] }));
    const d = { ...deps(), numbering: { read, convert: convertFn } };
    expect(await handleBackgroundMessage(d, { type: 'docreview-numbering-read', text, target: TARGET }, 42))
      .toEqual({ ok: true, numberingRead: { ok: true, paragraphs: [{ line: 1, level: 0, label: '一、' }] } });
    expect(read).toHaveBeenCalledWith(text, 42, TARGET);
    expect(await handleBackgroundMessage(d, { type: 'docreview-numbering-convert', request: convert, target: TARGET }, 42))
      .toEqual({ ok: true, numberingConvert: { ok: true, converted: [{ line: 1, label: '（一）' }] } });
    expect(convertFn).toHaveBeenCalledWith(convert, 42, TARGET);
  });

  it.each([
    ['no document identity', { type: 'docreview-numbering-convert', request: convert }],
    ['an address as identity', { type: 'docreview-numbering-convert', request: convert, target: 'http://192.168.1.7:8089/x' }],
    ['CR in the reviewed text', { type: 'docreview-numbering-read', text: 'a\rb', target: TARGET }],
    ['a line beyond the text', { type: 'docreview-numbering-convert', request: { ...convert, line: 4 }, target: TARGET }],
    ['an unchanged number', { type: 'docreview-numbering-convert', request: { ...convert, newLabel: '一、' }, target: TARGET }],
    ['whitespace in the new number', { type: 'docreview-numbering-convert', request: { ...convert, newLabel: '（一） ' }, target: TARGET }],
    ['an extra key', { type: 'docreview-numbering-convert', request: { ...convert, numId: 7 }, target: TARGET }],
  ])('rejects %s before any injection', async (_name, message) => {
    const read = vi.fn();
    const convertFn = vi.fn();
    const d = { ...deps(), numbering: { read, convert: convertFn } };
    expect(await handleBackgroundMessage(d, message, 42)).toEqual({ ok: false, error: 'payload-invalid' });
    expect(read).not.toHaveBeenCalled();
    expect(convertFn).not.toHaveBeenCalled();
  });

  it('accepts the guard flag only on a write', async () => {
    const write = vi.fn(async (): Promise<OneShotWriteOutcome> => ({ ok: true, textAfter: 'x' }));
    const d = deps(fakeWriter({ write }));
    const request = { transactionId: 'tx-9', phase: 'write', rawStart: 0, rawEnd: 2, originalText: '事项', suggestedText: '一、事项' };
    await handleBackgroundMessage(d, { type: 'docreview-write', request: { ...request, numberingGuard: true }, target: TARGET }, 42);
    expect(write).toHaveBeenCalledWith(expect.objectContaining({ numberingGuard: true }), 42, TARGET);
    for (const bad of [{ ...request, numberingGuard: false }, { ...request, phase: 'restore', numberingGuard: true }]) {
      expect(await handleBackgroundMessage(d, { type: 'docreview-write', request: bad, target: TARGET }, 42))
        .toEqual({ ok: false, error: 'payload-invalid' });
    }
    expect(write).toHaveBeenCalledTimes(1);
  });
});
