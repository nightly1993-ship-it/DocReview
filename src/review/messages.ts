/**
 * M3b Background message protocol between the Content Script and the
 * Background service worker. The Content Script never holds or sends the API
 * key; it only asks whether a key exists and submits the four-field DTO.
 */

import type { ChatWireMessage } from './chat';
import { MAX_CHAT_HISTORY_TURNS, MAX_CHAT_MESSAGE_CHARS } from './chat';
import type { ProfileId, RequestId } from '../domain/review';
import { buildGatewayReviewRequest, type GatewayReviewRequest } from './gateway-contract';
import { MAX_TEXT_LENGTH } from '../wps/read-protocol';
import { APPROVED_LOCALE, APPROVED_PROFILE } from './gateway-limits';
import type { ValidatedGatewayResponse } from './gateway-schema';
import type { OneShotWriteOutcome } from '../wps/one-shot-write';
import type { WriteErrorCode } from './write-transaction';

/** Failure codes the Background is allowed to return. */
export type ReviewFailureCode =
  | 'no-key'
  | 'unauthorized'
  | 'rate-limited'
  | 'payload-invalid'
  | 'upstream-failed'
  | 'timeout'
  | 'transport-failed'
  | 'schema-invalid'
  | 'bad-model-output'
  | 'request-id-mismatch'
  | 'internal-error';

/** One-shot write request sent from the Isolated coordinator to the Background. */
export interface WriteRequestMessage {
  type: 'docreview-write';
  request: {
    transactionId: string;
    phase: 'write' | 'restore';
    rawStart: number;
    rawEnd: number;
    originalText: string;
    suggestedText: string;
  };
}

export type BackgroundRequestMessage =
  | { type: 'docreview-has-key' }
  | { type: 'docreview-review'; request: GatewayReviewRequest }
  | { type: 'docreview-chat'; messages: readonly ChatWireMessage[] }
  | WriteRequestMessage;

export type BackgroundResponse =
  | { ok: true; hasKey: boolean }
  | { ok: true; value: ValidatedGatewayResponse }
  | { ok: true; text: string }
  | { ok: true; outcome: OneShotWriteOutcome }
  | { ok: false; error: ReviewFailureCode | WriteErrorCode; detail?: string };

const REQUEST_KEYS: readonly string[] = ['requestId', 'text', 'profile', 'locale'];

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Strictly validates an incoming `docreview-review` request: a plain object
 * with exactly the four DTO keys as own data properties, valid per the M1
 * Builder, and the frozen M3a profile/locale values. Anything else fails.
 */
export function parseReviewRequest(
  input: unknown,
): { ok: true; value: GatewayReviewRequest } | { ok: false } {
  if (!isPlainObject(input)) return { ok: false };

  const record = input;
  for (const key of Reflect.ownKeys(record)) {
    const descriptor = Object.getOwnPropertyDescriptor(record, key);
    if (descriptor === undefined || !Object.hasOwn(descriptor, 'value')) {
      return { ok: false };
    }
    if (typeof key === 'symbol' || !REQUEST_KEYS.includes(key as string)) {
      return { ok: false };
    }
  }

  const { requestId, text, profile, locale } = record;
  if (
    typeof requestId !== 'string' ||
    typeof text !== 'string' ||
    typeof profile !== 'string' ||
    typeof locale !== 'string'
  ) {
    return { ok: false };
  }

  const built = buildGatewayReviewRequest(
    {
      requestId: requestId as RequestId,
      text,
      profile: profile as ProfileId,
      locale,
    },
    { approvedProfiles: new Set<ProfileId>([APPROVED_PROFILE as ProfileId]) },
  );
  if (!built.ok) return { ok: false };
  if (built.value.locale !== APPROVED_LOCALE) return { ok: false };
  return { ok: true, value: built.value };
}

/** Guards a Background response so the Content Script fails closed on garbage. */
export function isBackgroundResponse(value: unknown): value is BackgroundResponse {
  if (!isPlainObject(value)) return false;
  const record = value;
  if (record.ok !== true && record.ok !== false) return false;
  if (record.ok === true && typeof record.hasKey === 'boolean') return true;
  if (record.ok === true && typeof record.text === 'string') return true;
  if (record.ok === true && isPlainObject(record.value)) return true;
  if (record.ok === true && isPlainObject(record.outcome)) return true;
  if (record.ok === false && typeof record.error === 'string') return true;
  return false;
}

const WRITE_REQUEST_KEYS: readonly string[] = [
  'transactionId',
  'phase',
  'rawStart',
  'rawEnd',
  'originalText',
  'suggestedText',
];
const TRANSACTION_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Strictly validates an incoming `docreview-write` request. Only the exact
 * six own data keys are accepted; the range must be a non-empty integer
 * range within the local text cap, and both texts must be plain non-CR
 * strings within the schema caps. Anything else fails closed.
 */
export function parseWriteRequest(input: unknown):
  | { ok: true; value: Extract<WriteRequestMessage, { type: 'docreview-write' }>['request'] }
  | { ok: false } {
  if (!isPlainObject(input)) return { ok: false };
  const record = input;
  for (const key of Reflect.ownKeys(record)) {
    const descriptor = Object.getOwnPropertyDescriptor(record, key);
    if (descriptor === undefined || !Object.hasOwn(descriptor, 'value')) {
      return { ok: false };
    }
    if (typeof key === 'symbol' || !WRITE_REQUEST_KEYS.includes(key as string)) {
      return { ok: false };
    }
  }
  const { transactionId, phase, rawStart, rawEnd, originalText, suggestedText } = record;
  if (typeof transactionId !== 'string' || !TRANSACTION_ID_PATTERN.test(transactionId)) {
    return { ok: false };
  }
  if (phase !== 'write' && phase !== 'restore') return { ok: false };
  if (
    typeof rawStart !== 'number' ||
    typeof rawEnd !== 'number' ||
    !Number.isInteger(rawStart) ||
    !Number.isInteger(rawEnd) ||
    rawStart < 0 ||
    rawEnd <= rawStart ||
    rawEnd > MAX_TEXT_LENGTH
  ) {
    return { ok: false };
  }
  if (
    typeof originalText !== 'string' ||
    typeof suggestedText !== 'string' ||
    originalText.length === 0 ||
    originalText.length > 2048 ||
    suggestedText.length > 2048
  ) {
    return { ok: false };
  }
  return {
    ok: true,
    value: {
      transactionId,
      phase,
      rawStart,
      rawEnd,
      originalText,
      suggestedText,
    },
  };
}

export function parseChatRequest(
  input: unknown,
): { ok: true; messages: readonly ChatWireMessage[] } | { ok: false } {
  if (!Array.isArray(input) || input.length === 0 || input.length > MAX_CHAT_HISTORY_TURNS + 4) {
    return { ok: false };
  }
  const messages: ChatWireMessage[] = [];
  for (const item of input) {
    if (!isPlainObject(item)) return { ok: false };
    const keys = Reflect.ownKeys(item);
    if (keys.length !== 2 || !keys.includes('role') || !keys.includes('content')) {
      return { ok: false };
    }
    const role = item.role;
    const content = item.content;
    if (
      (role !== 'system' && role !== 'user' && role !== 'assistant') ||
      typeof content !== 'string' ||
      content.length === 0 ||
      content.length > MAX_TEXT_LENGTH
    ) {
      return { ok: false };
    }
    if (role !== 'system' && content.length > MAX_CHAT_MESSAGE_CHARS) {
      return { ok: false };
    }
    messages.push({ role, content });
  }
  return { ok: true, messages };
}
