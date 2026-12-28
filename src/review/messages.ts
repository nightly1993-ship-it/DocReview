/**
 * Background protocol between Content Script/Popup and the MV3 worker. The
 * Content Script never holds or sends provider credentials; review still uses
 * an allowlisted DTO with optional numbering, while auth control messages contain ids and
 * bounded status only.
 */

import type { ChatWireMessage } from './core/chat';
import type { ReviewNumbering } from './core/numbering-context';
import {
  MAX_ASSISTANT_CHARS,
  MAX_CHAT_MESSAGE_CHARS,
  MAX_CHAT_WIRE_MESSAGES,
} from './core/chat';
import type { ProfileId, RequestId } from '../domain/review';
import { buildGatewayReviewRequest, type GatewayReviewRequest } from './gateway/gateway-contract';
import { MAX_TEXT_LENGTH } from '../wps/read-protocol';
import { APPROVED_LOCALE, APPROVED_PROFILE } from './gateway/gateway-limits';
import { validateGatewayResponse, type ValidatedGatewayResponse } from './gateway/gateway-schema';
import type { BoundaryReason, OneShotWriteOutcome, WriteMismatchStage } from '../wps/one-shot-write';
import type { OneShotRevealOutcome } from '../wps/one-shot-reveal';
import type { OneShotNumberingConvertArgs } from '../wps/one-shot-numbering-convert';
import {
  parseNumberingConvertResponse,
  parseNumberingReadResponse,
  type NumberingConvertOutcome,
  type NumberingReadOutcome,
} from './numbering-messages';
import type { LayoutReadErrorCode } from '../wps/one-shot-layout-read';
import type {
  LayoutApplyFailStage,
  LayoutApplyOutcome,
  OneShotLayoutApplyCounts,
  OneShotLayoutApplyErrorCode,
  OneShotLayoutApplyPerformance,
} from '../wps/one-shot-layout-apply';
import type {
  LayoutFinding,
  LayoutFindingReason,
  LayoutReport,
} from '../layout/report';
import { LAYOUT_PARAGRAPH_SAFETY_CAP } from '../layout/values';
import { isWpsTarget } from '../wps/wps-target';
import { MAX_REVIEW_THINKING_CHARS } from './provider/thinking';
import type { WriteErrorCode } from './core/write-transaction';
import {
  MAX_DISCOVERED_MODELS,
  MAX_MODEL_ID_LENGTH,
  MAX_MODEL_LABEL_LENGTH,
  type DiscoveredModel,
} from './provider/model-discovery';

/** Compile-time complete list of boundary refusal reasons (type-only import keeps MAIN code out). */
const BOUNDARY_REASON_CODES: Readonly<Record<BoundaryReason, true>> = {
  size: true, encoding: true, view: true, objects: true, 'special-content': true, table: true,
  numbering: true, 'paragraph-format': true, 'character-format': true, 'unverified-editor': true, timeout: true,
};

/** Failure codes the Background is allowed to return. */
export type ReviewFailureCode =
  | 'no-key'
  | 'unauthorized'
  | 'rate-limited'
  | 'payload-invalid'
  | 'upstream-failed'
  | 'timeout'
  | 'transport-failed'
  | 'source-read-failed'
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
    /** The edit adds a paragraph-start number: MAIN must confirm live that the paragraph has no automatic number. */
    numberingGuard?: true;
  };
  /** Identity of the editor document the write was prepared on (wps-target.ts). */
  target: string;
}

export type BackgroundRequestMessage =
  | { type: 'docreview-has-key' }
  | { type: 'docreview-review'; request: GatewayReviewRequest }
  | { type: 'docreview-chat'; messages: readonly ChatWireMessage[]; requestId?: string }
  | { type: 'docreview-cancel-model'; requestId: string }
  | { type: 'docreview-model-heartbeat'; requestId: string }
  | { type: 'docreview-oauth'; providerId: string }
  | { type: 'docreview-list-models'; providerId: string }
  | {
      type: 'docreview-device-auth';
      providerId: string;
      action: 'start' | 'poll' | 'cancel' | 'status';
    }
  | { type: 'docreview-layout-read' }
  | { type: 'docreview-layout-live-read' }
  | { type: 'docreview-wps-target' }
  // Writes, restores, locates and applies are always bound to a document.
  | { type: 'docreview-layout-apply'; target: string }
  | WriteRequestMessage
  // Both bound to the editor document the session read, like writes.
  | { type: 'docreview-numbering-read'; text: string; target: string }
  | { type: 'docreview-numbering-convert'; request: OneShotNumberingConvertArgs; target: string }
  | {
      type: 'docreview-reveal';
      request: {
        rawStart: number;
        rawEnd: number;
        originalText: string;
      };
      target: string;
    };

export type BackgroundResponse =
  | { ok: true; modelRequestActive: boolean }
  | { ok: true; hasKey: true; modelId: string; modelLabel: string }
  | { ok: true; hasKey: false }
  | { ok: true; value: ValidatedGatewayResponse; requestedModel?: string; servedModel?: string }
  | { ok: true; text: string; requestedModel?: string; servedModel?: string }
  | { ok: true; outcome: OneShotWriteOutcome }
  | { ok: true; numberingRead: NumberingReadOutcome }
  | { ok: true; numberingConvert: NumberingConvertOutcome }
  | { ok: true; reveal: OneShotRevealOutcome }
  | { ok: true; target: string }
  | { ok: true; models: readonly DiscoveredModel[]; pageCount?: number; truncated?: boolean; credentialGeneration?: number }
  | { ok: true; layout: LayoutReport }
  | {
      ok: true;
      applied: number;
      counts?: OneShotLayoutApplyCounts;
      summary?: string;
      performance?: OneShotLayoutApplyPerformance;
    }
  | {
      ok: true;
      deviceStatus: 'pending';
      userCode?: string;
      verificationUri?: string;
      expiresAt?: number;
      retryAfterMs?: number;
    }
  | { ok: true; deviceStatus: 'connected' | 'cancelled' }
  | {
      ok: false;
      error:
        | ReviewFailureCode
        | WriteErrorCode
        | LayoutReadErrorCode
        | OneShotLayoutApplyErrorCode;
      detail?: string;
    };

const REQUEST_KEYS: readonly string[] = ['requestId', 'text', 'profile', 'locale', 'numbering'];

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
}

/**
 * Strictly parsed Device Auth response. `panel` is a start/status pending with
 * the UI fields needed to show and verify the code; `poll` is a pending poll
 * response carrying only the retry delay. `connected`/`cancelled`/`error` are
 * terminal. The parser never exposes deviceCode/secret/binding/generation.
 */
export type DeviceAuthResponse =
  | {
      ok: true;
      kind: 'panel';
      userCode: string;
      verificationUri: string;
      expiresAt: number;
      retryAfterMs?: number;
    }
  | { ok: true; kind: 'poll'; retryAfterMs?: number }
  | { ok: true; kind: 'connected' }
  | { ok: true; kind: 'cancelled' }
  | { ok: false; kind: 'error'; error: string; detail?: string };

const DEVICE_PANEL_KEYS: readonly string[] = [
  'ok',
  'deviceStatus',
  'userCode',
  'verificationUri',
  'expiresAt',
  'retryAfterMs',
];
const DEVICE_POLL_KEYS: readonly string[] = ['ok', 'deviceStatus', 'retryAfterMs'];
const DEVICE_TERMINAL_KEYS: readonly string[] = ['ok', 'deviceStatus'];
const DEVICE_ERROR_KEYS: readonly string[] = ['ok', 'error', 'detail'];

