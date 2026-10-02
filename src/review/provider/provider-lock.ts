/**
 * Cross-context serialization for provider/profile mutations.
 *
 * MV3 popup and Background both mutate chrome.storage.local through
 * ProviderStore. Both contexts share the Web Locks manager under the
 * extension origin, so one exclusive lock per provider id makes the
 * read-check-write of clear / login / refresh / upsert atomic across
 * contexts. The per-provider generation counter remains as a safety net, but
 * the lock is what prevents interleavings from racing storage.
 */

export interface ProviderMutationLock {
  withLock<T>(providerId: string, fn: () => Promise<T>): Promise<T>;
}

/**
 * Queue-based lock for unit tests and Node environments where
 * `navigator.locks` does not exist. Concurrent `withLock` calls for the same
 * provider id run strictly in submission order; a failed body never breaks
 * the queue.
 */
export function createInMemoryProviderLock(): ProviderMutationLock {
  const tails = new Map<string, Promise<unknown>>();
  return {
    withLock<T>(providerId: string, fn: () => Promise<T>): Promise<T> {
      const tail = tails.get(providerId) ?? Promise.resolve();
      const run = tail.then(fn, fn);
      const settle = run.then(
        () => undefined,
        () => undefined,
      );
      tails.set(providerId, settle);
      return run;
    },
  };
}

function defaultLockManager(): LockManager | undefined {
  if (typeof navigator === 'undefined' || navigator.locks === undefined) {
    return undefined;
  }
  return navigator.locks;
}

/** Sentinel so an explicitly passed `undefined` means "no lock manager". */
const DEFAULT_MANAGER: unique symbol = Symbol('default-lock-manager');

/**
 * Web Locks-backed lock used by the production Popup and Background. Fails
 * closed (throws) when the Lock Manager is unavailable so no mutation can
 * proceed without cross-context serialization.
 *
 * Omitted argument resolves to the ambient `navigator.locks`; an explicit
 * `undefined` (or a manager without `request`) always fails closed.
 */
export function createWebLocksProviderLock(
  lockManager: LockManager | null | typeof DEFAULT_MANAGER | undefined = DEFAULT_MANAGER,
): ProviderMutationLock {
  // Explicit `undefined` still triggers the JS default parameter, so tests and
  // callers that want "no manager" pass `null` instead.
  const resolved =
    lockManager === DEFAULT_MANAGER ? defaultLockManager() : lockManager === null ? undefined : lockManager;
  return {
    async withLock<T>(providerId: string, fn: () => Promise<T>): Promise<T> {
      if (resolved === undefined || typeof resolved.request !== 'function') {
        throw new Error('provider-mutation-lock-unavailable');
      }
      return resolved.request(
        `docreview-provider:${providerId}`,
        { mode: 'exclusive' },
        () => fn(),
      );
    },
  };
}
