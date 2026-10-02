/**
 * M2 WPS read protocol: strict, length-limited, exact-key messages exchanged
 * between the isolated-world coordinator (top frame), the top-frame MAIN
 * orchestrator, and every approved MAIN frame, via `window.postMessage`
 * (cross-frame) and DOM CustomEvents (same-frame handshake).
 *
 * M2 uses a flat registry (user-approved lifecycle boundary):
 * - each approved MAIN frame generates a secure `frameInstanceId` and
 *   announces directly to `window.top` (`frame-announce`), and departs on
 *   `pagehide` (`frame-depart`);
 * - the top MAIN freezes a registry snapshot after a bounded quiet period and
 *   posts `frame-read-request` to each registered frame, while reading its own
 *   local branch;
 * - each frame posts one `frame-read-result` back to the top;
 * - the top aggregates every branch and posts a single final `read-result` to
 *   the Isolated coordinator; lifecycle changes are signalled with
 *   `document-invalidated`.
 *
 * This module is pure: no window, document, timers, storage, network, or WPS
 * access. Every incoming message is treated as untrusted and must pass the
 * corresponding `parse*` function (exact keys, exact types, bounded lengths)
 * before use.
 */

export const PROTOCOL_NS = 'docreview' as const;
export const PROTOCOL_VERSION = 1 as const;

/** requestId: 1-64 ASCII, `[A-Za-z0-9_-]+`. */
export const MAX_REQUEST_ID_LENGTH = 64;
export const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** frameInstanceId: 1-64 ASCII, `[A-Za-z0-9_-]+`. */
export const MAX_FRAME_INSTANCE_ID_LENGTH = 64;
export const FRAME_INSTANCE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Local read cap in UTF-16 code units for a single WPS document snapshot.
 * M2 keeps the local snapshot in page memory only; oversized text is rejected
 * (fail closed) rather than truncated.
 */
export const MAX_TEXT_LENGTH = 500_000;

/** Errors a single frame can report for its own read attempt. */
export const WPS_READ_ERROR_CODES = [
  'no-wps-api',
  'api-unsupported',
  'not-string',
  'text-too-large',
  'invalid-message',
  'unknown',
  'capacity-exhausted',
  'read-limit-exceeded',
] as const;
export type WpsReadErrorCode = (typeof WPS_READ_ERROR_CODES)[number];

/** Errors the top aggregator can report in the final read-result. */
export const READ_OUTCOME_ERROR_CODES = [
  ...WPS_READ_ERROR_CODES,
  'ambiguous-source',
  'timeout',
  'document-changed',
] as const;
export type ReadOutcomeErrorCode = (typeof READ_OUTCOME_ERROR_CODES)[number];

export const MESSAGE_TYPES = [
  'read-request',
  'frame-announce',
  'frame-depart',
  'frame-ack',
  'frame-read-request',
  'frame-read-result',
  'read-result',
  'document-invalidated',
] as const;
export type ProtocolMessageType = (typeof MESSAGE_TYPES)[number];

/** DOM CustomEvent name for the same-frame MAIN-reader handshake. */
export const WPS_READ_READY_EVENT = 'docreview:wps:ready' as const;

/** The only origins the formal extension may read from / route between. */
export const APPROVED_READ_ORIGINS: readonly string[] = [
  'http://192.168.1.2:8089',
  'http://192.168.1.7:8089',
];

/**
 * Fixed origin of the OA top page. The Isolated sidebar coordinator only runs
 * on this origin, and `window.top` is always the OA top page (the WPS editor
 * lives in a child frame), so child frames announce directly to this single
 * exact origin instead of probing every approved origin. The WPS origin is
 * still part of `APPROVED_READ_ORIGINS` for frame registration, read results
 * and the Manifest.
 */
export const OA_TOP_ORIGIN = 'http://192.168.1.2:8089' as const;

export function isApprovedOrigin(origin: string): boolean {
  return APPROVED_READ_ORIGINS.includes(origin);
}

export function isValidRequestId(value: unknown): value is string {
  return typeof value === 'string' && REQUEST_ID_PATTERN.test(value);
}

export function isValidFrameInstanceId(value: unknown): value is string {
  return typeof value === 'string' && FRAME_INSTANCE_ID_PATTERN.test(value);
}

export function isWpsReadErrorCode(value: unknown): value is WpsReadErrorCode {
  return (
    typeof value === 'string' &&
    (WPS_READ_ERROR_CODES as readonly string[]).includes(value)
  );
}