function hasOnlyOwnDataKeys(
  record: Record<string, unknown>,
  allowed: readonly string[],
): boolean {
  const keys = Reflect.ownKeys(record);
  return keys.every((key) => {
    if (typeof key !== 'string' || !allowed.includes(key)) return false;
    const descriptor = Object.getOwnPropertyDescriptor(record, key);
    return descriptor !== undefined && Object.hasOwn(descriptor, 'value');
  });
}

function hasExactOwnDataKeys(
  record: Record<string, unknown>,
  expected: readonly string[],
): boolean {
  return (
    Reflect.ownKeys(record).length === expected.length &&
    hasOnlyOwnDataKeys(record, expected)
  );
}

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Strictly parses a Background Device Auth response from an untrusted runtime
 * value. `expected` selects which pending kind the caller accepts ('panel' for
 * start/status, 'poll' for poll; 'any' for the content-script guard). It
 * rejects extra own keys (deviceCode/token/binding/generation), accessor-only
 * properties, wrong types, and out-of-range userCode/URL/expiry/retry.
 */
export function parseDeviceAuthResponse(
  value: unknown,
  expected: 'panel' | 'poll' | 'any' = 'any',
  nowMs = Date.now(),
): DeviceAuthResponse | null {
  if (!isPlainObject(value)) return null;
  const record = value;
  const ok = record.ok;
  if (ok !== true && ok !== false) return null;

  if (ok === false) {
    if (!hasOnlyOwnDataKeys(record, DEVICE_ERROR_KEYS)) return null;
    if (
      typeof record.error !== 'string' ||
      record.error.length === 0 ||
      record.error.length > 64
    ) {
      return null;
    }
    if (
      record.detail !== undefined &&
      (typeof record.detail !== 'string' || record.detail.length > 512)
    ) {
      return null;
    }
    return {
      ok: false,
      kind: 'error',
      error: record.error,
      ...(record.detail !== undefined ? { detail: record.detail } : {}),
    };
  }

  if (record.deviceStatus === 'connected' || record.deviceStatus === 'cancelled') {
    if (expected === 'panel') return null;
    if (!hasOnlyOwnDataKeys(record, DEVICE_TERMINAL_KEYS)) return null;
    return { ok: true, kind: record.deviceStatus };
  }
  if (record.deviceStatus !== 'pending') return null;

  const hasPanel =
    record.userCode !== undefined ||
    record.verificationUri !== undefined ||
    record.expiresAt !== undefined;
  const hasPoll = record.retryAfterMs !== undefined;

  if (hasPanel) {
    if (expected === 'poll') return null;
    if (!hasOnlyOwnDataKeys(record, DEVICE_PANEL_KEYS)) return null;
    const userCode = record.userCode;
    const verificationUri = record.verificationUri;
    const expiresAt = record.expiresAt;
    const retryAfterMs = record.retryAfterMs;
    if (
      typeof userCode !== 'string' ||
      userCode.length === 0 ||
      userCode.length > 256 ||
      /[\r\n]/u.test(userCode)
    ) {
      return null;
    }
    if (
      typeof verificationUri !== 'string' ||
      verificationUri.length === 0 ||
      verificationUri.length > 2048 ||
      !isHttpsUrl(verificationUri)
    ) {
      return null;
    }
    if (
      typeof expiresAt !== 'number' ||
      !Number.isFinite(expiresAt) ||
      expiresAt <= nowMs
    ) {
      return null;
    }
    if (
      retryAfterMs !== undefined &&
      (typeof retryAfterMs !== 'number' ||
        !Number.isFinite(retryAfterMs) ||
        retryAfterMs < 0)
    ) {
      return null;
    }
    return {
      ok: true,
      kind: 'panel',
      userCode,
      verificationUri,
      expiresAt,
      ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
    };
  }

  if (hasPoll) {
    if (expected === 'panel') return null;
    if (!hasOnlyOwnDataKeys(record, DEVICE_POLL_KEYS)) return null;
    const retryAfterMs = record.retryAfterMs;
    if (typeof retryAfterMs !== 'number' || !Number.isFinite(retryAfterMs) || retryAfterMs < 0) {
      return null;
    }
    return { ok: true, kind: 'poll', retryAfterMs };
  }
  return null;
}

/**
 * Strictly parses a Background `docreview-list-models` response from an
 * untrusted runtime value. Only `ok: true` with a bounded `models` array is
 * accepted; each model is exactly `{ id, label }` within the discovery bounds
 * and no extra keys/accessors pass. A failure (or a response carrying any
 * credential/device field) is rejected so the Popup falls back to the static
 * catalog.
 */
export function parseListModelsResponse(
  value: unknown,
): { ok: true; models: readonly DiscoveredModel[]; pageCount?: number; truncated?: boolean; credentialGeneration?: number } | null {
  if (!isPlainObject(value)) return null;
  const record = value;
  if (record.ok !== true) return null;
  if (!hasOnlyOwnDataKeys(record, ['ok', 'models', 'pageCount', 'truncated', 'credentialGeneration'])) return null;
  const generation = record.credentialGeneration;
  if (generation !== undefined && (typeof generation !== 'number' || !Number.isSafeInteger(generation) || generation < 0)) return null;
  if (record.pageCount !== undefined && (typeof record.pageCount !== 'number' || !Number.isInteger(record.pageCount) || record.pageCount < 1 || record.pageCount > 4)) return null;
  if (record.truncated !== undefined && typeof record.truncated !== 'boolean') return null;
  const models = record.models;
  if (
    !Array.isArray(models) ||
    models.length === 0 ||
    models.length > MAX_DISCOVERED_MODELS
  ) {
    return null;
  }
  const out: DiscoveredModel[] = [];
  for (const item of models) {
    if (!isPlainObject(item)) return null;
    if (!hasOnlyOwnDataKeys(item, ['id', 'label'])) return null;
    const id = item.id;
    const label = item.label;
    if (
      typeof id !== 'string' ||
      id.trim().length === 0 ||
      id.length > MAX_MODEL_ID_LENGTH ||
      /[\r\n]/u.test(id)
    ) {
      return null;
    }
    if (
      typeof label !== 'string' ||
      label.trim().length === 0 ||
      label.length > MAX_MODEL_LABEL_LENGTH ||
      /[\r\n]/u.test(label)
    ) {
      return null;
    }
    out.push({ id: id.trim(), label: label.trim() });
  }
  return { ok: true, models: out,
    ...(generation === undefined ? {} : { credentialGeneration: generation }),
    ...(record.pageCount === undefined ? {} : { pageCount: record.pageCount as number }), ...(record.truncated === undefined ? {} : { truncated: record.truncated as boolean }) };
}

const LAYOUT_FINDING_KEYS: readonly string[] = [
  'details',
  'id',
  'label',
  'expected',
  'observed',
  'status',
  'reason',
  'source',
];
const LAYOUT_REPORT_KEYS: readonly string[] = [
  'templateVersion',
  'unit',
  'items',
];
const LAYOUT_STATUSES = new Set(['match', 'mismatch', 'unchecked']);
// 2.1.60: findings come only from the current editor; saved-file reasons are gone.
const LAYOUT_REASONS = new Set([
  'not-probed',
  'unit-unknown',
  'api-unsupported',
  'not-number',
]);
const PAGE_UNITS = new Set(['mm', 'pt', 'twips', 'px', 'unknown']);

