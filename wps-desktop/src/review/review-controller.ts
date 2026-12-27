/**
 * Desktop review loop: read → model → re-read → cards → single accept.
 *
 * Host-independent orchestration over the shared review core (request
 * builder, reviewer, issue presentation, local resolver). Mirrors the
 * extension content script's guards: the document is read live before
 * preparing, again before sending and again after the answer; any change
 * makes the result stale. Accept re-reads, re-resolves the one issue on the
 * fresh text, writes only a single-paragraph minimal span through the host,
 * and locks all further writes when a result cannot be verified.
 */

import type { ProfileId, RequestId } from '../../../src/domain/review';
import { buildGatewayReviewRequest } from '../../../src/review/gateway/gateway-contract';
import { APPROVED_PROFILE, MAX_TEXT_UTF16 } from '../../../src/review/gateway/gateway-limits';
import { resolveIssues } from '../../../src/review/core/local-resolver';
import {
  locateNumberingChange,
  numberingPreview,
  numberingWritePlan,
  protectNumberingSuggestions,
  type NumberingChange,
  type ReviewNumbering,
} from '../../../src/review/core/numbering-context';
import { createOfficialRuleCatalog } from '../../../src/review/core/official-rule-catalog';
import { markStructuralManual, organizeParagraphReview } from '../../../src/review/core/paragraph-review';
import { observeSource, type ReviewPhase as DiagnosticPhase } from '../../../src/review/core/review-diagnostics';
import {
  hasBodyText,
  isVerificationReminder,
  manualReviewReason,
  presentGatewayIssues,
  revealReviewReason,
  reviewFailureDetailKind,
  type PresentedIssue,
} from '../../../src/review/core/review-ui';
import { findPreferredOccurrences } from '../../../src/review/core/source-locate';
import { locateRevealRawRange, mapRejectionReason, minimalReplaceSpan, type WriteErrorCode } from '../../../src/review/core/write-transaction';
import { refreshAfterNumberingConversion, refreshAfterVerifiedWrite } from '../../../src/review/core/refresh-context';
import { normalizeLineEndings } from '../../../src/document/normalizer';
import { REVIEW_THINKING_PREVIEW_CHARS } from '../../../src/review/provider/thinking';
import { parseReviewUsage, type ReviewUsage } from '../../../src/review/provider/usage';
import type { DeepSeekError, DeepSeekReviewer } from '../../../src/review/provider/deepseek-adapter';
import type { DesktopDocumentSnapshot, DocumentReadResult, DocumentReadErrorCode } from '../host/document-host';
import type { NumberingConvertOutcome, NumberingConvertRefusal } from '../host/numbering-convert';
import type { RevealBinding, RevealOutcome, RevealRefusal } from '../host/reveal';
import type { DesktopWriteInput, DesktopWriteOutcome, DesktopWriteRefusal } from '../host/text-write';

export type ReviewPhase = 'idle' | 'reading' | 'reviewing' | 'ready' | 'failed' | 'stale';

export type ReviewFailure =
  | DeepSeekError
  | DocumentReadErrorCode
  | 'empty-document'
  | 'too-long'
  | 'payload-invalid';

export type IssueStatus = 'open' | 'accepted' | 'ignored';

export interface DesktopIssue extends PresentedIssue {
  status: IssueStatus;
  /** Latest write message for this card (plain language, no codes). */
  note?: string;
}

export interface DesktopReviewState {
  phase: ReviewPhase;
  failure: ReviewFailure | null;
  failureDetail?: string | null;
  issues: readonly DesktopIssue[];
  /** Candidate being written, if any. */
  writing: number | null;
  /** Set after an unverifiable write or layout failure; no further writes in this pane. */
  writeLocked: boolean;
  message: string | null;
  startedAt: number | null;
  elapsedMs: number | null;
  /** Current in-flight review stage for the waiting indicator. */
  reviewStage: 'reading' | 'thinking' | 'writing' | null;
  /** Live thinking tail in memory only (capped to REVIEW_THINKING_PREVIEW_CHARS). */
  thinkingPreview: string;
  requestedModel?: string | null;
  servedModel?: string | null;
  /** Optional preview of the normalized body with live numbering labels (in memory only). */
  bodyPreview?: string | null;
  /** One-click accept progress; null when no batch ran since the review. */
  batch: BatchProgress | null;
}

export interface BatchProgress {
  total: number;
  completed: number;
  skipped: number;
  manual: number;
  status: 'running' | 'stopping' | 'stopped' | 'complete' | 'failed';
}

export type DesktopReviewEvent =
  | {
      type: 'review_finished';
      issues: number;
      manual: number;
      reminders?: number;
      elapsedMs: number;
      numbering: 'live' | 'none' | 'unread';
      requestedModel?: string | null;
      servedModel?: string | null;
      usage?: ReviewUsage | null;
    }
  | { type: 'review_failed'; code: ReviewFailure; detail?: string | null; elapsedMs: number }
  | { type: 'review_stale'; stage: 'before-send' | 'after-answer'; elapsedMs: number }
  | {
      type: 'accept_result';
      result: 'verified' | 'refused' | 'uncertain' | 'resolve-failed';
      reason?: DesktopWriteRefusal | WriteErrorCode | NumberingConvertRefusal;
      numbering?: true;
      frozen?: number;
    }
  | { type: 'batch_finished'; total: number; completed: number; skipped: number; manual: number; status: BatchProgress['status'] }
  | { type: 'reveal_result'; result: 'selected' | 'refused'; reason?: RevealRefusal | 'unreadable' | 'not-found' | 'ambiguous' };

