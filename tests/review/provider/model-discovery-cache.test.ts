import { describe, expect, it, vi } from 'vitest';
import { createModelDiscoveryCache } from '../../../src/review/provider/model-discovery-cache';
const result = { ok: true, models: [{ id: 'synthetic', label: 'Synthetic' }] };
describe('settings model discovery cache', () => {
  it('reuses unchanged suppliers, merges pending refreshes and respects TTL/manual refresh', async () => {
    let now = 0;
    const fetch = vi.fn(async () => result);
    const cache = createModelDiscoveryCache(fetch, () => now);
    cache.sync(new Map([['a', 'binding-1'], ['b', 'binding-2']]));
    await Promise.all([cache.load('a'), cache.load('a', true), cache.load('b')]);
    expect(fetch).toHaveBeenCalledTimes(2);
    cache.sync(new Map([['a', 'binding-1'], ['b', 'binding-2']]));
    await Promise.all([cache.load('a'), cache.load('b')]);
    expect(fetch).toHaveBeenCalledTimes(2);
    await cache.load('a', true); expect(fetch).toHaveBeenCalledTimes(3);
    now = 300_001; await cache.load('a'); expect(fetch).toHaveBeenCalledTimes(4);
    expect(cache.sync(new Map([['a', 'new-generation'], ['b', 'binding-2']]))).toEqual(['a']);
    await Promise.all([cache.load('a'), cache.load('b')]);
    expect(fetch).toHaveBeenCalledTimes(6); // B also expired, independently.
    cache.invalidate('a');
    await cache.load('a', true); expect(fetch).toHaveBeenCalledTimes(7);
    await cache.load('b'); expect(fetch).toHaveBeenCalledTimes(7);
  });
  it('limits concurrency to two and never accepts invalidated pending/queued results', async () => {
    const resolve: ((v: unknown) => void)[] = [];
    let active = 0, peak = 0;
    const fetch = vi.fn(() => { active++; peak = Math.max(peak, active);
      return new Promise<unknown>(done => resolve.push(value => { active--; done(value); })); });
    const cache = createModelDiscoveryCache(fetch);
    cache.sync(new Map([['a', '1'], ['b', '1'], ['c', '1']]));
    const a = cache.load('a'), b = cache.load('b'), c = cache.load('c');
    expect(fetch).toHaveBeenCalledTimes(2);
    cache.sync(new Map([['a', '2'], ['b', '1']]));
    resolve[0]!(result); expect(await a).toBeUndefined();
    expect(await c).toBeUndefined();
    resolve[1]!(result); expect((await b)?.value).toEqual(result);
    expect(peak).toBe(2); expect(fetch).toHaveBeenCalledTimes(2);
  });
  it('A-21: keeps the request across the gap between reserving and writing the new generation', async () => {
    let done!: (reply: unknown) => void;
    const cache = createModelDiscoveryCache(() => new Promise(resolve => { done = resolve; }));
    cache.sync(new Map([['a', 'old']]));
    const refresh = cache.load('a', true);
    const rotating = new Set(['a']);
    expect(cache.sync(new Map(), rotating)).toEqual([]);
    expect(cache.sync(new Map([['a', 'new']]), rotating)).toEqual([]);
    const reply = { ...result, credentialGeneration: 2 };
    done(reply);
    expect((await refresh)?.value).toEqual(reply);
    expect(cache.sync(new Map([['a', 'new']]))).toEqual([]);
    expect(cache.sync(new Map())).toEqual(['a']);
  });

  it('reports “no change” on the first manual refresh after a list was restored from storage', async () => {
    const cache = createModelDiscoveryCache(async () => result);
    cache.sync(new Map([['a', 'binding-1']]));
    cache.remember('a', 'other-binding', result.models);
    expect((await cache.load('a', true))?.unchanged).toBe(false);
    cache.invalidate('a');
    cache.remember('a', 'binding-1', result.models);
    expect((await cache.load('a', true))?.unchanged).toBe(true);
  });
});
