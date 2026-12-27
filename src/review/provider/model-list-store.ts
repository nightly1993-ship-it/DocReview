/**
 * Last manually refreshed model list per connected provider (2.1.69, 用户要求：
 * 模型列表只手动更新，并记住上次的列表).
 *
 * Stored in `storage.local` only, under one key, and only the public catalog
 * shape the discovery runtime already returns: model id/label, page count,
 * truncation flag and the refresh time. No Key, token, request body or model
 * output is stored. Each entry carries the same public binding key the
 * settings page uses for its in-memory cache (auth binding, chat path,
 * credential generation); a different key means another account, Key or
 * endpoint, so the entry is dropped instead of being shown.
 */

import { parseListModelsResponse } from '../messages';
import type { DiscoveredModel } from './model-discovery';
import type { LocalStorageAdapter } from './key-store';
import {
  createWebLocksProviderLock,
  type ProviderMutationLock,
} from './provider-lock';

export const MODEL_LIST_STORAGE_KEY = 'providerModelLists' as const;
const MAX_ENTRIES = 64;
const MAX_KEY_LENGTH = 4096;
const MAX_PROVIDER_ID_LENGTH = 128;

export interface SavedModelList {
  key: string;
  models: readonly DiscoveredModel[];
  at: number;
  pageCount: number;
  truncated: boolean;
}

function parseEntry(raw: unknown): SavedModelList | null {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.some(k => !['key', 'models', 'at', 'pageCount', 'truncated'].includes(k))) return null;
  const { key, at } = record;
  if (typeof key !== 'string' || key.length === 0 || key.length > MAX_KEY_LENGTH) return null;
  if (typeof at !== 'number' || !Number.isFinite(at) || at <= 0) return null;
  // Reuse the runtime message validator so stored lists obey the same bounds.
  const parsed = parseListModelsResponse({
    ok: true, models: record.models, pageCount: record.pageCount, truncated: record.truncated,
  });
  if (parsed === null || parsed.pageCount === undefined || parsed.truncated === undefined) return null;
  return { key, models: parsed.models, at, pageCount: parsed.pageCount, truncated: parsed.truncated };
}

function parseAll(raw: unknown): Map<string, SavedModelList> {
  const out = new Map<string, SavedModelList>();
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    if (id.length === 0 || id.length > MAX_PROVIDER_ID_LENGTH || out.size >= MAX_ENTRIES) continue;
    const entry = parseEntry(value);
    if (entry) out.set(id, entry);
  }
  return out;
}

export interface ModelListStore {
  /**
   * Returns the saved lists whose binding key still matches `keys` and drops
   * every other entry (disconnected, another Key/account, malformed).
   */
  loadMatching(keys: ReadonlyMap<string, string>): Promise<ReadonlyMap<string, SavedModelList>>;
  save(providerId: string, entry: SavedModelList): Promise<void>;
}

export function createModelListStore(
  storage: LocalStorageAdapter,
  lock: ProviderMutationLock = createWebLocksProviderLock(),
): ModelListStore {
  const LOCK_ID = 'model-lists';
  async function read(): Promise<{ raw: unknown; lists: Map<string, SavedModelList> }> {
    const bag = await storage.get(MODEL_LIST_STORAGE_KEY);
    const raw = bag[MODEL_LIST_STORAGE_KEY];
    return { raw, lists: parseAll(raw) };
  }
  async function write(lists: ReadonlyMap<string, SavedModelList>): Promise<void> {
    if (lists.size === 0) {
      await storage.remove(MODEL_LIST_STORAGE_KEY);
      return;
    }
    await storage.set({ [MODEL_LIST_STORAGE_KEY]: Object.fromEntries(lists) });
  }
  return {
    async loadMatching(keys) {
      return lock.withLock(LOCK_ID, async () => {
        const { raw, lists } = await read();
        const kept = new Map([...lists].filter(([id, entry]) => keys.get(id) === entry.key));
        const storedCount = raw !== null && typeof raw === 'object' && !Array.isArray(raw)
          ? Object.keys(raw).length : raw === undefined ? 0 : 1;
        if (kept.size !== storedCount) await write(kept);
        return kept;
      });
    },
    async save(providerId, entry) {
      const checked = parseEntry(entry);
      if (checked === null || providerId.length === 0 || providerId.length > MAX_PROVIDER_ID_LENGTH) return;
      await lock.withLock(LOCK_ID, async () => {
        const { lists } = await read();
        lists.delete(providerId);
        if (lists.size >= MAX_ENTRIES) return;
        lists.set(providerId, checked);
        await write(lists);
      });
    },
  };
}
