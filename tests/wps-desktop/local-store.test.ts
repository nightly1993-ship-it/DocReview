import { describe, expect, it } from 'vitest';

import { defaultDesktopModelSettings, isDesktopModelSettings } from '../../wps-desktop/src/model/desktop-reviewer';
import { loadModelSettings, LocalCredential, saveModelSettings } from '../../wps-desktop/src/model/local-store';

function memoryStorage(): Storage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    get length() { return data.size; },
    clear: () => data.clear(),
    getItem: (key: string) => data.get(key) ?? null,
    key: (index: number) => [...data.keys()][index] ?? null,
    removeItem: (key: string) => { data.delete(key); },
    setItem: (key: string, value: string) => { data.set(key, value); },
  };
}

describe('LocalCredential', () => {
  it('keeps the key on this machine for the next pane, one entry per vendor', () => {
    const store = memoryStorage();
    new LocalCredential('deepseek', store).set('  sk-test-deepseek  ');
    new LocalCredential('openai', store).set('sk-test-openai');
    expect(new LocalCredential('deepseek', store).get()).toBe('sk-test-deepseek');
    expect(new LocalCredential('openai', store).get()).toBe('sk-test-openai');
  });

  it('forgets only its own vendor on clear, and treats a blank value as clear', () => {
    const store = memoryStorage();
    const deepseek = new LocalCredential('deepseek', store);
    deepseek.set('sk-test-deepseek');
    new LocalCredential('openai', store).set('sk-test-openai');
    deepseek.clear();
    expect(new LocalCredential('deepseek', store).has()).toBe(false);
    expect(new LocalCredential('openai', store).get()).toBe('sk-test-openai');
    const openai = new LocalCredential('openai', store);
    openai.set('   ');
    expect(new LocalCredential('openai', store).has()).toBe(false);
  });

  it('still works for the session when storage fails or holds junk', () => {
    const broken = { ...memoryStorage(), getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } } as Storage;
    const credential = new LocalCredential('deepseek', broken);
    credential.set('sk-test');
    expect(credential.get()).toBe('sk-test');
    const junk = memoryStorage();
    junk.setItem('docreview_desktop_keys_v1', '{"deepseek": 42}');
    expect(new LocalCredential('deepseek', junk).has()).toBe(false);
    expect(new LocalCredential('deepseek', null).has()).toBe(false);
  });
});

describe('model settings', () => {
  it('restores a saved choice and falls back when it no longer fits the catalog', () => {
    const store = memoryStorage();
    const fallback = defaultDesktopModelSettings();
    expect(loadModelSettings(fallback, isDesktopModelSettings, store)).toEqual(fallback);
    const chosen = { ...fallback, thinking: 'none' as const };
    saveModelSettings(chosen, store);
    expect(loadModelSettings(fallback, isDesktopModelSettings, store)).toEqual(chosen);
    saveModelSettings({ model: 'gone-model', thinking: 'none' }, store);
    expect(loadModelSettings(fallback, isDesktopModelSettings, store)).toEqual(fallback);
  });
});