function isBoundedText(value: unknown, max: number): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.length <= max &&
    !/\r|\n/u.test(value)
  );
}

/**
 * Strictly parses one layout finding from an untrusted runtime value. Only the
 * exact own data keys above are accepted; `observed` may be null, `reason` is
 * optional, and display strings are bounded and CR/LF-free. Local locator excerpts
 * may contain LF; they have a separate 2048-character bound. Anything else fails.
 */
export function parseLayoutFinding(value: unknown): LayoutFinding | null {
  if (!isPlainObject(value)) return null;
  const record = value;
  if (!hasOnlyOwnDataKeys(record, LAYOUT_FINDING_KEYS)) return null;
  const id = record.id;
  const label = record.label;
  const expected = record.expected;
  const observed = record.observed;
  const status = record.status;
  const reason = record.reason;
  if (
    !isBoundedText(id, 64) ||
    !isBoundedText(label, 128) ||
    !isBoundedText(expected, 128)
  ) {
    return null;
  }
  if (observed !== null && !isBoundedText(observed, 128)) return null;
  if (typeof status !== 'string' || !LAYOUT_STATUSES.has(status)) return null;
  if (reason !== undefined && (typeof reason !== 'string' || !LAYOUT_REASONS.has(reason))) {
    return null;
  }
  const source = record.source;
  if (source !== undefined && source !== 'live-editor') return null;
  if (source === 'live-editor' && !id.startsWith('live-')) return null;
  let details: LayoutFinding['details'];
  if (record.details !== undefined) {
    if (!Array.isArray(record.details) || record.details.length > 30) return null;
    const parsed = [];
    for (const d of record.details) {
      if (!isPlainObject(d) || !hasOnlyOwnDataKeys(d,['paragraph','observed','expected','status','anchor']) ||
        typeof d.paragraph !== 'number' || !Number.isSafeInteger(d.paragraph) || d.paragraph < 1 || d.paragraph > 10000 ||
        !isBoundedText(d.observed,128) || !isBoundedText(d.expected,128) || typeof d.status !== 'string' || !LAYOUT_STATUSES.has(d.status) ||
        (d.anchor !== undefined && (typeof d.anchor !== 'string' || !d.anchor.trim() || d.anchor.length > 2048 || d.anchor.includes('\r')))) return null;
      parsed.push({ paragraph:d.paragraph, observed:d.observed, expected:d.expected, status:d.status as LayoutFinding['status'], ...(d.anchor === undefined ? {} : {anchor:d.anchor as string}) });
    }
    details = parsed;
  }
  const finding: LayoutFinding = {
    ...(details ? { details } : {}),
    id,
    label,
    expected,
    observed,
    status: status as LayoutFinding['status'],
  };
  if (reason !== undefined) {
    finding.reason = reason as LayoutFindingReason;
  }
  if (source !== undefined) finding.source = source as LayoutFinding['source'];
  return finding;
}

/**
 * Strictly parses a Background `docreview-layout-read` success response from an
 * untrusted runtime value. Only `{ ok: true, layout }` with a bounded report
 * passes; a response carrying a layout alongside hasKey/text/value/outcome is
 * rejected so the Content Script never renders a smuggled success.
 */
export function parseLayoutReportResponse(value: unknown): LayoutReport | null {
  if (!isPlainObject(value)) return null;
  const record = value;
  if (record.ok !== true) return null;
  if (!hasOnlyOwnDataKeys(record, ['ok', 'layout'])) return null;
  const layout = record.layout;
  if (!isPlainObject(layout)) return null;
  const report = layout;
  if (!hasOnlyOwnDataKeys(report, LAYOUT_REPORT_KEYS)) return null;
  const templateVersion = report.templateVersion;
  const unit = report.unit;
  const items = report.items;
  if (
    !isBoundedText(templateVersion, 64) ||
    typeof unit !== 'string' ||
    !PAGE_UNITS.has(unit) ||
    !Array.isArray(items) ||
    items.length === 0 ||
    items.length > 64
  ) {
    return null;
  }
  const parsed: LayoutFinding[] = [];
  for (const item of items) {
    const finding = parseLayoutFinding(item);
    if (finding === null) return null;
    parsed.push(finding);
  }
  return {
    templateVersion,
    unit: unit as LayoutReport['unit'],
    items: parsed,
  };
}

/** Maximum length for the human-readable M9 write diagnostic. */
const LAYOUT_APPLY_SUMMARY_MAX = 120;

const LAYOUT_APPLY_COUNT_KEYS = [
  'total',
  'pageMargins',
  'title',
  'recipient',
  'tables',
  'leadingSpaces',
  'alignment',
  'lineSpacing',
  'spacing',
  'styleSpacing',
  'firstLineIndent',
  'font',
] as const;
const LAYOUT_APPLY_STYLE_SPACING_KEYS = [
  'attempted',
  'resolved',
  'accepted',
] as const;
const LAYOUT_APPLY_PAGE_MARGIN_KEYS = ['success', 'mismatch', 'skipped'] as const;
const LAYOUT_APPLY_TITLE_KEYS = ['detected'] as const;
const LAYOUT_APPLY_TABLE_KEYS = ['detected', 'autofit'] as const;
const LAYOUT_APPLY_LEADING_SPACE_KEYS = ['matched', 'success', 'failed'] as const;
const LAYOUT_APPLY_ALIGNMENT_KEYS = [
  'success',
  'propLive',
  'propSnap',
  'propBoth',
  'selProp',
] as const;
const LAYOUT_APPLY_LINE_SPACING_KEYS = [
  'success',
  'spacingObj',
  'spacingRule',
  'spacingPositional',
] as const;
/** 与 one-shot 的样式段距目标上限保持一致（self-contained 常量）。 */
const LAYOUT_STYLE_SPACING_TARGET_CAP = 8;
const LAYOUT_APPLY_SPACING_READBACK_KEYS = [
  'success',
  'readBackZero',
  'readBackNonZero',
  'readBackUnavailable',
] as const;
const LAYOUT_APPLY_SUCCESS_KEYS = ['success'] as const;
const LAYOUT_APPLY_PERFORMANCE_KEYS = [
  'totalMs',
  'readMs',
  'writeMs',
  'settleMs',
  'settleCalls',
  'settleTimeouts',
  'stylePasses',
  'fallbackPasses',
  'barrierMs', 'settleDelayMs', 'readySamples', 'skippedWrites',
] as const;
/** Wall-clock ms fields are capped at one hour; event counters at one million. */
const LAYOUT_APPLY_PERFORMANCE_MS_CAP = 3_600_000;
const LAYOUT_APPLY_PERFORMANCE_EVENT_CAP = 1_000_000;

function hasRequiredOwnDataKeys(
  record: Record<string, unknown>,
  required: readonly string[],
): boolean {
  return required.every((key) => {
    const descriptor = Object.getOwnPropertyDescriptor(record, key);
    return descriptor !== undefined && Object.hasOwn(descriptor, 'value');
  });
}

function parseApplyCounter(value: unknown, total: number): number | null {
  return typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= total
    ? value
    : null;
}

function parseApplyFieldCounts(
  value: unknown,
  total: number,
  keys: readonly string[],
): { success: number } | null {
  if (!isPlainObject(value)) return null;
  if (!hasOnlyOwnDataKeys(value, keys) || !hasRequiredOwnDataKeys(value, LAYOUT_APPLY_SUCCESS_KEYS)) {
    return null;
  }
  const success = parseApplyCounter(value.success, total);
  return success === null ? null : { success };
}

