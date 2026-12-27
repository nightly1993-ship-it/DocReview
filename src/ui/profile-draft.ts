import { authBindingOf, type ProviderProfile } from '../review/provider/provider-profile';

const EDITABLE_PROFILE_KEYS: readonly (keyof ProviderProfile)[] = [
  'name',
  'api',
  'baseUrl',
  'chatPath',
  'model',
  'authDriver',
  'apiKeyStyle',
  'thinkingFormat',
  'maxTokens',
  'authorizeUrl',
  'tokenUrl',
  'clientId',
  'scopes',
  'compat',
];

function compatEqual(
  a: ProviderProfile['compat'],
  b: ProviderProfile['compat'],
): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined) return false;
  const keysA = Object.keys(a) as (keyof NonNullable<ProviderProfile['compat']>)[];
  const keysB = Object.keys(b) as (keyof NonNullable<ProviderProfile['compat']>)[];
  if (keysA.length !== keysB.length) return false;
  return keysA.every((key) => Object.hasOwn(b, key) && a[key] === b[key]);
}

function fieldEqual<K extends keyof ProviderProfile>(
  key: K,
  a: ProviderProfile[K],
  b: ProviderProfile[K],
): boolean {
  if (key === 'compat') {
    return compatEqual(
      a as ProviderProfile['compat'],
      b as ProviderProfile['compat'],
    );
  }
  return a === b;
}

export interface ReconcileProfileDraftResult {
  readonly merged: ProviderProfile;
  readonly conflicts: (keyof ProviderProfile)[];
  readonly authBindingChanged: boolean;
}

/**
 * Three-way merge between the persisted profile loaded into this tab (`base`),
 * the user's current edits (`draft`), and the latest persisted profile (`latest`).
 * Unedited fields follow `latest` so concurrent changes in another settings tab
 * (such as selecting a different model) are never silently reverted on save.
 */
export function reconcileProfileDraft(
  base: ProviderProfile | null,
  draft: ProviderProfile,
  latest: ProviderProfile,
): ReconcileProfileDraftResult {
  if (base === null || base.id !== latest.id) {
    return {
      merged: latest,
      conflicts: [],
      authBindingChanged: authBindingOf(draft) !== authBindingOf(latest),
    };
  }
  const merged: ProviderProfile = { ...latest };
  const conflicts: (keyof ProviderProfile)[] = [];
  for (const key of EDITABLE_PROFILE_KEYS) {
    const localChanged = !fieldEqual(key, draft[key], base[key]);
    const remoteChanged = !fieldEqual(key, latest[key], base[key]);
    if (!localChanged) {
      assignField(merged, key, latest[key]);
    } else if (!remoteChanged) {
      assignField(merged, key, draft[key]);
    } else if (fieldEqual(key, draft[key], latest[key])) {
      assignField(merged, key, latest[key]);
    } else {
      assignField(merged, key, draft[key]);
      conflicts.push(key);
    }
  }
  return {
    merged,
    conflicts,
    authBindingChanged: authBindingOf(base) !== authBindingOf(latest),
  };
}

function assignField<K extends keyof ProviderProfile>(
  target: ProviderProfile,
  key: K,
  value: ProviderProfile[K],
): void {
  if (value === undefined) {
    delete target[key];
  } else {
    target[key] = value;
  }
}
