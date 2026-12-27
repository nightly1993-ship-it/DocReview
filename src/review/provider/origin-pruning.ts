/**
 * Runtime host-permission hygiene (⑦): optional origins are granted per exact
 * provider origin at use time; once no saved profile needs an origin any more
 * (profile deleted, base URL changed), the grant is revoked.
 *
 * Fail-safe rules — when in doubt, revoke nothing:
 * - the required set is the union over ALL saved profiles (shared origins
 *   stay), covering API, OAuth authorize/token, Device Code and model
 *   discovery URLs;
 * - unreadable or partially invalid profile storage skips the run;
 * - a pending Device Code / OAuth authorization skips the run;
 * - origins granted in the last few minutes are protected (permission is
 *   requested before the profile is saved; a failed save keeps the grant
 *   until a later run);
 * - fixed manifest host_permissions and any wildcard grant (e.g. a user's
 *   "on all sites" choice) are never touched — only exact single origins.
 */
import { deviceAuthUrls } from '../auth/device-auth';
import { CODEX_MODELS_URL, XAI_MODELS_URL, configuredModelsUrl } from './model-discovery';
import { originPatternFromUrl, type ProviderProfile } from './provider-profile';

/** Grace period protecting freshly granted origins (grant → save gap, in-flight login). */
export const ORIGIN_GRANT_GRACE_MS = 10 * 60_000;

/** Every network URL a saved profile may use at runtime. */
export function requiredUrlsForProfile(profile: ProviderProfile): string[] {
  const urls = [profile.baseUrl];
  if (profile.authDriver === 'oauth-pkce') urls.push(profile.authorizeUrl, profile.tokenUrl);
  urls.push(...deviceAuthUrls(profile));
  const models =
    profile.authDriver === 'openai-codex-device' ? CODEX_MODELS_URL
      : profile.authDriver === 'xai-device' ? XAI_MODELS_URL
        : configuredModelsUrl(profile);
  if (models) urls.push(models);
  return urls;
}

export function requiredOrigins(profiles: readonly ProviderProfile[]): Set<string> {
  const origins = new Set<string>();
  for (const profile of profiles) {
    for (const url of requiredUrlsForProfile(profile)) {
      const origin = originPatternFromUrl(url);
      if (origin !== null) origins.add(origin);
    }
  }
  return origins;
}

/** `scheme://host[:port]/*` for exactly one origin — never a wildcard grant. */
export function isExactOriginPattern(pattern: string): boolean {
  return /^https?:\/\/[^*/\s]+\/\*$/u.test(pattern);
}

/** Chromium match patterns ignore port numbers: normalize `scheme://host:port/*` to `scheme://host/*`. */
function portlessOriginPattern(pattern: string): string | null {
  try {
    const url = new URL(pattern.slice(0, -1));
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    return `${url.protocol}//${url.hostname}/*`;
  } catch {
    return null;
  }
}

function expandWithPortless(patterns: Iterable<string>): Set<string> {
  const expanded = new Set<string>();
  for (const pattern of patterns) {
    expanded.add(pattern);
    const portless = portlessOriginPattern(pattern);
    if (portless !== null) expanded.add(portless);
  }
  return expanded;
}

export function originsToRevoke(input: {
  granted: readonly string[];
  required: ReadonlySet<string>;
  fixed: readonly string[];
  protectedOrigins: ReadonlySet<string>;
}): string[] {
  const keep = expandWithPortless([
    ...input.fixed,
    ...input.required,
    ...input.protectedOrigins,
  ]);
  return [...new Set(input.granted)].filter(
    (origin) => isExactOriginPattern(origin) && !keep.has(origin),
  );
}

export type PruneStatus = 'skipped-unreliable' | 'skipped-pending' | 'none' | 'removed' | 'failed';

export interface OriginPruneDeps {
  /** Saved profiles, or null when storage is unreadable/partially invalid. */
  readProfiles(): Promise<readonly ProviderProfile[] | null>;
  getGrantedOrigins(): Promise<readonly string[]>;
  fixedOrigins: readonly string[];
  /** Origins granted within the grace period. */
  recentGrants(): Promise<ReadonlySet<string>>;
  hasPendingAuthorization(): Promise<boolean>;
  removeOrigins(origins: readonly string[]): Promise<boolean>;
}

export async function pruneUnusedOrigins(
  deps: OriginPruneDeps,
): Promise<{ status: PruneStatus; removed: readonly string[] }> {
  try {
    if (await deps.hasPendingAuthorization()) return { status: 'skipped-pending', removed: [] };
    const profiles = await deps.readProfiles();
    if (profiles === null) return { status: 'skipped-unreliable', removed: [] };
    const revoke = originsToRevoke({
      granted: await deps.getGrantedOrigins(),
      required: requiredOrigins(profiles),
      fixed: deps.fixedOrigins,
      protectedOrigins: await deps.recentGrants(),
    });
    if (revoke.length === 0) return { status: 'none', removed: [] };
    // Re-check right before removing: an authorization may have started while
    // profiles/grants were being read.
    if (await deps.hasPendingAuthorization()) return { status: 'skipped-pending', removed: [] };
    const finalRecent = await deps.recentGrants();
    const stillRevoke = revoke.filter((origin) => !expandWithPortless(finalRecent).has(origin));
    if (stillRevoke.length === 0) return { status: 'none', removed: [] };
    return (await deps.removeOrigins(stillRevoke))
      ? { status: 'removed', removed: stillRevoke }
      : { status: 'failed', removed: [] };
  } catch {
    return { status: 'failed', removed: [] };
  }
}

/** Keeps only grants younger than the grace period; drops malformed entries. */
export function freshGrants(raw: unknown, now: number): Record<string, number> {
  const out: Record<string, number> = {};
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [origin, at] of Object.entries(raw as Record<string, unknown>)) {
    if (isExactOriginPattern(origin) && typeof at === 'number' && Number.isFinite(at) && now - at < ORIGIN_GRANT_GRACE_MS && at <= now + 60_000) {
      out[origin] = at;
    }
  }
  return out;
}
