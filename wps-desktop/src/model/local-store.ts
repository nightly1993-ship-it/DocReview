/**
 * What the task pane keeps on this machine between WPS sessions, in the add-in pages' localStorage.
 *
 * API keys: the user chose (2026-10-22) to keep them locally instead of entering them on every WPS
 * start. One entry per vendor, so vendors added later use the same place. Keys are only read to call
 * that vendor; they never go to diagnostics, PluginStorage, the document or any other destination.
 * The release add-in runs from local files, so other add-ins loaded from local files in WPS share this
 * storage; that is the accepted trade-off of not running a helper for the system keychain.
 * Model settings: the chosen model and thinking level, no secrets.
 * When storage is unavailable everything still works for the session, from memory.
 */

const KEYS_STORAGE_KEY = 'docreview_desktop_keys_v1';
const SETTINGS_STORAGE_KEY = 'docreview_desktop_model_settings_v1';

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function readJson(store: Storage | null, key: string): unknown {
  try {
    const raw = store?.getItem(key);
    return raw == null ? null : JSON.parse(raw);
  } catch {
    return null;
  }
}

function writeJson(store: Storage | null, key: string, value: unknown): void {
  try {
    store?.setItem(key, JSON.stringify(value));
  } catch {
    // Kept in memory only for this session.
  }
}

function keyMap(store: Storage | null): Record<string, string> {
  const value = readJson(store, KEYS_STORAGE_KEY);
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].length > 0));
}

/** The API key of one vendor, saved on this machine. */
export class LocalCredential {
  private secret: string | null;

  constructor(private readonly vendor: string, private readonly store: Storage | null = storage()) {
    this.secret = keyMap(store)[vendor] ?? null;
  }

  set(value: string): void {
    const trimmed = value.trim();
    if (trimmed.length === 0) {
      this.clear();
      return;
    }
    this.secret = trimmed;
    writeJson(this.store, KEYS_STORAGE_KEY, { ...keyMap(this.store), [this.vendor]: trimmed });
  }

  /** Forgets the key here and on disk. */
  clear(): void {
    this.secret = null;
    const rest = keyMap(this.store);
    delete rest[this.vendor];
    writeJson(this.store, KEYS_STORAGE_KEY, rest);
  }

  has(): boolean {
    return this.secret !== null;
  }

  get(): string | null {
    return this.secret;
  }
}

/** Saved model settings when they pass `valid`, otherwise `fallback`. */
export function loadModelSettings<T>(fallback: T, valid: (value: unknown) => value is T, store: Storage | null = storage()): T {
  const value = readJson(store, SETTINGS_STORAGE_KEY);
  return valid(value) ? value : fallback;
}

export function saveModelSettings(value: unknown, store: Storage | null = storage()): void {
  writeJson(store, SETTINGS_STORAGE_KEY, value);
}