export interface DesktopNumberingInfo {
  numbering: ReviewNumbering | null;
  tableLines?: readonly number[];
}

export interface DesktopReviewHost {
  read(): Promise<DocumentReadResult>;
  write(input: DesktopWriteInput): DesktopWriteOutcome;
  /** Automatic numbers (and optional tableLines) mapped to lines of this snapshot; null when unreadable. */
  numbering?(snapshot: DesktopDocumentSnapshot): ReviewNumbering | DesktopNumberingInfo | null;
  /** Freezes the list from the changed item on into typed numbers and writes the new one; absent: unsupported. */
  convertNumbering?(snapshot: DesktopDocumentSnapshot, change: NumberingChange): NumberingConvertOutcome;
  /** Read-only selection of a span; absent when the host cannot select. */
  reveal?(input: RevealBinding & { rawStart: number; rawEnd: number; expected: string }): RevealOutcome;
  /** Optional read-only jump to a 1-based paragraph (used for empty numbered lines). */
  revealParagraph?(input: RevealBinding & { paragraph: number }): RevealOutcome;
}

export interface DesktopReviewDeps {
  host: DesktopReviewHost;
  reviewer: DeepSeekReviewer;
  hasKey: () => boolean;
  randomId?: () => string;
  now?: () => number;
  onEvent?: (event: DesktopReviewEvent) => void;
}

/** Paragraph, line, table-cell and page breaks a single-paragraph write must not touch. */
const BREAK_CHARS = new Set(['\r', '\n', '\u0007', '\u000b', '\f']);
const hasBreak = (text: string) => Array.from(text).some((char) => BREAK_CHARS.has(char));
const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff;
const isLowSurrogate = (code: number) => code >= 0xdc00 && code <= 0xdfff;

const MAX_SOURCE_CONTEXT = 2048;
const MAX_PREVIEW_CHARS = 12_000;

export const MANUAL_CROSS_PARAGRAPH = '这条修改涉及多个段落或表格，请在文档中手动修改。';
export const MANUAL_NUMBERING_CHANGE = '这条建议涉及自动编号，请在文档中手动修改。';
const MANUAL_TOO_LONG_CONTEXT = '这段原文重复出现，需要补充的上下文超过单次修改上限（2048 字），请手动修改。';

const REVIEW_FAILURE_TEXT: Record<ReviewFailure, string> = {
  'no-key': '请先在「模型设置」中填写 DeepSeek API Key。',
  unauthorized: 'API Key 无效或已过期，请更换后重试。',
  'rate-limited': '请求太频繁，请稍后再试。',
  timeout: '核稿超时。请稍后重试，或调低思考强度。',
  'schema-invalid': 'AI 返回的内容无法识别，请重新核稿。',
  'request-id-mismatch': 'AI 返回的内容无法识别，请重新核稿。',
  'bad-model-output': 'AI 返回的内容无法识别，请重新核稿。',
  'upstream-failed': 'DeepSeek 服务暂时不可用，请稍后重试。',
  'transport-failed': '网络连接失败，请检查网络后重试。',
  'payload-invalid': '核稿请求生成失败，请重新核稿。',
  host_unavailable: '未连接到 WPS，请在 WPS 中打开公文助手。',
  no_active_document: '请先打开一份文档。',
  read_failed: '读取文档失败，请稍后重试。',
  'empty-document': '文档还没有正文。',
  'too-long': `文档超过 ${MAX_TEXT_UTF16} 个字符（含换行），暂不支持一次核稿。`,
};

export function describeDesktopReviewFailure(code: ReviewFailure, detail?: string, textLength?: number): string {
  if (code === 'too-long' && textLength !== undefined) {
    return `正文共 ${textLength} 个字符（含换行），超过单次核稿上限 ${MAX_TEXT_UTF16} 个字符，暂不支持核稿。`;
  }
  switch (reviewFailureDetailKind(detail)) {
    case 'response-too-large':
      return 'AI 返回的内容过长，本次核稿未完成，请重试。';
    case 'response-interrupted':
      return '接收 AI 结果时连接中断，本次核稿未完成，请稍后重试。';
    case 'response-unavailable':
      return '无法读取 AI 返回的结果，本次核稿未完成，请稍后重试。';
    case 'max-tokens-range':
      return '当前设置的输出上限超出该模型支持范围，请调整模型或参数后重试。';
    case 'length':
      return 'AI 的输出达到长度上限，结果不完整。请调低思考强度或分批核稿后重试。';
    default:
      return REVIEW_FAILURE_TEXT[code];
  }
}

const REFUSAL_TEXT: Record<DesktopWriteRefusal, string> = {
  'document-changed': '文档已有改动，这条未修改。请重新核稿。',
  'range-mismatch': '没找到这段原文，未修改，请在文档中手动修改。',
  'deleted-revision': '这处文字中间有已删除的修订内容，无法自动修改，请手动修改。',
  'complex-structure': '这段文字在表格、域或控件中，请在文档中手动修改。',
  'mixed-format': '这段文字包含多种格式，自动修改可能改变格式，请手动修改。',
  numbering: '这段已有自动编号，再加序号会重复，请手动核对。',
  unreadable: '读取文档失败，未修改，请稍后重试。',
  'write-failed': '修改未成功，文档没有变化，请重试。',
};

const NUMBERING_REFUSAL_TEXT: Record<NumberingConvertRefusal, string> = {
  'document-changed': '文档已有改动，这条未修改。请重新核稿。',
  'track-changes': '修订模式下暂不能自动修改自动编号，请在文档中手动修改。',
  revisions: '文档中有修订记录，暂不能自动修改自动编号，请在文档中手动修改。',
  'not-found': '没找到这处自动编号（可能已被修改），未修改，请手动核对。',
  'complex-structure': '这组编号含表格、域或控件，或条目太多，请在文档中手动修改。',
  unsupported: '当前 WPS 不支持自动修改编号，请在文档中手动修改。',
};