function parseLayoutApplyCounts(value: unknown): OneShotLayoutApplyCounts | null {
  if (!isPlainObject(value) || !hasOnlyOwnDataKeys(value, LAYOUT_APPLY_COUNT_KEYS)) {
    return null;
  }
  if (!hasRequiredOwnDataKeys(value, LAYOUT_APPLY_COUNT_KEYS)) return null;
  const total = parseApplyCounter(value.total, LAYOUT_PARAGRAPH_SAFETY_CAP);
  if (total === null) return null;

  const pageMarginsValue = value.pageMargins;
  const titleValue = value.title;
  const recipientValue = value.recipient;
  const tablesValue = value.tables;
  const leadingSpacesValue = value.leadingSpaces;
  const alignmentValue = value.alignment;
  const lineSpacingValue = value.lineSpacing;
  const spacingValue = value.spacing;
  const styleSpacingValue = value.styleSpacing;
  const firstLineIndentValue = value.firstLineIndent;
  const fontValue = value.font;
  if (
    !isPlainObject(pageMarginsValue) ||
    !isPlainObject(titleValue) ||
    !isPlainObject(recipientValue) ||
    !isPlainObject(tablesValue) ||
    !isPlainObject(leadingSpacesValue) ||
    !isPlainObject(alignmentValue) ||
    !isPlainObject(lineSpacingValue)
  ) return null;
  if (!isPlainObject(firstLineIndentValue) || !isPlainObject(fontValue)) return null;
  if (
    !hasOnlyOwnDataKeys(pageMarginsValue, LAYOUT_APPLY_PAGE_MARGIN_KEYS) ||
    !hasRequiredOwnDataKeys(pageMarginsValue, LAYOUT_APPLY_PAGE_MARGIN_KEYS) ||
    !hasOnlyOwnDataKeys(titleValue, LAYOUT_APPLY_TITLE_KEYS) ||
    !hasRequiredOwnDataKeys(titleValue, LAYOUT_APPLY_TITLE_KEYS) ||
    !hasOnlyOwnDataKeys(recipientValue, LAYOUT_APPLY_TITLE_KEYS) ||
    !hasRequiredOwnDataKeys(recipientValue, LAYOUT_APPLY_TITLE_KEYS) ||
    !hasOnlyOwnDataKeys(tablesValue, LAYOUT_APPLY_TABLE_KEYS) ||
    !hasRequiredOwnDataKeys(tablesValue, LAYOUT_APPLY_TABLE_KEYS) ||
    !hasOnlyOwnDataKeys(leadingSpacesValue, LAYOUT_APPLY_LEADING_SPACE_KEYS) ||
    !hasRequiredOwnDataKeys(leadingSpacesValue, LAYOUT_APPLY_LEADING_SPACE_KEYS) ||
    !hasOnlyOwnDataKeys(alignmentValue, LAYOUT_APPLY_ALIGNMENT_KEYS) ||
    !hasRequiredOwnDataKeys(alignmentValue, LAYOUT_APPLY_ALIGNMENT_KEYS) ||
    !hasOnlyOwnDataKeys(lineSpacingValue, LAYOUT_APPLY_LINE_SPACING_KEYS) ||
    !hasRequiredOwnDataKeys(lineSpacingValue, LAYOUT_APPLY_LINE_SPACING_KEYS)
  ) {
    return null;
  }
  const pageMarginsSuccess = parseApplyCounter(pageMarginsValue.success, 4);
  const pageMarginsMismatch = parseApplyCounter(pageMarginsValue.mismatch, 4);
  const pageMarginsSkipped = parseApplyCounter(pageMarginsValue.skipped, 4);
  const titleDetected = parseApplyCounter(titleValue.detected, 1);
  const recipientDetected = parseApplyCounter(recipientValue.detected, 1);
  const tablesDetected = parseApplyCounter(tablesValue.detected, 10000);
  const tablesAutofit = parseApplyCounter(tablesValue.autofit, 10000);
  const leadingSpacesMatched = parseApplyCounter(leadingSpacesValue.matched, total);
  const leadingSpacesSuccess = parseApplyCounter(leadingSpacesValue.success, total);
  const leadingSpacesFailed = parseApplyCounter(leadingSpacesValue.failed, total);
  const alignmentSuccess = parseApplyCounter(alignmentValue.success, total);
  const lineSpacingSuccess = parseApplyCounter(lineSpacingValue.success, total);
  const firstLineIndent = parseApplyFieldCounts(
    firstLineIndentValue,
    total,
    LAYOUT_APPLY_SUCCESS_KEYS,
  );
  if (
    !isPlainObject(spacingValue) ||
    !hasOnlyOwnDataKeys(spacingValue, LAYOUT_APPLY_SPACING_READBACK_KEYS) ||
    !hasRequiredOwnDataKeys(spacingValue, LAYOUT_APPLY_SPACING_READBACK_KEYS)
  ) {
    return null;
  }
  const spacingSuccess = parseApplyCounter(spacingValue.success, total);
  const spacingReadBackZero = parseApplyCounter(spacingValue.readBackZero, total);
  const spacingReadBackNonZero = parseApplyCounter(spacingValue.readBackNonZero, total);
  const spacingReadBackUnavailable = parseApplyCounter(
    spacingValue.readBackUnavailable,
    total,
  );
  if (
    spacingSuccess === null ||
    spacingReadBackZero === null ||
    spacingReadBackNonZero === null ||
    spacingReadBackUnavailable === null
  ) {
    return null;
  }
  const spacing = {
    success: spacingSuccess,
    readBackZero: spacingReadBackZero,
    readBackNonZero: spacingReadBackNonZero,
    readBackUnavailable: spacingReadBackUnavailable,
  };
  if (
    !isPlainObject(styleSpacingValue) ||
    !hasOnlyOwnDataKeys(styleSpacingValue, LAYOUT_APPLY_STYLE_SPACING_KEYS) ||
    !hasRequiredOwnDataKeys(styleSpacingValue, LAYOUT_APPLY_STYLE_SPACING_KEYS)
  ) {
    return null;
  }
  const styleSpacingAttempted = parseApplyCounter(
    styleSpacingValue.attempted,
    LAYOUT_STYLE_SPACING_TARGET_CAP,
  );
  const styleSpacingResolved = parseApplyCounter(
    styleSpacingValue.resolved,
    LAYOUT_STYLE_SPACING_TARGET_CAP,
  );
  const styleSpacingAccepted = parseApplyCounter(
    styleSpacingValue.accepted,
    LAYOUT_STYLE_SPACING_TARGET_CAP,
  );
  if (
    styleSpacingAttempted === null ||
    styleSpacingResolved === null ||
    styleSpacingAccepted === null ||
    styleSpacingResolved > styleSpacingAttempted ||
    styleSpacingAccepted > styleSpacingResolved
  ) {
    return null;
  }
  const styleSpacing = {
    attempted: styleSpacingAttempted,
    resolved: styleSpacingResolved,
    accepted: styleSpacingAccepted,
  };
  const font = parseApplyFieldCounts(fontValue, total, LAYOUT_APPLY_SUCCESS_KEYS);
  if (
    pageMarginsSuccess === null ||
    pageMarginsMismatch === null ||
    pageMarginsSkipped === null ||
    pageMarginsSuccess + pageMarginsMismatch + pageMarginsSkipped !== 4 ||
    titleDetected === null ||
    recipientDetected === null ||
    tablesDetected === null ||
    tablesAutofit === null ||
    tablesAutofit > tablesDetected ||
    leadingSpacesMatched === null ||
    leadingSpacesSuccess === null ||
    leadingSpacesFailed === null ||
    leadingSpacesSuccess + leadingSpacesFailed !== leadingSpacesMatched ||
    alignmentSuccess === null ||
    lineSpacingSuccess === null ||
    firstLineIndent === null ||
    spacing === null ||
    font === null
  ) {
    return null;
  }
  const propLive = parseApplyCounter(alignmentValue.propLive, total);
  const propSnap = parseApplyCounter(alignmentValue.propSnap, total);
  const propBoth = parseApplyCounter(alignmentValue.propBoth, total);
  const selProp = parseApplyCounter(alignmentValue.selProp, total);
  const spacingObj = parseApplyCounter(lineSpacingValue.spacingObj, total);
  const spacingRule = parseApplyCounter(lineSpacingValue.spacingRule, total);
  const spacingPositional = parseApplyCounter(lineSpacingValue.spacingPositional, total);
  if (
    propLive === null ||
    propSnap === null ||
    propBoth === null ||
    selProp === null ||
    spacingObj === null ||
    spacingRule === null ||
    spacingPositional === null
  ) {
    return null;
  }
  if (
    propLive + propSnap + propBoth + selProp > alignmentSuccess ||
    spacingObj + spacingRule + spacingPositional > lineSpacingSuccess
  ) {
    return null;
  }
  return {
    total,
    pageMargins: {
      success: pageMarginsSuccess,
      mismatch: pageMarginsMismatch,
      skipped: pageMarginsSkipped,
    },
    title: { detected: titleDetected },
    recipient: { detected: recipientDetected },
    tables: { detected: tablesDetected, autofit: tablesAutofit },
    leadingSpaces: {
      matched: leadingSpacesMatched,
      success: leadingSpacesSuccess,
      failed: leadingSpacesFailed,
    },
    alignment: {
      success: alignmentSuccess,
      propLive,
      propSnap,
      propBoth,
      selProp,
    },
    lineSpacing: {
      success: lineSpacingSuccess,
      spacingObj,
      spacingRule,
      spacingPositional,
    },
    spacing,
    styleSpacing,
    firstLineIndent,
    font,
  };
}

