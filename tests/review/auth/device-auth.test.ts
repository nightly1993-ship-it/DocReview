import { describe, expect, it, vi } from 'vitest';

import type { LocalStorageAdapter } from '../../../src/review/provider/key-store';
import {
  OPENAI_CODEX_DEVICE,
  XAI_DEVICE,
  buildOpenAiDevicePollBody,
  buildOpenAiDeviceStartBody,
  buildOpenAiDeviceTokenBody,
  buildXaiDevicePollBody,
  buildXaiDeviceStartBody,
  createDeviceAuthCoordinator,
  deviceAuthUrls,
  extractChatGptAccountId,
  parseOpenAiDeviceStart,
  parseXaiDeviceStart,
  readOpenAiCodexTokenResponse,
  type DeviceAuthStorage,
  type DevicePost,
} from '../../../src/review/auth/device-auth';
import { getProviderPreset } from '../../../src/review/provider/model-catalog';
import { authBindingOf, secretStorageKey, type ProviderProfile } from '../../../src/review/provider/provider-profile';
import { createInMemoryProviderLock } from '../../../src/review/provider/provider-lock';
import { createProviderStore } from '../../../src/review/provider/provider-store';

function builtIn(id: string): ProviderProfile {
  const value = getProviderPreset(id)?.profile;
  if (value === undefined) throw new Error(`missing ${id}`);
  return value;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/**
 * Concurrency harness: every network POST is held open until the test
 * resolves it, so an in-flight start/poll/token exchange can be interleaved
 * with cancel, a newer start, or an advancing clock. Returns a shared
 * local/session backing store. An optional `now` clock lets a test advance
 * time while a network POST is still pending.
 */
function controllableHarness(profile: ProviderProfile, now?: () => number) {
  const local: Record<string, unknown> = {
    providerProfiles: [profile],
    activeProviderId: profile.id,
  };
  const session: Record<string, unknown> = {};
  const localAdapter: LocalStorageAdapter = {
    async get(key) { return Object.hasOwn(local, key) ? { [key]: local[key] } : {}; },
    async set(values) { Object.assign(local, values); },
    async remove(key) { delete local[key]; },
  };
  const sessionAdapter: DeviceAuthStorage = {
    async get(key) { return Object.hasOwn(session, key) ? { [key]: session[key] } : {}; },
    async set(values) { Object.assign(session, values); },
    async remove(key) { delete session[key]; },
  };
  const posts: { input: Parameters<DevicePost>[0]; gate: ReturnType<typeof deferred<{ status: number; bodyText: string }>> }[] = [];
  const post: DevicePost = (input) => {
    const gate = deferred<{ status: number; bodyText: string }>();
    posts.push({ input, gate });
    return gate.promise;
  };
  const providers = createProviderStore(localAdapter, createInMemoryProviderLock());
  return {
    local,
    session,
    posts,
    providers,
    coordinator: createDeviceAuthCoordinator({ session: sessionAdapter, providers, post, now }),
  };
}

async function whenPosted(
  posts: { input: Parameters<DevicePost>[0]; gate: unknown }[],
  count: number,
): Promise<void> {
  await vi.waitFor(() => {
    expect(posts).toHaveLength(count);
  });
}

function harness(profile: ProviderProfile, responses: readonly { status: number; bodyText: string }[]) {
  const local: Record<string, unknown> = {
    providerProfiles: [profile],
    activeProviderId: profile.id,
  };
  const session: Record<string, unknown> = {};
  const localAdapter: LocalStorageAdapter = {
    async get(key) { return Object.hasOwn(local, key) ? { [key]: local[key] } : {}; },
    async set(values) { Object.assign(local, values); },
    async remove(key) { delete local[key]; },
  };
  const sessionAdapter: DeviceAuthStorage = {
    async get(key) { return Object.hasOwn(session, key) ? { [key]: session[key] } : {}; },
    async set(values) { Object.assign(session, values); },
    async remove(key) { delete session[key]; },
  };
  const queue = [...responses];
  const calls: Parameters<DevicePost>[0][] = [];
  const post: DevicePost = async (input) => {
    calls.push(input);
    const response = queue.shift();
    if (response === undefined) throw new Error('unexpected post');
    return response;
  };
  const providers = createProviderStore(localAdapter, createInMemoryProviderLock());
  return {
    local,
    session,
    calls,
    providers,
    coordinator: createDeviceAuthCoordinator({ session: sessionAdapter, providers, post }),
  };
}

function jwt(accountId: string): string {
  const payload = btoa(JSON.stringify({
    'https://api.openai.com/auth': { chatgpt_account_id: accountId },
  })).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/u, '');
  return `header.${payload}.signature`;
}

