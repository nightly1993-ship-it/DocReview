import { readOAuthTokenResponse, type OAuthTokenResponse } from './oauth';
import { createInMemoryProviderLock } from '../provider/provider-lock';
import { authBindingOf, type ProviderProfile } from '../provider/provider-profile';
import type { ProviderStore } from '../provider/provider-store';
import type { RedirectLockedPostResult } from './redirect-locked-fetch';

export const OPENAI_CODEX_DEVICE = {
  profileId: 'preset-chatgpt-codex',
  driver: 'openai-codex-device' as const,
  clientId: 'app_EMoamEEZ73f0CkXaXp7hrann',
  scope: 'openid profile email offline_access',
  startUrl: 'https://auth.openai.com/api/accounts/deviceauth/usercode',
  pollUrl: 'https://auth.openai.com/api/accounts/deviceauth/token',
  tokenUrl: 'https://auth.openai.com/oauth/token',
  verificationUrl: 'https://auth.openai.com/codex/device',
  redirectUri: 'https://auth.openai.com/deviceauth/callback',
  timeoutMs: 15 * 60_000,
} as const;

export const XAI_DEVICE = {
  profileId: 'preset-supergrok',
  driver: 'xai-device' as const,
  clientId: 'b1a00492-073a-47ea-816f-4c329264a828',
  scope: 'openid profile email offline_access grok-cli:access api:access',
  startUrl: 'https://auth.x.ai/oauth2/device/code',
  pollUrl: 'https://auth.x.ai/oauth2/token',
  tokenUrl: 'https://auth.x.ai/oauth2/token',
  timeoutMs: 15 * 60_000,
} as const;

/**
 * Origins an xAI device pending's verification page may point at. xAI reports
 * `https://auth.x.ai/...`, `https://x.ai/...`, and the official device login
 * page `https://accounts.x.ai/...`; an arbitrary HTTPS URI is treated as
 * tampered and rejected. These origins are only used to open the verification
 * page from the panel — no token-bearing fetch ever targets them, and opening
 * a tab needs no host permission. Start/poll/token POSTs still go only to
 * auth.x.ai.
 */
export const XAI_VERIFICATION_ORIGINS = [
  XAI_DEVICE.startUrl,
  'https://x.ai',
  'https://accounts.x.ai',
] as const;

type DeviceDriver = typeof OPENAI_CODEX_DEVICE.driver | typeof XAI_DEVICE.driver;

export interface DeviceAuthStorage {
  get(key: string): Promise<Record<string, unknown>>;
  set(values: Record<string, unknown>): Promise<void>;
  remove(key: string): Promise<void>;
}

export interface DevicePostInput {
  url: string;
  headers: Readonly<Record<string, string>>;
  body: string;
  timeoutMs: number;
}

export type DevicePost = (input: DevicePostInput) => Promise<RedirectLockedPostResult>;

interface DevicePending {
  version: 1;
  profileId: string;
  driver: DeviceDriver;
  binding: string;
  generation: number;
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  expiresAt: number;
  intervalSeconds: number;
  nextPollAt: number;
}

export type DeviceStartResult =
  | {
      ok: true;
      status: 'pending';
      userCode: string;
      verificationUri: string;
      expiresAt: number;
      intervalSeconds: number;
    }
  | { ok: false; error: DeviceAuthError };

export type DevicePollResult =
  | { ok: true; status: 'pending'; retryAfterMs: number }
  | { ok: true; status: 'connected' }
  | { ok: false; error: DeviceAuthError };

/**
 * Read-only snapshot of an installed device flow for the Popup. It returns
 * only the UI fields a user needs to enter the code (userCode, the verified
 * verification page, and expiry/next-poll timing). It never returns the
 * deviceCode/device auth id, any token, binding, or generation, and it never
 * touches the network or polls for a token.
 */
export type DeviceStatusResult =
  | {
      ok: true;
      status: 'pending';
      userCode: string;
      verificationUri: string;
      expiresAt: number;
      retryAfterMs: number;
    }
  | { ok: false; error: DeviceAuthError };

export type DeviceAuthError =
  | 'profile-invalid'
  | 'transport-failed'
  | 'response-invalid'
  | 'authorization-denied'
  | 'expired'
  | 'binding-changed'
  | 'no-pending';

