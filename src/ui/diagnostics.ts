import { parseReviewUsage } from '../review/provider/usage';
import type { OneShotLayoutApplyCounts, OneShotLayoutApplyPerformance } from '../wps/one-shot-layout-apply';
import type { DocumentSessionSnapshot } from '../document/document-session';
import { manualReviewReason, reviewFailureDetailKind, type SidebarReviewState } from '../review/core/review-ui';
import { REVIEW_PHASES } from '../review/core/review-diagnostics';
import type { LayoutReport } from '../layout/report';
import { layoutDiagnostics } from './layout-view';

/**
 * Technical details kept out of the sidebar text. Each value is reduced to an
 * enum, a number or an allowlisted id before it is serialized.
 */
export interface DiagnosticExtras {
  /** Raw failure detail; only its category is serialized. */
  reviewDetail?: string | null;
  /** Why a paragraph-boundary accept was refused before writing. */
  writeReason?: string | null;
  layoutError?: string | null;
  chatError?: string | null;
  layoutApply?: { applied: number; counts?: OneShotLayoutApplyCounts; summary?: string } | null;
  numbering?: { state: string; paragraphs?: number; labels?: number; failure?: string } | null;
}

const MODEL_ID = /^[A-Za-z0-9._:@/+-]{1,128}$/u;
const modelId = (value: unknown) => typeof value === 'string' && MODEL_ID.test(value) ? value : null;

/** Models of one completed request: the one it was sent with and the upstream echo. */
export interface ModelRequestPair { requested: string | null; served: string | null }
/** Latest review and chat requests, kept apart (they share no model state). */
export interface ModelRequests { review: ModelRequestPair | null; chat: ModelRequestPair | null }

/** Reads the per-request model ids from a background success response. */
export function modelPairOf(response: object): ModelRequestPair {
  const record = response as { requestedModel?: unknown; servedModel?: unknown };
  return { requested: modelId(record.requestedModel), served: modelId(record.servedModel) };
}
const modelPair = (pair: ModelRequestPair | null | undefined) =>
  pair == null ? null : { requested: modelId(pair.requested), served: modelId(pair.served) };

function applyCounts(counts: OneShotLayoutApplyCounts | undefined): Record<string, unknown> | null {
  if (counts === undefined) return null;
  const pick = (record: object): Record<string, number | null> =>
    Object.fromEntries(Object.entries(record).map(([key, value]) => [key, count(value)]));
  return Object.fromEntries(Object.entries(counts).map(([key, value]) =>
    [key, typeof value === 'object' && value !== null ? pick(value) : count(value)]));
}

/** The apply summary is our own fixed-label count string; keep only its numbering counts. */
function applyNumbering(summary: string | undefined): { recognized: number; skipped: number } | null {
  const match = /自动编号:识别(\d{1,6})段\/未能确认(\d{1,6})段/u.exec(summary ?? '');
  return match === null ? null : { recognized: Number(match[1]), skipped: Number(match[2]) };
}

const CODES = new Set([
  'not-trusted', 'document-changed', 'source-not-found', 'source-ambiguous',
  'no-change', 'target-ambiguous', 'range-mismatch', 'boundary-unsupported',
  'write-failed', 'verify-failed', 'restore-failed', 'uncertain', 'write-locked',
  'payload-invalid', 'internal-error', 'inject-failed', 'no-wps-api',
  'api-unsupported', 'not-string', 'text-too-large', 'ambiguous-source', 'timeout',
  'unknown', 'rate-limited', 'network-error', 'unauthorized', 'invalid-response',
  'read-limit-exceeded', 'capacity-exhausted', 'extension-invalidated',
  'no-key', 'upstream-failed', 'transport-failed', 'schema-invalid', 'bad-model-output',
  'request-id-mismatch', 'invalid-message',
  'source-read-failed', 'target-ambiguous', 'internal-error',
]);
/** The apply summary's fixed 落款空行 label, as an enum. */
function applySignatureSpacing(summary: string | undefined): 'adjusted' | 'compliant' | 'skipped' | null {
  const value = /落款空行:(已调整|已符合|未调整)/u.exec(summary ?? '')?.[1];
  return value === '已调整' ? 'adjusted' : value === '已符合' ? 'compliant' : value === '未调整' ? 'skipped' : null;
}