/**
 * Strictly parses the optional in-memory timing summary of one M9 apply run.
 * Only the exact eight own data keys pass; every value must be a non-negative
 * safe integer within its bounded cap. A missing `performance` key is simply
 * absent (old responses stay accepted); a malformed one rejects the response.
 */
function parseLayoutApplyPerformance(
  value: unknown,
): OneShotLayoutApplyPerformance | null {
  if (
    !isPlainObject(value) ||
    !hasOnlyOwnDataKeys(value, LAYOUT_APPLY_PERFORMANCE_KEYS)
  ) {
    return null;
  }
  const parseBounded = (raw: unknown, cap: number): number | null =>
    typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0 && raw <= cap
      ? raw
      : null;
  const totalMs = parseBounded(value.totalMs, LAYOUT_APPLY_PERFORMANCE_MS_CAP);
  const readMs = parseBounded(value.readMs, LAYOUT_APPLY_PERFORMANCE_MS_CAP);
  const writeMs = parseBounded(value.writeMs, LAYOUT_APPLY_PERFORMANCE_MS_CAP);
  const settleMs = parseBounded(value.settleMs, LAYOUT_APPLY_PERFORMANCE_MS_CAP);
  const settleCalls = parseBounded(value.settleCalls, LAYOUT_APPLY_PERFORMANCE_EVENT_CAP);
  const settleTimeouts = parseBounded(value.settleTimeouts, LAYOUT_APPLY_PERFORMANCE_EVENT_CAP);
  const stylePasses = parseBounded(value.stylePasses, LAYOUT_APPLY_PERFORMANCE_EVENT_CAP);
  const fallbackPasses = parseBounded(value.fallbackPasses, LAYOUT_APPLY_PERFORMANCE_EVENT_CAP);
  if (
    totalMs === null ||
    readMs === null ||
    writeMs === null ||
    settleMs === null ||
    settleCalls === null ||
    settleTimeouts === null ||
    stylePasses === null ||
    fallbackPasses === null
  ) {
    return null;
  }
  const extra: Partial<OneShotLayoutApplyPerformance> = {};
  for (const key of ['barrierMs', 'settleDelayMs', 'readySamples', 'skippedWrites'] as const) {
    if (value[key] === undefined) continue;
    const parsed = parseBounded(value[key], key.endsWith('Ms') ? LAYOUT_APPLY_PERFORMANCE_MS_CAP : LAYOUT_APPLY_PERFORMANCE_EVENT_CAP);
    if (parsed === null) return null;
    extra[key] = parsed;
  }
  return {
    ...extra,
    totalMs,
    readMs,
    writeMs,
    settleMs,
    settleCalls,
    settleTimeouts,
    stylePasses,
    fallbackPasses,
  };
}

/** Strictly parses the bounded success envelope returned by M9 format apply. */
export function parseLayoutApplyResponse(
  value: unknown,
): {
  ok: true;
  applied: number;
  counts?: OneShotLayoutApplyCounts;
  summary?: string;
  performance?: OneShotLayoutApplyPerformance;
} | null {
  if (!isPlainObject(value)) return null;
  const record = value;
  if (
    record.ok !== true ||
    !hasOnlyOwnDataKeys(record, ['ok', 'applied', 'counts', 'summary', 'performance'])
  ) {
    return null;
  }
  const applied = record.applied;
  if (
    typeof applied !== 'number' ||
    !Number.isSafeInteger(applied) ||
    applied < 0 ||
    applied > LAYOUT_PARAGRAPH_SAFETY_CAP
  ) {
    return null;
  }
  let counts: OneShotLayoutApplyCounts | undefined;
  if (record.counts !== undefined) {
    counts = parseLayoutApplyCounts(record.counts) ?? undefined;
    if (counts === undefined) return null;
    if (counts.total !== applied) return null;
  }
  let summary: string | undefined;
  if (record.summary !== undefined) {
    if (
      typeof record.summary !== 'string' ||
      record.summary.length === 0 ||
      record.summary.length > LAYOUT_APPLY_SUMMARY_MAX ||
      /[\r\n]/u.test(record.summary)
    ) {
      return null;
    }
    summary = record.summary;
  }
  let performance: OneShotLayoutApplyPerformance | undefined;
  if (record.performance !== undefined) {
    performance = parseLayoutApplyPerformance(record.performance) ?? undefined;
    if (performance === undefined) return null;
  }
  return {
    ok: true,
    applied,
    ...(counts === undefined ? {} : { counts }),
    ...(summary === undefined ? {} : { summary }),
    ...(performance === undefined ? {} : { performance }),
  };
}

/** Where an unconfirmed apply stopped (executeOneShotLayoutApply's stage names). */
export const LAYOUT_APPLY_FAIL_STAGES: readonly LayoutApplyFailStage[] = ['margins', 'title-blanks',
  'signature-spacing', 'signature-whitespace', 'attachment', 'width', 'paragraph', 'leading-spaces', 'recipient-blank', 'group-write',
  'finish', 'numbered-line', 'table-fit'];