const PENDING_PREFIX = 'deviceAuthPending:';
const PENDING_KEYS = [
  'version',
  'profileId',
  'driver',
  'binding',
  'generation',
  'deviceCode',
  'userCode',
  'verificationUri',
  'expiresAt',
  'intervalSeconds',
  'nextPollAt',
] as const;

function pendingKey(profileId: string): string {
  return `${PENDING_PREFIX}${profileId}`;
}

function isPlainDataRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string') return false;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || !Object.hasOwn(descriptor, 'value')) return false;
  }
  return true;
}

function parsePending(value: unknown): DevicePending | null {
  if (!isPlainDataRecord(value)) return null;
  const keys = Reflect.ownKeys(value);
  if (keys.length !== PENDING_KEYS.length) return null;
  if (!PENDING_KEYS.every((key) => Object.hasOwn(value, key))) return null;
  if (
    value.version !== 1 ||
    typeof value.profileId !== 'string' ||
    value.profileId.length === 0 ||
    value.profileId.length > 128 ||
    (value.driver !== 'openai-codex-device' && value.driver !== 'xai-device') ||
    typeof value.binding !== 'string' ||
    value.binding.length === 0 ||
    value.binding.length > 4096 ||
    typeof value.generation !== 'number' ||
    !Number.isInteger(value.generation) ||
    value.generation < 1 ||
    typeof value.deviceCode !== 'string' ||
    value.deviceCode.length === 0 ||
    value.deviceCode.length > 4096 ||
    typeof value.userCode !== 'string' ||
    value.userCode.length === 0 ||
    value.userCode.length > 256 ||
    typeof value.verificationUri !== 'string' ||
    value.verificationUri.length > 2048 ||
    !isHttps(value.verificationUri) ||
    !isApprovedVerificationOrigin(value.driver, value.verificationUri) ||
    typeof value.expiresAt !== 'number' ||
    !Number.isFinite(value.expiresAt) ||
    typeof value.intervalSeconds !== 'number' ||
    !Number.isInteger(value.intervalSeconds) ||
    value.intervalSeconds < 1 ||
    value.intervalSeconds > 60 ||
    typeof value.nextPollAt !== 'number' ||
    !Number.isFinite(value.nextPollAt)
  ) {
    return null;
  }
  return value as unknown as DevicePending;
}

