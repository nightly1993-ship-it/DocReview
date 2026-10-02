import { parseListModelsResponse } from '../messages';

export type CachedModels = { value: NonNullable<ReturnType<typeof parseListModelsResponse>> | null; at: number };
interface Entry { key: string; result?: CachedModels; pending?: Promise<CachedModels | undefined> }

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
    sync(keys: ReadonlyMap<string, string>): string[] {
      const invalidated: string[] = [];
      for (const [id, entry] of entries) {
        if (keys.get(id) !== entry.key) { entries.delete(id); invalidated.push(id); }
      }
      for (const [id, key] of keys) if (!entries.has(id)) entries.set(id, { key });
      return invalidated;
    },
    clear() { entries.clear(); },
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
        try { value = parseListModelsResponse(await fetchModels(id)); } catch { value = null; }
        if (entries.get(id) !== entry) return undefined;
        entry.result = { value, at: now() };
        return entry.result;
      }).finally(() => { if (entry.pending === pending) delete entry.pending; });
      entry.pending = pending;
      return pending;
    },
  };
}