const LAYOUT_APPLY_MAIN_ERRORS: readonly OneShotLayoutApplyErrorCode[] = ['no-wps-api', 'read-only', 'api-unsupported', 'apply-failed', 'unknown'];
const LAYOUT_READ_MAIN_ERRORS: readonly string[] = ['no-wps-api', 'api-unsupported', 'unknown'];

/**
 * Audit A-08: the MAIN apply result as the Background may forward it. A
 * success must pass the strict envelope parser; a failure carries only a MAIN
 * error code, and apply-failed only its `stage@index:s|e` stop point.
 * Anything else is null, which the Background reports as inject-failed (lock).
 */
export function parseLayoutApplyOutcome(value: unknown): LayoutApplyOutcome | null {
  if (!isPlainObject(value)) return null;
  if (value.ok === true) return parseLayoutApplyResponse(value);
  if (value.ok !== false) return null;
  const errorCode = LAYOUT_APPLY_MAIN_ERRORS.find((code) => code === value.errorCode);
  if (errorCode === undefined) return null;
  if (errorCode !== 'apply-failed') return hasOnlyOwnDataKeys(value, ['ok', 'errorCode']) ? { ok: false, errorCode } : null;
  if (!hasOnlyOwnDataKeys(value, ['ok', 'errorCode', 'stage']) || typeof value.stage !== 'string') return null;
  const stage = /^([a-z-]{1,32})@\d{1,5}:[se]$/u.exec(value.stage)?.[1];
  return LAYOUT_APPLY_FAIL_STAGES.some((known) => known === stage) ? { ok: false, errorCode, stage: value.stage } : null;
}

/** Audit A-08: a MAIN page-values read is forwarded only as values or a known MAIN error code. */
export function isLayoutReadMainOutcome(value: unknown): value is { ok: true; values: Record<string, unknown> }
  | { ok: false; errorCode: 'no-wps-api' | 'api-unsupported' | 'unknown' } {
  if (!isPlainObject(value)) return false;
  if (value.ok === true) return isPlainObject(value.values);
  return value.ok === false && typeof value.errorCode === 'string' && LAYOUT_READ_MAIN_ERRORS.includes(value.errorCode)
    && hasOnlyOwnDataKeys(value, ['ok', 'errorCode']);
}

export interface ReviewThinkingProgress {
  type: 'docreview-review-thinking';
  requestId: string;
  text: string;
  /** True once answer deltas started flowing after the thinking phase. */
  answer: boolean;
}

/** One-way Background→Content Script thinking preview for an in-flight review. */
export function parseReviewThinkingProgress(
  value: unknown,
): ReviewThinkingProgress | null {
  if (!isPlainObject(value)) return null;
  if (!hasExactOwnDataKeys(value, ['type', 'requestId', 'text', 'answer'])) {
    return null;
  }
  if (value.type !== 'docreview-review-thinking') return null;
  if (typeof value.requestId !== 'string' || value.requestId.length === 0) {
    return null;
  }
  if (value.requestId.length > 128 || /[\r\n]/u.test(value.requestId)) return null;
  if (typeof value.text !== 'string') return null;
  if (value.text.length > MAX_REVIEW_THINKING_CHARS) return null;
  if (typeof value.answer !== 'boolean') return null;
  return {
    type: 'docreview-review-thinking',
    requestId: value.requestId,
    text: value.text,
    answer: value.answer,
  };
}

/** One-way Background→Content Script notification that credentials changed. */
export function isCredentialsChangedMessage(value: unknown): boolean {
  if (!isPlainObject(value)) return false;
  const keys = Reflect.ownKeys(value);
  if (keys.length !== 1 || keys[0] !== 'type') return false;
  const descriptor = Object.getOwnPropertyDescriptor(value, 'type');
  return (
    descriptor !== undefined &&
    Object.hasOwn(descriptor, 'value') &&
    descriptor.value === 'docreview-credentials-changed'
  );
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
  if (Object.hasOwn(record, 'numbering') && record.numbering === undefined) return { ok: false };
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
      ...(Object.hasOwn(record, 'numbering') ? { numbering: record.numbering as ReviewNumbering } : {}),
    },
    { approvedProfiles: new Set<ProfileId>([APPROVED_PROFILE as ProfileId]) },
  );
  if (!built.ok) return { ok: false };
  if (built.value.locale !== APPROVED_LOCALE) return { ok: false };
  return { ok: true, value: built.value };
}

export type HasKeyResponse =
  | { ok: true; hasKey: true; modelId: string; modelLabel: string }
  | { ok: true; hasKey: false };

const HAS_KEY_TRUE_KEYS: readonly string[] = ['ok', 'hasKey', 'modelId', 'modelLabel'];
const HAS_KEY_FALSE_KEYS: readonly string[] = ['ok', 'hasKey'];

/**
 * Strictly parses a Background `docreview-has-key` response from an untrusted
 * runtime value. A connected response (`hasKey: true`) must carry exactly the
 * two bounded, non-CR model fields from the active profile (no credentials);
 * a disconnected response (`hasKey: false`) must carry neither. Extra keys,
 * accessor-only properties, wrong types, and out-of-range strings are rejected
 * so the Content Script shows the locally-requested model id, never the
 * model's own self-description.
 */
export function parseHasKeyResponse(value: unknown): HasKeyResponse | null {
  if (!isPlainObject(value)) return null;
  const record = value;
  if (record.ok !== true || (record.hasKey !== true && record.hasKey !== false)) {
    return null;
  }
  if (record.hasKey === false) {
    if (!hasOnlyOwnDataKeys(record, HAS_KEY_FALSE_KEYS)) return null;
    return { ok: true, hasKey: false };
  }
  if (!hasOnlyOwnDataKeys(record, HAS_KEY_TRUE_KEYS)) return null;
  const modelId = record.modelId;
  const modelLabel = record.modelLabel;
  if (
    typeof modelId !== 'string' ||
    modelId.trim().length === 0 ||
    modelId.length > MAX_MODEL_ID_LENGTH ||
    /[\r\n]/u.test(modelId)
  ) {
    return null;
  }
  if (
    typeof modelLabel !== 'string' ||
    modelLabel.trim().length === 0 ||
    modelLabel.length > MAX_MODEL_LABEL_LENGTH ||
    /[\r\n]/u.test(modelLabel)
  ) {
    return null;
  }
  return {
    ok: true,
    hasKey: true,
    modelId: modelId.trim(),
    modelLabel: modelLabel.trim(),
  };
}

/**
 * Strict parse of a chat success response (`{ok:true,text,servedModel?}`)
 * from an untrusted runtime value. `servedModel`, when present, must be a
 * bounded non-CR string within the model-id cap; a malformed one rejects the
 * whole response so the Content Script never renders an overlong/injected
 * model id. Without `servedModel` the key is simply absent.
 */
export function parseChatResponse(
  value: unknown,
): { ok: true; text: string; requestedModel?: string; servedModel?: string } | null {
  if (!isPlainObject(value)) return null;
  const record = value;
  if (record.ok !== true) return null;
  if (!hasOnlyOwnDataKeys(record, ['ok', 'text', 'requestedModel', 'servedModel'])) return null;
  const text = record.text;
  if (
    typeof text !== 'string' ||
    text.length === 0 ||
    text.length > MAX_ASSISTANT_CHARS
  ) {
    return null;
  }
  const models = parseModelPair(record);
  return models === null ? null : { ok: true, text, ...models };
}