function isHttps(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

function hasOrigin(value: string, approvedUrl: string): boolean {
  try {
    return new URL(value).origin === new URL(approvedUrl).origin;
  } catch {
    return false;
  }
}

function hasAnyOrigin(value: string, approvedUrls: readonly string[]): boolean {
  try {
    const origin = new URL(value).origin;
    return approvedUrls.some((url) => new URL(url).origin === origin);
  } catch {
    return false;
  }
}

/**
 * A stored pending's verification page may only point at the approved origin
 * for its driver; an arbitrary HTTPS URI is treated as tampered and rejected.
 */
function isApprovedVerificationOrigin(
  driver: DeviceDriver,
  verificationUri: string,
): boolean {
  return driver === 'openai-codex-device'
    ? hasOrigin(verificationUri, OPENAI_CODEX_DEVICE.verificationUrl)
    : hasAnyOrigin(verificationUri, XAI_VERIFICATION_ORIGINS);
}

function configFor(profile: ProviderProfile) {
  if (
    profile.id === OPENAI_CODEX_DEVICE.profileId &&
    profile.authDriver === OPENAI_CODEX_DEVICE.driver &&
    profile.clientId === OPENAI_CODEX_DEVICE.clientId &&
    profile.scopes === OPENAI_CODEX_DEVICE.scope &&
    profile.tokenUrl === OPENAI_CODEX_DEVICE.tokenUrl &&
    profile.api === 'openai-codex-responses' &&
    profile.baseUrl === 'https://chatgpt.com/backend-api/codex' &&
    profile.chatPath === '/responses' &&
    profile.apiKeyStyle === 'bearer'
  ) {
    return OPENAI_CODEX_DEVICE;
  }
  if (
    profile.id === XAI_DEVICE.profileId &&
    profile.authDriver === XAI_DEVICE.driver &&
    profile.clientId === XAI_DEVICE.clientId &&
    profile.scopes === XAI_DEVICE.scope &&
    profile.tokenUrl === XAI_DEVICE.tokenUrl &&
    profile.baseUrl === 'https://api.x.ai/v1' &&
    profile.apiKeyStyle === 'bearer' &&
    ((profile.api === 'openai-responses' && profile.chatPath === '/responses') ||
      (profile.api === 'openai-completions' && profile.chatPath === '/chat/completions'))
  ) {
    return XAI_DEVICE;
  }
  return null;
}

/** Exact URLs whose origins the Popup must request before a built-in device flow. */
export function deviceAuthUrls(profile: ProviderProfile): readonly string[] {
  const config = configFor(profile);
  if (config === null) return [];
  return [config.startUrl, config.pollUrl, config.tokenUrl];
}

export function buildOpenAiDeviceStartBody(): string {
  return JSON.stringify({ client_id: OPENAI_CODEX_DEVICE.clientId });
}

export function buildOpenAiDevicePollBody(deviceAuthId: string, userCode: string): string {
  return JSON.stringify({ device_auth_id: deviceAuthId, user_code: userCode });
}

export function buildOpenAiDeviceTokenBody(
  authorizationCode: string,
  codeVerifier: string,
): string {
  const body = new URLSearchParams();
  body.set('grant_type', 'authorization_code');
  body.set('code', authorizationCode);
  body.set('redirect_uri', OPENAI_CODEX_DEVICE.redirectUri);
  body.set('client_id', OPENAI_CODEX_DEVICE.clientId);
  body.set('code_verifier', codeVerifier);
  return body.toString();
}

export function buildXaiDeviceStartBody(): string {
  const body = new URLSearchParams();
  body.set('client_id', XAI_DEVICE.clientId);
  body.set('scope', XAI_DEVICE.scope);
  // Approved Pi reference sends referrer=pi; without it xAI rejects the start
  // with `unauthorized` (detail response-invalid).
  body.set('referrer', 'pi');
  return body.toString();
}

export function buildXaiDevicePollBody(deviceCode: string): string {
  const body = new URLSearchParams();
  body.set('grant_type', 'urn:ietf:params:oauth:grant-type:device_code');
  body.set('client_id', XAI_DEVICE.clientId);
  body.set('device_code', deviceCode);
  return body.toString();
}

interface StartPayload {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  expiresIn: number;
  intervalSeconds: number;
}

function boundedInt(value: unknown, fallback: number, max: number): number | null {
  const candidate = value === undefined ? fallback : value;
  return typeof candidate === 'number' &&
    Number.isInteger(candidate) &&
    candidate > 0 &&
    candidate <= max
    ? candidate
    : null;
}

/**
 * Device start serializes `interval`/`expires_in` as numbers, but OpenAI and
 * xAI may report them as decimal-integer strings (e.g. "5"). interval 0 means
 * "as fast as possible" and is clamped to 1 second; expires_in never accepts
 * 0. Accept a bounded integer as a number or a clean decimal string
 * (surrounding whitespace tolerated) and reject negatives, decimals, NaN,
 * non-numeric garbage, and anything over the bound.
 */
function boundedIntString(
  value: unknown,
  fallback: number,
  max: number,
  clampZeroToOne: boolean,
): number | null {
  const candidate = value === undefined ? fallback : value;
  let parsed: number;
  if (typeof candidate === 'number') {
    parsed = candidate;
  } else if (typeof candidate === 'string') {
    const trimmed = candidate.trim();
    if (!/^\d+$/u.test(trimmed)) return null;
    parsed = Number(trimmed);
  } else {
    return null;
  }
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > max) return null;
  return clampZeroToOne ? (parsed === 0 ? 1 : parsed) : (parsed === 0 ? null : parsed);
}

/**
 * OpenAI accepts both `user_code` and its alias `usercode`. If both are
 * present they must agree, otherwise the start response fails closed. The
 * shared type/length limits are still applied to whichever value is used.
 */
function openAiUserCode(record: Record<string, unknown>): string | null {
  const primary = record.user_code;
  const alias = record.usercode;
  if (primary !== undefined && alias !== undefined && primary !== alias) {
    return null;
  }
  const userCode = primary === undefined ? alias : primary;
  return typeof userCode === 'string' &&
    userCode.length > 0 &&
    userCode.length <= 256
    ? userCode
    : null;
}

