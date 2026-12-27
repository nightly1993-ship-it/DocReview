/**
 * Restricts extension storage to trusted contexts (Background, Popup, Options).
 *
 * `storage.local` holds provider profiles, API keys and OAuth tokens. Chrome
 * exposes it to content scripts by default; content scripts share the OA page's
 * renderer, so they are treated as a lower-trust context. The sidebar never
 * reads storage (it asks the Background), so `TRUSTED_CONTEXTS` costs nothing.
 *
 * Called on every service-worker start. Feature-detected: a host without
 * `setAccessLevel` on this area (not Chrome 111+, the manifest minimum) keeps
 * its default. A browser that rejects the call is handled by
 * `createStorageRestriction`, which refuses writes until it succeeds.
 */
export interface AccessLevelStorageArea {
  setAccessLevel?: (options: { accessLevel: 'TRUSTED_CONTEXTS' }) => Promise<void>;
}

export type StorageAccessResult = 'restricted' | 'unsupported' | 'failed';

export async function restrictStorageToTrustedContexts(
  area: AccessLevelStorageArea | undefined,
): Promise<StorageAccessResult> {
  if (area === undefined || typeof area.setAccessLevel !== 'function') {
    return 'unsupported';
  }
  try {
    await area.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
    return 'restricted';
  } catch {
    return 'failed';
  }
}

/**
 * Audit A-06: every write to `storage.local` (profiles, keys, OAuth tokens)
 * first makes sure the restriction is in place. A rejected call refuses that
 * write and is retried on the next one; a success is remembered for the life
 * of the context.
 */
export function createStorageRestriction(
  area: AccessLevelStorageArea | undefined,
): () => Promise<void> {
  let restricted: Promise<StorageAccessResult> | null = null;
  return async () => {
    restricted ??= restrictStorageToTrustedContexts(area);
    const result = await restricted;
    if (result !== 'failed') return;
    restricted = null;
    throw new Error('storage-unprotected');
  };
}