/**
 * Strict parse of a review success response (`{ok:true,value,servedModel?}`).
 * The schema value stays exactly the validated gateway object; the optional
 * echoed model id is a separate bounded field that never widens the schema.
 */
export function parseReviewResponse(
  value: unknown,
): { ok: true; value: ValidatedGatewayResponse; requestedModel?: string; servedModel?: string } | null {
  if (!isPlainObject(value) || !hasOnlyOwnDataKeys(value, ['ok', 'value', 'requestedModel', 'servedModel'])
    || value.ok !== true) return null;
  const validated = validateGatewayResponse(value.value);
  if (!validated.ok) return null;
  const models = parseModelPair(value);
  return models === null ? null : { ok: true, value: validated.value, ...models };
}

/** Optional per-request model ids; a malformed one rejects the whole response. */
function parseModelPair(record: Record<string, unknown>): { requestedModel?: string; servedModel?: string } | null {
  const pair: { requestedModel?: string; servedModel?: string } = {};
  for (const key of ['requestedModel', 'servedModel'] as const) {
    const value = record[key];
    if (value === undefined) continue;
    if (!isBoundedModelString(value)) return null;
    pair[key] = value;
  }
  return pair;
}

/** Bounded, non-empty, CR/LF-free model-id string (shared cap with discovery). */
function isBoundedModelString(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.length <= MAX_MODEL_ID_LENGTH &&
    !/[\r\n]/u.test(value)
  );
}

const WRITE_OUTCOME_ERROR_CODES = [
  'boundary-unsupported',
  'range-mismatch',
  'no-wps-api',
  'read-only',
  'write-failed',
  'verify-failed',
  'inject-failed',
  'target-ambiguous',
  'target-changed',
] as const;

const BACKGROUND_ONLY_OUTCOME_CODES = new Set([
  'target-changed',
  'target-ambiguous',
  'inject-failed',
]);

/** Strict parser for the untrusted result returned by injected MAIN code. */
export function parseOneShotWriteOutcome(
  value: unknown,
  options?: { fromMain?: boolean },
): OneShotWriteOutcome | null {
  if (!isPlainObject(value)) return null;
  if (!hasOnlyOwnDataKeys(value, ['ok', 'textAfter', 'errorCode', 'restoreRange', 'stage', 'reason'])) return null;
  if (value.ok === true) {
    const successKeys = Object.hasOwn(value, 'restoreRange')
      ? ['ok', 'textAfter', 'restoreRange'] : ['ok', 'textAfter'];
    if (!hasExactOwnDataKeys(value, successKeys)) return null;
    if (
      typeof value.textAfter !== 'string' ||
      value.textAfter.length > MAX_TEXT_LENGTH
    ) {
      return null;
    }
    if (Object.hasOwn(value, 'restoreRange')) {
      const range = value.restoreRange;
      if (
        !isPlainObject(range) || !hasExactOwnDataKeys(range, ['start', 'end']) ||
        typeof range.start !== 'number' || typeof range.end !== 'number' ||
        !Number.isSafeInteger(range.start) || !Number.isSafeInteger(range.end) ||
        range.start < 0 || range.end < range.start || range.end > MAX_TEXT_LENGTH
      ) return null;
      return {
        ok: true,
        textAfter: value.textAfter,
        restoreRange: { start: range.start, end: range.end },
      };
    }
    return { ok: true, textAfter: value.textAfter };
  }
  if (value.ok !== false) return null;
  const hasStage = Object.hasOwn(value, 'stage');
  const hasReason = Object.hasOwn(value, 'reason');
  if (!hasExactOwnDataKeys(value, ['ok', 'errorCode', ...(hasStage ? ['stage'] : []), ...(hasReason ? ['reason'] : [])])) return null;
  if (hasStage && (value.errorCode !== 'range-mismatch' || typeof value.stage !== 'string' ||
    !['revision-read', 'content', 'context', 'coordinates', 'revision-overlap', 'flanks', 'final-range'].includes(value.stage))) return null;
  // A refusal reason only accompanies a pre-write boundary refusal.
  if (hasReason && (value.errorCode !== 'boundary-unsupported' || typeof value.reason !== 'string' ||
    !Object.hasOwn(BOUNDARY_REASON_CODES, value.reason))) return null;
  if (
    typeof value.errorCode !== 'string' ||
    !WRITE_OUTCOME_ERROR_CODES.includes(
      value.errorCode as (typeof WRITE_OUTCOME_ERROR_CODES)[number],
    ) ||
    (options?.fromMain === true && BACKGROUND_ONLY_OUTCOME_CODES.has(value.errorCode))
  ) {
    return null;
  }
  return {
    ok: false,
    errorCode: value.errorCode as (typeof WRITE_OUTCOME_ERROR_CODES)[number],
    ...(hasStage ? { stage: value.stage as WriteMismatchStage } : {}),
    ...(hasReason ? { reason: value.reason as BoundaryReason } : {}),
  };
}

/** Exact Background envelope for a one-shot write outcome. */
export function parseWriteOutcomeResponse(
  value: unknown,
): { ok: true; outcome: OneShotWriteOutcome } | null {
  if (!isPlainObject(value)) return null;
  if (!hasExactOwnDataKeys(value, ['ok', 'outcome'])) return null;
  if (value.ok !== true) return null;
  const outcome = parseOneShotWriteOutcome(value.outcome);
  return outcome === null ? null : { ok: true, outcome };
}

const REVEAL_OUTCOME_ERROR_CODES = [
  'range-mismatch',
  'no-wps-api',
  'api-unsupported',
  'inject-failed',
  'target-ambiguous',
  'target-changed',
] as const;

export function parseOneShotRevealOutcome(
  value: unknown,
  options?: { fromMain?: boolean },
): OneShotRevealOutcome | null {
  if (!isPlainObject(value) || !hasOnlyOwnDataKeys(value, [
    'ok', 'errorCode', 'stage', 'contentLength', 'rangeLength', 'divergenceIndex',
  ])) return null;
  if (value.ok === true) {
    if (!hasExactOwnDataKeys(value, ['ok'])) return null;
    return { ok: true };
  }
  if (value.ok !== false) return null;
  const stage: unknown = 'stage' in value ? value.stage : undefined;
  const contentLength: unknown =
    'contentLength' in value ? value.contentLength : undefined;
  const rangeLength: unknown =
    'rangeLength' in value ? value.rangeLength : undefined;
  const divergenceIndex: unknown = value.divergenceIndex;
  const expectedKeys = ['ok', 'errorCode'];
  if (stage !== undefined) expectedKeys.push('stage');
  if (contentLength !== undefined) expectedKeys.push('contentLength');
  if (rangeLength !== undefined) expectedKeys.push('rangeLength');
  if (divergenceIndex !== undefined) expectedKeys.push('divergenceIndex');
  if (!hasExactOwnDataKeys(value, expectedKeys)) return null;
  if (
    typeof value.errorCode !== 'string' ||
    !REVEAL_OUTCOME_ERROR_CODES.includes(
      value.errorCode as (typeof REVEAL_OUTCOME_ERROR_CODES)[number],
    ) ||
    (options?.fromMain === true && BACKGROUND_ONLY_OUTCOME_CODES.has(value.errorCode))
  ) {
    return null;
  }
  if (stage !== undefined && stage !== 'content' && stage !== 'range') {
    return null;
  }
  const isValidLength = (candidate: unknown): candidate is number =>
    typeof candidate === 'number' &&
    Number.isInteger(candidate) &&
    candidate >= 0 &&
    candidate <= 100_000_000;
  if (contentLength !== undefined && !isValidLength(contentLength)) return null;
  if (rangeLength !== undefined && !isValidLength(rangeLength)) return null;
  if (divergenceIndex !== undefined && !isValidLength(divergenceIndex)) return null;
  return {
    ok: false,
    errorCode: value.errorCode as (typeof REVEAL_OUTCOME_ERROR_CODES)[number],
    ...(stage === undefined ? {} : { stage: stage as 'content' | 'range' }),
    ...(contentLength === undefined ? {} : { contentLength }),
    ...(rangeLength === undefined ? {} : { rangeLength }),
    ...(divergenceIndex === undefined ? {} : { divergenceIndex }),
  };
}