export function parseOpenAiDeviceStart(bodyText: string): StartPayload | null {
  const record = parseJsonRecord(bodyText);
  if (record === null) return null;
  const deviceCode = record.device_auth_id;
  const userCode = openAiUserCode(record);
  const expiresIn = boundedInt(record.expires_in, 900, 900);
  const intervalSeconds = boundedIntString(record.interval, 5, 60, true);
  const verification =
    typeof record.verification_uri === 'string'
      ? record.verification_uri
      : OPENAI_CODEX_DEVICE.verificationUrl;
  if (
    typeof deviceCode !== 'string' ||
    deviceCode.length === 0 ||
    userCode === null ||
    deviceCode.length > 4096 ||
    expiresIn === null ||
    intervalSeconds === null ||
    verification.length > 2048 ||
    !isHttps(verification) ||
    !hasOrigin(verification, OPENAI_CODEX_DEVICE.verificationUrl)
  ) {
    return null;
  }
  return { deviceCode, userCode, verificationUri: verification, expiresIn, intervalSeconds };
}

export function parseXaiDeviceStart(bodyText: string): StartPayload | null {
  const record = parseJsonRecord(bodyText);
  if (record === null) return null;
  const deviceCode = record.device_code;
  const userCode = record.user_code;
  // Prefer verification_uri_complete, but only when its origin is approved.
  // A disallowed complete (e.g. an off-origin redirect) must not discard a
  // legal verification_uri; if neither is approved the response fails closed.
  const complete =
    typeof record.verification_uri_complete === 'string'
      ? record.verification_uri_complete
      : null;
  const plain =
    typeof record.verification_uri === 'string' ? record.verification_uri : null;
  const verification =
    complete !== null &&
    isHttps(complete) &&
    hasAnyOrigin(complete, XAI_VERIFICATION_ORIGINS)
      ? complete
      : plain;
  const expiresIn = boundedIntString(record.expires_in, 900, 3600, false);
  const intervalSeconds = boundedIntString(record.interval, 5, 60, true);
  if (
    typeof deviceCode !== 'string' ||
    deviceCode.length === 0 ||
    typeof userCode !== 'string' ||
    userCode.length === 0 ||
    userCode.length > 256 ||
    deviceCode.length > 4096 ||
    typeof verification !== 'string' ||
    verification.length > 2048 ||
    !isHttps(verification) ||
    !hasAnyOrigin(verification, XAI_VERIFICATION_ORIGINS) ||
    expiresIn === null ||
    intervalSeconds === null
  ) {
    return null;
  }
  return { deviceCode, userCode, verificationUri: verification, expiresIn, intervalSeconds };
}

