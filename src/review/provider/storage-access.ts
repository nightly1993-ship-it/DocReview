/**
 * Restricts extension storage to trusted contexts (Background, Popup, Options).
 *
 * `storage.local` holds provider profiles, API keys and OAuth tokens. Chrome
 * exposes it to content scripts by default; content scripts share the OA page's
 * renderer, so they are treated as a lower-trust context. The sidebar never
 * reads storage (it asks the Background), so `TRUSTED_CONTEXTS` costs nothing.
 *
 * Called on every service-worker start. Feature-detected and best-effort: an
 * older Chrome without `setAccessLevel` on this area keeps its default.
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
