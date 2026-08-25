/**
 * M3a Gateway error protocol. The Gateway returns `{ ok: false, error: { code } }`
 * and the client maps that body back to a GatewayErrorCode. Error bodies never
 * contain messages, stack traces, or payload excerpts.
 */

import type { GatewayRequestError } from './gateway-contract';

/** All error codes the Gateway is allowed to return. */
export type GatewayErrorCode =
  | GatewayRequestError
  | 'payload-invalid'
  | 'body-too-large'
  | 'busy'
  | 'rate-limited'
  | 'schema-invalid'
  | 'upstream-failed'
  | 'timeout'
  | 'not-found'
  | 'unauthorized'
  | 'internal-error';

/** Client-side error codes on top of the Gateway codes. */
export type GatewayClientErrorCode =
  | GatewayErrorCode
  | 'transport-failed'
  | 'request-id-mismatch';

/** The exact error body shape the Gateway is allowed to return. */
export interface GatewayErrorBody {
  ok: false;
  error: { code: string };
}

export type ParseGatewayErrorResult =
  | { ok: true; code: GatewayErrorCode }
  | { ok: false };

const GATEWAY_ERROR_CODES: ReadonlySet<string> = new Set<GatewayErrorCode>([
  'request-id-invalid',
  'profile-unsupported',
  'locale-invalid',
  'text-contains-cr',
  'text-too-long',
  'payload-invalid',
  'body-too-large',
  'busy',
  'rate-limited',
  'schema-invalid',
  'upstream-failed',
  'timeout',
  'not-found',
  'unauthorized',
  'internal-error',
]);

export function isGatewayErrorCode(value: string): value is GatewayErrorCode {
  return GATEWAY_ERROR_CODES.has(value);
}

/**
 * Parses a non-200 Gateway response body. Only an exact `{ ok:false,
 * error:{ code } }` shape with exactly those two levels of keys and a known
 * code is accepted; anything else returns a parse failure so the client fails
 * closed as `transport-failed`. The body never carries messages or payload
 * text.
 */
export function parseGatewayErrorBody(
  bodyText: string,
): ParseGatewayErrorResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    return { ok: false };
  }
  if (!isPlainObject(parsed)) {
    return { ok: false };
  }
  const record = parsed as Record<string, unknown>;
  if (Object.keys(record).some((key) => key !== 'ok' && key !== 'error')) {
    return { ok: false };
  }
  if (record.ok !== false) {
    return { ok: false };
  }
  const error = record.error;
  if (!isPlainObject(error)) {
    return { ok: false };
  }
  const errorRecord = error as Record<string, unknown>;
  if (Object.keys(errorRecord).some((key) => key !== 'code')) {
    return { ok: false };
  }
  if (typeof errorRecord.code !== 'string') {
    return { ok: false };
  }
  if (!isGatewayErrorCode(errorRecord.code)) {
    return { ok: false };
  }
  return { ok: true, code: errorRecord.code };
}

function isPlainObject(value: unknown): boolean {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