function parseJsonRecord(bodyText: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(bodyText);
    return isPlainDataRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function extractChatGptAccountId(accessToken: string): string | null {
  const parts = accessToken.split('.');
  const payload = parts[1];
  if (parts.length !== 3 || payload === undefined || payload.length === 0) return null;
  let decoded: string;
  try {
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
    decoded = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='));
  } catch {
    return null;
  }
  const record = parseJsonRecord(decoded);
  if (record === null) return null;
  const auth = record['https://api.openai.com/auth'];
  if (!isPlainDataRecord(auth)) return null;
  const accountId = auth.chatgpt_account_id;
  if (typeof accountId !== 'string') return null;
  const trimmed = accountId.trim();
  return trimmed.length > 0 &&
    trimmed.length <= 256 &&
    !/[\r\n]/u.test(trimmed)
    ? trimmed
    : null;
}

export function readOpenAiCodexTokenResponse(
  bodyText: string,
  nowMs = Date.now(),
): (OAuthTokenResponse & { accountId: string }) | null {
  const tokens = readOAuthTokenResponse(bodyText, nowMs);
  if (tokens === null) return null;
  const accountId = extractChatGptAccountId(tokens.access);
  return accountId === null ? null : { ...tokens, accountId };
}

function oauthError(bodyText: string): string {
  const record = parseJsonRecord(bodyText);
  return typeof record?.error === 'string' ? record.error : '';
}

export function createDeviceAuthCoordinator(input: {
  session: DeviceAuthStorage;
  providers: ProviderStore;
  post: DevicePost;
  /** Test seam; production always uses the live clock after every network await. */
  now?: () => number;
}) {
  interface StartAttempt {
    profileId: string;
    binding: string;
    generation: number;
    nonce: number;
  }

  // Device actions run only in Background, so an in-process per-profile lock
  // is sufficient to make session compare/remove and credential invalidation
  // one logical operation. Network awaits intentionally happen outside it so
  // cancel and a newer start can invalidate an in-flight request immediately.
  const pendingLock = createInMemoryProviderLock();
  const activeStarts = new Map<string, StartAttempt>();
  let nextStartNonce = 1;
  const clock = input.now ?? (() => Date.now());

  function samePending(left: DevicePending, right: DevicePending): boolean {
    return (
      left.profileId === right.profileId &&
      left.driver === right.driver &&
      left.binding === right.binding &&
      left.generation === right.generation &&
      left.deviceCode === right.deviceCode &&
      left.userCode === right.userCode
    );
  }

  function sameAttempt(left: StartAttempt, right: StartAttempt): boolean {
    return (
      left.profileId === right.profileId &&
      left.binding === right.binding &&
      left.generation === right.generation &&
      left.nonce === right.nonce
    );
  }

  async function readPendingLocked(profileId: string): Promise<DevicePending | null> {
    const key = pendingKey(profileId);
    const bag = await input.session.get(key);
    if (!Object.hasOwn(bag, key)) return null;
    const pending = parsePending(bag[key]);
    // A record whose profileId does not match the key it is stored under (or
    // that fails strict parsing) belongs to a wrong/tampered key: clean only
    // this key and fail closed, never another provider's pending.
    if (pending === null || pending.profileId !== profileId) {
      await input.session.remove(key);
      return null;
    }
    return pending;
  }

  async function removePendingIfSameLocked(expected: DevicePending): Promise<boolean> {
    const current = await readPendingLocked(expected.profileId);
    if (current === null || !samePending(current, expected)) return false;
    await input.session.remove(pendingKey(expected.profileId));
    return true;
  }

  async function invalidatePendingLocked(expected: DevicePending): Promise<void> {
    await input.providers.invalidateCredentialFlow(
      expected.profileId,
      expected.binding,
      expected.generation,
    );
    // Re-read after the local-storage await. Even if a newer start replaced
    // the session record, cleanup can remove only this exact device flow.
    await removePendingIfSameLocked(expected);
  }

  async function invalidateAttemptLocked(expected: StartAttempt): Promise<void> {
    const current = activeStarts.get(expected.profileId);
    if (current === undefined || !sameAttempt(current, expected)) return;
    await input.providers.invalidateCredentialFlow(
      expected.profileId,
      expected.binding,
      expected.generation,
    );
    const latest = activeStarts.get(expected.profileId);
    if (latest !== undefined && sameAttempt(latest, expected)) {
      activeStarts.delete(expected.profileId);
    }
  }

  async function invalidateCurrentFlowLocked(profileId: string): Promise<void> {
    const attempt = activeStarts.get(profileId);
    if (attempt !== undefined) await invalidateAttemptLocked(attempt);
    const pending = await readPendingLocked(profileId);
    if (pending !== null) await invalidatePendingLocked(pending);
  }

  async function currentStoreFlowError(
    profile: ProviderProfile,
    driver: DeviceDriver,
    binding: string,
    generation: number,
  ): Promise<DeviceAuthError | null> {
    if (authBindingOf(profile) !== binding || profile.authDriver !== driver) {
      return 'binding-changed';
    }
    const currentProfile = (await input.providers.list()).find(
      (item) => item.id === profile.id,
    );
    if (
      currentProfile === undefined ||
      authBindingOf(currentProfile) !== binding ||
      configFor(currentProfile)?.driver !== driver ||
      (await input.providers.getCredentialGeneration(profile.id)) !== generation
    ) {
      return 'binding-changed';
    }
    return null;
  }

  async function pendingFlowErrorLocked(
    profile: ProviderProfile,
    expected: DevicePending,
    nowMs: number,
  ): Promise<DeviceAuthError | null> {
    const current = await readPendingLocked(expected.profileId);
    if (current === null) return 'no-pending';
    if (!samePending(current, expected)) return 'binding-changed';
    if (nowMs >= expected.expiresAt) return 'expired';
    const storeError = await currentStoreFlowError(
      profile,
      expected.driver,
      expected.binding,
      expected.generation,
    );
    if (storeError !== null) return storeError;
    // Close the gap introduced by the provider storage reads. Session writes
    // from this coordinator are serialized by pendingLock, and an unexpected
    // external replacement is still detected before any credential write.
    const latest = await readPendingLocked(expected.profileId);
    return latest !== null && samePending(latest, expected)
      ? null
      : 'binding-changed';
  }

  async function guardPending(
    profile: ProviderProfile,
    expected: DevicePending,
    nowMs: number,
  ): Promise<DeviceAuthError | null> {
    return pendingLock.withLock(expected.profileId, async () => {
      const error = await pendingFlowErrorLocked(profile, expected, nowMs);
      if (error !== null) {
        const current = await readPendingLocked(expected.profileId);
        if (current !== null && samePending(current, expected)) {
          await invalidatePendingLocked(expected);
        }
      }
      return error;
    });
  }

  async function terminatePending(expected: DevicePending): Promise<void> {
    await pendingLock.withLock(expected.profileId, async () => {
      const current = await readPendingLocked(expected.profileId);
      if (current !== null && samePending(current, expected)) {
        await invalidatePendingLocked(expected);
      }
    });
  }

  async function terminateAttempt(expected: StartAttempt): Promise<void> {
    await pendingLock.withLock(expected.profileId, () =>
      invalidateAttemptLocked(expected),
    );
  }

  async function start(
    profile: ProviderProfile,
    nowMs?: number,
  ): Promise<DeviceStartResult> {
    const config = configFor(profile);
    if (config === null) return { ok: false, error: 'profile-invalid' };
    const binding = authBindingOf(profile);
    const attempt = await pendingLock.withLock(profile.id, async () => {
      await invalidateCurrentFlowLocked(profile.id);
      const generation = await input.providers.beginCredentialFlow(profile.id, binding);
      if (generation === null) return null;
      const reserved: StartAttempt = {
        profileId: profile.id,
        binding,
        generation,
        nonce: nextStartNonce,
      };
      nextStartNonce += 1;
      activeStarts.set(profile.id, reserved);
      return reserved;
    });
    if (attempt === null) return { ok: false, error: 'binding-changed' };

    let response: RedirectLockedPostResult;
    try {
      response = await input.post({
        url: config.startUrl,
        headers:
          config.driver === 'openai-codex-device'
            ? { 'Content-Type': 'application/json' }
            : {
                'Content-Type': 'application/x-www-form-urlencoded',
                // Approved Pi reference sends Accept: application/json; without
                // it xAI can answer HTTP 200 with a non-JSON body that would
                // parse as response-invalid.
                Accept: 'application/json',
              },
        body:
          config.driver === 'openai-codex-device'
            ? buildOpenAiDeviceStartBody()
            : buildXaiDeviceStartBody(),
        timeoutMs: 60_000,
      });
    } catch {
      await terminateAttempt(attempt);
      return { ok: false, error: 'transport-failed' };
    }

    const afterStartError = await pendingLock.withLock(profile.id, async () => {
      const current = activeStarts.get(profile.id);
      if (current === undefined || !sameAttempt(current, attempt)) {
        return 'binding-changed' as const;
      }
      return currentStoreFlowError(
        profile,
        config.driver,
        attempt.binding,
        attempt.generation,
      );
    });
    if (afterStartError !== null) {
      await terminateAttempt(attempt);
      return { ok: false, error: afterStartError };
    }
    if (response.status !== 200) {
      await terminateAttempt(attempt);
      return { ok: false, error: 'authorization-denied' };
    }
    const parsed =
      config.driver === 'openai-codex-device'
        ? parseOpenAiDeviceStart(response.bodyText)
        : parseXaiDeviceStart(response.bodyText);
    if (parsed === null) {
      await terminateAttempt(attempt);
      return { ok: false, error: 'response-invalid' };
    }

    const responseNow = nowMs ?? clock();
    const expiresAt = responseNow + Math.min(parsed.expiresIn * 1000, config.timeoutMs);
    const pending: DevicePending = {
      version: 1,
      profileId: profile.id,
      driver: config.driver,
      binding,
      generation: attempt.generation,
      deviceCode: parsed.deviceCode,
      userCode: parsed.userCode,
      verificationUri: parsed.verificationUri,
      expiresAt,
      intervalSeconds: parsed.intervalSeconds,
      nextPollAt: responseNow + parsed.intervalSeconds * 1000,
    };
    const installed = await pendingLock.withLock(profile.id, async () => {
      const current = activeStarts.get(profile.id);
      if (current === undefined || !sameAttempt(current, attempt)) {
        return false;
      }
      const storeError = await currentStoreFlowError(
        profile,
        config.driver,
        attempt.binding,
        attempt.generation,
      );
      if (storeError !== null) {
        await invalidateAttemptLocked(attempt);
        return false;
      }
      await input.session.set({ [pendingKey(profile.id)]: pending });
      const afterSetError = await pendingFlowErrorLocked(profile, pending, responseNow);
      if (afterSetError !== null) {
        await invalidatePendingLocked(pending);
        await invalidateAttemptLocked(attempt);
        return false;
      }
      activeStarts.delete(profile.id);
      return true;
    });
    if (!installed) return { ok: false, error: 'binding-changed' };
    return {
      ok: true,
      status: 'pending',
      userCode: pending.userCode,
      verificationUri: pending.verificationUri,
      expiresAt,
      intervalSeconds: pending.intervalSeconds,
    };
  }

  async function finish(
    profile: ProviderProfile,
    pending: DevicePending,
    tokens: OAuthTokenResponse & { accountId?: string },
    nowMs: number,
  ): Promise<DevicePollResult> {
    return pendingLock.withLock(profile.id, async () => {
      const flowError = await pendingFlowErrorLocked(profile, pending, nowMs);
      if (flowError !== null) {
        const current = await readPendingLocked(profile.id);
        if (current !== null && samePending(current, pending)) {
          await invalidatePendingLocked(pending);
        }
        return { ok: false, error: flowError };
      }
      // This is the final pre-write check. completeOAuthCredential takes the
      // cross-context provider lock and consumes only this reserved generation,
      // so cancel/new login/profile edits linearize before or after this write.
      const saved = await input.providers.completeOAuthCredential(
        profile.id,
        tokens,
        pending.binding,
        pending.generation,
      );
      await removePendingIfSameLocked(pending);
      return saved
        ? { ok: true, status: 'connected' }
        : { ok: false, error: 'binding-changed' };
    });
  }

  async function poll(
    profile: ProviderProfile,
    nowMs?: number,
  ): Promise<DevicePollResult> {
    const config = configFor(profile);
    if (config === null) return { ok: false, error: 'profile-invalid' };
    const currentNow = (): number => nowMs ?? clock();
    const pending = await pendingLock.withLock(profile.id, () =>
      readPendingLocked(profile.id),
    );
    if (pending === null) return { ok: false, error: 'no-pending' };
    const initialError = await guardPending(profile, pending, currentNow());
    if (initialError !== null) return { ok: false, error: initialError };
    if (currentNow() < pending.nextPollAt) {
      return {
        ok: true,
        status: 'pending',
        retryAfterMs: pending.nextPollAt - currentNow(),
      };
    }

    let response: RedirectLockedPostResult;
    try {
      response = await input.post({
        url: config.pollUrl,
        headers:
          config.driver === 'openai-codex-device'
            ? { 'Content-Type': 'application/json' }
            : {
                'Content-Type': 'application/x-www-form-urlencoded',
                Accept: 'application/json',
              },
        body:
          config.driver === 'openai-codex-device'
            ? buildOpenAiDevicePollBody(pending.deviceCode, pending.userCode)
            : buildXaiDevicePollBody(pending.deviceCode),
        timeoutMs: 60_000,
      });
    } catch {
      const afterAwaitError = await guardPending(profile, pending, currentNow());
      if (afterAwaitError !== null) return { ok: false, error: afterAwaitError };
      await terminatePending(pending);
      return { ok: false, error: 'transport-failed' };
    }

    const afterPollError = await guardPending(profile, pending, currentNow());
    if (afterPollError !== null) return { ok: false, error: afterPollError };
    const error = oauthError(response.bodyText);
    const stillPending =
      error === 'authorization_pending' ||
      (config.driver === 'openai-codex-device' &&
        error.length === 0 &&
        [202, 403, 404].includes(response.status));
    if (stillPending || error === 'slow_down') {
      const intervalSeconds = Math.min(
        60,
        pending.intervalSeconds + (error === 'slow_down' ? 5 : 0),
      );
      const retryAfterMs = intervalSeconds * 1000;
      const next: DevicePending = {
        ...pending,
        intervalSeconds,
        nextPollAt: currentNow() + retryAfterMs,
      };
      const updateError = await pendingLock.withLock(profile.id, async () => {
        const flowError = await pendingFlowErrorLocked(profile, pending, currentNow());
        if (flowError !== null) {
          const current = await readPendingLocked(profile.id);
          if (current !== null && samePending(current, pending)) {
            await invalidatePendingLocked(pending);
          }
          return flowError;
        }
        await input.session.set({ [pendingKey(profile.id)]: next });
        const afterSetError = await pendingFlowErrorLocked(profile, next, currentNow());
        if (afterSetError !== null) await invalidatePendingLocked(next);
        return afterSetError;
      });
      return updateError === null
        ? { ok: true, status: 'pending', retryAfterMs }
        : { ok: false, error: updateError };
    }
    if (response.status !== 200) {
      await terminatePending(pending);
      return {
        ok: false,
        error:
          error === 'access_denied'
            ? 'authorization-denied'
            : error === 'expired_token'
              ? 'expired'
              : 'response-invalid',
      };
    }

    if (config.driver === 'xai-device') {
      const tokens = readOAuthTokenResponse(response.bodyText, currentNow());
      if (tokens === null) {
        await terminatePending(pending);
        return { ok: false, error: 'response-invalid' };
      }
      return finish(profile, pending, tokens, currentNow());
    }

    const authorization = parseJsonRecord(response.bodyText);
    const code = authorization?.authorization_code;
    const verifier = authorization?.code_verifier;
    if (
      typeof code !== 'string' ||
      code.length === 0 ||
      typeof verifier !== 'string' ||
      verifier.length === 0
    ) {
      await terminatePending(pending);
      return { ok: false, error: 'response-invalid' };
    }
    // Re-check immediately before the second sensitive POST; cancellation or
    // a newer start after the device poll must prevent token exchange/use.
    const beforeTokenError = await guardPending(profile, pending, currentNow());
    if (beforeTokenError !== null) return { ok: false, error: beforeTokenError };
    let tokenResponse: RedirectLockedPostResult;
    try {
      tokenResponse = await input.post({
        url: OPENAI_CODEX_DEVICE.tokenUrl,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: buildOpenAiDeviceTokenBody(code, verifier),
        timeoutMs: 60_000,
      });
    } catch {
      const afterAwaitError = await guardPending(profile, pending, currentNow());
      if (afterAwaitError !== null) return { ok: false, error: afterAwaitError };
      await terminatePending(pending);
      return { ok: false, error: 'transport-failed' };
    }
    const afterTokenError = await guardPending(profile, pending, currentNow());
    if (afterTokenError !== null) return { ok: false, error: afterTokenError };
    if (tokenResponse.status !== 200) {
      await terminatePending(pending);
      return { ok: false, error: 'authorization-denied' };
    }
    const tokens = readOpenAiCodexTokenResponse(tokenResponse.bodyText, currentNow());
    if (tokens === null) {
      await terminatePending(pending);
      return { ok: false, error: 'response-invalid' };
    }
    return finish(profile, pending, tokens, currentNow());
  }

  /**
   * Popup restore: validates the installed flow against the stored profile
   * binding, current generation, and expiry, then returns only the safe UI
   * fields. It never sends a network request and never polls for a token, but
   * when the flow is expired or binding/generation-stale it reuses the
   * compare-and-invalidate guard so that exact old pending is cleaned up
   * (matching the contract) without ever deleting a newer start's pending.
   */
  async function status(
    profile: ProviderProfile,
    nowMs?: number,
  ): Promise<DeviceStatusResult> {
    const config = configFor(profile);
    if (config === null) return { ok: false, error: 'profile-invalid' };
    const currentNow = nowMs ?? clock();
    const pending = await pendingLock.withLock(profile.id, () =>
      readPendingLocked(profile.id),
    );
    if (pending === null) return { ok: false, error: 'no-pending' };
    const error = await guardPending(profile, pending, currentNow);
    if (error !== null) return { ok: false, error };
    // Final in-lock check with a live clock: if the async storage reads above
    // crossed the expiry boundary, fail closed and clean the exact old pending.
    const finalNow = nowMs ?? clock();
    const finalError = await guardPending(profile, pending, finalNow);
    if (finalError !== null) return { ok: false, error: finalError };
    return {
      ok: true,
      status: 'pending',
      userCode: pending.userCode,
      verificationUri: pending.verificationUri,
      expiresAt: pending.expiresAt,
      retryAfterMs: Math.max(0, pending.nextPollAt - finalNow),
    };
  }

  return {
    start,
    poll,
    status,
    async cancel(profileId: string): Promise<void> {
      await pendingLock.withLock(profileId, () =>
        invalidateCurrentFlowLocked(profileId),
      );
    },
  };
}
