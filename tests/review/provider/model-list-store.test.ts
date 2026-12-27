import { describe, expect, it } from 'vitest';
import type { LocalStorageAdapter } from '../../../src/review/provider/key-store';
import { createInMemoryProviderLock } from '../../../src/review/provider/provider-lock';
import { createModelListStore, MODEL_LIST_STORAGE_KEY } from '../../../src/review/provider/model-list-store';

function memoryStorage(initial: Record<string, unknown> = {}) {
  const bag: Record<string, unknown> = { ...initial };
  const adapter: LocalStorageAdapter = {
    get: async key => (Object.hasOwn(bag, key) ? { [key]: structuredClone(bag[key]) } : {}),
    set: async values => { Object.assign(bag, structuredClone(values)); },
    remove: async key => { delete bag[key]; },
  };
  return { bag, adapter };
}

const entry = (key: string, at = 1000) => ({ key, models: [{ id: 'doubao-seed-2.1-pro', label: 'Doubao Seed 2.1 Pro' }], at, pageCount: 1, truncated: false });

describe('saved model lists (manual refresh only)', () => {
  it('stores only id/label lists with public metadata and restores them for the same binding', async () => {
    const { bag, adapter } = memoryStorage();
    const store = createModelListStore(adapter);
    await store.save('preset-ark-coding-plan', entry('binding-1'));
    expect(Object.keys(bag)).toEqual([MODEL_LIST_STORAGE_KEY]);
    expect(JSON.stringify(bag)).not.toMatch(/secret|token|Bearer/iu);
    const restored = await store.loadMatching(new Map([['preset-ark-coding-plan', 'binding-1']]));
    expect(restored.get('preset-ark-coding-plan')).toEqual(entry('binding-1'));
  });

  it('drops lists of disconnected providers or another Key/account and removes the key when empty', async () => {
    const { bag, adapter } = memoryStorage();
    const store = createModelListStore(adapter);
    await store.save('a', entry('binding-a'));
    await store.save('b', entry('binding-b'));
    const restored = await store.loadMatching(new Map([['a', 'binding-a-new-generation']]));
    expect(restored.size).toBe(0);
    expect(bag).not.toHaveProperty(MODEL_LIST_STORAGE_KEY);
  });

  it('replaces a provider entry on the next manual refresh', async () => {
    const { adapter } = memoryStorage();
    const store = createModelListStore(adapter);
    await store.save('a', entry('binding-a', 1000));
    await store.save('a', { ...entry('binding-a', 2000), models: [{ id: 'glm-5.3', label: 'GLM-5.3' }] });
    const restored = await store.loadMatching(new Map([['a', 'binding-a']]));
    expect(restored.get('a')?.at).toBe(2000);
    expect(restored.get('a')?.models.map(m => m.id)).toEqual(['glm-5.3']);
  });

  it('ignores and cleans malformed or out-of-bounds stored data', async () => {
    const { bag, adapter } = memoryStorage({ [MODEL_LIST_STORAGE_KEY]: {
      a: { ...entry('binding-a'), extra: 'x' },
      b: { ...entry('binding-b'), models: [] },
      c: { ...entry('binding-c'), models: [{ id: 'x', label: 'y', raw: 'response' }] },
      d: { ...entry('binding-d'), pageCount: 9 },
      e: entry('binding-e'),
    } });
    const store = createModelListStore(adapter);
    const restored = await store.loadMatching(new Map(['a', 'b', 'c', 'd', 'e'].map(id => [id, `binding-${id}`])));
    expect([...restored.keys()]).toEqual(['e']);
    expect(Object.keys(bag[MODEL_LIST_STORAGE_KEY] as object)).toEqual(['e']);
    await store.save('f', { ...entry('binding-f'), at: Number.NaN });
    expect(Object.keys(bag[MODEL_LIST_STORAGE_KEY] as object)).toEqual(['e']);
  });

  it('serializes concurrent save calls so neither entry overwrites the other', async () => {
    const { bag } = memoryStorage();
    const slowAdapter: LocalStorageAdapter = {
      get: async key => {
        await new Promise(resolve => setTimeout(resolve, 10));
        return Object.hasOwn(bag, key) ? { [key]: structuredClone(bag[key]) } : {};
      },
      set: async values => { Object.assign(bag, structuredClone(values)); },
      remove: async key => { delete bag[key]; },
    };
    const store = createModelListStore(slowAdapter, createInMemoryProviderLock());
    await Promise.all([
      store.save('provider-a', entry('binding-a', 1000)),
      store.save('provider-b', entry('binding-b', 2000)),
    ]);
    const restored = await store.loadMatching(new Map([['provider-a', 'binding-a'], ['provider-b', 'binding-b']]));
    expect([...restored.keys()].sort()).toEqual(['provider-a', 'provider-b']);
  });
});