const RESOLVE_TEXT: Partial<Record<WriteErrorCode, string>> = {
  'source-not-found': '没找到这段原文（可能已被修改），未修改。',
  'source-ambiguous': '这段原文在文档中出现了多次，无法确定是哪一处，请手动修改。',
  'no-change': '这条建议没有给出修改后的文字，请按说明手动核对。',
};

const REVEAL_TEXT = {
  selected: '已在文档中选中这段原文。',
  unreadable: '读取文档失败，请稍后重试。',
  'document-changed': '文档已切换或有改动，无法定位，请重新核稿。',
  'not-found': '没找到这段原文（可能已被修改），请在文档中手动查找。',
  ambiguous: '这段原文在文档中出现了多次，请在文档中手动查找。',
  'range-mismatch': '没找到这段原文，请在文档中手动查找。',
  unsupported: '当前 WPS 不支持自动定位，请在文档中手动查找。',
} as const;

export const UNCERTAIN_TEXT = '无法确认刚才的修改结果，已暂停自动修改。请在文档中检查这处文字（可撤销），然后重新打开公文助手。';

function defaultRandomId(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

const INITIAL: DesktopReviewState = {
  phase: 'idle',
  failure: null,
  failureDetail: null,
  issues: [],
  writing: null,
  writeLocked: false,
  message: null,
  startedAt: null,
  elapsedMs: null,
  reviewStage: null,
  thinkingPreview: '',
  requestedModel: null,
  servedModel: null,
  bodyPreview: null,
  batch: null,
};

export const BATCH_CHANGED_TEXT = '修改过程中文档有了其他改动，已停止。请检查后重新核稿。';

export function isStructuralWriteRefusal(reason: DesktopWriteRefusal): boolean {
  return reason === 'complex-structure'
    || reason === 'mixed-format'
    || reason === 'numbering'
    || reason === 'range-mismatch'
    || reason === 'deleted-revision';
}

function normalizeNumberingResult(raw: ReviewNumbering | DesktopNumberingInfo | null | undefined): DesktopNumberingInfo {
  if (raw === null || raw === undefined) return { numbering: null };
  if ('numbering' in raw) return raw;
  return { numbering: raw };
}

/**
 * Computes a minimal replacement span in normalized LF space and widens boundaries
 * so UTF-16 surrogate pairs are never split in half (W07 / A-20 / A-29 #1).
 */
function safeNormalizedMinimalSpan(original: string, suggested: string): { originalStart: number; originalEnd: number; insertText: string } {
  const raw = minimalReplaceSpan(original, suggested);
  let { originalStart, originalEnd } = raw;
  let suggestedStart = originalStart;
  let suggestedEnd = suggested.length - (original.length - originalEnd);

  // Backtrack start if it cuts between a high and low surrogate on either side.
  if (
    originalStart > 0
    && (
      (originalStart < original.length && isHighSurrogate(original.charCodeAt(originalStart - 1)) && isLowSurrogate(original.charCodeAt(originalStart)))
      || (suggestedStart < suggested.length && isHighSurrogate(suggested.charCodeAt(suggestedStart - 1)) && isLowSurrogate(suggested.charCodeAt(suggestedStart)))
    )
  ) {
    originalStart -= 1;
    suggestedStart -= 1;
  }
  // Advance end if it cuts between a high and low surrogate on either side.
  if (
    (originalEnd > 0 && originalEnd < original.length && isHighSurrogate(original.charCodeAt(originalEnd - 1)) && isLowSurrogate(original.charCodeAt(originalEnd)))
    || (suggestedEnd > 0 && suggestedEnd < suggested.length && isHighSurrogate(suggested.charCodeAt(suggestedEnd - 1)) && isLowSurrogate(suggested.charCodeAt(suggestedEnd)))
  ) {
    originalEnd += 1;
    suggestedEnd += 1;
  }
  return {
    originalStart,
    originalEnd,
    insertText: suggested.slice(suggestedStart, suggestedEnd),
  };
}

/** Cards one-click accept may write: open, not manual, not a reminder or numbering change. */
export function batchCandidates(issues: readonly DesktopIssue[]): number[] {
  return issues
    .filter((issue) => issue.status === 'open' && desktopManualReason(issue) === undefined && issue.numberingChange === undefined)
    .map((issue) => issue.candidateIndex);
}

/**
 * Why a card cannot be accepted, or undefined when it can: the shared rule
 * (explicit reason, blank-only text, reminder without replacement text) plus
 * the capabilities the desktop add-in does not have yet.
 */
export function desktopManualReason(issue: PresentedIssue): string | undefined {
  const shared = manualReviewReason(issue);
  if (shared !== null) return shared;
  if (issue.boundaryReview === true) return MANUAL_CROSS_PARAGRAPH;
  return undefined;
}

/** A reminder quotes text the AI asks to verify, without replacement text. */
export function isPlainReminder(issue: PresentedIssue): boolean {
  return isVerificationReminder(issue);
}

export class DesktopReviewController {
  private state: DesktopReviewState = INITIAL;
  private readonly listeners = new Set<() => void>();
  private generation = 0;
  private session: DesktopDocumentSnapshot | null = null;
  private sessionNumbering: ReviewNumbering | null = null;
  private readonly catalog = createOfficialRuleCatalog();
  private abort: AbortController | null = null;
  private batchCancelled = false;

  constructor(private readonly deps: DesktopReviewDeps) {}

  getState = (): DesktopReviewState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private set(patch: Partial<DesktopReviewState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  private elapsed(): number {
    return this.state.startedAt === null ? 0 : Math.max(0, this.now() - this.state.startedAt);
  }

  /** Locks all subsequent writes in this pane (shared across Review and Layout tabs). */
  lockWrites(message?: string): void {
    if (this.state.writeLocked) return;
    this.set({ writeLocked: true, ...(message === undefined ? {} : { message }) });
  }

  /** Clears a failure the user has since fixed (e.g. a key filled in), so its message does not linger. */
  dismissFailure(code: ReviewFailure): void {
    if (this.state.phase === 'failed' && this.state.failure === code) {
      this.set({ phase: 'idle', failure: null, failureDetail: null, message: null });
    }
  }

  private fail(generation: number, code: ReviewFailure, detail?: string, textLength?: number): void {
    if (generation !== this.generation) return;
    const elapsedMs = this.elapsed();
    const detailKind = reviewFailureDetailKind(detail);
    this.set({
      phase: 'failed',
      failure: code,
      failureDetail: detailKind,
      reviewStage: null,
      message: describeDesktopReviewFailure(code, detail, textLength),
      elapsedMs,
    });
    this.deps.onEvent?.({ type: 'review_failed', code, ...(detailKind === null ? {} : { detail: detailKind }), elapsedMs });
  }

  private stale(generation: number, stage: 'before-send' | 'after-answer'): void {
    if (generation !== this.generation) return;
    const elapsedMs = this.elapsed();
    this.session = null;
    this.sessionNumbering = null;
    this.set({
      phase: 'stale',
      failure: null,
      failureDetail: null,
      issues: [],
      reviewStage: null,
      bodyPreview: null,
      message: '核稿期间文档有改动，结果已作废，请重新核稿。',
      elapsedMs,
    });
    this.deps.onEvent?.({ type: 'review_stale', stage, elapsedMs });
  }

  cancel(): void {
    this.generation += 1;
    this.abort?.abort();
    this.abort = null;
    if (this.state.phase === 'reading' || this.state.phase === 'reviewing') {
      this.set({ phase: 'idle', reviewStage: null, thinkingPreview: '', message: '已取消。', elapsedMs: this.elapsed() });
    }
  }

  async startReview(): Promise<void> {
    if (this.state.writing !== null) return;
    this.generation += 1;
    const generation = this.generation;
    this.abort?.abort();
    this.abort = null;
    this.session = null;
    this.sessionNumbering = null;
    this.set({
      phase: 'reading',
      failure: null,
      failureDetail: null,
      issues: [],
      message: null,
      startedAt: this.now(),
      elapsedMs: null,
      reviewStage: 'reading',
      thinkingPreview: '',
      requestedModel: null,
      servedModel: null,
      bodyPreview: null,
      batch: null,
    });
    if (!this.deps.hasKey()) { this.fail(generation, 'no-key'); return; }

    const first = await this.deps.host.read();
    if (generation !== this.generation) return;
    if (!first.ok) { this.fail(generation, first.code); return; }
    const snapshot = first.snapshot;
    if (!hasBodyText(snapshot.normalizedText)) { this.fail(generation, 'empty-document'); return; }
    if (snapshot.normalizedText.length > MAX_TEXT_UTF16) {
      this.fail(generation, 'too-long', undefined, snapshot.normalizedText.length);
      return;
    }

    const requestId = (this.deps.randomId ?? defaultRandomId)() as RequestId;
    // Unread numbering stays out of the request, so the prompt says it could not be read.
    const numberingInfo = normalizeNumberingResult(this.deps.host.numbering?.(snapshot));
    const numbering = numberingInfo.numbering;
    const built = buildGatewayReviewRequest(
      { requestId, text: snapshot.normalizedText, profile: APPROVED_PROFILE as ProfileId, locale: 'zh-CN', ...(numbering === null ? {} : { numbering }) },
      { approvedProfiles: new Set([APPROVED_PROFILE as ProfileId]) },
    );
    if (!built.ok) { this.fail(generation, 'payload-invalid'); return; }

    const beforeSend = await this.deps.host.read();
    if (generation !== this.generation) return;
    if (!beforeSend.ok) { this.fail(generation, beforeSend.code); return; }
    if (beforeSend.snapshot.normalizedText !== snapshot.normalizedText || beforeSend.snapshot.identity !== snapshot.identity) {
      this.stale(generation, 'before-send');
      return;
    }

    this.set({ phase: 'reviewing', reviewStage: 'thinking' });
    const abort = new AbortController();
    this.abort = abort;
    let lastUsage: ReviewUsage | null = null;
    const result = await this.deps.reviewer.review(built.value, {
      signal: abort.signal,
      onThinking: (text, answerStarted) => {
        if (generation !== this.generation) return;
        const preview = text.length > REVIEW_THINKING_PREVIEW_CHARS ? text.slice(-REVIEW_THINKING_PREVIEW_CHARS) : text;
        this.set({
          thinkingPreview: preview,
          reviewStage: answerStarted ? 'writing' : 'thinking',
        });
      },
      onPhase: (phase: DiagnosticPhase) => {
        if (generation !== this.generation) return;
        if (phase === 'answer') this.set({ reviewStage: 'writing' });
      },
      onUsage: (usage) => {
        if (generation !== this.generation) return;
        lastUsage = parseReviewUsage(usage);
      },
    });
    if (generation !== this.generation) return;
    this.abort = null;
    if (!result.ok) { this.fail(generation, result.error, result.detail); return; }

    const afterAnswer = await this.deps.host.read();
    if (generation !== this.generation) return;
    if (!afterAnswer.ok) { this.fail(generation, afterAnswer.code); return; }
    if (afterAnswer.snapshot.normalizedText !== built.value.text || afterAnswer.snapshot.identity !== snapshot.identity) {
      this.stale(generation, 'after-answer');
      return;
    }

    const protectedInitial = protectNumberingSuggestions(
      presentGatewayIssues(result.value.issues, this.catalog),
      snapshot.normalizedText,
      numbering,
    );
    const organized = organizeParagraphReview(protectedInitial, snapshot.normalizedText, this.catalog);
    // W04: re-run numbering protection AFTER merging paragraph cards, then apply structural refusal marks.
    const reprotected = protectNumberingSuggestions(organized, snapshot.normalizedText, numbering);
    const numberedLines = numbering?.paragraphs.map((row) => row.line);
    const marked = markStructuralManual(reprotected, snapshot.normalizedText, {
      tableLines: numberingInfo.tableLines ?? null,
      numberedLines: numberedLines ?? null,
    });
    const issues: DesktopIssue[] = marked.map((issue) => ({
      ...issue,
      sourceEvidence: {
        initial: observeSource(snapshot.normalizedText, issue.originalText),
        current: observeSource(snapshot.normalizedText, issue.originalText),
        stage: 'review',
      },
      status: 'open',
    }));
    this.session = afterAnswer.snapshot;
    this.sessionNumbering = numbering;
    const elapsedMs = this.elapsed();
    const bodyPreview = numbering === null
      ? snapshot.normalizedText.slice(0, MAX_PREVIEW_CHARS)
      : numberingPreview(snapshot.normalizedText, numbering, MAX_PREVIEW_CHARS);
    const reminders = issues.filter((item) => isVerificationReminder(item)).length;
    this.set({
      phase: 'ready',
      issues,
      elapsedMs,
      reviewStage: null,
      requestedModel: result.requestedModel ?? null,
      servedModel: result.servedModel ?? null,
      bodyPreview,
      message: issues.length === 0 ? '没有发现需要修改的地方。' : null,
    });
    this.deps.onEvent?.({
      type: 'review_finished',
      issues: issues.length,
      manual: issues.filter((item) => desktopManualReason(item) !== undefined).length,
      reminders,
      elapsedMs,
      numbering: numbering === null ? 'unread' : numbering.paragraphs.length > 0 ? 'live' : 'none',
      ...(result.requestedModel === undefined ? {} : { requestedModel: result.requestedModel }),
      ...(result.servedModel === undefined ? {} : { servedModel: result.servedModel }),
      ...(lastUsage === null ? {} : { usage: lastUsage }),
    });
  }

  /** Normalized text the latest verified write produced (batch guard). */
  private lastVerifiedText: string | null = null;

  /** Shared M4 rule: follow a verified local edit in the other cards' quotes, or move them to manual. */
  private followVerifiedWrite(edit: { before: string; after: string; start: number; original: string; suggestion: string }): void {
    const accepted = this.state.issues.filter((item) => item.status === 'accepted').map((item) => item.candidateIndex);
    const ignored = this.state.issues.filter((item) => item.status === 'ignored').map((item) => item.candidateIndex);
    const refreshed = refreshAfterVerifiedWrite(this.state.issues, { ...edit, accepted, ignored });
    this.set({
      issues: this.state.issues.map((issue, index) => ({ ...issue, ...refreshed[index], status: issue.status, ...(issue.note === undefined ? {} : { note: issue.note }) })),
    });
  }

  /**
   * A card that changes an automatic number (never in one-click accept). The host freezes the list
   * from that item on into typed numbers; a line frozen earlier is a typed edit with the number guard.
   */
  private async acceptNumberingChange(issue: DesktopIssue, change: NumberingChange, snapshot: DesktopDocumentSnapshot): Promise<boolean> {
    const index = issue.candidateIndex;
    const convert = this.deps.host.convertNumbering;
    if (convert === undefined) {
      this.acceptRefused(index, MANUAL_NUMBERING_CHANGE, 'unsupported', 'refused', true);
      return false;
    }
    const outcome = convert(snapshot, change);
    if (outcome.ok) return this.finishNumberingChange(index, snapshot, outcome.rawTextAfter, outcome.frozen);
    if (outcome.kind === 'refused') {
      this.acceptRefused(index, NUMBERING_REFUSAL_TEXT[outcome.reason], outcome.reason, 'refused', outcome.reason === 'complex-structure' || outcome.reason === 'unsupported');
      return false;
    }
    if (outcome.kind === 'typed') {
      const lineStart = snapshot.normalizedText.split('\n').slice(0, outcome.line - 1).reduce((total, line) => total + line.length + 1, 0);
      const rawStart = snapshot.boundaryMap[lineStart];
      const rawEnd = snapshot.boundaryMap[lineStart + change.oldLabel.length];
      if (rawStart === undefined || rawEnd === undefined || snapshot.rawText.slice(rawStart, rawEnd) !== change.oldLabel) {
        this.acceptRefused(index, REFUSAL_TEXT['range-mismatch'], 'range-mismatch', 'refused', true);
        return false;
      }
      const written = this.deps.host.write({
        identity: snapshot.identity, rawStart, rawEnd, originalText: snapshot.rawText.slice(rawStart, rawEnd),
        replacement: change.newLabel, rawBefore: snapshot.rawText, numberingGuard: true,
        expectedRawAfter: snapshot.rawText.slice(0, rawStart) + change.newLabel + snapshot.rawText.slice(rawEnd),
      });
      if (written.ok) return this.finishNumberingChange(index, snapshot, written.rawTextAfter, 0);
      if (written.kind === 'refused') {
        this.acceptRefused(index, REFUSAL_TEXT[written.reason], written.reason, 'refused', isStructuralWriteRefusal(written.reason));
        return false;
      }
    }
    this.updateIssue(index, { note: UNCERTAIN_TEXT });
    this.set({ writing: null, writeLocked: true, message: UNCERTAIN_TEXT });
    this.deps.onEvent?.({ type: 'accept_result', result: 'uncertain', numbering: true });
    return false;
  }

  private async finishNumberingChange(index: number, snapshot: DesktopDocumentSnapshot, rawTextAfter: string, frozen: number): Promise<boolean> {
    const after = await this.deps.host.read();
    if (after.ok && after.snapshot.rawText === rawTextAfter) this.session = after.snapshot;
    const afterNormalized = normalizeLineEndings(rawTextAfter).normalizedText;
    this.lastVerifiedText = afterNormalized;
    const note = frozen === 0 ? '已修改编号，该处已转为文字编号。' : '后面同组的编号已转为普通文字，显示的序号不变。';
    this.markAccepted(index, note);
    const accepted = this.state.issues.filter((item) => item.status === 'accepted').map((item) => item.candidateIndex);
    const ignored = this.state.issues.filter((item) => item.status === 'ignored').map((item) => item.candidateIndex);
    const refreshed = refreshAfterNumberingConversion(this.state.issues, { before: snapshot.normalizedText, after: afterNormalized, accepted, ignored });
    this.set({
      writing: null,
      issues: this.state.issues.map((issue, at) => ({ ...issue, ...refreshed[at], status: issue.status, ...(issue.note === undefined ? {} : { note: issue.note }) })),
    });
    this.deps.onEvent?.({ type: 'accept_result', result: 'verified', numbering: true, frozen });
    return true;
  }

  /**
   * Read-only jump to an issue's original text: re-reads the document, resolves numbering cards
   * via `locateNumberingChange`, and selects the text (jumping to the 1st hit when repeated).
   */
  async reveal(candidateIndex: number): Promise<boolean> {
    const issue = this.state.issues.find((item) => item.candidateIndex === candidateIndex);
    const session = this.session;
    const host = this.deps.host;
    if (issue === undefined || issue.status !== 'open' || host.reveal === undefined
      || this.state.phase !== 'ready' || this.state.writing !== null || session === null) {
      return false;
    }
    if (issue.numberingChange === undefined && revealReviewReason(issue) !== null) return false;
    const refuse = (reason: keyof typeof REVEAL_TEXT & NonNullable<Extract<DesktopReviewEvent, { type: 'reveal_result' }>['reason']>) => {
      this.set({ message: REVEAL_TEXT[reason] });
      this.deps.onEvent?.({ type: 'reveal_result', result: 'refused', reason });
      return false;
    };
    const fresh = await host.read();
    if (this.state.writing !== null) return false;
    if (!fresh.ok) return refuse('unreadable');
    const snapshot = fresh.snapshot;
    if (snapshot.identity === null || snapshot.identity !== session.identity) return refuse('document-changed');

    if (issue.numberingChange !== undefined) {
      const locatedLine = locateNumberingChange(issue.numberingChange, snapshot.normalizedText);
      if (locatedLine === null) return refuse('not-found');
      const lines = snapshot.normalizedText.split('\n');
      const lineText = lines[locatedLine.line - 1] ?? '';
      if (lineText.trim().length === 0) {
        if (host.revealParagraph === undefined) return refuse('not-found');
        const paraOutcome = host.revealParagraph({ identity: snapshot.identity, rawText: snapshot.rawText, paragraph: locatedLine.line });
        if (!paraOutcome.ok) return refuse(paraOutcome.reason);
        this.set({ message: REVEAL_TEXT.selected });
        this.deps.onEvent?.({ type: 'reveal_result', result: 'selected' });
        return true;
      }
      const lineStart = lines.slice(0, locatedLine.line - 1).reduce((total, line) => total + line.length + 1, 0);
      const rawStart = snapshot.boundaryMap[lineStart];
      const rawEnd = snapshot.boundaryMap[lineStart + lineText.length];
      if (rawStart === undefined || rawEnd === undefined || rawEnd <= rawStart) return refuse('range-mismatch');
      const outcome = host.reveal({
        identity: snapshot.identity, rawText: snapshot.rawText,
        rawStart, rawEnd, expected: snapshot.rawText.slice(rawStart, rawEnd),
      });
      if (!outcome.ok) return refuse(outcome.reason);
      this.set({ message: REVEAL_TEXT.selected });
      this.deps.onEvent?.({ type: 'reveal_result', result: 'selected' });
      return true;
    }

    const located = locateRevealRawRange(snapshot.rawText, issue.originalText);
    if (located === null) return refuse('not-found');
    const outcome = host.reveal({
      identity: snapshot.identity, rawText: snapshot.rawText,
      rawStart: located.start, rawEnd: located.end, expected: snapshot.rawText.slice(located.start, located.end),
    });
    if (!outcome.ok) return refuse(outcome.reason);
    const message = located.occurrenceCount > 1
      ? `原文出现 ${located.occurrenceCount} 处，已跳到第 1 处，请核对是否为这条。`
      : REVEAL_TEXT.selected;
    this.set({ message });
    this.deps.onEvent?.({ type: 'reveal_result', result: 'selected' });
    return true;
  }

  /** Stops a running one-click accept after the current card. */
  stopBatch(): void {
    if (this.state.batch?.status !== 'running') return;
    this.batchCancelled = true;
    this.set({ batch: { ...this.state.batch, status: 'stopping' } });
  }

  /**
   * One-click accept: a frozen set of writable cards, each through the full single-accept gates.
   * Skips cards that became manual or hit a pre-write structural refusal (2.1.67), while still
   * stopping immediately on document changes, uncertain writes, or user cancel.
   */
  async acceptAll(): Promise<BatchProgress | null> {
    if (this.state.phase !== 'ready' || this.state.writing !== null || this.state.writeLocked || this.state.batch?.status === 'running') return null;
    const items = batchCandidates(this.state.issues);
    const manual = this.state.issues.filter((issue) =>
      issue.status === 'open' && !isVerificationReminder(issue) && (desktopManualReason(issue) !== undefined || issue.numberingChange !== undefined),
    ).length;
    if (items.length === 0) return null;
    this.batchCancelled = false;
    this.lastVerifiedText = null;
    let completed = 0;
    let skipped = 0;
    let status: BatchProgress['status'] = 'running';
    this.set({ batch: { total: items.length, completed, skipped, manual, status } });
    for (const candidate of items) {
      if (this.batchCancelled) { status = 'stopped'; break; }
      const issue = this.state.issues.find((item) => item.candidateIndex === candidate);
      if (this.state.phase !== 'ready' || this.state.writeLocked) { status = 'failed'; break; }
      if (issue === undefined || issue.status !== 'open' || desktopManualReason(issue) !== undefined) {
        skipped += 1;
        this.set({ batch: { total: items.length, completed, skipped, manual, status: this.batchCancelled ? 'stopping' : 'running' } });
        continue;
      }
      const verified = await this.accept(candidate, this.lastVerifiedText === null ? {} : { expectedText: this.lastVerifiedText });
      if (!verified) {
        const after = this.state.issues.find((item) => item.candidateIndex === candidate);
        if (this.state.phase === 'ready' && !this.state.writeLocked && after !== undefined && desktopManualReason(after) !== undefined) {
          skipped += 1;
          this.set({ batch: { total: items.length, completed, skipped, manual, status: this.batchCancelled ? 'stopping' : 'running' } });
          continue;
        }
        status = 'failed';
        break;
      }
      completed += 1;
      this.set({ batch: { total: items.length, completed, skipped, manual, status: this.batchCancelled ? 'stopping' : 'running' } });
      // Let the stop button run between verified writes.
      await Promise.resolve();
    }
    if (status === 'running') status = completed + skipped === items.length ? 'complete' : 'stopped';
    const progress = { total: items.length, completed, skipped, manual, status };
    this.set({ batch: progress });
    this.deps.onEvent?.({ type: 'batch_finished', ...progress });
    return progress;
  }

  ignore(candidateIndex: number): void {
    this.updateIssue(candidateIndex, { status: 'ignored' });
  }

  restore(candidateIndex: number): void {
    const issue = this.state.issues.find((item) => item.candidateIndex === candidateIndex);
    if (issue?.status === 'ignored') this.updateIssue(candidateIndex, { status: 'open' });
  }

  /** Accepted: any earlier refusal note no longer applies; an optional note explains what else changed. */
  private markAccepted(candidateIndex: number, note?: string): void {
    this.set({
      issues: this.state.issues.map((item) => {
        if (item.candidateIndex !== candidateIndex) return item;
        const next: DesktopIssue = { ...item, status: 'accepted' };
        delete next.note;
        return note === undefined ? next : { ...next, note };
      }),
    });
  }

  private updateIssue(candidateIndex: number, patch: Partial<DesktopIssue>): void {
    this.set({
      issues: this.state.issues.map((item) => item.candidateIndex === candidateIndex ? { ...item, ...patch } : item),
    });
  }

  private acceptRefused(candidateIndex: number, note: string, reason: DesktopWriteRefusal | WriteErrorCode | NumberingConvertRefusal, result: 'refused' | 'resolve-failed', manual = false): void {
    this.updateIssue(candidateIndex, manual ? { note, manualReason: note } : { note });
    this.set({ writing: null });
    this.deps.onEvent?.({ type: 'accept_result', result, reason });
  }

  /**
   * Single accept (M4 gates adapted to the desktop object model). Returns true when verified.
   * `expectedText`: in a batch, the normalized text the previous verified write produced; any
   * other fresh text stops the write (an external edit happened in between).
   */
  async accept(candidateIndex: number, guard: { expectedText?: string } = {}): Promise<boolean> {
    const issue = this.state.issues.find((item) => item.candidateIndex === candidateIndex);
    const session = this.session;
    if (
      issue === undefined || issue.status !== 'open' || desktopManualReason(issue) !== undefined ||
      this.state.phase !== 'ready' || this.state.writing !== null || this.state.writeLocked || session === null
    ) {
      return false;
    }
    this.set({ writing: candidateIndex });

    const fresh = await this.deps.host.read();
    if (this.state.writing !== candidateIndex) return false;
    if (!fresh.ok) {
      this.acceptRefused(candidateIndex, REFUSAL_TEXT.unreadable, 'unreadable', 'refused');
      return false;
    }
    const snapshot = fresh.snapshot;
    if (guard.expectedText !== undefined && snapshot.normalizedText !== guard.expectedText) {
      this.updateIssue(candidateIndex, { note: BATCH_CHANGED_TEXT });
      this.set({ writing: null, message: BATCH_CHANGED_TEXT });
      this.deps.onEvent?.({ type: 'accept_result', result: 'refused', reason: 'document-changed' });
      return false;
    }
    if (snapshot.identity === null || snapshot.identity !== session.identity) {
      this.session = null;
      this.sessionNumbering = null;
      this.set({ phase: 'stale', issues: [], writing: null, message: '已切换到其他文档，请重新核稿。' });
      this.deps.onEvent?.({ type: 'accept_result', result: 'refused', reason: 'document-changed' });
      return false;
    }

    if (issue.numberingChange !== undefined) return this.acceptNumberingChange(issue, issue.numberingChange, snapshot);

    const report = resolveIssues({
      normalizedText: snapshot.normalizedText,
      boundaryMap: snapshot.boundaryMap,
      catalog: this.catalog,
      candidates: [{ ruleId: issue.ruleId, originalText: issue.originalText, suggestedText: issue.suggestedText, explanation: issue.explanation }],
    });
    if (report.resolved.length !== 1) {
      const code = mapRejectionReason(report.rejected[0]?.reason);
      // Detect A-19 context expansion exceeding MAX_SOURCE_CONTEXT and mark manual clearly.
      const preferred = code === 'source-ambiguous' ? findPreferredOccurrences(snapshot.normalizedText, issue.originalText) : [];
      if (code === 'source-ambiguous' && (preferred.length === 1 || issue.originalText.length > MAX_SOURCE_CONTEXT)) {
        this.acceptRefused(candidateIndex, MANUAL_TOO_LONG_CONTEXT, code, 'resolve-failed', true);
        return false;
      }
      this.acceptRefused(candidateIndex, RESOLVE_TEXT[code] ?? RESOLVE_TEXT['source-not-found']!, code, 'resolve-failed');
      return false;
    }
    const resolved = report.resolved[0]!;
    // W04: re-check numbering write plan on the exact resolved range before writing.
    const numPlan = numberingWritePlan(
      { originalText: resolved.originalText, suggestedText: resolved.suggestedText },
      snapshot.normalizedText,
      this.sessionNumbering,
      undefined,
      resolved.normalizedRange,
    );
    if (numPlan.kind === 'manual') {
      this.acceptRefused(candidateIndex, numPlan.reason, 'numbering', 'refused', true);
      return false;
    }
    const numberingGuard = issue.numberingGuard === true || numPlan.kind === 'guard';

    // Compute minimal diff in normalized LF space (prevents CR/CRLF false cross-paragraph refusal)
    // and backtrack across UTF-16 surrogate pairs before mapping back to raw offsets.
    const span = safeNormalizedMinimalSpan(resolved.originalText, resolved.suggestedText);
    const removedNorm = resolved.originalText.slice(span.originalStart, span.originalEnd);
    if (hasBreak(removedNorm) || hasBreak(span.insertText)) {
      this.acceptRefused(candidateIndex, MANUAL_CROSS_PARAGRAPH, 'boundary-unsupported', 'refused', true);
      return false;
    }
    const normStart = resolved.normalizedRange.start + span.originalStart;
    const normEnd = resolved.normalizedRange.start + span.originalEnd;
    const rawStart = snapshot.boundaryMap[normStart];
    const rawEnd = snapshot.boundaryMap[normEnd];
    if (rawStart === undefined || rawEnd === undefined || rawEnd < rawStart) {
      this.acceptRefused(candidateIndex, REFUSAL_TEXT['range-mismatch'], 'range-mismatch', 'refused', true);
      return false;
    }
    const removed = snapshot.rawText.slice(rawStart, rawEnd);
    if (hasBreak(removed)) {
      this.acceptRefused(candidateIndex, MANUAL_CROSS_PARAGRAPH, 'boundary-unsupported', 'refused', true);
      return false;
    }
    const expectedRawAfter = snapshot.rawText.slice(0, rawStart) + span.insertText + snapshot.rawText.slice(rawEnd);

    const outcome = this.deps.host.write({
      identity: snapshot.identity,
      rawStart,
      rawEnd,
      originalText: removed,
      replacement: span.insertText,
      expectedRawAfter,
      rawBefore: snapshot.rawText,
      ...(numberingGuard ? { numberingGuard: true } : {}),
    });

    if (outcome.ok) {
      const after = await this.deps.host.read();
      if (after.ok && after.snapshot.rawText === outcome.rawTextAfter) this.session = after.snapshot;
      const afterNormalized = snapshot.normalizedText.slice(0, resolved.normalizedRange.start) + resolved.suggestedText
        + snapshot.normalizedText.slice(resolved.normalizedRange.end);
      this.lastVerifiedText = afterNormalized;
      this.markAccepted(candidateIndex);
      this.followVerifiedWrite({
        before: snapshot.normalizedText, after: afterNormalized, start: resolved.normalizedRange.start,
        original: resolved.originalText, suggestion: resolved.suggestedText,
      });
      this.set({ writing: null });
      this.deps.onEvent?.({ type: 'accept_result', result: 'verified' });
      return true;
    }
    if (outcome.kind === 'uncertain') {
      this.updateIssue(candidateIndex, { note: UNCERTAIN_TEXT });
      this.set({ writing: null, writeLocked: true, message: UNCERTAIN_TEXT });
      this.deps.onEvent?.({ type: 'accept_result', result: 'uncertain' });
      return false;
    }
    if (outcome.reason === 'document-changed') {
      this.session = null;
      this.sessionNumbering = null;
      this.set({ phase: 'stale', issues: [], writing: null, message: REFUSAL_TEXT['document-changed'] });
      this.deps.onEvent?.({ type: 'accept_result', result: 'refused', reason: outcome.reason });
      return false;
    }
    this.acceptRefused(candidateIndex, REFUSAL_TEXT[outcome.reason], outcome.reason, 'refused', isStructuralWriteRefusal(outcome.reason));
    return false;
  }
}
