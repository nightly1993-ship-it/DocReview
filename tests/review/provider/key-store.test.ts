import { describe, expect, it } from 'vitest';

import {
  createKeyStore,
  DEEPSEEK_KEY_STORAGE_KEY,
  maskKey,
  type LocalStorageAdapter,
} from '../../../src/review/provider/key-store';

function createFakeStorage() {
  const store = new Map<string, unknown>();
  const storage: LocalStorageAdapter = {
    async get(key) {
      return { [key]: store.get(key) };
    },
    async set(values) {
      for (const [key, value] of Object.entries(values)) {
        store.set(key, value);
      }
    },
    async remove(key) {
      store.delete(key);
    },
  };
  return { storage, store };
}

describe('key store (local storage only)', () => {
  it('returns null when no key is stored and true from hasKey once set', async () => {
    const { storage, store } = createFakeStorage();
    const keyStore = createKeyStore(storage);

    expect(await keyStore.getKey()).toBeNull();
    expect(await keyStore.hasKey()).toBe(false);

    await keyStore.setKey('  sk-1234567890  ');
    expect(store.get(DEEPSEEK_KEY_STORAGE_KEY)).toBe('sk-1234567890');
    expect(await keyStore.getKey()).toBe('sk-1234567890');
    expect(await keyStore.hasKey()).toBe(true);
  });

  it('ignores empty/whitespace-only keys and never writes them', async () => {
    const { storage, store } = createFakeStorage();
    const keyStore = createKeyStore(storage);

    await keyStore.setKey('   ');
    expect(store.size).toBe(0);
    expect(await keyStore.hasKey()).toBe(false);
  });

  it('clears the key', async () => {
    const { storage } = createFakeStorage();
    const keyStore = createKeyStore(storage);

    await keyStore.setKey('sk-abc');
    expect(await keyStore.hasKey()).toBe(true);
    await keyStore.clearKey();
    expect(await keyStore.hasKey()).toBe(false);
    expect(await keyStore.getKey()).toBeNull();
  });

  it('treats non-string stored values as absent', async () => {
    const storage: LocalStorageAdapter = {
      async get(key) {
        return { [key]: 12345 };
      },
      async set() {},
      async remove() {},
    };
    const keyStore = createKeyStore(storage);
    expect(await keyStore.getKey()).toBeNull();
    expect(await keyStore.hasKey()).toBe(false);
  });
});

describe('maskKey', () => {
  it('masks long keys to first and last four characters', () => {
    expect(maskKey('sk-abcdefghij1234')).toBe('sk-a…1234');
  });

  it('collapses very short keys to stars', () => {
    expect(maskKey('short')).toBe('****');
    expect(maskKey('12345678')).toBe('****');
  });
});