describe('Device Code request/response helpers', () => {
  it('builds the approved OpenAI start, poll, token, and refresh-compatible values', () => {
    expect(JSON.parse(buildOpenAiDeviceStartBody())).toEqual({
      client_id: OPENAI_CODEX_DEVICE.clientId,
    });
    expect(JSON.parse(buildOpenAiDevicePollBody('device-1', 'ABCD-EFGH'))).toEqual({
      device_auth_id: 'device-1',
      user_code: 'ABCD-EFGH',
    });
    const token = new URLSearchParams(buildOpenAiDeviceTokenBody('code-1', 'verifier-1'));
    expect(token.get('grant_type')).toBe('authorization_code');
    expect(token.get('redirect_uri')).toBe(OPENAI_CODEX_DEVICE.redirectUri);
    expect(token.get('code_verifier')).toBe('verifier-1');
    expect(parseOpenAiDeviceStart(JSON.stringify({
      device_auth_id: 'device-1',
      user_code: 'ABCD-EFGH',
      expires_in: 900,
      interval: 5,
    }))).toMatchObject({
      deviceCode: 'device-1',
      verificationUri: OPENAI_CODEX_DEVICE.verificationUrl,
    });
  });

  it('accepts OpenAI decimal-string intervals, the usercode alias, and 0-second normalization', () => {
    const base = { device_auth_id: 'device-1', expires_in: 900 };
    // Official serializes interval as a string.
    expect(parseOpenAiDeviceStart(JSON.stringify({ ...base, user_code: 'ABCD-EFGH', interval: '5' }))).toMatchObject({
      userCode: 'ABCD-EFGH',
      intervalSeconds: 5,
    });
    // Existing numeric format must not regress.
    expect(parseOpenAiDeviceStart(JSON.stringify({ ...base, user_code: 'ABCD-EFGH', interval: 5 }))).toMatchObject({
      userCode: 'ABCD-EFGH',
      intervalSeconds: 5,
    });
    // Official alias `usercode` and 0-second normalization (string and number).
    expect(parseOpenAiDeviceStart(JSON.stringify({ ...base, usercode: 'EFGH-5678', interval: '0' }))).toMatchObject({
      userCode: 'EFGH-5678',
      intervalSeconds: 1,
    });
    expect(parseOpenAiDeviceStart(JSON.stringify({ ...base, usercode: 'EFGH-5678', interval: 0 }))).toMatchObject({
      userCode: 'EFGH-5678',
      intervalSeconds: 1,
    });
    // Matching user_code/usercode together is accepted.
    expect(parseOpenAiDeviceStart(JSON.stringify({ ...base, user_code: 'ABCD-EFGH', usercode: 'ABCD-EFGH', interval: '5' }))).toMatchObject({
      userCode: 'ABCD-EFGH',
      intervalSeconds: 5,
    });
  });

  it('rejects malformed OpenAI intervals and conflicting aliases, and keeps xAI strict on the usercode alias', () => {
    const base = { device_auth_id: 'device-1', user_code: 'ABCD-EFGH', expires_in: 900, interval: 5 };
    for (const bad of ['5.5', '-5', 'abc', '1e2', '999', null, 5.5, -5, 999]) {
      expect(parseOpenAiDeviceStart(JSON.stringify({ ...base, interval: bad }))).toBeNull();
    }
    // Conflicting alias: user_code and usercode disagree → fail closed.
    expect(parseOpenAiDeviceStart(JSON.stringify({ ...base, usercode: 'DIFFERENT' }))).toBeNull();
    // Missing user code entirely → rejected.
    expect(parseOpenAiDeviceStart(JSON.stringify({ device_auth_id: 'd', expires_in: 900, interval: '5' }))).toBeNull();
    // xAI now accepts decimal-string interval/expires_in but still rejects
    // the OpenAI-only `usercode` alias.
    expect(parseXaiDeviceStart(JSON.stringify({
      device_code: 'x', user_code: 'X', verification_uri: 'https://auth.x.ai/activate', expires_in: '900', interval: '5',
    }))).toMatchObject({ userCode: 'X', expiresIn: 900, intervalSeconds: 5 });
    expect(parseXaiDeviceStart(JSON.stringify({
      device_code: 'x', usercode: 'X', verification_uri: 'https://auth.x.ai/activate', expires_in: 900, interval: 5,
    }))).toBeNull();
  });

  it('builds and parses the approved xAI RFC 8628 start and poll payloads', () => {
    const start = new URLSearchParams(buildXaiDeviceStartBody());
    expect(start.get('client_id')).toBe(XAI_DEVICE.clientId);
    expect(start.get('scope')).toBe(XAI_DEVICE.scope);
    // Approved Pi reference sends referrer=pi; without it xAI rejects the start.
    expect(start.get('referrer')).toBe('pi');
    const poll = new URLSearchParams(buildXaiDevicePollBody('device-x'));
    expect(poll.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:device_code');
    expect(poll.get('device_code')).toBe('device-x');
    expect(parseXaiDeviceStart(JSON.stringify({
      device_code: 'device-x',
      user_code: 'XAI-CODE',
      verification_uri: 'https://auth.x.ai/activate',
      expires_in: 900,
      interval: 5,
    }))).toMatchObject({ deviceCode: 'device-x', userCode: 'XAI-CODE' });
  });

  it('extracts chatgpt_account_id only from the approved JWT claim', () => {
    const access = jwt('acct-123');
    expect(extractChatGptAccountId(access)).toBe('acct-123');
    expect(extractChatGptAccountId('not-a-jwt')).toBeNull();
    expect(extractChatGptAccountId(jwt('acct\nInjected: value'))).toBeNull();
    expect(readOpenAiCodexTokenResponse(JSON.stringify({
      access_token: access,
      refresh_token: 'refresh-1',
      expires_in: 3600,
    }), 1_000_000)).toMatchObject({
      access,
      refresh: 'refresh-1',
      accountId: 'acct-123',
    });
    expect(readOpenAiCodexTokenResponse('{"access_token":"opaque"}', 1_000_000)).toBeNull();
  });

  it('accepts only https verification URIs on the approved xAI origins', () => {
    const base = { device_code: 'd', user_code: 'U', expires_in: 900, interval: 5 };
    for (const uri of [
      'https://auth.x.ai/activate',
      'https://auth.x.ai/oauth2/device/verify',
      'https://x.ai/activate',
      'https://x.ai/some/verify/path',
      'https://accounts.x.ai/oauth2/device',
      'https://accounts.x.ai/oauth2/device/verify?user_code=U',
    ]) {
      expect(
        parseXaiDeviceStart(JSON.stringify({ ...base, verification_uri: uri })),
        uri,
      ).toMatchObject({ verificationUri: uri });
    }
    for (const uri of [
      'http://auth.x.ai/activate',
      'https://evil.example/activate',
      'https://auth.x.ai.evil.example/activate',
      'https://x.ai.attacker.com/activate',
      'https://accounts.x.ai.evil.example/activate',
      'https://accounts.x.ai.com/activate',
      'javascript:alert(1)',
    ]) {
      expect(
        parseXaiDeviceStart(JSON.stringify({ ...base, verification_uri: uri })),
        uri,
      ).toBeNull();
    }
  });

  it('prefers verification_uri_complete but falls back to verification_uri when complete is off-origin', () => {
    const base = { device_code: 'd', user_code: 'U', expires_in: 900, interval: 5 };
    // Complete on an approved origin wins, including the official accounts page.
    expect(parseXaiDeviceStart(JSON.stringify({
      ...base,
      verification_uri_complete: 'https://accounts.x.ai/oauth2/device/verify?user_code=U',
      verification_uri: 'https://x.ai/activate',
    }))).toMatchObject({
      verificationUri: 'https://accounts.x.ai/oauth2/device/verify?user_code=U',
    });
    // Off-origin complete must not discard a legal verification_uri.
    expect(parseXaiDeviceStart(JSON.stringify({
      ...base,
      verification_uri_complete: 'https://evil.example/verify',
      verification_uri: 'https://auth.x.ai/activate',
    }))).toMatchObject({ verificationUri: 'https://auth.x.ai/activate' });
    // Complete absent uses verification_uri as before.
    expect(parseXaiDeviceStart(JSON.stringify({
      ...base,
      verification_uri: 'https://x.ai/activate',
    }))).toMatchObject({ verificationUri: 'https://x.ai/activate' });
    // Neither approved (complete off-origin, plain http) fails closed.
    expect(parseXaiDeviceStart(JSON.stringify({
      ...base,
      verification_uri_complete: 'https://evil.example/verify',
      verification_uri: 'http://auth.x.ai/activate',
    }))).toBeNull();
    // Complete off-origin and no verification_uri at all fails closed.
    expect(parseXaiDeviceStart(JSON.stringify({
      ...base,
      verification_uri_complete: 'https://evil.example/verify',
    }))).toBeNull();
  });

  it('accepts bounded decimal-string interval/expires_in for xAI with 0→1 clamping', () => {
    const base = { device_code: 'd', user_code: 'U', verification_uri: 'https://auth.x.ai/activate' };
    expect(parseXaiDeviceStart(JSON.stringify({ ...base, expires_in: '900', interval: '5' }))).toMatchObject({
      expiresIn: 900,
      intervalSeconds: 5,
    });
    // Numeric fields must not regress.
    expect(parseXaiDeviceStart(JSON.stringify({ ...base, expires_in: 900, interval: 5 }))).toMatchObject({
      expiresIn: 900,
      intervalSeconds: 5,
    });
    // interval 0 clamps to 1; expires_in 0 stays invalid.
    expect(parseXaiDeviceStart(JSON.stringify({ ...base, expires_in: 900, interval: '0' }))).toMatchObject({
      intervalSeconds: 1,
    });
    expect(parseXaiDeviceStart(JSON.stringify({ ...base, expires_in: '0', interval: 5 }))).toBeNull();
    // Bounds and garbage still fail closed.
    for (const bad of ['5.5', '-5', 'abc', '1e2', '999', '3601', null, 5.5, -5, 3601]) {
      expect(parseXaiDeviceStart(JSON.stringify({ ...base, interval: bad })), String(bad)).toBeNull();
    }
    expect(parseXaiDeviceStart(JSON.stringify({ ...base, expires_in: '3601', interval: 5 }))).toBeNull();
    expect(parseXaiDeviceStart(JSON.stringify({ ...base, expires_in: 'abc', interval: 5 }))).toBeNull();
  });

  it('returns only the approved exact-origin device URLs', () => {
    expect(deviceAuthUrls(builtIn('preset-chatgpt-codex'))).toEqual([
      OPENAI_CODEX_DEVICE.startUrl,
      OPENAI_CODEX_DEVICE.pollUrl,
      OPENAI_CODEX_DEVICE.tokenUrl,
    ]);
    expect(deviceAuthUrls(builtIn('preset-supergrok'))).toEqual([
      XAI_DEVICE.startUrl,
      XAI_DEVICE.pollUrl,
      XAI_DEVICE.tokenUrl,
    ]);
    expect(deviceAuthUrls({ ...builtIn('preset-supergrok'), id: 'custom-clone' })).toEqual([]);
    expect(deviceAuthUrls({
      ...builtIn('preset-chatgpt-codex'),
      baseUrl: 'https://attacker.example/api',
    })).toEqual([]);
    expect(deviceAuthUrls({
      ...builtIn('preset-supergrok'),
      scopes: 'openid attacker-scope',
    })).toEqual([]);
  });
});

describe('OpenAI Codex device coordinator', () => {
  it('runs start/poll/token, keeps pending only in session, and stores bound tokens only in local', async () => {
    const profile = builtIn('preset-chatgpt-codex');
    const access = jwt('acct-codex');
    const h = harness(profile, [
      { status: 200, bodyText: JSON.stringify({ device_auth_id: 'secret-device', user_code: 'CODE-1234', expires_in: 900, interval: 5 }) },
      { status: 200, bodyText: JSON.stringify({ authorization_code: 'secret-code', code_verifier: 'secret-verifier' }) },
      { status: 200, bodyText: JSON.stringify({ access_token: access, refresh_token: 'refresh-codex', expires_in: 3600 }) },
    ]);
    const start = await h.coordinator.start(profile, 1_000_000);
    expect(start).toMatchObject({ ok: true, status: 'pending', userCode: 'CODE-1234' });
    expect(JSON.stringify(h.session)).toContain('secret-device');
    expect(JSON.stringify(h.local)).not.toContain('secret-device');
    expect(JSON.stringify(h.local)).not.toContain('CODE-1234');

    const result = await h.coordinator.poll(profile, 1_005_000);
    expect(result).toEqual({ ok: true, status: 'connected' });
    expect(h.calls.map((call) => call.url)).toEqual([
      OPENAI_CODEX_DEVICE.startUrl,
      OPENAI_CODEX_DEVICE.pollUrl,
      OPENAI_CODEX_DEVICE.tokenUrl,
    ]);
    expect(h.calls.every((call) => call.timeoutMs === 60_000)).toBe(true);
    expect(h.session).toEqual({});
    expect(h.local[secretStorageKey(profile.id)]).toMatchObject({
      value: access,
      refresh: 'refresh-codex',
      accountId: 'acct-codex',
      binding: authBindingOf(profile),
      generation: 2,
    });
    expect(JSON.stringify(start)).not.toContain(access);
    expect(JSON.stringify(result)).not.toContain(access);
  });

  it('starts with the official string interval and usercode alias, and fails closed on a conflicting alias', async () => {
    const profile = builtIn('preset-chatgpt-codex');
    const ok = harness(profile, [{
      status: 200,
      bodyText: JSON.stringify({
        device_auth_id: 'device-9',
        usercode: 'CODE-5678',
        expires_in: 900,
        interval: '5',
      }),
    }]);
    const result = await ok.coordinator.start(profile, 1000);
    expect(result).toMatchObject({
      ok: true,
      status: 'pending',
      userCode: 'CODE-5678',
      intervalSeconds: 5,
    });
    expect(ok.session[`deviceAuthPending:${profile.id}`]).toMatchObject({
      userCode: 'CODE-5678',
      intervalSeconds: 5,
    });
    // The device code stays in session only, never in the local credential store.
    expect(JSON.stringify(ok.local)).not.toContain('device-9');
    expect(ok.calls).toHaveLength(1);

    const conflict = harness(profile, [{
      status: 200,
      bodyText: JSON.stringify({
        device_auth_id: 'd',
        user_code: 'A',
        usercode: 'B',
        expires_in: 900,
        interval: 5,
      }),
    }]);
    expect(await conflict.coordinator.start(profile, 1000)).toEqual({
      ok: false,
      error: 'response-invalid',
    });
    expect(conflict.session).toEqual({});
    expect(conflict.calls).toHaveLength(1);
  });

  it('cleans expired, cancelled, malformed, and generation-stale pending records', async () => {
    const profile = builtIn('preset-chatgpt-codex');
    const startResponse = { status: 200, bodyText: JSON.stringify({ device_auth_id: 'd', user_code: 'u', expires_in: 900, interval: 5 }) };

    const expired = harness(profile, [startResponse]);
    await expired.coordinator.start(profile, 1000);
    expect(await expired.coordinator.poll(profile, 902_000)).toEqual({ ok: false, error: 'expired' });
    expect(expired.session).toEqual({});

    const cancelled = harness(profile, [startResponse]);
    await cancelled.coordinator.start(profile, 1000);
    await cancelled.coordinator.cancel(profile.id);
    expect(cancelled.session).toEqual({});

    const stale = harness(profile, [startResponse]);
    await stale.coordinator.start(profile, 1000);
    await stale.providers.clearSecret(profile.id);
    expect(await stale.coordinator.poll(profile, 1000)).toEqual({ ok: false, error: 'binding-changed' });
    expect(stale.session).toEqual({});
    expect(stale.calls).toHaveLength(1);

    const malformed = harness(profile, [{ status: 200, bodyText: '{"device_auth_id":"d"}' }]);
    expect(await malformed.coordinator.start(profile, 1000)).toEqual({ ok: false, error: 'response-invalid' });
    expect(malformed.session).toEqual({});
  });
});

describe('Device Code concurrency: cancel, re-start, racing polls', () => {
  it('lets cancel invalidate an in-flight poll so a late token is never written', async () => {
    const profile = builtIn('preset-chatgpt-codex');
    const h = controllableHarness(profile);

    const startPromise = h.coordinator.start(profile, 1000);
    await whenPosted(h.posts, 1);
    h.posts[0]!.gate.resolve({
      status: 200,
      bodyText: JSON.stringify({ device_auth_id: 'd', user_code: 'u', expires_in: 900, interval: 5 }),
    });
    await expect(startPromise).resolves.toMatchObject({ ok: true, status: 'pending' });
    expect(h.session).not.toEqual({});
    expect(h.local[secretStorageKey(profile.id)]).toBeUndefined();

    // Poll POST is held open (in flight).
    const pollPromise = h.coordinator.poll(profile, 6000);
    await whenPosted(h.posts, 2);
    expect(h.posts[1]!.input.url).toBe(OPENAI_CODEX_DEVICE.pollUrl);

    // Cancel while the poll is still awaiting its network response.
    await h.coordinator.cancel(profile.id);
    expect(h.session).toEqual({});

    // The late poll returns an authorization code. It must fail closed, must
    // not trigger a token exchange, and must not write any credential.
    h.posts[1]!.gate.resolve({
      status: 200,
      bodyText: JSON.stringify({ authorization_code: 'late-code', code_verifier: 'late-verifier' }),
    });
    expect(await pollPromise).toEqual({ ok: false, error: 'no-pending' });
    expect(h.posts).toHaveLength(2);
    expect(h.local[secretStorageKey(profile.id)]).toBeUndefined();
    expect(h.session).toEqual({});
  });

  it('lets cancel during the token exchange prevent a late token save', async () => {
    const profile = builtIn('preset-chatgpt-codex');
    const access = jwt('acct-token-exchange');
    const h = controllableHarness(profile);

    const startPromise = h.coordinator.start(profile, 1000);
    await whenPosted(h.posts, 1);
    h.posts[0]!.gate.resolve({
      status: 200,
      bodyText: JSON.stringify({ device_auth_id: 'd', user_code: 'u', expires_in: 900, interval: 5 }),
    });
    await expect(startPromise).resolves.toMatchObject({ ok: true, status: 'pending' });

    // Device poll returns an authorization code; the token POST begins.
    const pollPromise = h.coordinator.poll(profile, 6000);
    await whenPosted(h.posts, 2);
    h.posts[1]!.gate.resolve({
      status: 200,
      bodyText: JSON.stringify({ authorization_code: 'code-1', code_verifier: 'v1' }),
    });
    await whenPosted(h.posts, 3);
    expect(h.posts[2]!.input.url).toBe(OPENAI_CODEX_DEVICE.tokenUrl);

    // Cancel while the token exchange is still in flight.
    await h.coordinator.cancel(profile.id);
    expect(h.session).toEqual({});

    // The late token exchange succeeds but must not be saved.
    h.posts[2]!.gate.resolve({
      status: 200,
      bodyText: JSON.stringify({ access_token: access, refresh_token: 'refresh-late', expires_in: 3600 }),
    });
    expect(await pollPromise).toEqual({ ok: false, error: 'no-pending' });
    expect(h.local[secretStorageKey(profile.id)]).toBeUndefined();
    expect(h.session).toEqual({});
  });

  it('an old poll cannot write tokens or delete the new pending after a re-start', async () => {
    const profile = builtIn('preset-chatgpt-codex');
    const h = controllableHarness(profile);

    const start1 = h.coordinator.start(profile, 1000);
    await whenPosted(h.posts, 1);
    h.posts[0]!.gate.resolve({
      status: 200,
      bodyText: JSON.stringify({ device_auth_id: 'd1', user_code: 'U1', expires_in: 900, interval: 5 }),
    });
    await expect(start1).resolves.toMatchObject({ ok: true, status: 'pending', userCode: 'U1' });

    // Old poll POST held open.
    const poll1 = h.coordinator.poll(profile, 6000);
    await whenPosted(h.posts, 2);
    expect(h.posts[1]!.input.url).toBe(OPENAI_CODEX_DEVICE.pollUrl);

    // A newer start invalidates the old flow and installs a fresh pending.
    const start2 = h.coordinator.start(profile, 7000);
    await whenPosted(h.posts, 3);
    h.posts[2]!.gate.resolve({
      status: 200,
      bodyText: JSON.stringify({ device_auth_id: 'd2', user_code: 'U2', expires_in: 900, interval: 5 }),
    });
    await expect(start2).resolves.toMatchObject({ ok: true, status: 'pending', userCode: 'U2' });
    expect(h.session).not.toEqual({});

    // The old poll comes back with an authorization code: it must fail, never
    // run a token exchange, and leave the new start pending intact.
    h.posts[1]!.gate.resolve({
      status: 200,
      bodyText: JSON.stringify({ authorization_code: 'code-1', code_verifier: 'v1' }),
    });
    expect(await poll1).toEqual({ ok: false, error: 'binding-changed' });
    expect(h.posts).toHaveLength(3);
    expect(h.local[secretStorageKey(profile.id)]).toBeUndefined();
    expect(h.session[`deviceAuthPending:${profile.id}`]).toMatchObject({
      deviceCode: 'd2',
      userCode: 'U2',
    });
  });

  it('when two polls race, the failing poll clears pending and the late poll writes nothing', async () => {
    const profile = builtIn('preset-supergrok');
    const h = controllableHarness(profile);

    const startPromise = h.coordinator.start(profile, 1000);
    await whenPosted(h.posts, 1);
    h.posts[0]!.gate.resolve({
      status: 200,
      bodyText: JSON.stringify({
        device_code: 'x-d',
        user_code: 'X-CODE',
        verification_uri: 'https://auth.x.ai/activate',
        expires_in: 900,
        interval: 5,
      }),
    });
    await expect(startPromise).resolves.toMatchObject({ ok: true, status: 'pending' });

    // Two polls in flight against the same pending.
    const pollA = h.coordinator.poll(profile, 6000);
    await whenPosted(h.posts, 2);
    const pollB = h.coordinator.poll(profile, 6000);
    await whenPosted(h.posts, 3);

    // Poll A fails with access_denied and terminates the pending.
    h.posts[1]!.gate.resolve({
      status: 400,
      bodyText: JSON.stringify({ error: 'access_denied' }),
    });
    expect(await pollA).toEqual({ ok: false, error: 'authorization-denied' });
    expect(h.session).toEqual({});

    // Poll B arrives late with valid tokens; it must fail closed and write
    // nothing, and must not resurrect the terminated flow.
    h.posts[2]!.gate.resolve({
      status: 200,
      bodyText: JSON.stringify({ access_token: 'x-late-access', refresh_token: 'x-late-refresh', expires_in: 3600 }),
    });
    expect(await pollB).toEqual({ ok: false, error: 'no-pending' });
    expect(h.local[secretStorageKey(profile.id)]).toBeUndefined();
    expect(h.session).toEqual({});
  });
});

describe('Device Code expiry race with a mutable clock', () => {
  it('a poll issued before expiry is rejected after the clock crosses expiresAt in flight (OpenAI, no token exchange)', async () => {
    const profile = builtIn('preset-chatgpt-codex');
    let nowValue = 1000;
    const h = controllableHarness(profile, () => nowValue);

    const startPromise = h.coordinator.start(profile);
    await whenPosted(h.posts, 1);
    h.posts[0]!.gate.resolve({
      status: 200,
      bodyText: JSON.stringify({ device_auth_id: 'd', user_code: 'u', expires_in: 900, interval: 5 }),
    });
    await expect(startPromise).resolves.toMatchObject({ ok: true, status: 'pending' });
    expect(h.session).not.toEqual({});

    // Poll is issued while still valid: clock 6000 < expiresAt 901000.
    nowValue = 6000;
    const pollPromise = h.coordinator.poll(profile);
    await whenPosted(h.posts, 2);
    expect(h.posts[1]!.input.url).toBe(OPENAI_CODEX_DEVICE.pollUrl);

    // The clock crosses expiresAt while the poll response is still in flight.
    nowValue = 902_000;
    h.posts[1]!.gate.resolve({
      status: 200,
      bodyText: JSON.stringify({ authorization_code: 'late-code', code_verifier: 'late-verifier' }),
    });

    expect(await pollPromise).toEqual({ ok: false, error: 'expired' });
    // The expired flow never reaches a token exchange, and leaves nothing behind.
    expect(h.posts.map((p) => p.input.url)).toEqual([
      OPENAI_CODEX_DEVICE.startUrl,
      OPENAI_CODEX_DEVICE.pollUrl,
    ]);
    expect(h.local[secretStorageKey(profile.id)]).toBeUndefined();
    expect(h.session).toEqual({});
  });

  it('a token exchange crossing expiry cannot save a late token (OpenAI)', async () => {
    const profile = builtIn('preset-chatgpt-codex');
    const access = jwt('acct-expiry-token');
    let nowValue = 1000;
    const h = controllableHarness(profile, () => nowValue);

    const startPromise = h.coordinator.start(profile);
    await whenPosted(h.posts, 1);
    h.posts[0]!.gate.resolve({
      status: 200,
      bodyText: JSON.stringify({ device_auth_id: 'd', user_code: 'u', expires_in: 900, interval: 5 }),
    });
    await expect(startPromise).resolves.toMatchObject({ ok: true, status: 'pending' });

    // Poll returns an authorization code while still valid; the token POST starts.
    nowValue = 6000;
    const pollPromise = h.coordinator.poll(profile);
    await whenPosted(h.posts, 2);
    h.posts[1]!.gate.resolve({
      status: 200,
      bodyText: JSON.stringify({ authorization_code: 'code-1', code_verifier: 'v1' }),
    });
    await whenPosted(h.posts, 3);
    expect(h.posts[2]!.input.url).toBe(OPENAI_CODEX_DEVICE.tokenUrl);

    // The clock crosses expiry while the token exchange is still in flight.
    nowValue = 902_000;
    h.posts[2]!.gate.resolve({
      status: 200,
      bodyText: JSON.stringify({ access_token: access, refresh_token: 'refresh-late', expires_in: 3600 }),
    });

    expect(await pollPromise).toEqual({ ok: false, error: 'expired' });
    expect(h.posts.map((p) => p.input.url)).toEqual([
      OPENAI_CODEX_DEVICE.startUrl,
      OPENAI_CODEX_DEVICE.pollUrl,
      OPENAI_CODEX_DEVICE.tokenUrl,
    ]);
    expect(h.local[secretStorageKey(profile.id)]).toBeUndefined();
    expect(h.session).toEqual({});
  });

  it('a poll crossing expiry is rejected for xAI too and saves no credential', async () => {
    const profile = builtIn('preset-supergrok');
    let nowValue = 1000;
    const h = controllableHarness(profile, () => nowValue);

    const startPromise = h.coordinator.start(profile);
    await whenPosted(h.posts, 1);
    h.posts[0]!.gate.resolve({
      status: 200,
      bodyText: JSON.stringify({
        device_code: 'x-d',
        user_code: 'X-CODE',
        verification_uri: 'https://auth.x.ai/activate',
        expires_in: 900,
        interval: 5,
      }),
    });
    await expect(startPromise).resolves.toMatchObject({ ok: true, status: 'pending' });

    nowValue = 6000;
    const pollPromise = h.coordinator.poll(profile);
    await whenPosted(h.posts, 2);
    expect(h.posts[1]!.input.url).toBe(XAI_DEVICE.pollUrl);

    nowValue = 902_000;
    h.posts[1]!.gate.resolve({
      status: 200,
      bodyText: JSON.stringify({ access_token: 'x-late', refresh_token: 'x-refresh', expires_in: 3600 }),
    });

    expect(await pollPromise).toEqual({ ok: false, error: 'expired' });
    expect(h.posts.map((p) => p.input.url)).toEqual([XAI_DEVICE.startUrl, XAI_DEVICE.pollUrl]);
    expect(h.local[secretStorageKey(profile.id)]).toBeUndefined();
    expect(h.session).toEqual({});
  });
});

describe('Device Code status (read-only pending restore)', () => {
  it('returns no-pending when nothing is started and never sends a network request', async () => {
    const profile = builtIn('preset-chatgpt-codex');
    const h = harness(profile, []);
    expect(await h.coordinator.status(profile, 1000)).toEqual({
      ok: false,
      error: 'no-pending',
    });
    expect(h.calls).toHaveLength(0);
  });

  it('reports a valid pending with only safe UI fields (no device code/secret/binding/generation)', async () => {
    const profile = builtIn('preset-chatgpt-codex');
    const h = harness(profile, [{
      status: 200,
      bodyText: JSON.stringify({ device_auth_id: 'secret-device', user_code: 'CODE-1234', expires_in: 900, interval: 5 }),
    }]);
    await h.coordinator.start(profile, 1000);
    const result = await h.coordinator.status(profile, 1000);
    expect(result).toMatchObject({
      ok: true,
      status: 'pending',
      userCode: 'CODE-1234',
      verificationUri: OPENAI_CODEX_DEVICE.verificationUrl,
      expiresAt: 901000,
      retryAfterMs: 5000,
    });
    // The status object exposes only the UI fields; never the device code,
    // binding, generation, or any token.
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain('secret-device');
    expect(serialized).not.toContain('access_token');
    expect(serialized).not.toContain('binding');
    expect(serialized).not.toContain('generation');
    expect(serialized).not.toContain('refresh');
    // Read-only: no network call for status, session pending untouched.
    expect(h.calls).toHaveLength(1);
    expect(h.session[`deviceAuthPending:${profile.id}`]).toBeDefined();
  });

  it('cleans an expired pending and invalidates its reserved generation (no network)', async () => {
    const profile = builtIn('preset-chatgpt-codex');
    const h = harness(profile, [{
      status: 200,
      bodyText: JSON.stringify({ device_auth_id: 'd', user_code: 'u', expires_in: 900, interval: 5 }),
    }]);
    await h.coordinator.start(profile, 1000);
    expect(await h.coordinator.status(profile, 902000)).toEqual({
      ok: false,
      error: 'expired',
    });
    expect(h.calls).toHaveLength(1);
    // Expiry is cleaned via compare-and-invalidate: session pending removed
    // and the reserved generation consumed, still without any network request.
    expect(h.session).toEqual({});
    expect(await h.providers.getCredentialGeneration(profile.id)).toBe(2);
  });

  it('cleans a binding-stale pending without touching a newer generation (no network)', async () => {
    const profile = builtIn('preset-chatgpt-codex');
    const h = harness(profile, [{
      status: 200,
      bodyText: JSON.stringify({ device_auth_id: 'd', user_code: 'u', expires_in: 900, interval: 5 }),
    }]);
    await h.coordinator.start(profile, 1000);
    await h.providers.clearSecret(profile.id); // bumps the generation to 2
    expect(await h.coordinator.status(profile, 2000)).toEqual({
      ok: false,
      error: 'binding-changed',
    });
    expect(h.calls).toHaveLength(1);
    // The stale flow's session pending is removed, but the compare-and-remove
    // must not consume or bump the newer generation (it stays 2), and must
    // never touch a newer start's credential/pending.
    expect(h.session).toEqual({});
    expect(await h.providers.getCredentialGeneration(profile.id)).toBe(2);
  });

  it('rejects a non-built-in profile for status', async () => {
    const profile = { ...builtIn('preset-supergrok'), id: 'custom-clone' };
    const h = harness(profile, []);
    expect(await h.coordinator.status(profile, 1000)).toEqual({
      ok: false,
      error: 'profile-invalid',
    });
  });

  it('expires while the read is in flight: the final live-clock check returns expired and cleans (no network)', async () => {
    const profile = builtIn('preset-chatgpt-codex');
    const local: Record<string, unknown> = {
      providerProfiles: [profile],
      activeProviderId: profile.id,
    };
    const session: Record<string, unknown> = {};
    let nowValue = 1000;
    let sessionGets = 0;
    let advanceAt: number | null = null;
    const localAdapter: LocalStorageAdapter = {
      async get(key) { return Object.hasOwn(local, key) ? { [key]: local[key] } : {}; },
      async set(values) { Object.assign(local, values); },
      async remove(key) { delete local[key]; },
    };
    const sessionAdapter: DeviceAuthStorage = {
      async get(key) {
        sessionGets += 1;
        // Advance the clock at status()'s first guardPending current-read so
        // the flow is still valid when status starts but expires mid-read.
        if (advanceAt !== null && sessionGets === advanceAt) nowValue = 902000;
        return Object.hasOwn(session, key) ? { [key]: session[key] } : {};
      },
      async set(values) { Object.assign(session, values); },
      async remove(key) { delete session[key]; },
    };
    let posts = 0;
    const providers = createProviderStore(localAdapter, createInMemoryProviderLock());
    const coordinator = createDeviceAuthCoordinator({
      session: sessionAdapter,
      providers,
      post: async () => {
        posts += 1;
        return {
          status: 200,
          bodyText: JSON.stringify({ device_auth_id: 'd', user_code: 'u', expires_in: 900, interval: 5 }),
        };
      },
      now: () => nowValue,
    });
    const start = await coordinator.start(profile);
    expect(start).toMatchObject({ ok: true, status: 'pending' });
    expect(posts).toBe(1);
    // Valid at call time (clock 1000), then the clock crosses expiry during
    // the async storage reads; the final in-lock check fails closed.
    advanceAt = sessionGets + 2;
    expect(await coordinator.status(profile)).toEqual({ ok: false, error: 'expired' });
    expect(posts).toBe(1); // status never sends a network request
    expect(session).toEqual({});
    expect(await providers.getCredentialGeneration(profile.id)).toBe(2);
  });
});

describe('Device Code malformed session restore', () => {
  function pendingRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      version: 1,
      profileId: 'preset-chatgpt-codex',
      driver: 'openai-codex-device',
      binding: 'binding-x',
      generation: 1,
      deviceCode: 'device-x',
      userCode: 'U-CODE',
      verificationUri: 'https://auth.openai.com/codex/device',
      expiresAt: 901000,
      intervalSeconds: 5,
      nextPollAt: 6000,
      ...overrides,
    };
  }

  it('cleans a record whose profileId does not match the requested key and fails closed', async () => {
    const profile = builtIn('preset-chatgpt-codex');
    const h = harness(profile, []);
    h.session[`deviceAuthPending:${profile.id}`] = pendingRecord({
      profileId: 'preset-supergrok',
    });
    expect(await h.coordinator.status(profile, 1000)).toEqual({
      ok: false,
      error: 'no-pending',
    });
    expect(h.calls).toHaveLength(0);
    expect(h.session).toEqual({});
  });

  it('cleans a record with an arbitrary HTTPS verification URI (origin not approved)', async () => {
    const profile = builtIn('preset-chatgpt-codex');
    const h = harness(profile, []);
    h.session[`deviceAuthPending:${profile.id}`] = pendingRecord({
      verificationUri: 'https://evil.example/verify',
    });
    expect(await h.coordinator.status(profile, 1000)).toEqual({
      ok: false,
      error: 'no-pending',
    });
    expect(h.session).toEqual({});
  });

  it('cleans a record whose driver does not match the built-in profile', async () => {
    const profile = builtIn('preset-chatgpt-codex');
    const h = harness(profile, []);
    const binding = authBindingOf(profile);
    const generation = await h.providers.beginCredentialFlow(profile.id, binding);
    h.session[`deviceAuthPending:${profile.id}`] = pendingRecord({
      binding,
      generation,
      driver: 'xai-device',
      verificationUri: 'https://auth.x.ai/activate',
    });
    expect(await h.coordinator.status(profile, 1000)).toEqual({
      ok: false,
      error: 'binding-changed',
    });
    expect(h.calls).toHaveLength(0);
    expect(h.session).toEqual({});
  });

  it('never deletes another provider pending when a wrong key is read', async () => {
    const profile = builtIn('preset-chatgpt-codex');
    const other = builtIn('preset-supergrok');
    const h = harness(profile, []);
    h.session[`deviceAuthPending:${other.id}`] = pendingRecord({
      profileId: other.id,
      driver: 'xai-device',
      verificationUri: 'https://auth.x.ai/activate',
    });
    h.session[`deviceAuthPending:${profile.id}`] = pendingRecord({
      profileId: other.id,
    });
    expect(await h.coordinator.status(profile, 1000)).toEqual({
      ok: false,
      error: 'no-pending',
    });
    expect(h.session[`deviceAuthPending:${profile.id}`]).toBeUndefined();
    expect(h.session[`deviceAuthPending:${other.id}`]).toBeDefined();
  });
});

