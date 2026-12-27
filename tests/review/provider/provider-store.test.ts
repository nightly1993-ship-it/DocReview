import { describe, expect, it } from 'vitest';

import {
  DEEPSEEK_KEY_STORAGE_KEY,
  type LocalStorageAdapter,
} from '../../../src/review/provider/key-store';
import {
  ACTIVE_PROVIDER_ID_KEY,
  DEEPSEEK_PRESET_ID,
  PROVIDER_PROFILES_KEY,
  authBindingOf,
  createDeepSeekPreset,
  secretStorageKey,
  type ProviderProfile,
} from '../../../src/review/provider/provider-profile';
import { getProviderPreset } from '../../../src/review/provider/model-catalog';
import { createInMemoryProviderLock } from '../../../src/review/provider/provider-lock';
import { createProviderStore } from '../../../src/review/provider/provider-store';

/**
 * Mimics chrome.storage.local: get() returns only the keys that exist.
 * Without this, a readAll() "stored list absent" check could not be tested.
 */
function memoryStore(initial: Record<string, unknown> = {}) {
  const memory = { ...initial };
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
  return {
    memory,
    store: createProviderStore(adapter, createInMemoryProviderLock()),
  };
}

it('rejects an outdated settings save inside the registry lock without changing the model', async () => {
  const { store } = memoryStore();
  const loaded = await store.upsert({ ...createDeepSeekPreset(), model: 'deepseek-flash' });
  await store.upsert({ ...loaded, model: 'deepseek-v4-pro' });
  await expect(store.upsert({ ...loaded, maxTokens: 65536 }, loaded)).rejects.toThrow('provider-profile-changed');
  expect((await store.list()).find(p => p.id === loaded.id)?.model).toBe('deepseek-v4-pro');
});

it('does not recreate a concurrently deleted profile from an old settings draft', async () => {
  const { store } = memoryStore();
  const loaded = await store.upsert({ ...createDeepSeekPreset(), id: 'custom-local' });
  await store.remove(loaded.id);
  await expect(store.upsert(loaded, loaded)).rejects.toThrow('provider-profile-changed');
  expect((await store.list()).some(p => p.id === loaded.id)).toBe(false);
});

function oauthProfile(overrides: Partial<ProviderProfile> = {}): ProviderProfile {
  return {
    ...createDeepSeekPreset(),
    id: 'oauth1',
    name: 'O',
    authDriver: 'oauth-pkce',
    authorizeUrl: 'https://login.one.com/authorize',
    tokenUrl: 'https://login.one.com/token',
    clientId: 'client-a',
    scopes: 'openid',
    ...overrides,
  };
}