export function parseRevealOutcomeResponse(
  value: unknown,
): { ok: true; reveal: OneShotRevealOutcome } | null {
  if (!isPlainObject(value)) return null;
  if (!hasExactOwnDataKeys(value, ['ok', 'reveal'])) return null;
  if (value.ok !== true) return null;
  const reveal = parseOneShotRevealOutcome(value.reveal);
  return reveal === null ? null : { ok: true, reveal };
}

/**
 * Guards a Background response so the Content Script fails closed on garbage.
 * The has-key branch routes through the strict parser so a connected response
 * must carry the two bounded model fields and a disconnected one must not
 * carry any extra key. Chat/review successes route through their own strict
 * parsers so an optional `servedModel` is only accepted when bounded and
 * CR/LF-free, and no extra key (credential/device/...) can ride along.
 */
export function isBackgroundResponse(value: unknown): value is BackgroundResponse {
  if (!isPlainObject(value) || !Reflect.ownKeys(value).every(key =>
    typeof key === 'string' && Object.hasOwn(Object.getOwnPropertyDescriptor(value, key)!, 'value'))) return false;
  const record = value;
  if (record.ok !== true && record.ok !== false) return false;
  if ('modelRequestActive' in record) {
    return record.ok === true && typeof record.modelRequestActive === 'boolean' &&
      hasExactOwnDataKeys(record, ['ok', 'modelRequestActive']);
  }
  // Any response carrying a deviceStatus, or any failure, MUST pass the strict
  // Device Auth parser first. This rejects device responses smuggled with an
  // extra hasKey/text/value/outcome key, and error responses carrying
  // deviceCode/token/binding/generation, instead of letting them skip through
  // the looser branches below.
  if (record.deviceStatus !== undefined || record.ok === false) {
    return parseDeviceAuthResponse(record, 'any') !== null;
  }
  // A layout-bearing response must pass the strict report parser even when it
  // also carries hasKey/text/value/outcome; otherwise those looser branches
  // would accept a smuggled extra field.
  if (record.ok === true && isPlainObject(record.layout)) {
    return parseLayoutReportResponse(record) !== null;
  }
  // The retired auto-number probe envelope is never a valid response.
  if ('listLabels' in record) return false;
  // A models-bearing response must pass the strict list parser even when it
  // also carries hasKey/text/value/outcome; otherwise those looser branches
  // would accept a smuggled extra field.
  if (record.ok === true && Array.isArray(record.models)) {
    return parseListModelsResponse(record) !== null;
  }
  // M8 apply has its own exact envelope so it cannot be mistaken for the
  // write outcome or a layout report.
  if (record.ok === true && record.applied !== undefined) {
    return parseLayoutApplyResponse(record) !== null;
  }
  // Numbering envelopes are exact, so neither passes as a write outcome.
  if (record.ok === true && Object.hasOwn(record, 'numberingRead')) {
    return parseNumberingReadResponse(record) !== null;
  }
  if (record.ok === true && Object.hasOwn(record, 'numberingConvert')) {
    return parseNumberingConvertResponse(record) !== null;
  }
  // Read-only jump envelope: exact { ok:true, reveal } only.
  if (record.ok === true && record.reveal !== undefined) {
    return parseRevealOutcomeResponse(record) !== null;
  }
  // Editor document identity: exact { ok:true, target } with an opaque id.
  if (record.ok === true && Object.hasOwn(record, 'target')) {
    return isWpsTarget(record.target) && hasExactOwnDataKeys(record, ['ok', 'target']);
  }
  if (record.ok === true && typeof record.hasKey === 'boolean') {
    return parseHasKeyResponse(record) !== null;
  }
  if (record.ok === true && typeof record.text === 'string') {
    return parseChatResponse(record) !== null;
  }
  if (record.ok === true && isPlainObject(record.value)) {
    return parseReviewResponse(record) !== null;
  }
  if (record.ok === true && Object.hasOwn(record, 'outcome')) {
    return parseWriteOutcomeResponse(record) !== null;
  }
  return false;
}

const WRITE_REQUEST_KEYS: readonly string[] = [
  'transactionId',
  'phase',
  'rawStart',
  'rawEnd',
  'originalText',
  'suggestedText',
  'numberingGuard',
];
const TRANSACTION_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Strictly validates an incoming `docreview-write` request. Only the six own
 * data keys, plus an optional `numberingGuard: true` on a write, are
 * accepted; the range must be a non-empty integer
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
  // Only `true`, and only on a write: a restore never adds a number.
  if (Object.hasOwn(record, 'numberingGuard') && (record.numberingGuard !== true || phase !== 'write')) {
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
      ...(record.numberingGuard === true ? { numberingGuard: true as const } : {}),
    },
  };
}

const REVEAL_REQUEST_KEYS: readonly string[] = [
  'rawStart',
  'rawEnd',
  'originalText',
];

export function parseRevealRequest(input: unknown):
  | {
      ok: true;
      value: {
        rawStart: number;
        rawEnd: number;
        originalText: string;
      };
    }
  | { ok: false } {
  if (!isPlainObject(input)) return { ok: false };
  const record = input;
  for (const key of Reflect.ownKeys(record)) {
    const descriptor = Object.getOwnPropertyDescriptor(record, key);
    if (descriptor === undefined || !Object.hasOwn(descriptor, 'value')) {
      return { ok: false };
    }
    if (typeof key === 'symbol' || !REVEAL_REQUEST_KEYS.includes(key as string)) {
      return { ok: false };
    }
  }
  const { rawStart, rawEnd, originalText } = record;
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
    originalText.length === 0 ||
    originalText.length > 2048
  ) {
    return { ok: false };
  }
  return {
    ok: true,
    value: { rawStart, rawEnd, originalText },
  };
}

export function parseChatRequest(
  input: unknown,
): { ok: true; messages: readonly ChatWireMessage[] } | { ok: false } {
  if (!Array.isArray(input) || input.length === 0 || input.length > MAX_CHAT_WIRE_MESSAGES) {
    return { ok: false };
  }
  if (Object.getPrototypeOf(input) !== Array.prototype || Reflect.ownKeys(input).length !== input.length + 1) return { ok: false };
  const messages: ChatWireMessage[] = [];
  for (let i = 0; i < input.length; i++) {
    const descriptor = Object.getOwnPropertyDescriptor(input, i);
    if (!descriptor || !Object.hasOwn(descriptor, 'value')) return { ok: false };
    const item: unknown = descriptor.value;
    if (!isPlainObject(item) || !hasExactOwnDataKeys(item, ['role', 'content'])) return { ok: false };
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