describe('xAI RFC 8628 device coordinator', () => {
  it('handles authorization_pending, token completion, and refresh-token storage', async () => {
    const profile = builtIn('preset-supergrok');
    const h = harness(profile, [
      { status: 200, bodyText: JSON.stringify({ device_code: 'x-device', user_code: 'X-CODE', verification_uri: 'https://auth.x.ai/activate', expires_in: 900, interval: 5 }) },
      { status: 400, bodyText: JSON.stringify({ error: 'authorization_pending' }) },
      { status: 200, bodyText: JSON.stringify({ access_token: 'x-access', refresh_token: 'x-refresh', expires_in: 3600 }) },
    ]);
    expect(await h.coordinator.start(profile, 2_000_000)).toMatchObject({
      ok: true,
      status: 'pending',
      userCode: 'X-CODE',
    });
    expect(await h.coordinator.poll(profile, 2_000_000)).toEqual({
      ok: true,
      status: 'pending',
      retryAfterMs: 5000,
    });
    expect(h.calls).toHaveLength(1);
    expect(await h.coordinator.poll(profile, 2_005_000)).toEqual({
      ok: true,
      status: 'pending',
      retryAfterMs: 5000,
    });
    expect(await h.coordinator.poll(profile, 2_010_000)).toEqual({
      ok: true,
      status: 'connected',
    });
    expect(h.calls.map((call) => call.url)).toEqual([
      XAI_DEVICE.startUrl,
      XAI_DEVICE.pollUrl,
      XAI_DEVICE.pollUrl,
    ]);
    expect(new URLSearchParams(h.calls[1]!.body).get('device_code')).toBe('x-device');
    expect(h.local[secretStorageKey(profile.id)]).toMatchObject({
      value: 'x-access',
      refresh: 'x-refresh',
      binding: authBindingOf(profile),
      generation: 2,
    });
    expect(h.session).toEqual({});
  });

  it('sends Accept: application/json on xAI start/poll and keeps referrer=pi in the start body', async () => {
    const profile = builtIn('preset-supergrok');
    const h = harness(profile, [
      { status: 200, bodyText: JSON.stringify({ device_code: 'x-device', user_code: 'X-CODE', verification_uri: 'https://accounts.x.ai/oauth2/device', expires_in: 900, interval: 5 }) },
      { status: 200, bodyText: JSON.stringify({ access_token: 'x-access', refresh_token: 'x-refresh', expires_in: 3600 }) },
    ]);
    const start = await h.coordinator.start(profile, 2_000_000);
    expect(start).toMatchObject({
      ok: true,
      status: 'pending',
      verificationUri: 'https://accounts.x.ai/oauth2/device',
    });
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0]!.url).toBe(XAI_DEVICE.startUrl);
    expect(h.calls[0]!.headers).toEqual({
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    });
    expect(new URLSearchParams(h.calls[0]!.body).get('referrer')).toBe('pi');

    expect(await h.coordinator.poll(profile, 2_005_000)).toEqual({
      ok: true,
      status: 'connected',
    });
    expect(h.calls).toHaveLength(2);
    expect(h.calls[1]!.url).toBe(XAI_DEVICE.pollUrl);
    expect(h.calls[1]!.headers).toEqual({
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    });
  });

  it('cleans pending and fails closed after a denied or transport-failed poll', async () => {
    const profile = builtIn('preset-supergrok');
    const denied = harness(profile, [
      { status: 200, bodyText: JSON.stringify({ device_code: 'd', user_code: 'u', verification_uri: 'https://auth.x.ai/activate', expires_in: 900 }) },
      { status: 400, bodyText: JSON.stringify({ error: 'access_denied' }) },
    ]);
    await denied.coordinator.start(profile, 1000);
    expect(await denied.coordinator.poll(profile, 6000)).toEqual({ ok: false, error: 'authorization-denied' });
    expect(denied.session).toEqual({});

    const local: Record<string, unknown> = { providerProfiles: [profile], activeProviderId: profile.id };
    const session: Record<string, unknown> = {};
    const providers = createProviderStore({
      async get(key) { return Object.hasOwn(local, key) ? { [key]: local[key] } : {}; },
      async set(values) { Object.assign(local, values); },
      async remove(key) { delete local[key]; },
    }, createInMemoryProviderLock());
    let calls = 0;
    const coordinator = createDeviceAuthCoordinator({
      providers,
      session: {
        async get(key) { return Object.hasOwn(session, key) ? { [key]: session[key] } : {}; },
        async set(values) { Object.assign(session, values); },
        async remove(key) { delete session[key]; },
      },
      post: vi.fn(async () => {
        calls += 1;
        if (calls === 1) return { status: 200, bodyText: JSON.stringify({ device_code: 'd', user_code: 'u', verification_uri: 'https://auth.x.ai/activate', expires_in: 900 }) };
        throw new Error('network');
      }),
    });
    await coordinator.start(profile, 1000);
    expect(await coordinator.poll(profile, 6000)).toEqual({ ok: false, error: 'transport-failed' });
    expect(session).toEqual({});
  });
});
