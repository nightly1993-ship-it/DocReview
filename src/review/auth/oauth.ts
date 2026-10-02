/**
 * Generic OAuth 2.0 authorization-code + PKCE helpers. Provider-specific
 * endpoints come from the profile; this module does not hard-code vendors.
 */

export async function createPkcePair(): Promise<{
  verifier: string;
  challenge: string;
  state: string;
}> {
  const verifier = randomUrlSafe(32);
  const state = randomUrlSafe(16);
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(verifier),
  );
  const challenge = base64Url(new Uint8Array(digest));
  return { verifier, challenge, state };
}

export function buildAuthorizeUrl(input: {
  authorizeUrl: string;
  clientId: string;
  redirectUri: string;
  scopes: string;
  state: string;
  challenge: string;
}): string {
  const url = new URL(input.authorizeUrl);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', input.clientId);
  url.searchParams.set('redirect_uri', input.redirectUri);
  url.searchParams.set('state', input.state);
  url.searchParams.set('code_challenge', input.challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  if (input.scopes.length > 0) url.searchParams.set('scope', input.scopes);
  return url.toString();
}

export function parseRedirectCode(
  redirectUrl: string,
  expectedState: string,
): { ok: true; code: string } | { ok: false; error: string } {
  let url: URL;
  try {
    url = new URL(redirectUrl);
  } catch {
    return { ok: false, error: '回调地址无效。' };
  }
  const state = url.searchParams.get('state') ?? '';
  if (state !== expectedState) return { ok: false, error: 'OAuth state 不匹配。' };
  const err = url.searchParams.get('error');
  if (err !== null) {
    const safe = ['access_denied', 'temporarily_unavailable', 'server_error'].includes(err)
      ? err
      : 'oauth-error';
    return { ok: false, error: safe };
  }
  const code = url.searchParams.get('code');
  if (code === null || code.length === 0) return { ok: false, error: '回调未带上 code。' };
  return { ok: true, code };
}

export function buildTokenBody(input: {
  code: string;
  redirectUri: string;
  clientId: string;
  verifier: string;
}): string {
  const params = new URLSearchParams();
  params.set('grant_type', 'authorization_code');
  params.set('code', input.code);
  params.set('redirect_uri', input.redirectUri);
  params.set('client_id', input.clientId);
  params.set('code_verifier', input.verifier);
  return params.toString();
}

export function readAccessToken(bodyText: string): string | null {
  const parsed = readOAuthTokenResponse(bodyText);
  return parsed === null ? null : parsed.access;
}

export interface OAuthTokenResponse {
  access: string;
  refresh?: string;
  expires?: number;
}

/** Refreshed tokens within this margin of expiry are rejected before use. */
export const OAUTH_EXPIRY_REJECT_SLACK_MS = 60_000;

/** Safety lead baked into the persisted expiry so refresh happens early. */
export const OAUTH_EXPIRY_LEAD_MS = 5 * 60_000;

export function readOAuthTokenResponse(
  bodyText: string,
  nowMs = Date.now(),
): OAuthTokenResponse | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }
  const record = parsed as Record<string, unknown>;
  const access = record.access_token;
  if (typeof access !== 'string' || access.trim().length === 0) return null;
  const refresh = record.refresh_token;
  const expiresIn = record.expires_in;
  const created = record.created_at;
  let expires: number | undefined;
  if (expiresIn !== undefined) {
    // Strict expiry: when provided it must be a finite positive number of
    // seconds. A malformed/negative/NaN expiry fails the whole response.
    if (typeof expiresIn !== 'number' || !Number.isFinite(expiresIn) || expiresIn <= 0) {
      return null;
    }
    const base =
      typeof created === 'number' && Number.isFinite(created) && created > 0
        ? created * 1000
        : nowMs;
    expires = base + expiresIn * 1000 - OAUTH_EXPIRY_LEAD_MS;
    // Reject tokens that are already dead or inside the safety margin.
    if (expires <= nowMs + OAUTH_EXPIRY_REJECT_SLACK_MS) return null;
  }
  return {
    access: access.trim(),
    ...(typeof refresh === 'string' && refresh.trim().length > 0
      ? { refresh: refresh.trim() }
      : {}),
    ...(expires !== undefined ? { expires } : {}),
  };
}

export function buildRefreshTokenBody(input: {
  refreshToken: string;
  clientId: string;
}): string {
  const params = new URLSearchParams();
  params.set('grant_type', 'refresh_token');
  params.set('refresh_token', input.refreshToken);
  params.set('client_id', input.clientId);
  return params.toString();
}

function randomUrlSafe(bytes: number): string {
  const buffer = new Uint8Array(bytes);
  crypto.getRandomValues(buffer);
  return base64Url(buffer);
}

function base64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}
