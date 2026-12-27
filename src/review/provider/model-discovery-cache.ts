import { parseListModelsResponse } from '../messages';
import { DISCOVERY_FAILURE_MESSAGES, type DiscoveryFailure } from './model-discovery';

export type CachedModels = { value: NonNullable<ReturnType<typeof parseListModelsResponse>> | null; at: number; error?: DiscoveryFailure; unchanged?: boolean };
interface Entry { key: string; result?: CachedModels; lastModels?: string; pending?: Promise<CachedModels | undefined> }

export function parseDiscoveryFailure(raw: unknown): DiscoveryFailure {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return 'response-invalid';
  const fields = Object.getOwnPropertyDescriptors(raw);
  if (Reflect.ownKeys(fields).some(k => typeof k !== 'string' || !['ok', 'error', 'detail'].includes(k)
    || !Object.hasOwn(fields[k]!, 'value')) || fields.ok?.value !== false) return 'response-invalid';
  const code: unknown = fields.detail?.value ?? fields.error?.value;
  return typeof code === 'string' && Object.hasOwn(DISCOVERY_FAILURE_MESSAGES, code)
    ? code as DiscoveryFailure : 'response-invalid';
}

/** Settings-page memory only. Keys contain public auth bindings/generations, never secrets. */
export function createModelDiscoveryCache(fetchModels: (id: string) => Promise<unknown>, now = Date.now) {
  const entries = new Map<string, Entry>();
  const queue: (() => void)[] = [];
  let active = 0;
  const run = async <T>(job: () => Promise<T>): Promise<T> => {
    if (active >= 2) await new Promise<void>(resolve => queue.push(resolve));
    else active++;
    try { return await job(); }
    finally { const next = queue.shift(); if (next) next(); else active--; }
  };
  return {
    sync(keys: ReadonlyMap<string, string>, rotating?: ReadonlySet<string>): string[] {
      const invalidated: string[] = [];
      for (const [id, entry] of entries) {
        const key = keys.get(id);
        if (key === entry.key) continue;
        // Preserve only the outstanding OAuth request across the settings
        // reload. Its reply still needs the actual generation check in App.
        if (rotating?.has(id)) {
          // nextGen and the credential write are separate storage events.
          // In between, a matching connection may temporarily be absent.
          if (key !== undefined) entry.key = key;
          delete entry.result;
          delete entry.lastModels;
          continue;
        }
        entries.delete(id);
        invalidated.push(id);
      }
      for (const [id, key] of keys) if (!entries.has(id)) entries.set(id, { key });
      return invalidated;
    },
    clear() { entries.clear(); },
    /** Seeds the last known list (e.g. restored from storage) so the next refresh can report “no change”. */
    remember(id: string, key: string, models: readonly { id: string; label: string }[]) {
      const entry = entries.get(id);
      if (entry && entry.key === key && entry.lastModels === undefined) entry.lastModels = JSON.stringify(models);
    },
    /** Updates a cached entry's binding key after a same-account token refresh (A-21). */
    rekey(id: string, key: string) {
      const entry = entries.get(id);
      if (entry) entry.key = key;
    },
    invalidate(id: string) {
      const entry = entries.get(id);
      if (entry) entries.set(id, { key: entry.key });
    },
    load(id: string, force = false): Promise<CachedModels | undefined> {
      const entry = entries.get(id);
      if (!entry) return Promise.resolve(undefined);
      if (entry.pending) return entry.pending;
      if (!force && entry.result && now() - entry.result.at < (entry.result.value ? 300_000 : 30_000)) {
        return Promise.resolve(entry.result);
      }
      const pending = run(async () => {
        if (entries.get(id) !== entry) return undefined;
        let value: CachedModels['value'];
        let error: DiscoveryFailure | undefined;
        try {
          const raw = await fetchModels(id);
          value = parseListModelsResponse(raw);
          if (!value) error = parseDiscoveryFailure(raw);
        } catch { value = null; error = 'transport-failed'; }
        if (entries.get(id) !== entry) return undefined;
        const models = value ? JSON.stringify(value.models) : undefined;
        const unchanged = models !== undefined && models === entry.lastModels;
        if (models !== undefined) entry.lastModels = models;
        entry.result = { value, at: now(), ...(error ? { error } : {}), ...(value ? { unchanged } : {}) };
        return entry.result;
      }).finally(() => { if (entry.pending === pending) delete entry.pending; });
      entry.pending = pending;
      return pending;
    },
  };
}
