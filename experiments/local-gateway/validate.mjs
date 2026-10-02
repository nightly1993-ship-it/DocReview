/**
 * M3a Gateway request validation: strict four-field JSON, hard limits, and a
 * Bearer token check with constant-time comparison. No logging of payloads,
 * tokens, or keys anywhere in this module.
 */

import { timingSafeEqual } from 'node:crypto';

import {
  APPROVED_LOCALE,
  APPROVED_PROFILE,
  MAX_BODY_BYTES,
  MAX_TEXT_UTF16,
} from './constants.mjs';

/**
 * Constant-time comparison of the presented Bearer token against the expected
 * token. Any malformed/missing header returns false (always 401 upstream).
 */
export function isTokenValid(authHeader, expectedToken) {
  if (typeof authHeader !== 'string' || typeof expectedToken !== 'string') {
    return false;
  }
  const prefix = 'Bearer ';
  if (!authHeader.startsWith(prefix)) {
    return false;
  }
  const presented = authHeader.slice(prefix.length);
  if (
    presented.length !== expectedToken.length ||
    presented.length === 0 ||
    expectedToken.length === 0
  ) {
    return false;
  }
  const a = Buffer.from(presented, 'utf8');
  const b = Buffer.from(expectedToken, 'utf8');
  // Lengths are equal (checked above), so timingSafeEqual never throws.
  return timingSafeEqual(a, b);
}

const REQUEST_KEYS = ['requestId', 'text', 'profile', 'locale'];
const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]+$/;

/**
 * Validates field-level rules on top of the JSON shape. Returns an error code
 * or null when the payload is valid. Order matches the extension Builder:
 * CR check before the length cap.
 */
export function validateRequestFields({ requestId, text, profile, locale }) {
  if (
    requestId.length < 1 ||
    requestId.length > 64 ||
    !REQUEST_ID_PATTERN.test(requestId)
  ) {
    return 'request-id-invalid';
  }
  if (profile !== APPROVED_PROFILE) {
    return 'profile-unsupported';
  }
  if (locale !== APPROVED_LOCALE) {
    return 'locale-invalid';
  }
  if (text.includes('\r')) {
    return 'text-contains-cr';
  }
  if (text.length === 0 || text.length > MAX_TEXT_UTF16) {
    return 'text-too-long';
  }
  return null;
}

/**
 * Parses the raw body bytes into the exact four-field request object. Returns
 * `{ ok:false, code }` for an oversized body, parse error, non-object root,
 * accessor/symbol/extra key, wrong type, or any field-level violation.
 */
export function parseReviewBody(rawBody) {
  if (rawBody.byteLength > MAX_BODY_BYTES) {
    return { ok: false, code: 'body-too-large' };
  }
  let parsed;
  try {
    parsed = JSON.parse(new TextDecoder().decode(rawBody));
  } catch {
    return { ok: false, code: 'payload-invalid' };
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, code: 'payload-invalid' };
  }
  const record = parsed;
  for (const key of Reflect.ownKeys(record)) {
    const descriptor = Object.getOwnPropertyDescriptor(record, key);
    if (descriptor === undefined || !Object.hasOwn(descriptor, 'value')) {
      return { ok: false, code: 'payload-invalid' };
    }
    if (typeof key === 'symbol' || !REQUEST_KEYS.includes(String(key))) {
      return { ok: false, code: 'payload-invalid' };
    }
  }
  const requestId = record.requestId;
  const text = record.text;
  const profile = record.profile;
  const locale = record.locale;
  if (
    typeof requestId !== 'string' ||
    typeof text !== 'string' ||
    typeof profile !== 'string' ||
    typeof locale !== 'string'
  ) {
    return { ok: false, code: 'payload-invalid' };
  }
  const code = validateRequestFields({ requestId, text, profile, locale });
  if (code !== null) {
    return { ok: false, code };
  }
  return { ok: true, value: { requestId, text, profile, locale } };
}