const NUMBERING_STATES = ['checking', 'recognized', 'none', 'unmatched', 'fresh-failed', 'failed', 'edited'];
const NUMBERING_FAILURES = ['unavailable', 'unparseable', 'complex-content', 'styles', 'definitions', 'xml'];
const code = (value: unknown) => typeof value === 'string' && CODES.has(value) ? value : null;
const count = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0
  ? Math.round(Math.min(value, 1_000_000_000)) : null;
const state = (value: unknown, allowed: string[]) => typeof value === 'string' && allowed.includes(value) ? value : null;

export interface NumericRevealDiagnostic {
  errorCode: string; stage?: string; contentLength?: number; rangeLength?: number; divergenceIndex?: number;
}

/** Explicit allowlist: never serialize snapshots, messages, model text or IDs. */
export function formatDiagnostics(input: {
  version: string; snapshot: DocumentSessionSnapshot; review: SidebarReviewState;
  reviewError?: string | null; writeError?: string | null;
  writeStage?: string | null;
  reveal?: NumericRevealDiagnostic | null;
  layoutPerformance?: OneShotLayoutApplyPerformance | null;
  layoutBusy?: boolean; layoutApplyBusy?: boolean; layoutFailed?: boolean;
  layoutReport?: LayoutReport | null;
  currentModel?: { id: string } | null;
  modelRequests?: ModelRequests | null;
  extras?: DiagnosticExtras;
}): string {
  const { snapshot, review } = input;
  const timing = review.timing;
  const extras = input.extras ?? {};
  return JSON.stringify({
    diagnosticSchema: 4,
    version: /^\d{1,4}\.\d{1,4}\.\d{1,4}$/u.test(input.version) ? input.version : 'unknown',
    read: { status: state(snapshot.status, ['reading', 'ready', 'failed']),
      chars: count(snapshot.charCount), rawChars: count(snapshot.rawText?.length), error: code(snapshot.errorCode) },
    // The current selection is not a request: each request keeps its own models.
    model: { current: modelId(input.currentModel?.id), review: modelPair(input.modelRequests?.review),
      chat: modelPair(input.modelRequests?.chat) },
    numbering: extras.numbering == null ? null : {
      state: state(extras.numbering.state, NUMBERING_STATES), paragraphs: count(extras.numbering.paragraphs),
      labels: count(extras.numbering.labels), failure: state(extras.numbering.failure, NUMBERING_FAILURES),
    },
    chat: { error: code(extras.chatError) },
    review: { status: state(review.status, ['idle', 'requesting', 'validating', 'ready', 'failed', 'stale']),
      error: code(input.reviewError), detail: reviewFailureDetailKind(extras.reviewDetail),
      suggestions: review.issues.length, accepted: review.accepted.length,
      ignored: review.ignored.length, manual: review.issues.filter((issue) => !review.accepted.includes(issue.candidateIndex) &&
        !review.ignored.includes(issue.candidateIndex) && manualReviewReason(issue) !== null).length },
    write: { status: state(review.writeStatus, ['idle', 'writing', 'verified', 'restored', 'failed', 'uncertain']),
      error: code(input.writeError), locked: review.writeLocked === true,
      stage: state(input.writeStage, ['revision-read', 'content', 'context', 'coordinates', 'revision-overlap', 'flanks', 'final-range']),
      reason: state(extras.writeReason, ['size', 'encoding', 'view', 'objects', 'special-content', 'table', 'numbering',
        'paragraph-format', 'character-format', 'unverified-editor', 'timeout']) },
    reveal: input.reveal == null ? null : {
      error: code(input.reveal.errorCode), stage: state(input.reveal.stage, ['content', 'range']),
      contentLength: count(input.reveal.contentLength), rangeLength: count(input.reveal.rangeLength),
      divergenceIndex: count(input.reveal.divergenceIndex),
    },
    layout: { checking: input.layoutBusy === true, applying: input.layoutApplyBusy === true, failed: input.layoutFailed === true,
      error: code(extras.layoutError),
      report: layoutDiagnostics(input.layoutReport ?? null),
      apply: extras.layoutApply == null ? null : {
        applied: count(extras.layoutApply.applied), counts: applyCounts(extras.layoutApply.counts),
        numbering: applyNumbering(extras.layoutApply.summary),
        signatureSpacing: applySignatureSpacing(extras.layoutApply.summary),
      },
      performance: input.layoutPerformance == null ? null : {
        ...(input.layoutPerformance.barrierMs === undefined ? {} : { barrierMs: count(input.layoutPerformance.barrierMs) }),
        ...(input.layoutPerformance.settleDelayMs === undefined ? {} : { settleDelayMs: count(input.layoutPerformance.settleDelayMs) }),
        ...(input.layoutPerformance.readySamples === undefined ? {} : { readySamples: count(input.layoutPerformance.readySamples) }),
        ...(input.layoutPerformance.skippedWrites === undefined ? {} : { skippedWrites: count(input.layoutPerformance.skippedWrites) }),
        totalMs: count(input.layoutPerformance.totalMs), readMs: count(input.layoutPerformance.readMs),
        writeMs: count(input.layoutPerformance.writeMs), settleMs: count(input.layoutPerformance.settleMs),
        settleCalls: count(input.layoutPerformance.settleCalls), settleTimeouts: count(input.layoutPerformance.settleTimeouts),
        stylePasses: count(input.layoutPerformance.stylePasses), fallbackPasses: count(input.layoutPerformance.fallbackPasses),
      } },
    batch: review.batch == null ? null : {
      status: state(review.batch.status, ['running', 'stopping', 'stopped', 'complete', 'failed']),
      total: count(review.batch.total), completed: count(review.batch.completed), manual: count(review.batch.manual),
    },
    timing: timing == null ? null : { totalMs: count(timing.totalMs), preparationMs: count(timing.preparationMs),
      roundTripMs: count(timing.roundTripMs), localMs: count(timing.localMs), ...(timing.usage ? { usage: parseReviewUsage(timing.usage) } : {}), finished: timing.finished === true,
      provider: Object.fromEntries(REVIEW_PHASES.map((phase) => [phase, count(timing.provider[phase])])),
    },
    sources: review.issues.slice(0, 100).map((issue, index) => ({
      item: index + 1,
      state: review.accepted.includes(issue.candidateIndex) ? 'accepted' : review.ignored.includes(issue.candidateIndex) ? 'ignored'
        : manualReviewReason(issue) !== null ? 'manual' : 'pending',
      observationStage: state(issue.sourceEvidence?.stage, ['review', 'accept', 'reveal', 'verified-write']),
      contextRefreshCount: count(issue.contextRefreshCount ?? 0),
      initialMatches: count(issue.sourceEvidence?.initial.matches), currentMatches: count(issue.sourceEvidence?.current.matches),
      initialChars: count(issue.sourceEvidence?.initial.chars), initialLine: count(issue.sourceEvidence?.initial.line),
      initialTail: count(issue.sourceEvidence?.initial.tail), sourceChars: count(issue.originalText.length),
      currentLine: count(issue.sourceEvidence?.current.line), currentTail: count(issue.sourceEvidence?.current.tail),
    })),
  }, null, 2);
}

/** HTTP OA pages lack Async Clipboard. Keep the synchronous fallback in our shadow tree. */
export async function copyDiagnosticText(text: string, container: HTMLElement): Promise<boolean> {
  if (typeof navigator.clipboard?.writeText === 'function') {
    try { await navigator.clipboard.writeText(text); return true; } catch { /* Try the HTTP-compatible path. */ }
  }
  const doc = container.ownerDocument;
  const root = container.getRootNode() as Document | ShadowRoot;
  const focused = root.activeElement;
  const field = doc.createElement('textarea');
  field.value = text;
  field.setAttribute('aria-label', '诊断信息临时复制区');
  field.style.cssText = 'position:fixed;left:-10000px;top:0;width:1px;height:1px;';
  container.append(field);
  try {
    field.focus({ preventScroll: true });
    field.select();
    return doc.execCommand('copy');
  } catch { return false; }
  finally {
    field.remove();
    if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
  }
}