export function isReadOutcomeErrorCode(
  value: unknown,
): value is ReadOutcomeErrorCode {
  return (
    typeof value === 'string' &&
    (READ_OUTCOME_ERROR_CODES as readonly string[]).includes(value)
  );
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * One-time own-key + descriptor snapshot of an untrusted candidate message.
 * Returns null for non-plain-object values (the prototype check rejects
 * arrays, `Date`, class instances, and primitives). For a plain object it
 * takes a **single** `Reflect.ownKeys` snapshot and eagerly reads each own
 * key's property descriptor (descriptors never execute accessors). The
 * snapshot is then reused to match exact key shapes without ever re-
 * enumerating the object, so each `parse*` call invokes `Reflect.ownKeys` at
 * most once.
 */
interface KeyShapeSnapshot {
  hasSymbolKeys: boolean;
  /** Every own string key of the candidate (set membership for O(1) checks). */
  keySet: ReadonlySet<string>;
  /** Own property descriptor for each string key (never executes accessors). */
  descriptors: ReadonlyMap<string, PropertyDescriptor>;
}

function snapshotShape(value: unknown): KeyShapeSnapshot | null {
  if (typeof value !== 'object' || value === null) return null;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return null;
  const ownKeys = Reflect.ownKeys(value); // exactly one snapshot per parse
  const keySet = new Set<string>();
  const descriptors = new Map<string, PropertyDescriptor>();
  let hasSymbolKeys = false;
  for (const key of ownKeys) {
    if (typeof key === 'string') {
      keySet.add(key);
      descriptors.set(key, Object.getOwnPropertyDescriptor(value, key)!);
    } else {
      hasSymbolKeys = true;
    }
  }
  return { hasSymbolKeys, keySet, descriptors };
}

/**
 * True when the snapshot's own-key set is exactly `keys`, has no symbol keys,
 * and every key is an own enumerable **data** property. Only the snapshot is
 * consulted, so matching never re-enumerates the object and never executes an
 * accessor. Unknown/missing/non-enumerable/accessor keys all reject.
 */
function snapshotMatchesExactKeys(
  snapshot: KeyShapeSnapshot,
  keys: readonly string[],
): boolean {
  if (snapshot.hasSymbolKeys) return false;
  if (snapshot.keySet.size !== keys.length) return false;
  for (const key of keys) {
    if (!snapshot.keySet.has(key)) return false;
    const descriptor = snapshot.descriptors.get(key);
    if (descriptor === undefined) return false;
    if (descriptor.get !== undefined || descriptor.set !== undefined) {
      return false;
    }
    if (!('value' in descriptor) || descriptor.enumerable !== true) {
      return false;
    }
  }
  return true;
}

/**
 * Exact own enumerable data-key shapes, one per message shape. The parsers
 * match a candidate message against these shapes *before* reading any value,
 * so a getter is never executed and a non-enumerable or symbol key is never
 * read. Success/failure unions are discriminated by shape, not by reading
 * `ok` early.
 */
const READ_REQUEST_KEYS = ['ns', 'v', 'type', 'requestId', 'maxTextLength'];
const FRAME_ANNOUNCE_KEYS = ['ns', 'v', 'type', 'frameInstanceId'];
const FRAME_DEPART_KEYS = ['ns', 'v', 'type', 'frameInstanceId'];
const FRAME_ACK_KEYS = ['ns', 'v', 'type', 'frameInstanceId'];
const FRAME_READ_REQUEST_KEYS = [
  'ns',
  'v',
  'type',
  'requestId',
  'frameInstanceId',
  'maxTextLength',
];
const FRAME_READ_RESULT_OK_KEYS = [
  'ns',
  'v',
  'type',
  'requestId',
  'frameInstanceId',
  'ok',
  'text',
];
const FRAME_READ_RESULT_FAIL_KEYS = [
  'ns',
  'v',
  'type',
  'requestId',
  'frameInstanceId',
  'ok',
  'errorCode',
];
const FINAL_READ_RESULT_OK_KEYS = ['ns', 'v', 'type', 'requestId', 'ok', 'text'];
const FINAL_READ_RESULT_FAIL_KEYS = [
  'ns',
  'v',
  'type',
  'requestId',
  'ok',
  'errorCode',
];
const DOCUMENT_INVALIDATED_KEYS = ['ns', 'v', 'type'];

/** Isolated coordinator -> top MAIN: initiate one read. */
export interface ReadRequest {
  ns: typeof PROTOCOL_NS;
  v: typeof PROTOCOL_VERSION;
  type: 'read-request';
  requestId: string;
  maxTextLength: number;
}

/** Any MAIN frame -> top MAIN: register this frame instance. */
export interface FrameAnnounce {
  ns: typeof PROTOCOL_NS;
  v: typeof PROTOCOL_VERSION;
  type: 'frame-announce';
  frameInstanceId: string;
}

/** Any MAIN frame -> top MAIN: unregister this frame instance on pagehide. */
export interface FrameDepart {
  ns: typeof PROTOCOL_NS;
  v: typeof PROTOCOL_VERSION;
  type: 'frame-depart';
  frameInstanceId: string;
}

/** top MAIN -> a registered frame: registration acknowledged (stop retrying). */
export interface FrameAck {
  ns: typeof PROTOCOL_NS;
  v: typeof PROTOCOL_VERSION;
  type: 'frame-ack';
  frameInstanceId: string;
}

/** top MAIN -> a registered frame: read this instance's WPS text. */
export interface FrameReadRequest {
  ns: typeof PROTOCOL_NS;
  v: typeof PROTOCOL_VERSION;
  type: 'frame-read-request';
  requestId: string;
  frameInstanceId: string;
  maxTextLength: number;
}

export interface FrameReadResultOk {
  ns: typeof PROTOCOL_NS;
  v: typeof PROTOCOL_VERSION;
  type: 'frame-read-result';
  requestId: string;
  frameInstanceId: string;
  ok: true;
  text: string;
}

export interface FrameReadResultFail {
  ns: typeof PROTOCOL_NS;
  v: typeof PROTOCOL_VERSION;
  type: 'frame-read-result';
  requestId: string;
  frameInstanceId: string;
  ok: false;
  errorCode: WpsReadErrorCode;
}

export type FrameReadResult = FrameReadResultOk | FrameReadResultFail;

/** top MAIN -> Isolated coordinator: single aggregated outcome. */
export interface FinalReadResultOk {
  ns: typeof PROTOCOL_NS;
  v: typeof PROTOCOL_VERSION;
  type: 'read-result';
  requestId: string;
  ok: true;
  text: string;
}

export interface FinalReadResultFail {
  ns: typeof PROTOCOL_NS;
  v: typeof PROTOCOL_VERSION;
  type: 'read-result';
  requestId: string;
  ok: false;
  errorCode: ReadOutcomeErrorCode;
}

export type FinalReadResult = FinalReadResultOk | FinalReadResultFail;

/** top MAIN -> Isolated coordinator: the current snapshot is no longer trustworthy. */
export interface DocumentInvalidatedMessage {
  ns: typeof PROTOCOL_NS;
  v: typeof PROTOCOL_VERSION;
  type: 'document-invalidated';
}

export function createReadRequest(
  requestId: string,
  maxTextLength: number,
): ReadRequest {
  return {
    ns: PROTOCOL_NS,
    v: PROTOCOL_VERSION,
    type: 'read-request',
    requestId,
    maxTextLength,
  };
}

export function createFrameAnnounce(frameInstanceId: string): FrameAnnounce {
  return {
    ns: PROTOCOL_NS,
    v: PROTOCOL_VERSION,
    type: 'frame-announce',
    frameInstanceId,
  };
}

export function createFrameDepart(frameInstanceId: string): FrameDepart {
  return {
    ns: PROTOCOL_NS,
    v: PROTOCOL_VERSION,
    type: 'frame-depart',
    frameInstanceId,
  };
}

export function createFrameAck(frameInstanceId: string): FrameAck {
  return {
    ns: PROTOCOL_NS,
    v: PROTOCOL_VERSION,
    type: 'frame-ack',
    frameInstanceId,
  };
}

export function createFrameReadRequest(
  requestId: string,
  frameInstanceId: string,
  maxTextLength: number,
): FrameReadRequest {
  return {
    ns: PROTOCOL_NS,
    v: PROTOCOL_VERSION,
    type: 'frame-read-request',
    requestId,
    frameInstanceId,
    maxTextLength,
  };
}

export function createFrameReadResultOk(
  requestId: string,
  frameInstanceId: string,
  text: string,
): FrameReadResultOk {
  return {
    ns: PROTOCOL_NS,
    v: PROTOCOL_VERSION,
    type: 'frame-read-result',
    requestId,
    frameInstanceId,
    ok: true,
    text,
  };
}

export function createFrameReadResultFail(
  requestId: string,
  frameInstanceId: string,
  errorCode: WpsReadErrorCode,
): FrameReadResultFail {
  return {
    ns: PROTOCOL_NS,
    v: PROTOCOL_VERSION,
    type: 'frame-read-result',
    requestId,
    frameInstanceId,
    ok: false,
    errorCode,
  };
}

export function createFinalReadResultOk(
  requestId: string,
  text: string,
): FinalReadResultOk {
  return {
    ns: PROTOCOL_NS,
    v: PROTOCOL_VERSION,
    type: 'read-result',
    requestId,
    ok: true,
    text,
  };
}

export function createFinalReadResultFail(
  requestId: string,
  errorCode: ReadOutcomeErrorCode,
): FinalReadResultFail {
  return {
    ns: PROTOCOL_NS,
    v: PROTOCOL_VERSION,
    type: 'read-result',
    requestId,
    ok: false,
    errorCode,
  };
}

export function createDocumentInvalidated(): DocumentInvalidatedMessage {
  return {
    ns: PROTOCOL_NS,
    v: PROTOCOL_VERSION,
    type: 'document-invalidated',
  };
}

export function parseReadRequest(raw: unknown): ReadRequest | null {
  const shape = snapshotShape(raw);
  if (shape === null || !snapshotMatchesExactKeys(shape, READ_REQUEST_KEYS)) {
    return null;
  }
  const value = raw as Record<string, unknown>;
  if (
    value.ns !== PROTOCOL_NS ||
    value.v !== PROTOCOL_VERSION ||
    value.type !== 'read-request'
  ) {
    return null;
  }
  if (!isValidRequestId(value.requestId)) return null;
  if (
    typeof value.maxTextLength !== 'number' ||
    !Number.isInteger(value.maxTextLength) ||
    value.maxTextLength < 1 ||
    value.maxTextLength > MAX_TEXT_LENGTH
  ) {
    return null;
  }
  return createReadRequest(value.requestId, value.maxTextLength);
}

export function parseFrameAnnounce(raw: unknown): FrameAnnounce | null {
  const shape = snapshotShape(raw);
  if (shape === null || !snapshotMatchesExactKeys(shape, FRAME_ANNOUNCE_KEYS)) {
    return null;
  }
  const value = raw as Record<string, unknown>;
  if (
    value.ns !== PROTOCOL_NS ||
    value.v !== PROTOCOL_VERSION ||
    value.type !== 'frame-announce'
  ) {
    return null;
  }
  if (!isValidFrameInstanceId(value.frameInstanceId)) return null;
  return createFrameAnnounce(value.frameInstanceId);
}

export function parseFrameDepart(raw: unknown): FrameDepart | null {
  const shape = snapshotShape(raw);
  if (shape === null || !snapshotMatchesExactKeys(shape, FRAME_DEPART_KEYS)) {
    return null;
  }
  const value = raw as Record<string, unknown>;
  if (
    value.ns !== PROTOCOL_NS ||
    value.v !== PROTOCOL_VERSION ||
    value.type !== 'frame-depart'
  ) {
    return null;
  }
  if (!isValidFrameInstanceId(value.frameInstanceId)) return null;
  return createFrameDepart(value.frameInstanceId);
}

export function parseFrameAck(raw: unknown): FrameAck | null {
  const shape = snapshotShape(raw);
  if (shape === null || !snapshotMatchesExactKeys(shape, FRAME_ACK_KEYS)) {
    return null;
  }
  const value = raw as Record<string, unknown>;
  if (
    value.ns !== PROTOCOL_NS ||
    value.v !== PROTOCOL_VERSION ||
    value.type !== 'frame-ack'
  ) {
    return null;
  }
  if (!isValidFrameInstanceId(value.frameInstanceId)) return null;
  return createFrameAck(value.frameInstanceId);
}

export function parseFrameReadRequest(raw: unknown): FrameReadRequest | null {
  const shape = snapshotShape(raw);
  if (
    shape === null ||
    !snapshotMatchesExactKeys(shape, FRAME_READ_REQUEST_KEYS)
  ) {
    return null;
  }
  const value = raw as Record<string, unknown>;
  if (
    value.ns !== PROTOCOL_NS ||
    value.v !== PROTOCOL_VERSION ||
    value.type !== 'frame-read-request'
  ) {
    return null;
  }
  if (!isValidRequestId(value.requestId)) return null;
  if (!isValidFrameInstanceId(value.frameInstanceId)) return null;
  if (
    typeof value.maxTextLength !== 'number' ||
    !Number.isInteger(value.maxTextLength) ||
    value.maxTextLength < 1 ||
    value.maxTextLength > MAX_TEXT_LENGTH
  ) {
    return null;
  }
  return createFrameReadRequest(
    value.requestId,
    value.frameInstanceId,
    value.maxTextLength,
  );
}

export function parseFrameReadResult(raw: unknown): FrameReadResult | null {
  const shape = snapshotShape(raw);
  if (shape === null) return null;
  const value = raw as Record<string, unknown>;
  // Discriminate success vs failure by exact own-data-key shape, never by
  // reading `ok` (or any other value) before the shape is verified. Both
  // matches reuse the same single own-key/descriptor snapshot, so this parser
  // calls `Reflect.ownKeys` exactly once.
  if (snapshotMatchesExactKeys(shape, FRAME_READ_RESULT_OK_KEYS)) {
    if (
      value.ns !== PROTOCOL_NS ||
      value.v !== PROTOCOL_VERSION ||
      value.type !== 'frame-read-result' ||
      value.ok !== true
    ) {
      return null;
    }
    if (!isValidRequestId(value.requestId)) return null;
    if (!isValidFrameInstanceId(value.frameInstanceId)) return null;
    if (typeof value.text !== 'string' || value.text.length > MAX_TEXT_LENGTH) {
      return null;
    }
    return createFrameReadResultOk(
      value.requestId,
      value.frameInstanceId,
      value.text,
    );
  }
  if (snapshotMatchesExactKeys(shape, FRAME_READ_RESULT_FAIL_KEYS)) {
    if (
      value.ns !== PROTOCOL_NS ||
      value.v !== PROTOCOL_VERSION ||
      value.type !== 'frame-read-result' ||
      value.ok !== false
    ) {
      return null;
    }
    if (!isValidRequestId(value.requestId)) return null;
    if (!isValidFrameInstanceId(value.frameInstanceId)) return null;
    // An invalid error code is rejected outright. `unknown` is never implied
    // here; only a legitimate sender that explicitly chose `unknown` is
    // accepted, so a malformed failure never becomes a completed branch.
    if (!isWpsReadErrorCode(value.errorCode)) return null;
    return createFrameReadResultFail(
      value.requestId,
      value.frameInstanceId,
      value.errorCode,
    );
  }
  return null;
}

export function parseFinalReadResult(raw: unknown): FinalReadResult | null {
  const shape = snapshotShape(raw);
  if (shape === null) return null;
  const value = raw as Record<string, unknown>;
  // Discriminate success vs failure by exact own-data-key shape first. Both
  // matches reuse the same single own-key/descriptor snapshot, so this parser
  // calls `Reflect.ownKeys` exactly once.
  if (snapshotMatchesExactKeys(shape, FINAL_READ_RESULT_OK_KEYS)) {
    if (
      value.ns !== PROTOCOL_NS ||
      value.v !== PROTOCOL_VERSION ||
      value.type !== 'read-result' ||
      value.ok !== true
    ) {
      return null;
    }
    if (!isValidRequestId(value.requestId)) return null;
    if (typeof value.text !== 'string' || value.text.length > MAX_TEXT_LENGTH) {
      return null;
    }
    return createFinalReadResultOk(value.requestId, value.text);
  }
  if (snapshotMatchesExactKeys(shape, FINAL_READ_RESULT_FAIL_KEYS)) {
    if (
      value.ns !== PROTOCOL_NS ||
      value.v !== PROTOCOL_VERSION ||
      value.type !== 'read-result' ||
      value.ok !== false
    ) {
      return null;
    }
    if (!isValidRequestId(value.requestId)) return null;
    // An invalid outcome code is rejected outright; `unknown` is never
    // implied here, so a malformed failure never becomes a final result.
    if (!isReadOutcomeErrorCode(value.errorCode)) return null;
    return createFinalReadResultFail(value.requestId, value.errorCode);
  }
  return null;
}

export function parseDocumentInvalidated(
  raw: unknown,
): DocumentInvalidatedMessage | null {
  const shape = snapshotShape(raw);
  if (
    shape === null ||
    !snapshotMatchesExactKeys(shape, DOCUMENT_INVALIDATED_KEYS)
  ) {
    return null;
  }
  const value = raw as Record<string, unknown>;
  if (
    value.ns !== PROTOCOL_NS ||
    value.v !== PROTOCOL_VERSION ||
    value.type !== 'document-invalidated'
  ) {
    return null;
  }
  return createDocumentInvalidated();
}
