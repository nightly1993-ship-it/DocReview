import { describe, expect, it, vi } from 'vitest';
import { createProviderStore } from '../../../src/review/provider/provider-store';
import { createDeepSeekPreset, authBindingOf, secretStorageKey } from '../../../src/review/provider/provider-profile';
import { createInMemoryProviderLock } from '../../../src/review/provider/provider-lock';

describe('batched settings snapshot', () => {
  it('uses two bulk reads and no migration locks after initialization for twelve profiles', async () => {
    const profiles = Array.from({ length: 12 }, (_, i) => ({ ...createDeepSeekPreset(), id: `synthetic-${i}` }));
    const memory: Record<string, unknown> = { providerProfiles: profiles, activeProviderId: profiles[0]!.id,
      modelOutputBudgetUpgradeV239: true };
    for (const profile of profiles) {
      memory[secretStorageKey(profile.id)] = { value: 'synthetic-private', binding: authBindingOf(profile), generation: 1 };
      memory[`providerSecretGen:${profile.id}`] = 1;
    }
    const get = vi.fn(async (key: string) => ({ [key]: memory[key] }));
    const getMany = vi.fn(async (keys: readonly string[]) => Object.fromEntries(keys.map(key => [key, memory[key]])));
    const lock = createInMemoryProviderLock(), withLock = vi.spyOn(lock, 'withLock');
    const store = createProviderStore({ get, getMany,
      set: async values => { Object.assign(memory, values); }, remove: async key => { delete memory[key]; } }, lock);
    await store.getSettingsSnapshot();
    get.mockClear(); getMany.mockClear(); withLock.mockClear();
    const snapshot = await store.getSettingsSnapshot();
    expect(snapshot.profiles).toHaveLength(12);
    expect(Object.keys(snapshot.connections)).toHaveLength(12);
    expect(get).not.toHaveBeenCalled(); expect(getMany).toHaveBeenCalledTimes(2);
    expect(withLock).not.toHaveBeenCalled();
    expect(JSON.stringify(snapshot)).not.toContain('synthetic-private');
    delete memory[secretStorageKey(profiles[0]!.id)];
    expect((await store.getSettingsSnapshot()).connections[profiles[0]!.id]).toBeUndefined();
    memory[`providerSecretGen:${profiles[1]!.id}`] = 2;
    expect((await store.getSettingsSnapshot()).connections[profiles[1]!.id]).toBeUndefined();
    // A storage change can invalidate initialization; lock-free fast path re-probes
    // without acquiring migration locks when all migrations are already complete,
    // and re-acquires locks when a migration marker is cleared.
    getMany.mockClear();
    store.invalidateInitialization(); await store.getSettingsSnapshot();
    expect(withLock).not.toHaveBeenCalled();
    expect(getMany).toHaveBeenCalledTimes(3);
    delete memory.modelOutputBudgetUpgradeV239;
    store.invalidateInitialization(); await store.getSettingsSnapshot();
    expect(withLock).toHaveBeenCalled();
  });
});
