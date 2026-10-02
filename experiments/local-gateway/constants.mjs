/**
 * M3a frozen constants for the standalone local Gateway process. This mirrors
 * src/review/gateway/gateway-limits.ts and docs/contracts/M3a-gateway.md; the Gateway
 * is a separate Node process and cannot import the extension's TypeScript.
 * Keep both mirrors in sync with the contract.
 */

export const GATEWAY_HOST = '127.0.0.1';
export const GATEWAY_PORT = 8787;
export const GATEWAY_REVIEW_PATH = '/v1/review';
export const GATEWAY_HEALTH_PATH = '/health';

export const APPROVED_PROFILE = 'official-v1';
export const APPROVED_LOCALE = 'zh-CN';

export const MAX_TEXT_UTF16 = 20000;
export const MAX_BODY_BYTES = 98304;
export const REQUEST_TIMEOUT_MS = 30000;
export const MAX_INFLIGHT_REVIEWS = 1;
export const RATE_LIMIT_WINDOW_MS = 60000;
export const RATE_LIMIT_MAX_PER_WINDOW = 10;
export const MIN_GATEWAY_TOKEN_LENGTH = 32;

export const UPSTREAM_URL = 'https://api.deepseek.com/chat/completions';
export const UPSTREAM_HOST = 'api.deepseek.com';
export const UPSTREAM_MODEL = 'deepseek-chat';

/** Maps a Gateway error code to the HTTP status defined by the contract. */
export const GATEWAY_CODE_TO_STATUS = Object.freeze({
  'request-id-invalid': 400,
  'profile-unsupported': 400,
  'locale-invalid': 400,
  'text-contains-cr': 400,
  'payload-invalid': 400,
  'text-too-long': 413,
  'body-too-large': 413,
  busy: 409,
  'rate-limited': 429,
  'schema-invalid': 422,
  'upstream-failed': 502,
  timeout: 504,
  'not-found': 404,
  unauthorized: 401,
  'internal-error': 500,
});

export function statusForCode(code) {
  return GATEWAY_CODE_TO_STATUS[code] ?? 500;
}

/** The only error body the Gateway is allowed to produce. */
export function errorBody(code) {
  return JSON.stringify({ ok: false, error: { code } });
}
