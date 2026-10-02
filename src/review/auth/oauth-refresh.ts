/**
 * Testable OAuth refresh decision. The Background owns the redirect-locked
 * token transport; this module keeps the policy (expiry → refresh → rotate)
 * pure enough to unit test without a browser.
 *
 * Rules:
 * - Not known-expired: use the stored access token as-is.
 * - Known-expired with a refresh token: POST a refresh grant; on success the
 *   returned access token replaces the stored one, and a returned refresh
 *   token is rotated (when the provider omits it, the old one is preserved).
 * - Known-expired with no refresh token: fail closed (never reuse an expired
 *   access token).
 */

import type { ProviderProfile } from '../provider/provider-profile';
import type { StoredCredential } from '../provider/provider-store';
import {
  buildRefreshTokenBody,
  readOAuthTokenResponse,
  type OAuthTokenResponse,
} from './oauth';
import { readOpenAiCodexTokenResponse } from './device-auth';

export interface PostTokenResult {
  status: number;
  bodyText: string;
}

export interface OAuthRefreshDeps {
  /** Returns true when the rotated/refreshed access was persisted. */
  updateOAuthAccess(
    id: string,
    access: string,
    expires: number | undefined,
    expectedBinding: string,
    expectedGeneration: number,
    refresh?: string,
    accountId?: string,
  ): Promise<boolean>;
}

/** Millisecond slack so a token is refreshed slightly before it truly expires. */
export const EXPIRY_SLACK_MS = 60_000;

type RefreshResult = { secret: string; accountId?: string } | null;
// Only in-flight work is shared. Clear/login still wins through the store's
// generation check; completed credentials are never cached here.
const inFlight = new WeakMap<OAuthRefreshDeps, Map<string, Promise<RefreshResult>>>();

export function maybeRefreshOAuth(
  deps: OAuthRefreshDeps,
  profile: ProviderProfile,
  credential: StoredCredential,
  nowMs: number,
  postToken: (url: string, body: string) => Promise<PostTokenResult>,
): Promise<RefreshResult> {
  let pending = inFlight.get(deps);
  if (!pending) { pending = new Map(); inFlight.set(deps, pending); }
  const key = JSON.stringify([profile.id, credential.binding, credential.generation]);
  const existing = pending.get(key);
  if (existing) return existing;
  const promise = refreshOAuth(deps, profile, credential, nowMs, postToken)
    .finally(() => { if (pending.get(key) === promise) pending.delete(key); });
  pending.set(key, promise);
  return promise;
}

async function refreshOAuth(
  deps: OAuthRefreshDeps,
  profile: ProviderProfile,
  credential: StoredCredential,
  nowMs: number,
  postToken: (url: string, body: string) => Promise<PostTokenResult>,
): Promise<{ secret: string; accountId?: string } | null> {
  const knownExpired =
    credential.expires !== undefined && credential.expires <= nowMs + EXPIRY_SLACK_MS;

  if (!knownExpired) {
    return {
      secret: credential.value,
      ...(credential.accountId !== undefined ? { accountId: credential.accountId } : {}),
    };
  }

  if (typeof credential.refresh !== 'string' || credential.refresh.length === 0) {
    // Known-expired and no way to refresh: never reuse the expired access.
    return null;
  }

  let response: PostTokenResult;
  try {
    response = await postToken(
      profile.tokenUrl,
      buildRefreshTokenBody({
        refreshToken: credential.refresh,
        clientId: profile.clientId,
      }),
    );
  } catch {
    return null;
  }
  if (response.status !== 200) return null;

  const tokens =
    profile.authDriver === 'openai-codex-device'
      ? readOpenAiCodexTokenResponse(response.bodyText, nowMs)
      : readOAuthTokenResponse(response.bodyText, nowMs);
  if (tokens === null) return null;

  const accountId =
    profile.authDriver === 'openai-codex-device'
      ? (tokens as OAuthTokenResponse & { accountId: string }).accountId
      : undefined;
  const persisted = await deps.updateOAuthAccess(
    profile.id,
    tokens.access,
    tokens.expires,
    credential.binding,
    credential.generation,
    tokens.refresh,
    accountId,
  );
  if (!persisted) return null;
  return {
    secret: tokens.access,
    ...(accountId !== undefined ? { accountId } : {}),
  };
}
