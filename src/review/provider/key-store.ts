/**
 * M3b BYOK key store. The user's DeepSeek API key is written only to
 * `chrome.storage.local` through an injected adapter (so tests can substitute
 * an in-memory fake). Never `storage.sync`. The key must never reach logs,
 * DOM text, error messages, or the content-script world.
 */

export const DEEPSEEK_KEY_STORAGE_KEY = 'deepseekApiKey' as const;

/** Minimal storage.local surface; tests inject a fake. */
export interface LocalStorageAdapter {
  get(key: string): Promise<Record<string, unknown>>;
  getMany?(keys: readonly string[]): Promise<Record<string, unknown>>;
  set(values: Record<string, unknown>): Promise<void>;
  remove(key: string): Promise<void>;
}

export interface KeyStore {
  getKey(): Promise<string | null>;
  setKey(key: string): Promise<void>;
  clearKey(): Promise<void>;
  hasKey(): Promise<boolean>;
}

export function createKeyStore(storage: LocalStorageAdapter): KeyStore {
  async function getKey(): Promise<string | null> {
    const entries = await storage.get(DEEPSEEK_KEY_STORAGE_KEY);
    const value = entries[DEEPSEEK_KEY_STORAGE_KEY];
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }

  async function setKey(key: string): Promise<void> {
    const trimmed = key.trim();
    if (trimmed.length === 0) return;
    await storage.set({ [DEEPSEEK_KEY_STORAGE_KEY]: trimmed });
  }

  async function clearKey(): Promise<void> {
    await storage.remove(DEEPSEEK_KEY_STORAGE_KEY);
  }

  return {
    getKey,
    setKey,
    clearKey,
    hasKey: async () => (await getKey()) !== null,
  };
}

/**
 * Masked form for UI display only. Never returns more than the first 4 and
 * last 4 characters; very short keys collapse to stars.
 */
export function maskKey(key: string): string {
  if (key.length <= 8) return '****';
  return `${key.slice(0, 4)}…${key.slice(-4)}`;
}