describe('provider store', () => {
  it('upgrades legacy Claude local thinking once without changing its auth, model, port or budget', async () => {
    const profile = { ...getProviderPreset('preset-claude-local')!.profile, thinkingFormat: 'none' as const,
      baseUrl: 'http://127.0.0.1:9999/v1', model: 'claude-opus-5-5', maxTokens: 48000 };
    const credential = { value: 'synthetic-local-key', binding: authBindingOf(profile), generation: 7 };
    const { store, memory } = memoryStore({ [PROVIDER_PROFILES_KEY]: [profile], [ACTIVE_PROVIDER_ID_KEY]: profile.id,
      [secretStorageKey(profile.id)]: credential, [`providerSecretGen:${profile.id}`]: 7 });
    const migrated = await store.getActive();
    expect(migrated).toEqual({ ...profile, thinkingFormat: 'claude-proxy' });
    expect(await store.getCredentialRecord(profile.id)).toEqual(credential);
    expect(memory.claudeProxyThinkingUpgradeV258).toBe(true);
    await store.upsert(profile); // A later explicit choice of none is not overwritten.
    store.invalidateInitialization();
    expect((await store.getActive())?.thinkingFormat).toBe('none');
    expect(await store.getCredentialRecord(profile.id)).toEqual(credential);
  });

  it('does not migrate custom profiles or overwrite an explicit local thinking format', async () => {
    const preset = getProviderPreset('preset-claude-local')!.profile;
    const profiles = [{ ...preset, id: 'custom-local', thinkingFormat: 'none' as const },
      { ...preset, thinkingFormat: 'openai' as const }];
    const { store } = memoryStore({ [PROVIDER_PROFILES_KEY]: profiles });
    expect(await store.list()).toEqual(profiles);
  });

  it('upgrades saved Bailian Token Plan thinking once without changing its auth, model or budget', async () => {
    const profile = { ...getProviderPreset('preset-bailian-token-plan')!.profile, thinkingFormat: 'none' as const,
      model: 'qwen4-max', maxTokens: 262144 };
    const credential = { value: 'sk-sp-synthetic', binding: authBindingOf(profile), generation: 3 };
    const { store, memory } = memoryStore({ [PROVIDER_PROFILES_KEY]: [profile], [ACTIVE_PROVIDER_ID_KEY]: profile.id,
      [secretStorageKey(profile.id)]: credential, [`providerSecretGen:${profile.id}`]: 3 });
    const migrated = await store.getActive();
    expect(migrated).toEqual({ ...profile, thinkingFormat: 'bailian' });
    expect(await store.getCredentialRecord(profile.id)).toEqual(credential);
    expect(memory.bailianThinkingUpgradeV269).toBe(true);
    await store.upsert(profile);
    store.invalidateInitialization();
    expect((await store.getActive())?.thinkingFormat).toBe('none');
    expect(await store.getCredentialRecord(profile.id)).toEqual(credential);
  });

  it('clamps saved profiles whose maxTokens exceeds the recorded model cap once without altering credentials', async () => {
    const bailian = { ...getProviderPreset('preset-bailian-token-plan')!.profile, model: 'glm-5.4', maxTokens: 262144 };
    const credential = { value: 'sk-sp-synthetic', binding: authBindingOf(bailian), generation: 2 };
    const { store, memory } = memoryStore({
      [PROVIDER_PROFILES_KEY]: [bailian],
      [ACTIVE_PROVIDER_ID_KEY]: bailian.id,
      [secretStorageKey(bailian.id)]: credential,
      [`providerSecretGen:${bailian.id}`]: 2,
    });
    expect((await store.getActive())?.maxTokens).toBe(131072);
    expect(await store.getCredentialRecord(bailian.id)).toEqual(credential);
    expect(memory.modelOutputLimitClampV269).toBe(true);
  });

  it('rejects an invalid direct upsert before mutating a valid catalog', async () => {
    const preset = createDeepSeekPreset();
    const { memory, store } = memoryStore({
      [PROVIDER_PROFILES_KEY]: [preset],
      [ACTIVE_PROVIDER_ID_KEY]: preset.id,
    });
    const invalid = {
      ...preset,
      id: 'bad-direct',
      api: 'google-generative-ai' as const,
      chatPath: '/v1beta/generateContent',
    };
    await expect(store.upsert(invalid)).rejects.toThrow('provider-profile-invalid');
    expect(memory[PROVIDER_PROFILES_KEY]).toEqual([preset]);
    expect(await store.list()).toEqual([preset]);
    expect(await store.getActive()).toEqual(preset);
  });

  it('does not deadlock when a provider id resembles the registry lock name', async () => {
    const preset = createDeepSeekPreset();
    const { store } = memoryStore({
      [PROVIDER_PROFILES_KEY]: [preset],
      [ACTIVE_PROVIDER_ID_KEY]: preset.id,
    });
    const saved = await store.upsert({
      ...preset,
      id: '__registry__',
      name: 'Collision test',
    });
    expect(saved.id).toBe('__registry__');
    expect((await store.list()).some((item) => item.id === '__registry__')).toBe(true);
  });

  it('serializes profile edits across separate store instances with one shared lock', async () => {
    const preset = createDeepSeekPreset();
    const memory: Record<string, unknown> = {
      [PROVIDER_PROFILES_KEY]: [preset],
      [ACTIVE_PROVIDER_ID_KEY]: preset.id,
    };
    const adapter: LocalStorageAdapter = {
      async get(key) {
        return Object.hasOwn(memory, key) ? { [key]: memory[key] } : {};
      },
      async set(values) {
        await Promise.resolve();
        Object.assign(memory, values);
      },
      async remove(key) {
        delete memory[key];
      },
    };
    const shared = createInMemoryProviderLock();
    const first = createProviderStore(adapter, shared);
    const second = createProviderStore(adapter, shared);
    await Promise.all([
      first.upsert({ ...preset, id: 'a', name: 'A' }),
      second.upsert({ ...preset, id: 'b', name: 'B' }),
    ]);
    const ids = (await first.list()).map((item) => item.id);
    expect(ids).toEqual([DEEPSEEK_PRESET_ID, 'a', 'b']);
  });

  it('serializes legacy migration with credential clear across store instances', async () => {
    const preset = createDeepSeekPreset();
    const memory: Record<string, unknown> = {
      [PROVIDER_PROFILES_KEY]: [preset],
      [ACTIVE_PROVIDER_ID_KEY]: preset.id,
      [DEEPSEEK_KEY_STORAGE_KEY]: 'legacy-secret',
    };
    const adapter: LocalStorageAdapter = {
      async get(key) {
        return Object.hasOwn(memory, key) ? { [key]: memory[key] } : {};
      },
      async set(values) {
        await Promise.resolve();
        Object.assign(memory, values);
      },
      async remove(key) {
        await Promise.resolve();
        delete memory[key];
      },
    };
    const shared = createInMemoryProviderLock();
    const first = createProviderStore(adapter, shared);
    const second = createProviderStore(adapter, shared);
    await Promise.all([first.list(), second.clearSecret(preset.id)]);
    expect(memory[DEEPSEEK_KEY_STORAGE_KEY]).toBeUndefined();
    expect(memory[secretStorageKey(preset.id)]).toBeUndefined();
  });
  it('seeds the DeepSeek preset, migrates the legacy key, and removes the legacy key', async () => {
    const { memory, store } = memoryStore({ deepseekApiKey: ' sk-legacy ' });
    const active = await store.getActive();
    expect(active?.id).toBe(DEEPSEEK_PRESET_ID);
    expect(memory[secretStorageKey(DEEPSEEK_PRESET_ID)]).toMatchObject({
      value: 'sk-legacy',
      binding: authBindingOf(active!),
      generation: 1,
    });
    expect(memory.deepseekApiKey).toBeUndefined();
    expect(await store.hasActiveCredential()).toBe(true);
  });

  it('clearSecret on the DeepSeek preset removes the bound and legacy keys', async () => {
    const { memory, store } = memoryStore({ deepseekApiKey: 'sk-legacy' });
    await store.getActive(); // triggers the one-shot migration
    expect(memory[secretStorageKey(DEEPSEEK_PRESET_ID)]).toBeDefined();
    await store.clearSecret(DEEPSEEK_PRESET_ID);
    expect(memory[secretStorageKey(DEEPSEEK_PRESET_ID)]).toBeUndefined();
    expect(memory.deepseekApiKey).toBeUndefined();
    expect(await store.hasActiveCredential()).toBe(false);
  });

  it('keeps profile metadata separate from secrets', async () => {
    const preset = createDeepSeekPreset();
    const { memory, store } = memoryStore({
      providerProfiles: [preset],
      activeProviderId: preset.id,
    });
    await store.setSecret(preset.id, 'sk-secret');
    expect(JSON.stringify(memory.providerProfiles)).not.toContain('sk-secret');
    expect(await store.getSecret(preset.id)).toBe('sk-secret');
    await store.clearSecret(preset.id);
    expect(await store.hasActiveCredential()).toBe(false);
  });

  it('rewrites the exact legacy GLM Coding Plan endpoint without dropping the Key', async () => {
    const current = getProviderPreset('preset-glm-coding-plan')!.profile;
    const legacy = {
      ...current,
      api: 'openai-responses' as const,
      baseUrl: 'https://open.bigmodel.cn/api/v1',
      chatPath: '/responses',
      thinkingFormat: 'glm' as const,
    };
    const { memory, store } = memoryStore({
      [PROVIDER_PROFILES_KEY]: [legacy],
      [ACTIVE_PROVIDER_ID_KEY]: legacy.id,
      [secretStorageKey(legacy.id)]: {
        value: 'coding-plan-key',
        binding: authBindingOf(legacy),
        generation: 1,
      },
      [`providerSecretGen:${legacy.id}`]: 1,
    });
    expect(await store.getActive()).toEqual(current);
    expect(await store.getSecret(legacy.id)).toBe('coding-plan-key');
    expect(memory[secretStorageKey(legacy.id)]).toMatchObject({
      value: 'coding-plan-key',
      binding: authBindingOf(current),
      generation: 1,
    });
    expect(memory[PROVIDER_PROFILES_KEY]).toEqual([current]);
  });

  it('bumps the stored GLM Coding Plan 16K output budget without dropping the Key', async () => {
    const current = getProviderPreset('preset-glm-coding-plan')!.profile;
    const stored = { ...current, maxTokens: 16384 };
    const { memory, store } = memoryStore({
      [PROVIDER_PROFILES_KEY]: [stored],
      [ACTIVE_PROVIDER_ID_KEY]: stored.id,
      [secretStorageKey(stored.id)]: {
        value: 'coding-plan-key',
        binding: authBindingOf(current),
        generation: 1,
      },
      [`providerSecretGen:${stored.id}`]: 1,
    });
    expect(await store.getActive()).toEqual(current);
    expect(await store.getSecret(stored.id)).toBe('coding-plan-key');
    expect(memory[PROVIDER_PROFILES_KEY]).toEqual([current]);
  });

  it('upgrades the old DeepSeek 16K budget once without changing model, Key or generation', async () => {
    const old = { ...createDeepSeekPreset(), model: 'deepseek-v4-flash', maxTokens: 16384 };
    const secret = { value: 'fixture-secret', binding: authBindingOf(old), generation: 1 };
    const { memory, store } = memoryStore({ providerProfiles: [old], activeProviderId: old.id,
      [secretStorageKey(old.id)]: secret, [`providerSecretGen:${old.id}`]: 1 });
    expect(await store.getActive()).toEqual({ ...old, maxTokens: 131072 });
    expect(memory[secretStorageKey(old.id)]).toEqual(secret);
    await store.upsert(old);
    expect((await store.getActive())?.maxTokens).toBe(16384);
  });

  it('does not upgrade custom destinations or explicit non-default budgets', async () => {
    const p = createDeepSeekPreset();
    const custom = { ...p, id: 'my-api', maxTokens: 16384 };
    const explicit = { ...p, maxTokens: 24576 };
    const { store } = memoryStore({ providerProfiles: [custom, explicit] });
    expect(await store.list()).toEqual([custom, explicit]);
  });

  it('fails closed when a stored credential generation does not match its counter', async () => {
    const preset = createDeepSeekPreset();
    const { store } = memoryStore({
      providerProfiles: [preset],
      activeProviderId: preset.id,
      [secretStorageKey(preset.id)]: {
        value: 'stale-secret',
        binding: authBindingOf(preset),
        generation: 3,
      },
      [`providerSecretGen:${preset.id}`]: 4,
    });
    expect(await store.hasCredential(preset.id)).toBe(false);
    expect(await store.getSecret(preset.id)).toBeNull();
    expect(await store.getCredentialRecord(preset.id)).toBeNull();
    expect(await store.getActiveCredentialRecord()).toBeNull();
  });

  it('returns the full bound credential record (with accountId) for a stored profile', async () => {
    const preset = createDeepSeekPreset();
    const { store } = memoryStore({
      providerProfiles: [preset],
      activeProviderId: preset.id,
    });
    await store.setOAuthCredential(
      preset.id,
      { access: 'access-1', refresh: 'refresh-1', expires: 999, accountId: 'acct-1' },
      authBindingOf(preset),
    );
    const record = await store.getCredentialRecord(preset.id);
    expect(record).toMatchObject({
      value: 'access-1',
      refresh: 'refresh-1',
      accountId: 'acct-1',
      binding: authBindingOf(preset),
    });
    // Unknown or not-yet-saved profiles have no record.
    expect(await store.getCredentialRecord('missing')).toBeNull();
    await store.clearSecret(preset.id);
    expect(await store.getCredentialRecord(preset.id)).toBeNull();
  });

  it('stores OAuth access + refresh + expiry bound to the profile', async () => {
    const oauth = oauthProfile();
    const { memory, store } = memoryStore({
      providerProfiles: [oauth],
      activeProviderId: oauth.id,
    });
    const saved = await store.setOAuthCredential(
      oauth.id,
      { access: 'access-1', refresh: 'refresh-1', expires: 999 },
      authBindingOf(oauth),
    );
    expect(saved).toBe(true);
    expect(memory[secretStorageKey(oauth.id)]).toMatchObject({
      value: 'access-1',
      binding: authBindingOf(oauth),
      refresh: 'refresh-1',
      expires: 999,
      generation: 1,
    });
    const record = await store.getActiveCredentialRecord();
    expect(record?.credential.refresh).toBe('refresh-1');
    expect(record?.credential.expires).toBe(999);
  });

  it('consumes a reserved auth generation so only one concurrent completion wins', async () => {
    const oauth = oauthProfile({ id: 'reserved-flow' });
    const { memory, store } = memoryStore({
      providerProfiles: [oauth],
      activeProviderId: oauth.id,
    });
    const binding = authBindingOf(oauth);
    const generation = await store.beginCredentialFlow(oauth.id, binding);
    expect(generation).toBe(1);
    const results = await Promise.all([
      store.completeOAuthCredential(oauth.id, { access: 'winner-a' }, binding, generation!),
      store.completeOAuthCredential(oauth.id, { access: 'winner-b' }, binding, generation!),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    const record = await store.getActiveCredentialRecord();
    expect(['winner-a', 'winner-b']).toContain(record?.credential.value);
    expect(record?.credential.generation).toBe(2);
    expect(memory[secretStorageKey(oauth.id)]).toMatchObject({ generation: 2 });
  });

  it('beginCredentialFlow removes a previously stored credential and bumps generation', async () => {
    const oauth = oauthProfile({ id: 'begin-invalidates' });
    const { memory, store } = memoryStore({
      providerProfiles: [oauth],
      activeProviderId: oauth.id,
    });
    await store.setOAuthCredential(
      oauth.id,
      { access: 'old-access', refresh: 'old-refresh' },
      authBindingOf(oauth),
    );
    expect(memory[secretStorageKey(oauth.id)]).toBeDefined();
    const generation = await store.beginCredentialFlow(oauth.id, authBindingOf(oauth));
    expect(generation).toBe(2);
    expect(memory[secretStorageKey(oauth.id)]).toBeUndefined();
    expect(await store.getSecret(oauth.id)).toBeNull();
  });

  it('invalidateCredentialFlow removes only the exact reserved generation', async () => {
    const oauth = oauthProfile({ id: 'invalidate-exact' });
    const { memory, store } = memoryStore({
      providerProfiles: [oauth],
      activeProviderId: oauth.id,
    });
    const binding = authBindingOf(oauth);
    const first = await store.beginCredentialFlow(oauth.id, binding);
    expect(first).toBe(1);
    // A newer flow reserves a later generation.
    const second = await store.beginCredentialFlow(oauth.id, binding);
    expect(second).toBe(2);
    // The stale first reservation cannot invalidate the newer flow.
    expect(await store.invalidateCredentialFlow(oauth.id, binding, first!)).toBe(false);
    expect(await store.getCredentialGeneration(oauth.id)).toBe(2);
    // The current reservation invalidates exactly once.
    expect(await store.invalidateCredentialFlow(oauth.id, binding, second!)).toBe(true);
    expect(await store.invalidateCredentialFlow(oauth.id, binding, second!)).toBe(false);
    expect(memory[secretStorageKey(oauth.id)]).toBeUndefined();
  });

  it('invalidateCredentialFlow with a changed binding is a no-op', async () => {
    const oauth = oauthProfile({ id: 'invalidate-binding' });
    const { store } = memoryStore({
      providerProfiles: [oauth],
      activeProviderId: oauth.id,
    });
    const binding = authBindingOf(oauth);
    const generation = await store.beginCredentialFlow(oauth.id, binding);
    await store.upsert({ ...oauth, tokenUrl: 'https://login.two.com/token' });
    expect(await store.invalidateCredentialFlow(oauth.id, binding, generation!)).toBe(false);
  });

  it('completeOAuthCredential fails after its reserved generation is invalidated', async () => {
    const oauth = oauthProfile({ id: 'complete-after-invalidate' });
    const { memory, store } = memoryStore({
      providerProfiles: [oauth],
      activeProviderId: oauth.id,
    });
    const binding = authBindingOf(oauth);
    const generation = await store.beginCredentialFlow(oauth.id, binding);
    await store.invalidateCredentialFlow(oauth.id, binding, generation!);
    expect(
      await store.completeOAuthCredential(oauth.id, { access: 'late' }, binding, generation!),
    ).toBe(false);
    expect(memory[secretStorageKey(oauth.id)]).toBeUndefined();
    expect(await store.getActiveCredentialRecord()).toBeNull();
  });

  it('updates OAuth access on refresh while preserving the refresh token', async () => {
    const oauth = oauthProfile();
    const { store } = memoryStore({
      providerProfiles: [oauth],
      activeProviderId: oauth.id,
    });
    await store.setOAuthCredential(
      oauth.id,
      { access: 'access-1', refresh: 'refresh-1', expires: 100 },
      authBindingOf(oauth),
    );
    const before = await store.getActiveCredentialRecord();
    const generation = before?.credential.generation ?? 0;
    const ok = await store.updateOAuthAccess(
      oauth.id,
      'access-2',
      200,
      authBindingOf(oauth),
      generation,
    );
    expect(ok).toBe(true);
    const record = await store.getActiveCredentialRecord();
    expect(record?.credential.value).toBe('access-2');
    expect(record?.credential.refresh).toBe('refresh-1');
    expect(record?.credential.expires).toBe(200);
    expect(record?.credential.generation).toBe(generation + 1);
  });

  it('rotates a returned refresh token and preserves it when omitted', async () => {
    const oauth = oauthProfile();
    const { memory, store } = memoryStore({
      providerProfiles: [oauth],
      activeProviderId: oauth.id,
    });
    await store.setOAuthCredential(
      oauth.id,
      { access: 'a1', refresh: 'r1', expires: 100 },
      authBindingOf(oauth),
    );
    const gen = (await store.getActiveCredentialRecord())?.credential.generation ?? 0;
    // Provider rotates the refresh token on refresh.
    await store.updateOAuthAccess(
      oauth.id,
      'a2',
      200,
      authBindingOf(oauth),
      gen,
      'r2',
    );
    expect(memory[secretStorageKey(oauth.id)]).toMatchObject({
      value: 'a2',
      refresh: 'r2',
      expires: 200,
      generation: gen + 1,
    });
    // Provider omits a new refresh token: the old one is preserved. Capture
    // the generation consumed by the first refresh.
    const nextGen = (await store.getActiveCredentialRecord())?.credential.generation ?? 0;
    await store.updateOAuthAccess(oauth.id, 'a3', 300, authBindingOf(oauth), nextGen);
    expect(memory[secretStorageKey(oauth.id)]).toMatchObject({
      value: 'a3',
      refresh: 'r2',
      expires: 300,
    });
  });

  it('allows only one result from two refreshes with the same captured generation', async () => {
    const oauth = oauthProfile({ id: 'refresh-race' });
    const { store } = memoryStore({
      providerProfiles: [oauth],
      activeProviderId: oauth.id,
    });
    await store.setOAuthCredential(
      oauth.id,
      { access: 'old', refresh: 'r1' },
      authBindingOf(oauth),
    );
    const generation = (await store.getActiveCredentialRecord())!.credential.generation;
    const results = await Promise.all([
      store.updateOAuthAccess(oauth.id, 'refresh-a', undefined, authBindingOf(oauth), generation, 'ra'),
      store.updateOAuthAccess(oauth.id, 'refresh-b', undefined, authBindingOf(oauth), generation, 'rb'),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    const current = await store.getActiveCredentialRecord();
    expect(['refresh-a', 'refresh-b']).toContain(current?.credential.value);
    expect(current?.credential.generation).toBe(generation + 1);
  });

  it('fails closed on a stored list that exists but is invalid (no re-seed)', async () => {
    const { memory, store } = memoryStore({
      providerProfiles: [
        { id: 'bad', name: 'bad', baseUrl: 'javascript:alert(1)', model: 'x' },
      ],
      activeProviderId: 'bad',
    });
    const profiles = await store.list();
    expect(profiles).toEqual([]);
    // The invalid list must NOT be replaced by a silent DeepSeek preset.
    expect(memory.providerProfiles).toEqual([
      { id: 'bad', name: 'bad', baseUrl: 'javascript:alert(1)', model: 'x' },
    ]);
    expect(await store.getActive()).toBeNull();
  });

  it('returns null for a missing or unknown active provider id (no fallback)', async () => {
    const preset = createDeepSeekPreset();
    const { store } = memoryStore({
      providerProfiles: [preset],
      activeProviderId: 'does-not-exist',
    });
    expect(await store.getActive()).toBeNull();
    const { store: noActive } = memoryStore({ providerProfiles: [preset] });
    expect(await noActive.getActive()).toBeNull();
  });

  it('drops unknown kinds and extra unsafe keys in stored profiles', async () => {
    const { store } = memoryStore({
      providerProfiles: [
        {
          id: 'p1',
          name: 'x',
          api: 'magic',
          baseUrl: 'https://a.example.com',
          model: 'm',
        },
        {
          id: 'p2',
          name: 'y',
          api: 'openai-completions',
          authDriver: 'api-key',
          apiKeyStyle: 'bearer',
          thinkingFormat: 'none',
          baseUrl: 'https://b.example.com',
          model: 'm',
          dangerouslyExtra: 'x',
        },
      ],
      activeProviderId: 'p1',
    });
    expect(await store.list()).toEqual([]);
  });

  it('returns [] when ANY element of the stored list is invalid (no partial salvage)', async () => {
    const valid = createDeepSeekPreset();
    const invalid = { ...valid, id: 'broken', maxTokens: 'not-a-number' };
    const { store } = memoryStore({
      providerProfiles: [valid, invalid],
      activeProviderId: valid.id,
    });
    // A valid profile next to a malformed one must not survive alone.
    expect(await store.list()).toEqual([]);
    expect(await store.getActive()).toBeNull();
    expect(await store.hasActiveCredential()).toBe(false);
  });

  it('clears the secret when the authentication binding changes', async () => {
    const profile = {
      ...createDeepSeekPreset(),
      id: 'custom',
      baseUrl: 'https://api.one.com',
    };
    const { memory, store } = memoryStore({
      providerProfiles: [profile],
      activeProviderId: 'custom',
    });
    await store.setSecret('custom', 'sk-old');
    // Same binding: secret survives.
    await store.upsert({ ...profile, name: 'renamed only' });
    expect(await store.getSecret('custom')).toBe('sk-old');

    // New origin: the old secret must be cleared before saving.
    await store.upsert({ ...profile, baseUrl: 'https://api.two.com' });
    expect(await store.getSecret('custom')).toBeNull();
    expect(memory[secretStorageKey('custom')]).toBeUndefined();
  });

  it('rejects a late OAuth token when the captured binding changed', async () => {
    const oauth = oauthProfile({ id: 'oauth-late' });
    const { store } = memoryStore({
      providerProfiles: [oauth],
      activeProviderId: oauth.id,
    });
    const captured = authBindingOf(oauth);
    await store.upsert({ ...oauth, tokenUrl: 'https://login.two.com/token' });
    expect(
      await store.setOAuthCredential(oauth.id, { access: 'late' }, captured),
    ).toBe(false);
    expect(await store.getSecret(oauth.id)).toBeNull();
  });

  it('removes a token written between upsert pre-remove and profile write', async () => {
    const oldProfile = {
      ...createDeepSeekPreset(),
      id: 'interleave',
      baseUrl: 'https://api.old.example',
    };
    const newProfile = {
      ...oldProfile,
      baseUrl: 'https://api.new.example',
    };
    const memory: Record<string, unknown> = {
      providerProfiles: [oldProfile],
      activeProviderId: oldProfile.id,
    };
    let signalRemoveStarted: (() => void) | undefined;
    const removeStarted = new Promise<void>((resolve) => {
      signalRemoveStarted = resolve;
    });
    let releaseFirstRemove: (() => void) | undefined;
    const firstRemoveMayFinish = new Promise<void>((resolve) => {
      releaseFirstRemove = resolve;
    });
    let held = false;
    const adapter: LocalStorageAdapter = {
      async get(key) {
        return Object.hasOwn(memory, key) ? { [key]: memory[key] } : {};
      },
      async set(values) {
        Object.assign(memory, values);
      },
      async remove(key) {
        delete memory[key];
        if (key === secretStorageKey(oldProfile.id) && !held) {
          held = true;
          signalRemoveStarted?.();
          await firstRemoveMayFinish;
        }
      },
    };
    const store = createProviderStore(adapter, createInMemoryProviderLock());
    const upsert = store.upsert(newProfile);
    await removeStarted;
    // The secret write is serialized behind the binding-changing upsert by the
    // per-provider lock; it must wait, then be rejected, and never be written.
    const lateSave = store.setSecret(
      oldProfile.id,
      'late-token',
      authBindingOf(oldProfile),
    );
    expect(memory[secretStorageKey(oldProfile.id)]).toBeUndefined();
    releaseFirstRemove?.();
    await upsert;
    const lateSaved = await lateSave;
    expect(lateSaved).toBe(false);
    expect(memory[secretStorageKey(oldProfile.id)]).toBeUndefined();
  });

  it('removes a late token when the binding changes during storage.set', async () => {
    const oauth = oauthProfile({ id: 'oauth-race' });
    const changed = { ...oauth, tokenUrl: 'https://login.two.com/token' };
    const memory: Record<string, unknown> = {
      providerProfiles: [oauth],
      activeProviderId: oauth.id,
    };
    let changedDuringCredentialWrite = false;
    const adapter: LocalStorageAdapter = {
      async get(key) {
        return Object.hasOwn(memory, key) ? { [key]: memory[key] } : {};
      },
      async set(values) {
        Object.assign(memory, values);
        if (
          Object.hasOwn(values, secretStorageKey(oauth.id)) &&
          !changedDuringCredentialWrite
        ) {
          changedDuringCredentialWrite = true;
          memory.providerProfiles = [changed];
        }
      },
      async remove(key) {
        delete memory[key];
      },
    };
    const store = createProviderStore(adapter, createInMemoryProviderLock());
    const saved = await store.setOAuthCredential(
      oauth.id,
      { access: 'late-token' },
      authBindingOf(oauth),
    );
    expect(saved).toBe(false);
    expect(memory[secretStorageKey(oauth.id)]).toBeUndefined();
  });

  it('returns no credential context when active provider changes during resolution', async () => {
    const a = { ...createDeepSeekPreset(), id: 'a' };
    const b = {
      ...createDeepSeekPreset(),
      id: 'b',
      baseUrl: 'https://api.other.example',
    };
    const memory: Record<string, unknown> = {
      providerProfiles: [a, b],
      activeProviderId: 'a',
      [secretStorageKey('a')]: {
        value: 'secret-a',
        binding: authBindingOf(a),
      },
    };
    let switched = false;
    const adapter: LocalStorageAdapter = {
      async get(key) {
        const result = Object.hasOwn(memory, key) ? { [key]: memory[key] } : {};
        if (key === secretStorageKey('a') && !switched) {
          switched = true;
          memory.activeProviderId = 'b';
        }
        return result;
      },
      async set(values) {
        Object.assign(memory, values);
      },
      async remove(key) {
        delete memory[key];
      },
    };
    const store = createProviderStore(adapter, createInMemoryProviderLock());
    expect(await store.getActiveCredentialContext()).toBeNull();
  });

  it('clears the OAuth token when OAuth endpoints or client change', async () => {
    const oauth = oauthProfile();
    const { store } = memoryStore({
      providerProfiles: [oauth],
      activeProviderId: oauth.id,
    });
    await store.setOAuthCredential(
      oauth.id,
      { access: 'token-old' },
      authBindingOf(oauth),
    );
    await store.upsert({ ...oauth, tokenUrl: 'https://login.one.com/token2' });
    expect(await store.getSecret(oauth.id)).toBeNull();
  });

  it('removing the active provider leaves no silent fallback', async () => {
    const a = { ...createDeepSeekPreset(), id: 'custom' };
    const { memory, store } = memoryStore({
      providerProfiles: [a],
      activeProviderId: 'custom',
    });
    await store.remove('custom');
    expect(memory.activeProviderId).toBe('');
    expect(await store.getActive()).toBeNull();
  });

  it('rejects a refresh captured before a clear (no resurrection)', async () => {
    const oauth = oauthProfile();
    const { memory, store } = memoryStore({
      providerProfiles: [oauth],
      activeProviderId: oauth.id,
    });
    await store.setOAuthCredential(
      oauth.id,
      { access: 'a1', refresh: 'r1', expires: 999 },
      authBindingOf(oauth),
    );
    const generation =
      (await store.getActiveCredentialRecord())?.credential.generation ?? 0;
    await store.clearSecret(oauth.id);
    expect(memory[secretStorageKey(oauth.id)]).toBeUndefined();
    const ok = await store.updateOAuthAccess(
      oauth.id,
      'stale-access',
      999,
      authBindingOf(oauth),
      generation,
      'r1',
    );
    expect(ok).toBe(false);
    expect(memory[secretStorageKey(oauth.id)]).toBeUndefined();
  });

  it('does not let an old refresh overwrite a newer same-binding login', async () => {
    const oauth = oauthProfile();
    const { memory, store } = memoryStore({
      providerProfiles: [oauth],
      activeProviderId: oauth.id,
    });
    await store.setOAuthCredential(
      oauth.id,
      { access: 'login-1', refresh: 'r1' },
      authBindingOf(oauth),
    );
    const gen = (await store.getActiveCredentialRecord())?.credential.generation ?? 0;
    // A newer login bumps the generation.
    await store.setOAuthCredential(
      oauth.id,
      { access: 'login-2', refresh: 'r2' },
      authBindingOf(oauth),
    );
    expect(
      (await store.getActiveCredentialRecord())?.credential.generation,
    ).toBe(gen + 1);
    // The old refresh must be rejected and must not clobber login-2.
    const ok = await store.updateOAuthAccess(
      oauth.id,
      'stale-refresh-access',
      undefined,
      authBindingOf(oauth),
      gen,
      'r1',
    );
    expect(ok).toBe(false);
    const record = await store.getActiveCredentialRecord();
    expect(record?.credential.value).toBe('login-2');
    expect(record?.credential.refresh).toBe('r2');
    expect(memory[secretStorageKey(oauth.id)]).toMatchObject({ value: 'login-2' });
  });

  it('fails a secret save when the endpoint changed after upsert (expected binding)', async () => {
    const profile = {
      ...createDeepSeekPreset(),
      id: 'custom',
      baseUrl: 'https://api.one.com',
    };
    const { store } = memoryStore({
      providerProfiles: [profile],
      activeProviderId: 'custom',
    });
    const saved = await store.upsert(profile);
    const capturedBinding = authBindingOf(saved);
    // Another window edits the endpoint before the secret is saved.
    await store.upsert({ ...profile, baseUrl: 'https://api.two.com' });
    const ok = await store.setSecret('custom', 'sk-new', capturedBinding);
    expect(ok).toBe(false);
    expect(await store.getSecret('custom')).toBeNull();
  });

  it('idempotently cleans the legacy key when a bound credential already exists', async () => {
    const preset = createDeepSeekPreset();
    const bound = {
      value: 'sk-bound',
      binding: authBindingOf(preset),
      generation: 3,
    };
    const { memory, store } = memoryStore({
      providerProfiles: [preset],
      activeProviderId: preset.id,
      [secretStorageKey(preset.id)]: bound,
      [`providerSecretGen:${preset.id}`]: 3,
      deepseekApiKey: 'sk-legacy-stale',
    });
    await store.list();
    expect(memory.deepseekApiKey).toBeUndefined();
    expect(memory[secretStorageKey(preset.id)]).toEqual(bound);
    expect(await store.getSecret(preset.id)).toBe('sk-bound');
  });

  it('serializes a stale refresh behind an in-flight clear so nothing resurrects', async () => {
    const oauth = oauthProfile();
    const memory: Record<string, unknown> = {
      providerProfiles: [oauth],
      activeProviderId: oauth.id,
    };
    let signalClearRemoved: (() => void) | undefined;
    const clearRemoved = new Promise<void>((resolve) => {
      signalClearRemoved = resolve;
    });
    let releaseClear: (() => void) | undefined;
    const release = new Promise<void>((resolve) => {
      releaseClear = resolve;
    });
    let held = false;
    const adapter: LocalStorageAdapter = {
      async get(key) {
        return Object.hasOwn(memory, key) ? { [key]: memory[key] } : {};
      },
      async set(values) {
        Object.assign(memory, values);
      },
      async remove(key) {
        delete memory[key];
        if (key === secretStorageKey(oauth.id) && !held) {
          held = true;
          signalClearRemoved?.();
          await release;
        }
      },
    };
    const store = createProviderStore(adapter, createInMemoryProviderLock());
    await store.setOAuthCredential(
      oauth.id,
      { access: 'a1', refresh: 'r1', expires: 999 },
      authBindingOf(oauth),
    );
    const generation =
      (await store.getActiveCredentialRecord())?.credential.generation ?? 0;

    // clearSecret holds the per-provider lock while it removes the credential.
    const clearPromise = store.clearSecret(oauth.id);
    await clearRemoved;
    // A stale refresh captured before the clear must wait for the lock.
    const staleRefresh = store.updateOAuthAccess(
      oauth.id,
      'stale-access',
      999,
      authBindingOf(oauth),
      generation,
      'r1',
    );
    releaseClear?.();
    await clearPromise;
    const ok = await staleRefresh;
    expect(ok).toBe(false);
    expect(memory[secretStorageKey(oauth.id)]).toBeUndefined();
    expect(await store.getActiveCredentialRecord()).toBeNull();
  });

  it('serializes a stale refresh behind a newer login so the newer credential survives', async () => {
    const oauth = oauthProfile();
    const memory: Record<string, unknown> = {
      providerProfiles: [oauth],
      activeProviderId: oauth.id,
    };
    let signalWriteStarted: (() => void) | undefined;
    const writeStarted = new Promise<void>((resolve) => {
      signalWriteStarted = resolve;
    });
    let releaseWrite: (() => void) | undefined;
    const release = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    // Hold only on the second credential write (the newer login), so the first
    // login completes normally and its generation can be captured.
    let credentialWrites = 0;
    const adapter: LocalStorageAdapter = {
      async get(key) {
        return Object.hasOwn(memory, key) ? { [key]: memory[key] } : {};
      },
      async set(values) {
        Object.assign(memory, values);
        if (Object.hasOwn(values, secretStorageKey(oauth.id))) {
          credentialWrites += 1;
          if (credentialWrites === 2) {
            signalWriteStarted?.();
            await release;
          }
        }
      },
      async remove(key) {
        delete memory[key];
      },
    };
    const store = createProviderStore(adapter, createInMemoryProviderLock());
    await store.setOAuthCredential(
      oauth.id,
      { access: 'login-1', refresh: 'r1' },
      authBindingOf(oauth),
    );
    const gen = (await store.getActiveCredentialRecord())?.credential.generation ?? 0;

    // The newer login holds the lock mid-write.
    const newerLogin = store.setOAuthCredential(
      oauth.id,
      { access: 'login-2', refresh: 'r2' },
      authBindingOf(oauth),
    );
    await writeStarted;
    // The stale refresh (captured login-1 generation) must wait for the lock.
    const staleRefresh = store.updateOAuthAccess(
      oauth.id,
      'stale-refresh-access',
      undefined,
      authBindingOf(oauth),
      gen,
      'r1',
    );
    releaseWrite?.();
    await newerLogin;
    const ok = await staleRefresh;
    expect(ok).toBe(false);
    const record = await store.getActiveCredentialRecord();
    expect(record?.credential.value).toBe('login-2');
    expect(record?.credential.refresh).toBe('r2');
    expect(memory[secretStorageKey(oauth.id)]).toMatchObject({
      value: 'login-2',
      refresh: 'r2',
    });
  });

  it('fails closed without mutating when the mutation lock is unavailable', async () => {
    const { createWebLocksProviderLock } = await import(
      '../../../src/review/provider/provider-lock'
    );
    const profile = { ...createDeepSeekPreset(), id: 'custom' };
    const memory: Record<string, unknown> = {
      providerProfiles: [profile],
      activeProviderId: profile.id,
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
    // Web Locks unavailable: the default lock must refuse the mutation.
    const store = createProviderStore(adapter, createWebLocksProviderLock(null));
    await expect(store.setSecret('custom', 'sk-x')).rejects.toThrow(
      'provider-mutation-lock-unavailable',
    );
    expect(memory[secretStorageKey('custom')]).toBeUndefined();
  });
});


it('persists protocol compatibility edits without deleting or exposing the existing credential', async () => {
  const p = { ...createDeepSeekPreset(), id: 'custom-compat' };
  const { store, memory } = memoryStore();
  await store.upsert(p);
  await store.setSecret(p.id, 'synthetic-credential');
  const before = await store.getCredentialRecord(p.id);
  await store.upsert({ ...p, compat: { stream: true, jsonMode: false } });
  expect(await store.getCredentialRecord(p.id)).toEqual(before);
  expect((await store.list()).find(r => r.id === p.id)?.compat).toEqual({ stream: true, jsonMode: false });
  expect(JSON.stringify(memory[PROVIDER_PROFILES_KEY])).not.toContain('synthetic-credential');
});
