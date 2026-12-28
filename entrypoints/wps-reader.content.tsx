import { LayoutRefreshSchedule } from '../src/layout/refresh-schedule';
import type { OneShotLayoutApplyPerformance } from '../src/wps/one-shot-layout-apply';
/**
 * M2 top-frame coordinator (isolated world, top frame only), extended for M3b
 * with the BYOK review flow. It:
 *
 * 1. mounts the Shadow DOM sidebar (with isolated events);
 * 2. owns the page-lifetime DocumentSession (a fresh session id per read);
 * 3. sends a validated `read-request` to the top-frame MAIN orchestrator;
 * 4. receives the single aggregated final `read-result` (self-posted by MAIN)
 *    and `document-invalidated` signals, and applies them to the session;
 * 5. runs one local AI review per read: builds the four-field DTO, asks the
 *    Background to talk to DeepSeek, and drives the M1 ReviewSession reducer
 *    with the ADR-003 identity guards.
 *
 * This script never persists page data, logs, or reads the API key. It reads
 * only the bounded local thinking-level setting to align its review-response
 * watchdog with the Background network timeout. It sends the four-field DTO
 * to the Background and, only after an explicit trusted M8 click, a type-only
 * style-apply request; OA URL, session/frame ids and fingerprints never leave
 * the page. All window messages are validated by the protocol module,
 * origin-checked, and accepted only when self-posted by the top-frame MAIN
 * world.
 */

import { defineContentScript } from 'wxt/utils/define-content-script';
import { createShadowRootUi } from 'wxt/utils/content-script-ui/shadow-root';
import ReactDOM from 'react-dom/client';
import { browser } from 'wxt/browser';
import {
  MAX_CHAT_MESSAGE_CHARS,
  buildChatWireMessages,
  describeSuggestionsForChat,
  type ChatTurn,
} from '../src/review/core/chat';
import { chatDraftLengthError } from '../src/ui/chat-compose';
import { describeReadCapacity } from '../src/wps/read-capacity-message';
import { DocumentSession, MAX_PREVIEW_CHARS } from '../src/document/document-session';
import { readRememberedPane, rememberPane } from '../src/ui/sidebar-state';
import { normalizeLineEndings, normalizeLineEndingsText } from '../src/document/normalizer';
import { observeSource, parseReviewPhaseProgress, parseReviewUsageProgress, type ReviewTiming } from '../src/review/core/review-diagnostics';
import { modelPairOf, type DiagnosticExtras, type ModelRequests, type NumericRevealDiagnostic } from '../src/ui/diagnostics';
import type { BoundaryReason, WriteMismatchStage } from '../src/wps/one-shot-write';
import { refreshAfterNumberingConversion, refreshAfterVerifiedWrite } from '../src/review/core/refresh-context';
import { describeSourceLocationFailure } from '../src/review/core/source-diagnostic';
import type { ProfileId, RequestId } from '../src/domain/review';
import {
  MAX_TEXT_LENGTH,
  WPS_READ_READY_EVENT,
  createReadRequest,
  parseDocumentInvalidated,
  parseFinalReadResult,
  type ReadOutcomeErrorCode,
} from '../src/wps/read-protocol';
import { createSecureRandomId } from '../src/wps/secure-id';
import { compareWpsTargets, isWpsTarget } from '../src/wps/wps-target';
import {
  PRE_WRITE_LAYOUT_APPLY_ERRORS,
  shouldLockAfterLayoutApply,
} from '../src/layout/apply-lock';
import { buildGatewayReviewRequest } from '../src/review/gateway/gateway-contract';
import { APPROVED_PROFILE, MAX_TEXT_UTF16 } from '../src/review/gateway/gateway-limits';
import { resolveIssues } from '../src/review/core/local-resolver';
import { markStructuralManual, organizeParagraphReview } from '../src/review/core/paragraph-review';
import {
  isBackgroundResponse,
  isCredentialsChangedMessage,
  parseHasKeyResponse,
  parseReviewThinkingProgress,
  parseLayoutApplyResponse,
  parseLayoutReportResponse,
  parseRevealOutcomeResponse,
  type BackgroundResponse,
  type ReviewFailureCode,
} from '../src/review/messages';
import type { LayoutReport } from '../src/layout/report';
import {
  discoverFileId,
  discoverSavedDocxUrl,
  fetchSavedDocx,
} from '../src/layout/docx-format-source';
import { parseDocxNumbering } from '../src/layout/docx-numbering';
import {
  locateNumberingChange,
  matchSavedNumbering,
  numberingWritePlan,
  parseReviewNumbering,
  numberingPreview,
  protectNumberingSuggestions,
  type NumberingChange,
  type ReviewNumbering,
} from '../src/review/core/numbering-context';
import { isMatchingNumberingConvertPlan, type NumberingConvertOutcome } from '../src/review/numbering-messages';
import { describeLayoutApplyResult, describeLayoutRecheck } from '../src/layout/apply-message';
import { createOfficialRuleCatalog } from '../src/review/core/official-rule-catalog';
import {
  reviewResponseWatchdogMs,
  reviewStreamWatchdogMs,
} from '../src/review/provider/thinking';
import {
  applyBackgroundError,
  initialReview,
  onResponseArrived,
  onValidationSucceeded,
  startReviewFlow,
} from '../src/review/core/review-flow';
import {
  describeStale,
  describeWriteStatus,
  formatReviewFailure,
  describeChatFailure,
  hasReviewableText,
  describeBoundaryReason,
  describeNumberingRefusal,
  isDocumentOperationCurrent,
  manualReviewReason,
  displayManualReason,
  visibleReviewIssues,
  ignoredReviewIssues,
  revealReviewReason,
  presentGatewayIssues,
  staleWriteDisposition,
  type PresentedIssue,
  type SidebarReviewState,
  batchAcceptCandidates,
  isVerificationReminder,
  orderPendingIssues,
} from '../src/review/core/review-ui';
import type { ReviewSessionState } from '../src/review/core/review-session';
import {
  expectedAfterNormalized,
  focusLayoutAnchorRange,
  isRestoreVerified,
  isReviewedSessionCurrent,
  isWriteVerified,
  locateRevealRawRange,
  mapRejectionReason,
  type WriteErrorCode,
  type WriteStatus,
} from '../src/review/core/write-transaction';
import { SIDEBAR_MAX_Z_INDEX } from '../src/ui/sidebar-layout';
import { Sidebar } from '../src/ui/Sidebar';
import { buildLayoutView } from '../src/ui/layout-view';
import sidebarCss from '../src/ui/sidebar.css?inline';
import { showReloadNotice } from '../src/ui/reload-notice';

const MAIN_READY_TIMEOUT_MS = 1500;
/**
 * WXT only notices an extension reload/disable when `ctx.isInvalid` is read,
 * so an orphaned sidebar would look alive until the next click. Reading the
 * getter is a cheap `runtime.id` check (hidden tabs are throttled further).
 */
const INVALIDATION_CHECK_MS = 3_000;
/** Wait before reading again when a batch finds the text changed since its last write. */
const BATCH_RECHECK_MS = 600;
/** Least interval between background reads that keep the shown character count current. */
const SHOWN_TEXT_REFRESH_MS = 3_000;
// MAIN normally finishes within 3 seconds; also bound a lost final message.
const FRESH_READ_TIMEOUT_MS = 10_000;
// Callers waiting for the single fresh-read channel (a review re-read while a
// layout locate reads, for example); more than this fails closed at once.
const MAX_QUEUED_FRESH_READS = 4;
// A format check's own live reading stands in for an immediate re-read only
// while it is this fresh (the first backoff step); an older one is re-read.
const LIVE_READING_FRESH_MS = 3_000;
/**
 * M8 §6: shown when a dispatched layout apply cannot prove a bounded result;
 * the shared sticky writeLocked is set at the same time (no “请重试” copy).
 */
const LAYOUT_APPLY_UNKNOWN_MESSAGE = '无法确认套用结果，已暂停本页的修改功能。请检查公文后刷新页面。';
const LAYOUT_READ_ONLY = '当前公文为只读，未套用格式。请切换到可编辑状态后再试。';
const LAYOUT_RECHECK_UNAVAILABLE = '暂时无法复查当前格式，请稍后点「重新检查」。';
/**
 * 2026-11-05 真机：320 段长文套用后编辑器要重排几十页，立即复查必然读不到。
 * 套用后的复查读不到时隔 2 秒再试，最多 3 次。
 */
const AFTER_APPLY_RECHECK_RETRIES = 3;
const AFTER_APPLY_RECHECK_DELAY_MS = 2000;

/** Plain-language layout failure; the code itself is kept for diagnostics. */
function describeLayoutFailure(code: string, action: '格式检查' | '套用'): string {
  switch (code) {
    case 'target-ambiguous':
      return '页面上有多个公文编辑器，无法确定处理哪一个。请只打开一份公文后重试。';
    case 'read-only':
      return LAYOUT_READ_ONLY;
    case 'no-wps-api':
      return '没有找到公文编辑器，请确认公文已打开后重试。';
    case 'inject-failed':
      return '无法连接公文编辑器，请刷新页面后重试。';
    default:
      return `${action}失败，请重试。`;
  }
}

const APPROVED_PROFILES = new Set<ProfileId>([APPROVED_PROFILE as ProfileId]);
const catalog = createOfficialRuleCatalog();

export default defineContentScript({
  matches: ['http://192.168.1.2:8089/*'],
  runAt: 'document_idle',
  allFrames: false,
  async main(ctx) {
    if (window !== window.top || ctx.isInvalid) return;
    let disposed = false;
    const reviewPorts = new Set<ReturnType<typeof browser.runtime.connect>>();
    const modelRequests = new Map<string, { kind: 'review' | 'chat'; timer: ReturnType<typeof setInterval> }>();
    function modelControl(type: 'docreview-cancel-model' | 'docreview-model-heartbeat', requestId: string): void {
      try { void browser.runtime.sendMessage({ type, requestId }).catch(() => undefined); }
      catch { /* The context may already be invalid. */ }
    }
    function endModelRequest(requestId: string): void {
      const request = modelRequests.get(requestId);
      if (request) clearInterval(request.timer);
      modelRequests.delete(requestId);
    }
    function cancelModelRequests(kind?: 'review' | 'chat'): void {
      for (const [id, request] of modelRequests) {
        if (kind !== undefined && request.kind !== kind) continue;
        endModelRequest(id);
        modelControl('docreview-cancel-model', id);
      }
    }
    function beginModelRequest(kind: 'review' | 'chat', requestId: string): void {
      cancelModelRequests(kind);
      const timer = setInterval(() => {
        if (disposed || ctx.isInvalid) { endModelRequest(requestId); return; }
        modelControl('docreview-model-heartbeat', requestId);
      }, 20_000);
      modelRequests.set(requestId, { kind, timer });
    }

    function closeReviewPort(port: ReturnType<typeof browser.runtime.connect>): void {
      if (!reviewPorts.delete(port)) return;
      try { port.disconnect(); } catch { /* The extension may already be unloaded. */ }
    }

    const ownOrigin = window.location.origin;
    let session = new DocumentSession();
    let activeRequestId: string | null = null;
    // Identity of the WPS editor document taken before the active session
    // read; the read is kept only if the editor holds it afterwards too.
    let activeReadTarget: Promise<string | null> = Promise.resolve(null);
    // Identity of the WPS editor document each session was read from (page
    // memory only; opaque, never shown, logged, stored or sent to a model).
    const sessionTargets = new WeakMap<DocumentSession, string | null>();
    let readGeneration = 0;
    let mainWorldReady =
      document.documentElement.getAttribute('data-docreview-wps-ready') === '1';
    let reactRoot: ReactDOM.Root | null = null;

    // M3b review state (page memory only).
    let review: ReviewSessionState = initialReview();
    let presented: readonly PresentedIssue[] = [];
    let accepted: number[] = [];
    let ignored: number[] = [];
    let keyPresent = false;
    let credentialRefreshGeneration = 0;
    // Locally-requested model from the Background's has-key response. This is
    // the model id this page actually POSTs to, never the model's own
    // self-description from a chat reply.
    let currentModel: { id: string; label: string } | null = null;
    let reviewGeneration = 0;
    let lastFailure: ReviewFailureCode | null = null;
    let lastFailureDetail: string | undefined;
    let reviewBasisText: string | null = null;
    let chatTurns: ChatTurn[] = [];
    let chatBusy = false;
    let chatError: string | null = null;
    let chatErrorCode: string | null = null;
    // Optional model id echoed by the last successful chat/review (page memory
    // only); never the model's own self-description.
    // Models of the latest review and chat requests (each its own snapshot).
    let requestModels: ModelRequests = { review: null, chat: null };

    // M4 write transaction state (page memory only).
    let writeStatus: WriteStatus = 'idle';
    let writeMessage: string | null = null;
    let writeError: WriteErrorCode | null = null;
    let writeStage: WriteMismatchStage | null = null;
    let writeReason: BoundaryReason | null = null;
    // The operation's own error code before it is mapped to a sidebar state; diagnostics only.
    let writeCause: string | null = null;
    let writeLocked = false;
    let revealMessage: string | null = null;
    let revealDiagnostic: NumericRevealDiagnostic | null = null;
    let reviewThinking = '';
    let reviewAnswerStarted = false;
    let timing: { started: number; sent: number | null; received: number | null; ended: number | null;
      preparationMs: number | null; localMs: number | null; usage?: ReviewTiming['usage']; provider: ReviewTiming['provider'] } | null = null;
    const runningVersion = browser.runtime.getManifest?.().version ?? '未知版本';
    // Reveal also owns this slot: it shares the single fresh-read channel
    // and changes WPS Selection. Hold it until the entire operation settles.
    let mutationOwner: 'text' | 'layout' | 'reveal' | null = null;
    let activeBatch: { cancelled: boolean } | null = null;
    let batchProgress: SidebarReviewState['batch'] = null;
    type FreshReadWaiter = { requestId: string; resolve: (r: FreshReadResult) => void };
    let pendingFreshRead: FreshReadWaiter | null = null;
    const queuedFreshReads: FreshReadWaiter[] = [];

    // M7 read-only layout state (page memory only).
    let layoutReport: LayoutReport | null = null;
    let layoutReadGeneration = 0;
    let layoutBusy = false;
    let layoutError: string | null = null;
    let layoutApplyBusy = false;
    let layoutApplyError: string | null = null;
    let layoutApplyMessage: string | null = null;
    let layoutLocateMessage: string | null = null;
    const layoutSchedule = new LayoutRefreshSchedule();
    let layoutPerformance: OneShotLayoutApplyPerformance | null = null;
    // Technical details kept for 一键复制诊断信息 instead of the visible text.
    let layoutErrorCode: string | null = null;
    let layoutApplyBase: string | null = null;
    let layoutApplyDiagnostic: DiagnosticExtras['layoutApply'] = null;
    let layoutApplyFailure: string | null = null;
    let numberingDiagnostic: DiagnosticExtras['numbering'] = null;
    let numberingConvertDiagnostic: DiagnosticExtras['numberingConvert'] = null;
    let listLabelsMessage: string | null = null;
    /** 「查看读取的正文」 with automatic numbers, for exactly the text they were read for. */
    let previewNumbering: { text: string; preview: string } | null = null;
    // This tab's own sessionStorage: only whether the user left the panel expanded.
    const tabStorage = (): Storage | undefined => window.sessionStorage;
    const rememberedPane = readRememberedPane(tabStorage);
    /** Lines inside tables for the text of the running review (live editor), or null. */
    let reviewTableLines: readonly number[] | null = null;

    // The OA page often shows its form first and loads the editor frame later,
    // so the read at page load finds no editor. While the panel is open, read
    // again (at once, then every 3 s) until the editor is found (用户 2026-11-03 实测).
    // An editor frame that registers while a read runs ends it with
    // document-changed; that read is retried the same way (2026-11-03 实测).
    const EDITOR_PENDING_READS = new Set(['no-wps-api', 'api-unsupported', 'timeout', 'document-changed']);
    const READ_WATCHDOG_MS = 15_000;
    const THINKING_RENDER_INTERVAL_MS = 80;
    let paneVisible = false;
    let editorRetryTimer: ReturnType<typeof setTimeout> | undefined;
    let readWatchdogTimer: ReturnType<typeof setTimeout> | undefined;
    let thinkingRenderTimer: ReturnType<typeof setTimeout> | undefined;
    let lastThinkingRenderAt = 0;
    function clearReadWatchdog(): void {
      if (readWatchdogTimer !== undefined) {
        clearTimeout(readWatchdogTimer);
        readWatchdogTimer = undefined;
      }
    }
    function clearThinkingRenderTimer(): void {
      if (thinkingRenderTimer !== undefined) {
        clearTimeout(thinkingRenderTimer);
        thinkingRenderTimer = undefined;
      }
    }
    const editorPending = (snap = session.snapshot()): boolean =>
      snap.status === 'failed' && snap.errorCode !== null && EDITOR_PENDING_READS.has(snap.errorCode);
    function scheduleEditorRetry(snap?: ReturnType<DocumentSession['snapshot']>): void {
      if (editorRetryTimer !== undefined || disposed || ctx.isInvalid || !paneVisible || !editorPending(snap)) return;
      editorRetryTimer = setTimeout(() => {
        editorRetryTimer = undefined;
        if (disposed || ctx.isInvalid || !paneVisible || !editorPending() || mutationOwner !== null) return;
        if (document.hidden) { scheduleEditorRetry(); return; }
        startRead();
      }, 3000);
    }
    function setPaneVisible(visible: boolean): void {
      const opened = visible && !paneVisible;
      paneVisible = visible;
      if (!visible && editorRetryTimer !== undefined) { clearTimeout(editorRetryTimer); editorRetryTimer = undefined; }
      if (opened && editorPending() && mutationOwner === null) startRead();
    }
    function render(): void {
      if (disposed || ctx.isInvalid || reactRoot === null) return;
      const currentSnapshot = session.snapshot();
      scheduleEditorRetry(currentSnapshot);
      reactRoot.render(
        <Sidebar
          snapshot={currentSnapshot}
          listLabelsMessage={listLabelsMessage}
          onRetry={startRead}
          keyPresent={keyPresent}
          currentModel={currentModel}
          review={buildSidebarReview()}
          runningVersion={runningVersion}
          diagnosticErrors={{ review: lastFailure, write: writeError, writeStage, reveal: revealDiagnostic }}
          diagnosticExtras={{
            reviewDetail: lastFailureDetail ?? null,
            writeReason,
            writeCause,
            layoutError: layoutErrorCode,
            chatError: chatErrorCode,
            layoutApply: layoutApplyDiagnostic,
            layoutApplyFailure,
            numbering: numberingDiagnostic,
            numberingConvert: numberingConvertDiagnostic,
          }}
          onStartReview={startReview}
          onToggleAccept={acceptIssue}
          onAcceptAll={acceptAllIssues}
          onStopAcceptAll={stopAcceptAll}
          onRevealIssue={revealIssue}
          onToggleIgnore={toggleIgnore}
          chat={chatTurns}
          chatBusy={chatBusy}
          chatError={chatError}
          modelRequests={requestModels}
          onSendChat={sendChat}
          layoutReport={layoutReport}
          layoutLocateMessage={layoutLocateMessage}
          onLocateLayout={revealLayoutParagraph}
          layoutBusy={layoutBusy}
          layoutError={layoutError}
          onStartLayout={startLayoutRead}
          onLayoutVisibilityChange={setLayoutVisible}
          onPaneVisibilityChange={setPaneVisible}
          initialPaneState={rememberedPane}
          onPaneToggle={(state) => rememberPane(tabStorage, state)}
          numberedPreview={previewNumbering !== null && previewNumbering.text === currentSnapshot.normalizedText
            ? previewNumbering.preview : null}
          layoutApplyBusy={layoutApplyBusy}
          layoutApplyError={layoutApplyError}
          layoutApplyMessage={layoutApplyMessage}
          layoutPerformance={layoutPerformance}
          mutationOwner={mutationOwner}
          onApplyLayout={startLayoutApply}
        />,
      );
    }

    function resetLayout(): void {
      if (liveRefreshTimer !== undefined) clearTimeout(liveRefreshTimer);
      liveRefreshTimer = undefined;
      clearAfterApplyRetryTimer();
      verifyAfterLiveRead = false;
      afterApplyRecheckPending = false;
      layoutSchedule.reset();
      layoutLocateMessage = null;
      layoutReport = null;
      layoutReadGeneration += 1;
      layoutBusy = false;
      layoutError = null;
      layoutApplyBusy = false;
      layoutApplyError = null;
      layoutApplyMessage = null;
      layoutPerformance = null;
      layoutErrorCode = null;
      layoutApplyBase = null;
      layoutApplyDiagnostic = null;
      layoutApplyFailure = null;
    }

    function resetReview(): void {
      cancelModelRequests();
      timing = null;
      if (activeBatch !== null) activeBatch.cancelled = true;
      batchProgress = null;
      clearReviewWatchdog();
      clearThinkingRenderTimer();
      lastThinkingRenderAt = 0;
      reviewPorts.forEach(closeReviewPort);
      reviewGeneration += 1;
      review = initialReview();
      reviewBasisText = null;
      presented = [];
      accepted = [];
      ignored = [];
      lastFailure = null;
      lastFailureDetail = undefined;
      reviewThinking = '';
      reviewAnswerStarted = false;
      revealMessage = null;
      revealDiagnostic = null;
      chatTurns = [];
      chatBusy = false;
      chatError = null;
      chatErrorCode = null;
      requestModels = { review: null, chat: null };
      // Uncertain lock is sticky for the page lifetime; keep the banner.
      if (!writeLocked) {
        writeStatus = 'idle';
        writeMessage = null;
        writeError = null;
        writeStage = null;
        writeReason = null;
        writeCause = null;
      }
    }

    // Re-armable review watchdog. Non-streaming reviews use the review total
    // budget + margin once; streaming reviews re-arm on every progress update
    // so a long-but-alive stream is never cut off by the sidebar backstop.
    let reviewWatchdogId: number | null = null;

    function clearReviewWatchdog(): void {
      if (reviewWatchdogId !== null) {
        window.clearTimeout(reviewWatchdogId);
        reviewWatchdogId = null;
      }
    }

    function armReviewWatchdog(
      generation: number,
      requestId: RequestId,
      ms: number,
    ): void {
      clearReviewWatchdog();
      reviewWatchdogId = window.setTimeout(() => {
        reviewWatchdogId = null;
        if (disposed || ctx.isInvalid || generation !== reviewGeneration) return;
        lastFailure = 'timeout';
        if (timing !== null) timing.ended = performance.now();
        lastFailureDetail = `watchdog;seconds=${String(Math.ceil(ms / 1000))}`;
        review = applyBackgroundError(review, 'timeout', requestId);
        // Explicitly supersede this request so any subsequently delivered
        // runtime response fails the generation guard below.
        reviewGeneration += 1;
        cancelModelRequests('review');
        reviewPorts.forEach(closeReviewPort);
        render();
      }, ms);
    }

    function buildSidebarReview(): SidebarReviewState {
      const message =
        review.status === 'failed'
          ? formatReviewFailure(lastFailure ?? review.failureReason, lastFailureDetail)
          : review.status === 'stale'
            ? describeStale()
            : describeWriteStatus(writeStatus, writeError);
      return {
        timing: timing === null ? null : {
          totalMs: Math.max(0, (timing.ended ?? performance.now()) - timing.started),
          preparationMs: timing.preparationMs,
          roundTripMs: timing.received === null || timing.sent === null ? null : Math.max(0, timing.received - timing.sent),
          localMs: timing.localMs, usage: timing.usage, provider: { ...timing.provider }, finished: timing.ended !== null,
        },
        status: review.status,
        issues: presented,
        rejectedCount: 0,
        accepted,
        ignored,
        message,
        writeStatus,
        writeMessage: writeMessage ?? describeWriteStatus(writeStatus, writeError),
        writeLocked,
        revealMessage,
        thinkingPreview: review.status === 'requesting' ? reviewThinking : null,
        thinkingAnswerStarted:
          review.status === 'requesting' && reviewAnswerStarted,
        startedAt: (review.status === 'requesting' || review.status === 'validating') && timing !== null ? timing.started : null,
        batch: batchProgress,
      };
    }

    function isCurrentDocument(
      generation: number,
      documentSession: DocumentSession,
    ): boolean {
      return (
        !disposed && !ctx.isInvalid && isDocumentOperationCurrent(
          generation,
          documentSession,
          readGeneration,
          session,
        ) && documentSession.snapshot().status === 'ready'
      );
    }

    function cancelPendingFreshRead(): void {
      // Waiting reads belong to the session being dropped: none may start.
      const queued = queuedFreshReads.splice(0);
      const pending = pendingFreshRead;
      pendingFreshRead = null;
      pending?.resolve({ ok: false, errorCode: 'document-changed' });
      for (const waiter of queued) waiter.resolve({ ok: false, errorCode: 'document-changed' });
    }

    function postReadRequest(requestId: string, generation: number): void {
      if (disposed || ctx.isInvalid || generation !== readGeneration) return;
      clearReadWatchdog();
      readWatchdogTimer = setTimeout(() => {
        readWatchdogTimer = undefined;
        if (disposed || ctx.isInvalid || generation !== readGeneration || activeRequestId !== requestId) return;
        activeRequestId = null;
        session.markFailed('timeout');
        render();
      }, READ_WATCHDOG_MS);
      window.postMessage(createReadRequest(requestId, MAX_TEXT_LENGTH), ownOrigin);
    }

    function startRead(): void {
      if (disposed || ctx.isInvalid) return;
      if (mutationOwner !== null) return;
      readGeneration += 1;
      clearReadWatchdog();
      cancelPendingFreshRead();
      resetReview();
      resetLayout();
      listLabelsMessage = null;
      numberingDiagnostic = null;
      numberingConvertDiagnostic = null;
      previewNumbering = null;
      const generation = readGeneration;
      const requestId = createSecureRandomId();
      activeRequestId = requestId;
      // A fresh DocumentSession (new id) per read; old sessions are discarded.
      session = new DocumentSession();
      render();

      // Identify the editor document before the read starts; the result is
      // checked against it once the read is done.
      const targetBefore = requestWpsTarget();
      activeReadTarget = targetBefore;
      void targetBefore.then(() => {
        if (disposed || ctx.isInvalid || generation !== readGeneration) return;
        if (mainWorldReady) {
          postReadRequest(requestId, generation);
          return;
        }

        let posted = false;
        const sendWhenReady = (): void => {
          if (posted || generation !== readGeneration) return;
          posted = true;
          postReadRequest(requestId, generation);
        };
        ctx.addEventListener(window, WPS_READ_READY_EVENT, sendWhenReady, {
          once: true,
        });
        ctx.setTimeout(sendWhenReady, MAIN_READY_TIMEOUT_MS);
      });
    }

    /**
     * Keeps a finished session read only when the editor held the same
     * document before and after it. An editor that cannot be identified still
     * allows reading and review, but the session gets no identity, so every
     * write, locate and apply is refused until a later read.
     */
    async function commitSessionRead(text: string): Promise<void> {
      const readSession = session;
      const generation = readGeneration;
      const [before, after] = await Promise.all([activeReadTarget, requestWpsTarget()]);
      if (disposed || ctx.isInvalid || generation !== readGeneration || readSession !== session) return;
      const verdict = compareWpsTargets(before, after);
      if (verdict === 'changed') {
        // The editor loaded another document while this read ran.
        readSession.markFailed('document-changed');
        render();
        return;
      }
      sessionTargets.set(readSession, verdict === 'same' ? after : null);
      // acceptRawText is generation-guarded: a retry, close, or invalidation
      // that happened while the fingerprint was pending makes this commit a
      // no-op, so an older read can never overwrite a newer one.
      try {
        await readSession.acceptRawText(text);
      } catch {
        readSession.markFailed('unknown');
      }
      render();
    }

    function invalidateSession(errorCode: 'document-changed' | 'unknown'): void {
      readGeneration += 1;
      clearReadWatchdog();
      cancelPendingFreshRead();
      resetReview();
      resetLayout();
      listLabelsMessage = null;
      numberingDiagnostic = null;
      numberingConvertDiagnostic = null;
      previewNumbering = null;
      activeRequestId = null;
      session.invalidate(errorCode);
      render();
    }

    /** Current identity of the WPS editor document, or null when it cannot be determined. */
    async function requestWpsTarget(): Promise<string | null> {
      try {
        const raw = (await browser.runtime.sendMessage({ type: 'docreview-wps-target' })) as unknown;
        return isBackgroundResponse(raw) && raw.ok && 'target' in raw && isWpsTarget(raw.target) ? raw.target : null;
      } catch {
        return null;
      }
    }

    /**
     * Before a write, locate or apply the editor frame must still hold the
     * document this session read: Chrome keeps a frame's id when it loads
     * another document. The caller sends nothing unless this returns ok, and
     * binds the request to the returned identity so the background checks it
     * again and injects into that document only.
     */
    async function confirmWpsTarget(
      documentSession: DocumentSession,
    ): Promise<{ ok: true; target: string } | { ok: false; reason: 'changed' | 'unknown' }> {
      const recorded = sessionTargets.get(documentSession) ?? null;
      const current = await requestWpsTarget();
      const verdict = compareWpsTargets(recorded, current);
      if (verdict === 'same' && current !== null) return { ok: true, target: current };
      return { ok: false, reason: verdict === 'same' ? 'unknown' : verdict };
    }

    /**
     * 2.1.59: the editor's own labels on the verified builds, read for exactly
     * the text about to be reviewed. Bound to the session's document.
     */
    async function readLiveNumbering(
      documentSession: DocumentSession,
      text: string,
    ): Promise<{ ok: true; numbering: ReviewNumbering; tableLines: readonly number[] | null } | { ok: false; code: string }> {
      // The identity recorded when this session was read; the Background
      // checks it again and injects into that document only.
      const target = sessionTargets.get(documentSession) ?? null;
      if (target === null) return { ok: false, code: 'target-ambiguous' };
      try {
        const raw = (await browser.runtime.sendMessage({
          type: 'docreview-numbering-read', text, target,
        })) as unknown;
        if (!isBackgroundResponse(raw) || !raw.ok || !('numberingRead' in raw)) return { ok: false, code: 'invalid-response' };
        const outcome = raw.numberingRead;
        if (!outcome.ok) return { ok: false, code: outcome.errorCode };
        const numbering = parseReviewNumbering({ source: 'live-editor', paragraphs: outcome.paragraphs }, text);
        return numbering === null ? { ok: false, code: 'invalid-response' }
          : { ok: true, numbering, tableLines: outcome.tableLines ?? null };
      } catch {
        return { ok: false, code: 'inject-failed' };
      }
    }

    async function loadReviewNumbering(
      documentGeneration: number,
      documentSession: DocumentSession,
      generation: number,
      text: string,
    ): Promise<ReviewNumbering | null> {
      const current = (): boolean => generation === reviewGeneration && isCurrentDocument(documentGeneration, documentSession);
      if (!current()) return null;
      reviewTableLines = null;
      listLabelsMessage = '正在识别公文中的自动编号…';
      numberingDiagnostic = { state: 'checking' };
      render();
      // The live editor first; the saved DOCX only when that cannot be used.
      const live = await readLiveNumbering(documentSession, text);
      if (!current()) return null;
      if (!live.ok && live.code === 'target-changed') {
        invalidateSession('document-changed');
        return null;
      }
      const source = live.ok ? 'live' : 'saved';
      const liveCode = live.ok ? {} : { live: live.code };
      let failure = 'unavailable';
      try {
        let metadata: ReviewNumbering | null = live.ok ? live.numbering : null;
        if (metadata === null) {
          const fileId = discoverSavedDocxUrl(document) ?? discoverFileId(document);
          if (fileId === undefined) throw new Error('unavailable');
          const bytes = await fetchSavedDocx(fileId, window.fetch.bind(window), ownOrigin);
          if (!current()) return null;
          if ('error' in bytes) throw new Error('unavailable');
          const parsed = await parseDocxNumbering(bytes);
          if (!current()) return null;
          if (!parsed.ok) {
            failure = parsed.detail ?? 'unparseable';
            throw new Error('unsupported');
          }
          metadata = matchSavedNumbering(parsed, text);
          if (metadata === null) {
            listLabelsMessage = '自动编号与当前内容对不上（可能有未保存的修改），涉及编号的建议需手动核对。保存公文并刷新页面后可重新识别。';
            numberingDiagnostic = { state: 'unmatched', source, ...liveCode };
            return null;
          }
        }
        const fresh = await requestFreshRead();
        if (!current()) return null;
        if (!fresh.ok || normalizeLineEndingsText(fresh.text) !== text) {
          listLabelsMessage = '未能确认自动编号，涉及编号的建议需手动核对。';
          numberingDiagnostic = { state: 'fresh-failed', source, ...liveCode };
          return null;
        }
        const labels = metadata.paragraphs.filter((row) => row.label !== undefined).length;
        listLabelsMessage = metadata.paragraphs.length > 0
          ? `已识别 ${String(metadata.paragraphs.length)} 处自动编号，AI 核稿时会一并参考。`
          : null;
        numberingDiagnostic = {
          state: metadata.paragraphs.length > 0 ? 'recognized' : 'none',
          paragraphs: metadata.paragraphs.length,
          labels,
          source,
          ...liveCode,
        };
        // Structure read together with the labels, for exactly this text.
        reviewTableLines = live.ok ? live.tableLines : null;
        return metadata;
      } catch {
        if (current()) {
          listLabelsMessage = '暂时无法识别自动编号，不影响核稿；涉及编号的建议需手动核对。';
          numberingDiagnostic = { state: 'failed', failure, source, ...liveCode };
        }
        return null;
      } finally {
        if (current()) render();
      }
    }

    /**
     * M7/M7R: ask the Background to read the current editor's live formats and
     * PageSetup (2.1.60+: no longer reads saved DOCX). Never writes, saves, or calls a model.
     */
    let layoutVisible = false;
    function setLayoutVisible(visible: boolean): void {
      layoutVisible = visible;
      if (visible) { layoutSchedule.reset(); scheduleLiveRefresh(); }
      else if (liveRefreshTimer !== undefined) { clearTimeout(liveRefreshTimer); liveRefreshTimer = undefined; }
    }
    let liveReadBusy = false;
    let liveReadPromise: Promise<void> | null = null;
    const liveReadIdle = (): Promise<void> => liveReadPromise ?? Promise.resolve();
    let verifyAfterLiveRead = false;
    let afterApplyRecheckPending = false;
    let liveRefreshTimer: ReturnType<typeof setTimeout> | undefined;
    let afterApplyRetryTimer: ReturnType<typeof setTimeout> | undefined;
    function clearLiveRefreshTimer(): void {
      if (liveRefreshTimer !== undefined) {
        clearTimeout(liveRefreshTimer);
        liveRefreshTimer = undefined;
      }
    }
    function clearAfterApplyRetryTimer(): void {
      if (afterApplyRetryTimer !== undefined) {
        clearTimeout(afterApplyRetryTimer);
        afterApplyRetryTimer = undefined;
      }
    }
    function finishAfterApplyRecheck(report: LayoutReport | null): void {
      if (!afterApplyRecheckPending) return;
      afterApplyRecheckPending = false;
      clearAfterApplyRetryTimer();
      verifyAfterLiveRead = false;
      if (report !== null) {
        const view = buildLayoutView(report);
        const conclusion = view.source !== 'live'
          ? LAYOUT_RECHECK_UNAVAILABLE
          : describeLayoutRecheck([...view.problems, ...view.uncertain]);
        layoutApplyMessage = `${layoutApplyBase ?? ''}${conclusion}`;
      } else {
        layoutApplyMessage = `${layoutApplyBase ?? ''}${LAYOUT_RECHECK_UNAVAILABLE}`;
      }
      // Refresh the preview once, including when a retry or manual check
      // supplied the final result.
      void refreshShownText(true);
    }
    function scheduleLiveRefresh(): void {
      clearLiveRefreshTimer();
      if (
        disposed ||
        ctx.isInvalid ||
        layoutReport === null ||
        !layoutVisible ||
        document.hidden ||
        layoutBusy ||
        layoutApplyBusy ||
        afterApplyRetryTimer !== undefined
      ) {
        return;
      }
      liveRefreshTimer = setTimeout(() => {
        liveRefreshTimer = undefined;
        void refreshLiveLayout();
      }, layoutSchedule.delayMs);
    }
    function markLiveLayoutUnavailable(): void {
      if (layoutReport === null) return;
      layoutReport = { ...layoutReport, items: [
        ...layoutReport.items.filter(item => item.source !== 'live-editor'),
        { id: 'live-state', label: '当前编辑器格式', expected: '读取当前有效格式',
          observed: '当前格式读取失败，请稍后重新检查', status: 'unchecked',
          source: 'live-editor', reason: 'api-unsupported' },
      ] };
    }
    async function refreshLiveLayout(afterApply = false, attempt = 0): Promise<void> {
      if (afterApply && liveReadBusy) { verifyAfterLiveRead = true; return; }
      if (disposed || ctx.isInvalid || liveReadBusy || (!afterApply && (afterApplyRetryTimer !== undefined || !layoutVisible || layoutReport === null || layoutBusy || layoutApplyBusy || mutationOwner !== null || document.hidden))) {
        if (!afterApply) scheduleLiveRefresh();
        return;
      }
      if (afterApply) {
        clearAfterApplyRetryTimer();
        clearLiveRefreshTimer();
      }
      const generation = readGeneration, owner = session;
      const layoutGeneration = ++layoutReadGeneration;
      const current = (): boolean => isCurrentDocument(generation, owner) && layoutGeneration === layoutReadGeneration;
      if (afterApply) layoutSchedule.reset();
      // 套用后的复查读不到：稍后再试（有上限），期间不下“无法复查”的结论。
      let liveBuildUnverified = false;
      const retryAfterApply = (): boolean => {
        if (!afterApply || liveBuildUnverified || attempt >= AFTER_APPLY_RECHECK_RETRIES) return false;
        afterApplyRecheckPending = true;
        layoutApplyMessage = `${layoutApplyBase ?? ''}正在复查格式…`;
        clearAfterApplyRetryTimer();
        const retryWhenIdle = (): void => {
          afterApplyRetryTimer = undefined;
          if (disposed || ctx.isInvalid || !isCurrentDocument(generation, owner) || layoutGeneration !== layoutReadGeneration) {
            if (isCurrentDocument(generation, owner) && !layoutBusy && !layoutApplyBusy && liveRefreshTimer === undefined) {
              scheduleLiveRefresh();
            }
            return;
          }
          if (mutationOwner !== null || layoutApplyBusy || layoutBusy) {
            afterApplyRetryTimer = setTimeout(retryWhenIdle, AFTER_APPLY_RECHECK_DELAY_MS);
            return;
          }
          void refreshLiveLayout(true, attempt + 1);
        };
        afterApplyRetryTimer = setTimeout(retryWhenIdle, AFTER_APPLY_RECHECK_DELAY_MS);
        return true;
      };
      if (afterApply && mutationOwner !== null) {
        if (!retryAfterApply()) finishAfterApplyRecheck(null);
        return;
      }
      liveReadBusy = true;
      let finishLiveRead!: () => void;
      const currentLiveRead = new Promise<void>((resolve) => { finishLiveRead = resolve; });
      liveReadPromise = currentLiveRead;
      try {
        const raw = await browser.runtime.sendMessage({ type: 'docreview-layout-live-read' });
        if (!current()) return;
        if (!afterApply && (layoutApplyBusy || mutationOwner !== null)) return;
        const parsed = parseLayoutReportResponse(raw);
        const live = parsed?.items.filter(item => item.source === 'live-editor') ?? [];
        liveBuildUnverified = live.some(item => item.id === 'live-state' && item.observed === '当前编辑器版本尚未核对，暂不支持实时检查');
        layoutSchedule.observe(live);
        if (live.length > 0) {
          if (afterApply) {
            const liveSectionsConclusive = live.some(
              (item) => item.id === 'live-sections' && (item.status === 'match' || item.status === 'mismatch'),
            );
            let nextReport: LayoutReport = parsed!;
            layoutReport = nextReport;
            if (!liveSectionsConclusive) {
              try {
                const fullRaw = (await browser.runtime.sendMessage({ type: 'docreview-layout-read' })) as unknown;
                if (!current()) return;
                const fullParsed = parseLayoutReportResponse(fullRaw);
                if (fullParsed !== null) {
                  const fullLive = fullParsed.items.filter((item) => item.source === 'live-editor');
                  const mergedLive = fullLive.length > 0 ? fullLive : live;
                  const freshNonLive = fullParsed.items.filter((item) => item.source !== 'live-editor');
                  nextReport = { ...fullParsed, items: [...mergedLive, ...freshNonLive] };
                  layoutReport = nextReport;
                }
              } catch {
                // Keep parsed! so stale pre-apply PageSetup values are never reused.
                if (!current()) return;
              }
            }
            // The summary card above shows the re-check result; say only what
            // still needs the user (用户 2026-11-03 要求).
            const view = buildLayoutView(nextReport);
            if (view.source !== 'live' && retryAfterApply()) return;
            finishAfterApplyRecheck(nextReport);
          } else {
            const base = layoutReport ?? parsed!;
            layoutReport = { ...base, items: [...live, ...base.items.filter(item => item.source !== 'live-editor')] };
          }
          render();
        } else if (!retryAfterApply()) {
          markLiveLayoutUnavailable();
          if (afterApply) finishAfterApplyRecheck(null);
        }
      } catch {
        if (current() && (afterApply || (!layoutApplyBusy && mutationOwner === null)) && !retryAfterApply()) {
          markLiveLayoutUnavailable();
          if (afterApply) finishAfterApplyRecheck(null);
        }
      } finally {
        liveReadBusy = false;
        if (liveReadPromise === currentLiveRead) liveReadPromise = null;
        finishLiveRead();
        if (isCurrentDocument(generation, owner)) {
          if (verifyAfterLiveRead && !layoutBusy && !layoutApplyBusy) {
            verifyAfterLiveRead = false;
            void refreshLiveLayout(true);
          } else if (
            afterApplyRetryTimer === undefined &&
            !layoutBusy &&
            !layoutApplyBusy &&
            (layoutGeneration === layoutReadGeneration || liveRefreshTimer === undefined)
          ) {
            scheduleLiveRefresh();
          }
          render();
        }
      }
    }

    async function startLayoutRead(): Promise<void> {
      if (disposed || ctx.isInvalid) return;
      const snap = session.snapshot();
      if (snap.status !== 'ready' || layoutBusy || layoutApplyBusy || mutationOwner !== null) return;
      // W11: manual check takes over any pending after-apply retry or periodic timer.
      clearAfterApplyRetryTimer();
      clearLiveRefreshTimer();
      verifyAfterLiveRead = false;
      const documentGeneration = readGeneration;
      const documentSession = session;
      const layoutGeneration = ++layoutReadGeneration;
      const current = (): boolean => isCurrentDocument(documentGeneration, documentSession) && layoutGeneration === layoutReadGeneration;
      layoutBusy = true;
      layoutSchedule.reset();
      layoutLocateMessage = null;
      layoutError = null;
      layoutErrorCode = null;
      layoutReport = null;
      render();
      // The check's live reading is taken at the start of this request.
      const checkStartedAt = performance.now();
      try {
        const raw = (await browser.runtime.sendMessage({
          type: 'docreview-layout-read',
        })) as unknown;
        if (!current()) return;
        if (!isBackgroundResponse(raw)) {
          layoutError = '格式检查失败，请重试。';
          layoutErrorCode = 'invalid-response';
          return;
        }
        if (!raw.ok) {
          layoutError = describeLayoutFailure(raw.error, '格式检查');
          layoutErrorCode = raw.error;
          return;
        }
        const parsed = parseLayoutReportResponse(raw);
        if (parsed === null) {
          layoutError = '格式检查失败，请重试。';
          layoutErrorCode = 'invalid-response';
          return;
        }
        // 2.1.60: the check reads only the current editor (live findings and
        // its PageSetup); the saved file is no longer a source.
        layoutReport = parsed;
      } catch {
        if (current()) {
          layoutError = '格式检查失败，请稍后重试。';
          layoutErrorCode = 'source-read-failed';
        }
      } finally {
        if (current()) {
          layoutBusy = false;
          if (
            layoutReport !== null &&
            buildLayoutView(layoutReport).source === 'live' &&
            performance.now() - checkStartedAt <= LIVE_READING_FRESH_MS
          ) {
            // The check already holds a usable, fresh live reading: settle any
            // pending after-apply recheck message and restore backoff refresh.
            finishAfterApplyRecheck(layoutReport);
            layoutSchedule.observe(layoutReport.items.filter(item => item.source === 'live-editor'));
            render();
            scheduleLiveRefresh();
          } else if (layoutReport !== null) {
            render();
            // Read the current editor right away so the merged result does not
            // switch from the saved view a few seconds later; backoff follows.
            void refreshLiveLayout(afterApplyRecheckPending);
          } else {
            // Manual check failed: do not leave an earlier after-apply status stuck.
            finishAfterApplyRecheck(null);
            render();
          }
        }
      }
    }

    async function startLayoutApply(trusted: boolean): Promise<void> {
      if (disposed || ctx.isInvalid) return;
      if (!trusted) {
        layoutApplyError = '请直接点击「套用标准格式」按钮。';
        layoutApplyMessage = null;
        layoutPerformance = null;
        render();
        return;
      }
      const snap = session.snapshot();
      if (writeLocked) {
        layoutApplyError = '上一次修改的结果无法确认，已暂停本页的修改功能。请检查公文后刷新页面。';
        layoutApplyMessage = null;
        layoutPerformance = null;
        render();
        return;
      }
      if (
        snap.status !== 'ready' ||
        layoutApplyBusy ||
        layoutBusy ||
        mutationOwner !== null
      ) {
        return;
      }
      const documentGeneration = readGeneration;
      const documentSession = session;
      let applyDispatched = false;
      clearAfterApplyRetryTimer();
      clearLiveRefreshTimer();
      verifyAfterLiveRead = false;
      afterApplyRecheckPending = false;
      layoutReadGeneration += 1;
      mutationOwner = 'layout';
      layoutApplyBusy = true;
      layoutError = null;
      layoutApplyError = null;
      layoutApplyMessage = null;
      // A locate result from before the apply no longer describes the document.
      layoutLocateMessage = null;
      layoutApplyBase = null;
      layoutApplyDiagnostic = null;
      layoutApplyFailure = null;
      layoutErrorCode = null;
      layoutPerformance = null;
      render();
      try {
        // Tables are identified by MAIN from the current editor (2.1.60).
        // 编辑器必须仍是本次读取的那份公文；换了文档则会话失效、要求重新读取。
        const bound = await confirmWpsTarget(documentSession);
        if (!isCurrentDocument(documentGeneration, documentSession)) return;
        if (!bound.ok) {
          if (bound.reason === 'changed') invalidateSession('document-changed');
          else layoutApplyError = '无法确认当前公文编辑器，未套用格式。请点击「重新读取」后重试。';
          return;
        }
        // 指针移过侧栏发起的正文刷新及实时格式读取可能仍在进行：等它们结束再派发（A-16）。
        await Promise.all([freshReadsIdle(), liveReadIdle()]);
        if (!isCurrentDocument(documentGeneration, documentSession)) return;
        // 从这里开始请求可能已经写入文档（页边先于段落遍历）。请求一旦发出，
        // 任何无法证明“有界结果”的返回都必须置共享 writeLocked（M8 §6 失败关闭）。
        applyDispatched = true;
        let raw: unknown;
        let dispatchThrew = false;
        try {
          raw = (await browser.runtime.sendMessage({
            type: 'docreview-layout-apply',
            target: bound.target,
          })) as unknown;
        } catch {
          dispatchThrew = true;
        }
        if (
          dispatchThrew &&
          shouldLockAfterLayoutApply({ stage: 'dispatch-threw' })
        ) {
          writeLocked = true;
          layoutApplyError = LAYOUT_APPLY_UNKNOWN_MESSAGE;
          layoutApplyFailure = 'no-response';
          return;
        }
        if (!isCurrentDocument(documentGeneration, documentSession)) {
          // 迟到结果被丢弃，文档可能已被本轮套用改动：锁死当前页面。
          if (shouldLockAfterLayoutApply({ stage: 'document-stale' })) {
            writeLocked = true;
          }
          return;
        }
        if (!isBackgroundResponse(raw)) {
          if (shouldLockAfterLayoutApply({ stage: 'bad-envelope' })) {
            writeLocked = true;
            layoutApplyError = LAYOUT_APPLY_UNKNOWN_MESSAGE;
          }
          layoutApplyFailure = 'invalid-response';
          return;
        }
        if (!raw.ok && raw.error === 'target-changed') {
          // Refused before injection, so nothing was applied: the editor now
          // holds another document and this session must be read again.
          invalidateSession('document-changed');
          return;
        }
        if (!raw.ok) {
          const stage = PRE_WRITE_LAYOUT_APPLY_ERRORS.includes(raw.error)
            ? ({ stage: 'pre-write-failure' } as const)
            : ({ stage: 'unknown-failure' } as const);
          layoutErrorCode = raw.error;
          layoutApplyFailure = raw.detail ?? null;
          if (shouldLockAfterLayoutApply(stage)) {
            // api-unsupported / inject-failed / apply-failed 等可能已写页边：锁死。
            writeLocked = true;
            layoutApplyError = LAYOUT_APPLY_UNKNOWN_MESSAGE;
          } else {
            // 已知发出前失败（frame 不唯一 / API 缺失 / 请求被拒）：未写文档，可重试。
            layoutApplyError = describeLayoutFailure(raw.error, '套用');
          }
          return;
        }
        const applied = parseLayoutApplyResponse(raw);
        if (applied === null) {
          if (shouldLockAfterLayoutApply({ stage: 'bad-envelope' })) {
            writeLocked = true;
            layoutApplyError = LAYOUT_APPLY_UNKNOWN_MESSAGE;
          }
          layoutApplyFailure = 'invalid-response';
          return;
        }
        // Counts, the technical summary and timings go to diagnostics.
        layoutPerformance = applied.performance ?? null;
        layoutApplyDiagnostic = {
          applied: applied.applied,
          ...(applied.counts === undefined ? {} : { counts: applied.counts }),
          ...(applied.summary === undefined ? {} : { summary: applied.summary }),
        };
        if (writeError === 'read-only' && applied.applied > 0) setWrite('idle');
        layoutApplyBase = describeLayoutApplyResult(applied);
        if (layoutReport !== null) {
          layoutReport = {
            ...layoutReport,
            items: layoutReport.items.filter((item) => item.source === 'live-editor'),
          };
        }
        afterApplyRecheckPending = true;
        layoutApplyMessage = `${layoutApplyBase}正在重新检查…`;
      } catch {
        if (
          applyDispatched &&
          shouldLockAfterLayoutApply({ stage: 'dispatch-threw' })
        ) {
          writeLocked = true;
          if (isCurrentDocument(documentGeneration, documentSession)) {
            layoutApplyError = LAYOUT_APPLY_UNKNOWN_MESSAGE;
            layoutApplyFailure = 'exception';
          }
        } else if (isCurrentDocument(documentGeneration, documentSession)) {
          layoutApplyError = '套用失败，请确认公文编辑器正常后重试。';
        }
      } finally {
        if (mutationOwner === 'layout') mutationOwner = null;
        let startedAfterApplyRecheck = false;
        if (isCurrentDocument(documentGeneration, documentSession)) {
          layoutApplyBusy = false;
          if (layoutApplyError === null && layoutApplyMessage !== null) {
            startedAfterApplyRecheck = true;
            void refreshLiveLayout(true);
          }
        }
        render();
        if (applyDispatched && !startedAfterApplyRecheck) void refreshShownText(true);
      }
    }

    // The shown character count and preview follow the editor after an apply
    // or the user's own edits (2026-11-04 用户同意): read again when an apply
    // ends or the pointer moves over the sidebar, at most every 3 s, and only
    // while nothing else reads or writes. Reviews are bound to the session id,
    // which a commit keeps.
    let shownTextReadAt = 0;
    async function refreshShownText(force = false): Promise<void> {
      if (disposed || ctx.isInvalid || mutationOwner !== null || layoutApplyBusy || layoutBusy) return;
      if (review.status === 'requesting' || review.status === 'validating' || batchProgress?.status === 'running') return;
      const owner = session, generation = readGeneration;
      const before = owner.snapshot();
      if (before.status !== 'ready' || (!force && Date.now() - shownTextReadAt < SHOWN_TEXT_REFRESH_MS)) return;
      shownTextReadAt = Date.now();
      // Start the bridge read synchronously so freshReadsIdle() sees it right away.
      const fresh = await requestFreshRead();
      if (!fresh.ok || !isCurrentDocument(generation, owner) || mutationOwner !== null || layoutApplyBusy || layoutBusy) return;
      // Confirm target identity before committing fresh text (A-06).
      const bound = await confirmWpsTarget(owner);
      if (!isCurrentDocument(generation, owner) || mutationOwner !== null || layoutApplyBusy || layoutBusy) return;
      if (!bound.ok) {
        if (bound.reason === 'changed') invalidateSession('document-changed');
        return;
      }
      const currentSnap = owner.snapshot();
      if (currentSnap.status !== 'ready' || currentSnap.rawText !== before.rawText || fresh.text === currentSnap.rawText) return;
      if (await owner.commitSnapshot(fresh.text)) render();
    }

    async function refreshKeyPresence(): Promise<void> {
      if (disposed || ctx.isInvalid) return;
      const generation = ++credentialRefreshGeneration;
      let exists = false;
      let model: { id: string; label: string } | null = null;
      try {
        const response = (await browser.runtime.sendMessage({
          type: 'docreview-has-key',
        })) as unknown;
        const parsed = parseHasKeyResponse(response);
        if (parsed !== null) {
          exists = parsed.hasKey;
          model = parsed.hasKey
            ? { id: parsed.modelId, label: parsed.modelLabel }
            : null;
        }
      } catch {
        exists = false;
        model = null;
      }
      if (disposed || ctx.isInvalid || generation !== credentialRefreshGeneration) return;
      keyPresent = exists;
      currentModel = model;
      render();
    }

    async function startReview(): Promise<void> {
      if (disposed || ctx.isInvalid) return;
      if (mutationOwner !== null) return;
      let snap = session.snapshot();
      if (
        snap.status !== 'ready' ||
        snap.normalizedText === null ||
        snap.fingerprint === null ||
        !hasReviewableText(snap.normalizedText) ||
        snap.normalizedText.length > MAX_TEXT_UTF16 ||
        !keyPresent
      ) {
        return;
      }

      cancelModelRequests('review');
      reviewPorts.forEach(closeReviewPort);
      reviewGeneration += 1;
      const generation = reviewGeneration;
      batchProgress = null;
      timing = { started: performance.now(), sent: null, received: null, ended: null, preparationMs: null, localMs: null, provider: {} };
      const requestId = createSecureRandomId() as RequestId;
      review = startReviewFlow(review, snap, requestId);
      lastFailure = null;
      lastFailureDetail = undefined;
      revealDiagnostic = null;
      presented = [];
      accepted = [];
      ignored = [];
      revealMessage = null;
      reviewThinking = '';
      reviewAnswerStarted = false;
      render();

      const documentGeneration = readGeneration;
      const documentSession = session;
      const currentReview = () => generation === reviewGeneration && isCurrentDocument(documentGeneration, documentSession);
      const failFreshRead = (code: ReadOutcomeErrorCode | 'unknown') => {
        if (!currentReview()) return;
        lastFailure = 'source-read-failed';
        lastFailureDetail = `source-read;code=${code}`;
        review = applyBackgroundError(review, lastFailure, requestId);
        if (timing !== null) timing.ended = performance.now();
        render();
      };
      const ensureBoundTargetForReview = async (): Promise<boolean> => {
        const recorded = sessionTargets.get(documentSession) ?? null;
        if (recorded === null) return true;
        const bound = await confirmWpsTarget(documentSession);
        if (!currentReview()) return false;
        if (bound.ok) return true;
        if (bound.reason === 'changed') {
          invalidateSession('document-changed');
        } else {
          failFreshRead('unknown');
        }
        return false;
      };
      // A cached sidebar snapshot is for display, not authority for a new
      // model request. Always read the live document before preparing it.
      const freshBefore = await requestFreshRead();
      if (!currentReview()) return;
      if (!freshBefore.ok) { failFreshRead(freshBefore.errorCode); return; }
      if (!(await ensureBoundTargetForReview())) return;
      const committedBefore = await documentSession.commitSnapshot(freshBefore.text);
      if (!currentReview()) return;
      if (!committedBefore) { failFreshRead('unknown'); return; }
      snap = documentSession.snapshot();
      if (snap.normalizedText !== null && !hasReviewableText(snap.normalizedText)) {
        review = initialReview();
        timing = null;
        render();
        return;
      }
      if (snap.normalizedText === null || snap.fingerprint === null || snap.normalizedText.length > MAX_TEXT_UTF16) {
        failFreshRead('unknown'); return;
      }
      review = startReviewFlow(review, snap, requestId);
      render();
      const numbering = await loadReviewNumbering(documentGeneration, documentSession, generation, snap.normalizedText);
      if (disposed || ctx.isInvalid || generation !== reviewGeneration || !isCurrentDocument(documentGeneration, documentSession)) return;
      previewNumbering = numbering === null || numbering.paragraphs.length === 0 ? null
        : { text: snap.normalizedText, preview: numberingPreview(snap.normalizedText, numbering, MAX_PREVIEW_CHARS) };
      const built = buildGatewayReviewRequest(
        {
          requestId,
          text: snap.normalizedText,
          profile: APPROVED_PROFILE as ProfileId,
          locale: 'zh-CN',
          ...(numbering === null ? {} : { numbering }),
        },
        { approvedProfiles: APPROVED_PROFILES },
      );
      if (!built.ok) {
        if (generation === reviewGeneration) {
          if (timing !== null) timing.ended = performance.now();
          lastFailure = 'payload-invalid';
          review = applyBackgroundError(review, 'payload-invalid', requestId);
          render();
        }
        return;
      }

      const fail = (error: ReviewFailureCode, detail?: string): void => {
        if (disposed || ctx.isInvalid || generation !== reviewGeneration) return;
        if (timing !== null) timing.ended = performance.now();
        lastFailure = error;
        lastFailureDetail = detail;
        review = applyBackgroundError(review, error, requestId);
        render();
      };

      const watchdogMs = reviewResponseWatchdogMs();
      // Saved-DOCX discovery and settings reads may take time. When numbering
      // succeeded, loadReviewNumbering already completed an identical fresh read
      // on the immediately preceding step; otherwise verify live text now.
      if (numbering === null) {
        const freshBeforeSend = await requestFreshRead();
        if (!currentReview()) return;
        if (!freshBeforeSend.ok) { failFreshRead(freshBeforeSend.errorCode); return; }
        if (normalizeLineEndingsText(freshBeforeSend.text) !== snap.normalizedText) {
          if (!(await ensureBoundTargetForReview())) return;
          await documentSession.commitSnapshot(freshBeforeSend.text);
          if (!currentReview()) return;
          review = { ...review, status: 'stale', staleReason: 'source-changed' };
          if (timing !== null) timing.ended = performance.now();
          render(); return;
        }
      }
      if (!(await ensureBoundTargetForReview())) return;
      armReviewWatchdog(generation, requestId, watchdogMs);

      // Progress and request lifetime are separate: only an active model
      // request sends finite heartbeat messages; disconnecting is not enough.
      let progressPort: ReturnType<typeof browser.runtime.connect> | undefined;
      let response: BackgroundResponse;
      try {
        progressPort = browser.runtime.connect({ name: 'docreview-review-progress' });
        reviewPorts.add(progressPort);
        progressPort.onMessage.addListener(handleReviewProgress);
        beginModelRequest('review', requestId);
        if (timing !== null) {
          timing.sent = performance.now();
          timing.preparationMs = timing.sent - timing.started;
        }
        const raw = (await browser.runtime.sendMessage({
          type: 'docreview-review',
          request: built.value,
        })) as unknown;
        if (generation === reviewGeneration && timing !== null) timing.received = performance.now();
        if (!isBackgroundResponse(raw)) {
          fail('transport-failed');
          return;
        }
        response = raw;
      } catch (error) {
        const invalidated = error instanceof Error && error.message.includes('Extension context invalidated');
        fail('transport-failed', invalidated
          ? 'extension-invalidated;review'
          : 'background-unreachable;review');
        return;
      } finally {
        endModelRequest(requestId);
        if (generation === reviewGeneration) clearReviewWatchdog();
        if (progressPort !== undefined) closeReviewPort(progressPort);
      }

      if (disposed || ctx.isInvalid || generation !== reviewGeneration) return;

      if (!response.ok) {
        // This is the review (docreview-review) response path, so its error is
        // always a ReviewFailureCode even though the union also names write
        // codes.
        fail(response.error as ReviewFailureCode, response.detail);
        return;
      }

      if (!('value' in response)) {
        fail('transport-failed');
        return;
      }
      const validated = response.value;
      // Do not present a long-running answer as current if the live source
      // changed while the model was working. No keyword-specific filtering.
      const freshAfter = await requestFreshRead();
      if (!currentReview()) return;
      if (!freshAfter.ok) { failFreshRead(freshAfter.errorCode); return; }
      if (!(await ensureBoundTargetForReview())) return;
      if (normalizeLineEndingsText(freshAfter.text) !== built.value.text) {
        await documentSession.commitSnapshot(freshAfter.text);
        if (!currentReview()) return;
        review = { ...review, status: 'stale', staleReason: 'source-changed' };
        if (timing !== null) timing.ended = performance.now();
        render(); return;
      }
      const localStarted = performance.now();
      // This review's own models (sent with / echoed), in memory only.
      requestModels = { ...requestModels, review: modelPairOf(response) };

      review = onResponseArrived(review, requestId);
      review = onValidationSucceeded(review, validated, session.snapshot());

      if (review.status === 'ready') {
        reviewBasisText = built.value.text;
        const organized = organizeParagraphReview(
          protectNumberingSuggestions(presentGatewayIssues(validated.issues, catalog), snap.normalizedText, numbering),
          session.snapshot().normalizedText ?? '',
          catalog,
        );
        // Re-check after paragraph merge / cross-paragraph projection so
        // combined edits cannot lose or bypass automatic-numbering protection (W04).
        presented = markStructuralManual(
          protectNumberingSuggestions(organized, snap.normalizedText, numbering),
          snap.normalizedText,
          {
            tableLines: reviewTableLines,
            numberedLines: numbering === null ? null : numbering.paragraphs.map((row) => row.line),
          },
        ).map((issue) => {
          const initial = observeSource(built.value.text, issue.originalText);
          return { ...issue, sourceEvidence: { initial, current: initial, stage: 'review' as const } };
        });
      }
      if (timing !== null) { timing.localMs = performance.now() - localStarted; timing.ended = performance.now(); }
      render();
    }

    type FreshReadResult =
      | { ok: true; text: string }
      | { ok: false; errorCode: ReadOutcomeErrorCode };

    function refreshSourceEvidence(candidateIndex: number, text: string, stage: 'accept' | 'reveal'): void {
      presented = presented.map((issue) => {
        if (issue.candidateIndex !== candidateIndex) return issue;
        const current = observeSource(text, issue.originalText);
        return { ...issue,
          sourceEvidence: { initial: issue.sourceEvidence?.initial ?? current, current, stage },
          ...(current.matches === 1 ? {} : { manualReason: `这条建议不能自动修改。${describeSourceLocationFailure(text, issue.originalText, issue.sourceEvidence?.initial.matches === 1)}` }),
        };
      });
    }

    /**
     * Posts a fresh read-request and resolves on its final read-result. MAIN
     * serves one read at a time and a review does not hold the page slot, so a
     * caller arriving while another read is in flight waits its turn and then
     * posts its own request: it never receives an earlier caller's result.
     * Waiting callers are cancelled with the session.
     */
    function requestFreshRead(): Promise<FreshReadResult> {
      if (disposed || ctx.isInvalid) return Promise.resolve({ ok: false, errorCode: 'unknown' });
      return new Promise((resolve) => {
        const waiter = { requestId: createSecureRandomId(), resolve };
        if (pendingFreshRead === null) postFreshRead(waiter);
        else if (queuedFreshReads.length < MAX_QUEUED_FRESH_READS) queuedFreshReads.push(waiter);
        else resolve({ ok: false, errorCode: 'unknown' });
      });
    }

    /** Starts one waiter's read with its own timeout. */
    function postFreshRead(waiter: FreshReadWaiter): void {
      const timer = window.setTimeout(() => {
        if (pendingFreshRead?.requestId === waiter.requestId) settleFreshRead({ ok: false, errorCode: 'timeout' });
      }, FRESH_READ_TIMEOUT_MS);
      pendingFreshRead = { requestId: waiter.requestId, resolve: (result) => {
        window.clearTimeout(timer);
        waiter.resolve(result);
      } };
      try {
        window.postMessage(createReadRequest(waiter.requestId, MAX_TEXT_LENGTH), ownOrigin);
      } catch {
        settleFreshRead({ ok: false, errorCode: 'unknown' });
      }
    }

    /**
     * Resolves once no fresh read is in flight or waiting (each read has its own
     * timeout). 2026-11-05 真机：读取的公开接口调用若与套用里的 WhenStacksEmpty
     * 交错，二者在编辑器的串行接口队列中互等，编辑器公开接口全部卡死；所以
     * 派发套用前先等读取结束。
     */
    function freshReadsIdle(): Promise<void> {
      return new Promise((resolve) => {
        const check = (): void => {
          if (disposed || ctx.isInvalid || (pendingFreshRead === null && queuedFreshReads.length === 0)) resolve();
          else window.setTimeout(check, 20);
        };
        check();
      });
    }

    /** Settles the read in flight, then lets the next waiting caller post its own. */
    function settleFreshRead(result: FreshReadResult): void {
      const pending = pendingFreshRead;
      if (pending === null) return;
      pendingFreshRead = null;
      pending.resolve(result);
      const next = queuedFreshReads.shift();
      if (next !== undefined) postFreshRead(next);
    }

    function setWrite(
      status: WriteStatus,
      errorCode: WriteErrorCode | null = null,
      message: string | null = null,
      stage: WriteMismatchStage | null = null,
      reason: BoundaryReason | null = null,
      cause: string | null = null,
    ): void {
      if (status === 'verified' && layoutApplyError === LAYOUT_READ_ONLY) {
        layoutApplyError = null;
        if (layoutErrorCode === 'read-only') layoutErrorCode = null;
      }
      writeStatus = status;
      writeError = errorCode;
      writeMessage = message;
      writeStage = stage;
      writeReason = reason;
      writeCause = cause;
      if (status === 'uncertain') writeLocked = true;
      render();
    }

    async function revealLayoutParagraph(anchor: string, trusted: boolean): Promise<void> {
      if (disposed || ctx.isInvalid || !trusted || mutationOwner !== null || layoutBusy || layoutApplyBusy) return;
      // Only a locator from the current, local report may be used; no numeric range is trusted.
      if (!layoutReport?.items.some(item => item.source === 'live-editor' && item.details?.some(d => d.anchor === anchor))) return;
      const generation = readGeneration, owner = session;
      mutationOwner = 'reveal';
      layoutLocateMessage = '正在定位段落…'; render();
      try {
        const fresh = await requestFreshRead();
        if (!isCurrentDocument(generation, owner)) return;
        if (!fresh.ok) { layoutLocateMessage = '读取公文失败，无法定位。'; return; }
        const match = locateRevealRawRange(fresh.text, anchor);
        if (!match || match.occurrenceCount !== 1) {
          layoutLocateMessage = '这一段已变化或有重复内容，无法定位，请重新检查或手动查找。'; return;
        }
        const located = focusLayoutAnchorRange(fresh.text, match, anchor);
        const bound = await confirmWpsTarget(owner);
        if (!isCurrentDocument(generation, owner)) return;
        if (!bound.ok) {
          if (bound.reason === 'changed') invalidateSession('document-changed');
          else layoutLocateMessage = '无法确认当前公文编辑器，未能定位。请点击「重新读取」后重试。';
          return;
        }
        const response = await browser.runtime.sendMessage({ type: 'docreview-reveal', request: {
          rawStart: located.start, rawEnd: located.end, originalText: fresh.text.slice(located.start, located.end),
        }, target: bound.target });
        if (!isCurrentDocument(generation, owner)) return;
        const parsed = parseRevealOutcomeResponse(response);
        if (parsed?.reveal.ok === false && parsed.reveal.errorCode === 'target-changed') {
          invalidateSession('document-changed');
          return;
        }
        layoutLocateMessage = parsed?.reveal.ok ? '已选中对应段落或空段落的相邻文字。' : '当前编辑器无法确认定位范围，请手动查找。';
      } catch {
        if (isCurrentDocument(generation, owner)) layoutLocateMessage = '定位失败，请重新检查或手动查找。';
      } finally {
        if (mutationOwner === 'reveal') mutationOwner = null;
        render();
      }
    }

    async function revealIssue(
      candidateIndex: number,
      trusted: boolean,
    ): Promise<void> {
      if (disposed || ctx.isInvalid) return;
      if (!trusted) {
        revealMessage = '请直接点击建议进行定位。';
        render();
        return;
      }
      if (
        review.status !== 'ready' ||
        writeStatus === 'writing' ||
        mutationOwner !== null
      ) {
        return;
      }
      const issue = presented.find((item) => item.candidateIndex === candidateIndex);
      if (issue === undefined) return;
      const revealReason = revealReviewReason(issue);
      if (revealReason !== null) {
        revealMessage = revealReason;
        render();
        return;
      }
      const documentGeneration = readGeneration;
      const documentSession = session;
      const generation = reviewGeneration;
      const isCurrentReveal = (): boolean =>
        generation === reviewGeneration &&
        isCurrentDocument(documentGeneration, documentSession);
      mutationOwner = 'reveal';
      revealDiagnostic = null;
      revealMessage = '正在定位原文…';
      render();
      try {
        const fresh = await requestFreshRead();
        if (!isCurrentReveal()) return;
        if (!fresh.ok) {
          revealDiagnostic = { errorCode: fresh.errorCode };
          revealMessage = describeReadCapacity(fresh.errorCode) ?? '暂时读不到当前公文，定位已取消。请等编辑器就绪后重试。';
          render();
          return;
        }
        const raw = fresh.text;
        const reviewIdentity = review.identity;
        if (
          reviewIdentity === null ||
          reviewIdentity.documentSessionId !== documentSession.id
        ) {
          revealMessage = '公文已变化，请重新核稿后再定位。';
          render();
          return;
        }
        // A numbering card's quote starts with an automatic number that is
        // not in the text: locate the whole line it applies to instead.
        const freshText = normalizeLineEndingsText(raw);
        const numberingLine = issue.numberingChange === undefined ? undefined
          : locateNumberingChange(issue.numberingChange, freshText);
        const needle = issue.numberingChange === undefined ? issue.originalText
          : numberingLine === null || numberingLine === undefined ? null : freshText.split('\n')[numberingLine.line - 1] ?? null;
        const located = needle === null || needle.trim() === '' ? null : locateRevealRawRange(raw, needle);
        if (issue.numberingChange === undefined) refreshSourceEvidence(candidateIndex, freshText, 'reveal');
        if (located === null) {
          revealDiagnostic = { errorCode: 'source-not-found' };
          revealMessage = '公文中找不到这段原文，请手动查找。';
          render();
          return;
        }
        const bound = await confirmWpsTarget(documentSession);
        if (!isCurrentReveal()) return;
        if (!bound.ok) {
          if (bound.reason === 'changed') {
            invalidateSession('document-changed');
            return;
          }
          revealDiagnostic = { errorCode: 'target-ambiguous' };
          revealMessage = '无法确认当前公文编辑器，未能定位。请点击「重新读取」后重试。';
          render();
          return;
        }
        const rawResponse = (await browser.runtime.sendMessage({
          type: 'docreview-reveal',
          request: {
            rawStart: located.start,
            rawEnd: located.end,
            originalText: raw.slice(located.start, located.end),
          },
          target: bound.target,
        })) as unknown;
        if (!isCurrentReveal()) return;
        const parsed = parseRevealOutcomeResponse(rawResponse);
        if (parsed === null) {
          revealDiagnostic = { errorCode: 'unknown' };
          revealMessage = '定位未完成，请在公文中手动查找。';
          render();
          return;
        }
        if (!parsed.reveal.ok && parsed.reveal.errorCode === 'target-changed') {
          invalidateSession('document-changed');
          return;
        }
        if (!parsed.reveal.ok) {
          revealDiagnostic = parsed.reveal;
          revealMessage =
            parsed.reveal.errorCode === 'api-unsupported'
              ? '当前编辑器无法跳转到原文位置，请对照侧栏原文自行查找。'
              : parsed.reveal.errorCode === 'range-mismatch'
                // Stage and lengths stay in revealDiagnostic; the sidebar only says what to do.
                ? '这段原文在编辑器里的位置无法确认，已取消定位。请在公文中手动查找。'
                : '无法定位原文，请直接在公文中查找。';
          render();
          return;
        }
        revealMessage =
          located.occurrenceCount > 1
            ? `原文出现 ${String(located.occurrenceCount)} 处，已跳到第 1 处，请核对是否为这条。`
            : '已在公文中选中对应原文。';
        render();
      } catch {
        if (isCurrentReveal()) {
          revealMessage = '定位失败，请在公文中手动查找。';
          render();
        }
      } finally {
        if (mutationOwner === 'reveal') mutationOwner = null;
        render();
      }
    }

    /**
     * M4 accept: fresh re-read → fingerprint check → LocalResolver → one-shot
     * guarded write → verify → restore/uncertain. `trusted` comes from the
     * native event's isTrusted; synthetic clicks are rejected.
     */
    function stopAcceptAll(trusted: boolean): void {
      if (!trusted || activeBatch === null || disposed || ctx.isInvalid) return;
      activeBatch.cancelled = true;
      if (batchProgress !== null && batchProgress !== undefined) batchProgress = { ...batchProgress, status: 'stopping' };
      render();
    }

    async function acceptAllIssues(trusted: boolean): Promise<void> {
      if (disposed || ctx.isInvalid || mutationOwner !== null || activeBatch !== null) return;
      if (!trusted) { setWrite('failed', 'not-trusted'); return; }
      if (writeLocked || review.status !== 'ready' || writeStatus === 'writing') return;
      const items = batchAcceptCandidates({ issues: presented, accepted, ignored });
      // As for single Accept, the first transaction re-resolves in a fresh read.
      // The old review snapshot is not evidence of an in-batch external edit.
      let expectedText: string | null = null;
      if (items.length === 0 || session.snapshot().normalizedText === null) return;
      const batch = { cancelled: false };
      const documentGeneration = readGeneration;
      const documentSession = session;
      const generation = reviewGeneration;
      const current = (): boolean => activeBatch === batch && generation === reviewGeneration &&
        isCurrentDocument(documentGeneration, documentSession);
      activeBatch = batch;
      mutationOwner = 'text';
      revealMessage = null;
      // Reminders to verify are listed apart and never counted as manual edits.
      const countManual = () => presented.filter((issue) => !accepted.includes(issue.candidateIndex) &&
        !ignored.includes(issue.candidateIndex) && !isVerificationReminder(issue) && manualReviewReason(issue) !== null).length;
      let completed = 0;
      // Items that turned out to need manual handling before anything was written.
      let skipped = 0;
      let status: NonNullable<SidebarReviewState['batch']>['status'] = 'running';
      batchProgress = { total: items.length, completed, manual: countManual(), status };
      render();
      try {
        for (const frozen of items) {
          if (!current()) return;
          if (batch.cancelled) { status = 'stopped'; break; }
          const issue = presented.find((item) => item.candidateIndex === frozen.candidateIndex);
          if (issue === undefined) {
            setWrite('failed', null, '建议状态已变化，请重新核稿。');
            status = 'failed'; break;
          }
          // A suggestion that became manual after earlier writes is skipped, as
          // the batch promises; nothing is written for it (2026-11-03 实测).
          if (manualReviewReason(issue) !== null) { skipped += 1; continue; }
          const mutationState = { dispatched: false };
          try {
            await runAcceptIssue(issue.candidateIndex, issue, documentGeneration, documentSession, mutationState, {
              expectedText,
              cancelled: () => batch.cancelled || !current(),
            });
          } catch {
            if (mutationState.dispatched || current()) setWrite('uncertain', 'uncertain');
          }
          if (mutationState.dispatched && !isCurrentDocument(documentGeneration, documentSession)) {
            setWrite('uncertain', 'uncertain', '修改期间公文发生了变化，无法确认结果，已暂停本页的修改功能。请检查公文后刷新页面。');
          }
          if (!current()) return;
          const refused = presented.find((item) => item.candidateIndex === issue.candidateIndex);
          if (!accepted.includes(issue.candidateIndex) && !mutationState.dispatched && !batch.cancelled && !writeLocked
            && writeStatus === 'failed' && (writeError === 'boundary-unsupported'
              || (writeError === 'range-mismatch' && writeStage === 'revision-overlap'))
            && refused !== undefined && manualReviewReason(refused) !== null) {
            // Refused before any write because of the document structure (e.g. it
            // touches a table, or deleted revision text inside the span, 2026-11-04
            // 实测): skip it and go on. A changed source still stops the batch.
            skipped += 1;
            setWrite('idle');
            batchProgress = { total: items.length, completed, manual: countManual(), status: 'running' };
            render();
            continue;
          }
          if (!accepted.includes(issue.candidateIndex)) {
            status = batch.cancelled && !mutationState.dispatched ? 'stopped' : 'failed';
            break;
          }
          completed += 1;
          const updated = documentSession.snapshot().normalizedText;
          if (updated === null || writeLocked) { status = 'failed'; break; }
          expectedText = updated;
          batchProgress = { total: items.length, completed, manual: countManual(), status: batch.cancelled ? 'stopping' : 'running' };
          render();
          // Yield between verified transactions so the stop control can run.
          await new Promise<void>((done) => window.setTimeout(done, 0));
        }
        if (current()) {
          if (status === 'running') status = completed + skipped === items.length ? 'complete' : 'stopped';
          batchProgress = { total: items.length, completed, manual: countManual(), status };
        }
      } finally {
        // No other operation can acquire the slot until this batch settles.
        if (activeBatch === batch) {
          activeBatch = null;
          if (mutationOwner === 'text') mutationOwner = null;
          if ((writeStatus as WriteStatus) === 'writing') setWrite('idle');
        }
        render();
      }
    }

    async function acceptIssue(candidateIndex: number, trusted: boolean): Promise<void> {
      if (disposed || ctx.isInvalid) return;
      if (mutationOwner !== null || activeBatch !== null) return;
      if (!trusted) {
        setWrite('failed', 'not-trusted');
        return;
      }
      if (writeLocked) {
        setWrite('failed', 'write-locked');
        return;
      }
      if (
        review.status !== 'ready' ||
        writeStatus === 'writing' ||
        mutationOwner !== null
      ) {
        return;
      }
      const issue = presented.find((item) => item.candidateIndex === candidateIndex);
      if (issue === undefined) return;
      if (accepted.includes(candidateIndex) || ignored.includes(candidateIndex)) return;
      batchProgress = null;
      const manualReason = manualReviewReason(issue);
      if (manualReason !== null) {
        setWrite('failed', null, displayManualReason(manualReason));
        return;
      }
      const documentGeneration = readGeneration;
      const documentSession = session;
      const mutationState = { dispatched: false };

      mutationOwner = 'text';
      revealMessage = null;
      render();
      try {
        await runAcceptIssue(
          candidateIndex,
          issue,
          documentGeneration,
          documentSession,
          mutationState,
        );
      } catch {
        if (
          mutationState.dispatched ||
          isCurrentDocument(documentGeneration, documentSession)
        ) {
          setWrite(
            'uncertain',
            'uncertain',
            '无法确认修改结果，已暂停本页的修改功能。请检查公文后刷新页面。',
          );
        }
      } finally {
        if (mutationState.dispatched && !isCurrentDocument(documentGeneration, documentSession)) {
          setWrite('uncertain', 'uncertain', '修改期间公文发生了变化，无法确认结果，已暂停本页的修改功能。请检查公文后刷新页面。');
        }
        if (mutationOwner === 'text') mutationOwner = null;
        render();
      }
    }

    async function runAcceptIssue(
      candidateIndex: number,
      issue: PresentedIssue,
      documentGeneration: number,
      documentSession: DocumentSession,
      mutationState: { dispatched: boolean },
      batchGuard?: { expectedText: string | null; cancelled: () => boolean },
    ): Promise<void> {
      setWrite('writing');
      if (liveReadBusy) {
        await liveReadIdle();
        if (!isCurrentDocument(documentGeneration, documentSession)) return;
        if (batchGuard?.cancelled()) { setWrite('idle'); return; }
      }

      // 1. Fresh re-read of the active document (no model offsets).
      let fresh = await requestFreshRead();
      if (!isCurrentDocument(documentGeneration, documentSession)) return;
      if (batchGuard !== undefined && batchGuard.cancelled()) { setWrite('idle'); return; }
      // Right after a tracked deletion the editor can still be marking the
      // deleted text hidden, so the next read briefly shows it (2026-11-04
      // test 公文实测). Read once more before calling it a change.
      if (batchGuard?.expectedText != null && fresh.ok
        && normalizeLineEndingsText(fresh.text) !== batchGuard.expectedText) {
        await new Promise<void>((resolve) => { ctx.setTimeout(resolve, BATCH_RECHECK_MS); });
        if (!isCurrentDocument(documentGeneration, documentSession)) return;
        if (batchGuard.cancelled()) { setWrite('idle'); return; }
        fresh = await requestFreshRead();
        if (!isCurrentDocument(documentGeneration, documentSession)) return;
        if (batchGuard.cancelled()) { setWrite('idle'); return; }
      }
      if (!fresh.ok) {
        setWrite(
          'failed',
          'document-changed',
          fresh.errorCode === 'document-changed'
            ? '文档状态已变化，请重新读取并核稿后再接受。'
            : describeReadCapacity(fresh.errorCode) !== null
              ? `本次未写入。${describeReadCapacity(fresh.errorCode) ?? ''}`
              : '未能完成写前全文读取，本次未写入。请等编辑器就绪后重试。',
          null,
          null,
          fresh.errorCode,
        );
        return;
      }
      const raw = fresh.text;
      const freshSnapshot = normalizeLineEndings(raw);
      if (!isCurrentDocument(documentGeneration, documentSession)) return;
      // A number frozen as text by an earlier conversion is edited as text,
      // still only where the editor shows no automatic number.
      let frozenNumber = false;
      let expectedFrozenLineStart: number | null = null;
      if (issue.numberingChange !== undefined) {
        // Its quote starts with an automatic number that is not in the text:
        // find its line again; a number an earlier conversion froze as text
        // is an ordinary edit of that line start.
        const located = locateNumberingChange(issue.numberingChange, freshSnapshot.normalizedText);
        if (located === null) {
          presented = presented.map((item) => item.candidateIndex === candidateIndex
            ? { ...item, manualReason: '要修改编号的段落已变化，无法确认位置，请重新核稿或在 WPS 中手动修改。' } : item);
          setWrite('failed', 'source-not-found', '要修改编号的段落已变化，本次未写入。');
          return;
        }
        if (!located.typed) {
          await runNumberingConversion(candidateIndex, issue.numberingChange, located.line,
            freshSnapshot.normalizedText, documentGeneration, documentSession, mutationState);
          return;
        }
        const fullBody = issue.numberingChange.lineText ?? issue.numberingChange.rest;
        const linesBefore = freshSnapshot.normalizedText.split('\n');
        let lineStart = 0;
        for (let i = 0; i < located.line - 1; i += 1) lineStart += (linesBefore[i]?.length ?? 0) + 1;
        expectedFrozenLineStart = lineStart;
        issue = {
          ...issue,
          originalText: issue.numberingChange.oldLabel + fullBody,
          suggestedText: issue.numberingChange.newLabel + fullBody,
          numberingChange: undefined,
        };
        frozenNumber = true;
      } else {
        refreshSourceEvidence(candidateIndex, freshSnapshot.normalizedText, 'accept');
      }
      if (batchGuard !== undefined) {
        if (batchGuard.cancelled()) { setWrite('idle'); return; }
        if (batchGuard.expectedText !== null && freshSnapshot.normalizedText !== batchGuard.expectedText) {
          setWrite('failed', 'document-changed', '公文在上一条修改之后又有变化，已停止后续修改。请核对公文后重新核稿。');
          return;
        }
      }
      // 2. Same page session only. Relocate this issue in the fresh text;
      // whole-document fingerprint drift does not block Accept.
      if (!isReviewedSessionCurrent(review.identity, documentSession.id)) {
        setWrite('failed', 'document-changed');
        return;
      }

      // 3. Re-resolve this single issue against the fresh text; unique hit only.
      const report = resolveIssues({
        normalizedText: freshSnapshot.normalizedText,
        boundaryMap: freshSnapshot.normalizedBoundaryToRawBoundary,
        catalog,
        candidates: [
          {
            ruleId: issue.ruleId,
            originalText: issue.originalText,
            suggestedText: issue.suggestedText,
            explanation: issue.explanation,
          },
        ],
      });
      if (report.resolved.length !== 1) {
        setWrite('failed', mapRejectionReason(report.rejected[0]?.reason));
        return;
      }
      const resolved = report.resolved[0]!;
      if (expectedFrozenLineStart !== null && resolved.normalizedRange.start !== expectedFrozenLineStart) {
        presented = presented.map((item) => item.candidateIndex === candidateIndex
          ? { ...item, manualReason: '要修改编号的段落已变化，无法确认位置，请重新核稿或在 WPS 中手动修改。' } : item);
        setWrite('failed', 'source-ambiguous', '要修改编号的段落已变化，本次未写入。');
        return;
      }
      // Evaluate automatic-numbering protection on the exact resolved range
      // and replacement (W04), and never drop an already established guard.
      const numberingPlan = numberingWritePlan(
        { originalText: resolved.originalText, suggestedText: resolved.suggestedText },
        freshSnapshot.normalizedText,
        null,
        undefined,
        resolved.normalizedRange,
      );
      if (numberingPlan.kind === 'manual') {
        presented = presented.map((item) => item.candidateIndex === candidateIndex
          ? { ...item, manualReason: numberingPlan.reason } : item);
        setWrite('failed', null, numberingPlan.reason);
        return;
      }
      const needsNumberingGuard =
        numberingPlan.kind === 'guard' || issue.numberingGuard === true || frozenNumber;
      // Keep the unique source context through MAIN coordinate calibration.
      // A minimal diff (often just a space) is not a unique document anchor.
      const rawRange = resolved.rawRange;
      const writeSuggested = resolved.suggestedText;
      const expectedAfter = expectedAfterNormalized(
        freshSnapshot.normalizedText,
        resolved.normalizedRange,
        resolved.suggestedText,
      );

      // 4. The editor frame must still hold the document this session read;
      //    the write and any restore are bound to that identity.
      const bound = await confirmWpsTarget(documentSession);
      if (!isCurrentDocument(documentGeneration, documentSession)) return;
      if (batchGuard !== undefined && batchGuard.cancelled()) {
        setWrite('idle');
        return;
      }
      if (!bound.ok) {
        if (bound.reason === 'changed') {
          invalidateSession('document-changed');
          return;
        }
        setWrite('failed', 'target-ambiguous', '无法确认当前公文编辑器，本次未写入。请点击「重新读取」后重试。');
        return;
      }
      // Synchronous final gate right before dispatch (W02): no await may be
      // added between this check and marking `dispatched` / sending the write.
      if (
        writeLocked ||
        !isCurrentDocument(documentGeneration, documentSession) ||
        !isReviewedSessionCurrent(review.identity, documentSession.id)
      ) {
        return;
      }
      if (batchGuard !== undefined && batchGuard.cancelled()) {
        setWrite('idle');
        return;
      }

      // 5. Send the one-shot write to the Background.
      let outcome:
        | { ok: true; textAfter: string; restoreRange?: { start: number; end: number } }
        | {
            ok: false;
            errorCode:
              | 'boundary-unsupported'
              | 'range-mismatch'
              | 'no-wps-api'
              | 'read-only'
              | 'write-failed'
              | 'verify-failed'
              | 'inject-failed'
              | 'target-ambiguous'
              | 'target-changed';
            stage?: WriteMismatchStage;
            reason?: BoundaryReason;
          };
      // Refuse oversized write payloads before dispatch so Background never
      // rejects them into an uncertain page lock (A-19).
      const rawOriginal = raw.slice(rawRange.start, rawRange.end);
      if (rawOriginal.length > 2048 || writeSuggested.length > 2048) {
        setWrite('failed', 'source-ambiguous', '这段文字的定位范围过长，本次未写入，请在 WPS 中手动修改。');
        return;
      }
      try {
        mutationState.dispatched = true;
        const rawResponse = (await browser.runtime.sendMessage({
          type: 'docreview-write',
          request: {
            transactionId: createSecureRandomId(),
            phase: 'write',
            rawStart: rawRange.start,
            rawEnd: rawRange.end,
            originalText: rawOriginal,
            suggestedText: writeSuggested,
            ...(needsNumberingGuard ? { numberingGuard: true } : {}),
          },
          target: bound.target,
        })) as unknown;
        if (
          staleWriteDisposition(
            'write-result',
            isCurrentDocument(documentGeneration, documentSession),
          ) === 'uncertain'
        ) {
          setWrite(
            'uncertain',
            'uncertain',
            '修改期间公文发生了变化，无法确认结果，已暂停本页的修改功能。请检查公文后刷新页面。',
          );
          return;
        }
        if (isBackgroundResponse(rawResponse) && !rawResponse.ok && rawResponse.error === 'payload-invalid') {
          mutationState.dispatched = false;
          setWrite('failed', 'source-ambiguous', '本次修改请求未通过校验，未写入公文，请在 WPS 中手动修改。');
          return;
        }
        if (!isBackgroundResponse(rawResponse) || !rawResponse.ok) {
          setWrite('uncertain', 'uncertain', '无法确认修改结果，已暂停本页的修改功能。请检查公文后刷新页面。');
          return;
        }
        if (!('outcome' in rawResponse)) {
          setWrite('uncertain', 'uncertain', '无法确认修改结果，已暂停本页的修改功能。请检查公文后刷新页面。');
          return;
        }
        outcome = rawResponse.outcome;
      } catch {
        setWrite('uncertain', 'uncertain', '无法确认修改结果，已暂停本页的修改功能。请检查公文后刷新页面。');
        return;
      }

      if (!outcome.ok) {
        if (outcome.errorCode === 'target-changed') {
          // Refused before injection, so nothing was written: the editor now
          // holds another document and this session must be read again.
          mutationState.dispatched = false;
          invalidateSession('document-changed');
          return;
        }
        if (outcome.errorCode === 'read-only') {
          mutationState.dispatched = false;
          setWrite('failed', 'read-only');
          return;
        }
        if (outcome.errorCode === 'boundary-unsupported') {
          // Refused before any assignment: the card becomes a manual item with
          // the specific reason; the document is unchanged.
          mutationState.dispatched = false;
          const manualReason = describeBoundaryReason(outcome.reason);
          presented = presented.map((item) => item.candidateIndex === candidateIndex
            ? { ...item, manualReason }
            : item);
          setWrite('failed', 'boundary-unsupported', '这条修改需要手动处理，原因见对应建议。', null, outcome.reason ?? null);
          return;
        }
        if (outcome.errorCode === 'verify-failed' || outcome.errorCode === 'inject-failed') {
          setWrite(
            'uncertain',
            'uncertain',
            '修改后无法确认结果，已暂停本页的修改功能。请检查公文后刷新页面。',
            null,
            null,
            outcome.errorCode,
          );
          return;
        }
        // Every remaining !outcome.ok code (range-mismatch, write-failed,
        // no-wps-api, target-ambiguous) failed before any Range.Text assignment.
        mutationState.dispatched = false;
        const mapped: WriteErrorCode =
          outcome.errorCode === 'range-mismatch'
            ? 'range-mismatch'
            : outcome.errorCode === 'write-failed'
              ? 'write-failed'
              : 'target-ambiguous';
        if (outcome.stage === 'revision-overlap') {
          // Refused before the assignment (one-shot-write): nothing was written.
          presented = presented.map(item => item.candidateIndex === candidateIndex
            ? { ...item, manualReason: '这段文字中夹有已删除的修订记录，自动修改会破坏修订历史，请在 WPS 中手动修改。' }
            : item);
        }
        setWrite('failed', mapped, outcome.stage === 'revision-overlap'
          ? '为保留修订记录，这一条需要手动修改。'
          : null, outcome.stage ?? null, null, outcome.errorCode);
        return;
      }

      // 6. Verify in the BRIDGE world. The MAIN one-shot's Content.Text view
      //    and this page's bridge reads disagree on this OA (coordinate
      //    drift), so a MAIN-side comparison against the bridge-computed
      //    expectation misfires and would restore good writes. The bridge
      //    settle-read is the only channel both sides of the comparison share.
      let settledText: string | null = null;
      for (let attempt = 0; attempt < 2 && settledText === null; attempt += 1) {
        if (attempt > 0) {
          await new Promise<void>((resolveTimer) => {
            window.setTimeout(resolveTimer, 300);
          });
          if (!isCurrentDocument(documentGeneration, documentSession)) return;
        }
        const settled = await requestFreshRead();
        if (!isCurrentDocument(documentGeneration, documentSession)) return;
        if (!settled.ok) continue;
        const settledNormalized = normalizeLineEndingsText(
          settled.text,
        );
        if (isWriteVerified(settledNormalized, expectedAfter)) {
          settledText = settled.text;
        }
      }
      if (settledText !== null) {
        // The write itself is verified; a session switch during commitSnapshot
        // must not trigger the uncertain page lock (B-07).
        mutationState.dispatched = false;
        const committed = await documentSession.commitSnapshot(settledText);
        if (
          staleWriteDisposition(
            'verified-commit',
            isCurrentDocument(documentGeneration, documentSession),
          ) !== 'continue'
        ) {
          return;
        }
        accepted = [...accepted, candidateIndex];
        reviewBasisText = expectedAfter;
        presented = refreshAfterVerifiedWrite(presented, {
          before: freshSnapshot.normalizedText, after: expectedAfter, start: resolved.normalizedRange.start,
          original: resolved.originalText, suggestion: resolved.suggestedText, accepted, ignored,
        });
        listLabelsMessage = null;
        if (numberingDiagnostic !== null) numberingDiagnostic = { ...numberingDiagnostic, state: 'edited' };
        const nextFingerprint = documentSession.snapshot().fingerprint;
        if (
          committed &&
          review.identity !== null &&
          nextFingerprint !== null
        ) {
          review = {
            ...review,
            identity: {
              ...review.identity,
              sourceFingerprint: nextFingerprint,
            },
          };
        }
        // 2026-11-04 用户要求：没有可接受的建议时不再说“其余建议仍可继续接受”。
        const moreAcceptable = presented.some((item) => !accepted.includes(item.candidateIndex) &&
          !ignored.includes(item.candidateIndex) && manualReviewReason(item) === null);
        setWrite(
          'verified',
          null,
          moreAcceptable ? '已写入公文。其余建议仍可继续接受，不必重新核稿。' : '已写入公文。',
        );
        return;
      }

      // Restore only the calibrated context returned by this exact write.
      // Never search the document for a replacement character or suggestion.
      // Pure deletions may legitimately return a zero-width restoreRange;
      // never dispatch a restore write with a zero-width range.
      if (outcome.restoreRange === undefined || outcome.restoreRange.end <= outcome.restoreRange.start) {
        setWrite('uncertain', 'uncertain');
        return;
      }
      try {
        const rawResponse = (await browser.runtime.sendMessage({
          type: 'docreview-write',
          request: {
            transactionId: createSecureRandomId(),
            phase: 'restore',
            rawStart: outcome.restoreRange.start,
            rawEnd: outcome.restoreRange.end,
            originalText: raw.slice(rawRange.start, rawRange.end),
            suggestedText: writeSuggested,
          },
          target: bound.target,
        })) as unknown;
        if (
          staleWriteDisposition(
            'restore-result',
            isCurrentDocument(documentGeneration, documentSession),
          ) === 'uncertain'
        ) {
          setWrite(
            'uncertain',
            'uncertain',
            '恢复原文期间公文发生了变化，无法确认结果，已暂停本页的修改功能。请检查公文后刷新页面。',
          );
          return;
        }
        if (isBackgroundResponse(rawResponse) && rawResponse.ok && 'outcome' in rawResponse) {
          const restored = rawResponse.outcome;
          if (restored.ok) {
            for (let attempt = 0; attempt < 2; attempt += 1) {
              if (attempt > 0) {
                await new Promise<void>((resolveTimer) => {
                  window.setTimeout(resolveTimer, 300);
                });
                if (!isCurrentDocument(documentGeneration, documentSession)) return;
              }
              const settled = await requestFreshRead();
              if (!isCurrentDocument(documentGeneration, documentSession)) return;
              if (!settled.ok) continue;
              const settledNormalized = normalizeLineEndingsText(
                settled.text,
              );
              if (isRestoreVerified(settledNormalized, freshSnapshot.normalizedText)) {
                mutationState.dispatched = false;
                setWrite('restored', null, '写入未确认，已恢复原文。');
                return;
              }
            }
          }
        }
      } catch {
        // fall through to uncertain
      }
      setWrite('uncertain', 'uncertain');
    }

    const NUMBERING_UNCERTAIN = '编号修改未能全部确认，已暂停本页的修改功能。请检查公文中的编号（可在 WPS 中撤销），然后刷新页面。';

    /**
     * 2.1.59: replace one automatic number with a typed one. MAIN freezes the
     * later items of that list as typed text first, so no other visible number
     * changes. A refusal before any command makes the card manual; anything
     * unconfirmed after the first command locks the page (no restore exists).
     */
    async function runNumberingConversion(
      candidateIndex: number,
      change: NumberingChange,
      line: number,
      text: string,
      documentGeneration: number,
      documentSession: DocumentSession,
      mutationState: { dispatched: boolean },
    ): Promise<void> {
      if (!isReviewedSessionCurrent(review.identity, documentSession.id)) {
        setWrite('failed', 'document-changed');
        return;
      }
      const bound = await confirmWpsTarget(documentSession);
      if (!isCurrentDocument(documentGeneration, documentSession)) return;
      if (!bound.ok) {
        if (bound.reason === 'changed') { invalidateSession('document-changed'); return; }
        setWrite('failed', 'target-ambiguous', '无法确认当前公文编辑器，本次未写入。请点击「重新读取」后重试。');
        return;
      }
      // A subsequent frozen label must be the one actually displayed before the
      // write. The receipt and the text read back afterwards can agree on a wrong label.
      const liveBefore = await readLiveNumbering(documentSession, text);
      if (!isCurrentDocument(documentGeneration, documentSession)) return;
      if (!liveBefore.ok && liveBefore.code === 'target-changed') {
        invalidateSession('document-changed');
        return;
      }
      const labelsBefore = new Map(liveBefore.ok
        ? liveBefore.numbering.paragraphs.map(row => [row.line, row.label] as const) : []);
      if (labelsBefore.get(line) !== change.oldLabel.trim()) {
        setWrite('failed', 'source-not-found', '无法确认当前自动编号，本次未写入。请重新核稿或手动修改。');
        return;
      }
      // Synchronous final gate right before dispatch (W02 / A-28): no await
      // between this check and marking `dispatched` / sending the conversion.
      if (
        writeLocked ||
        !isCurrentDocument(documentGeneration, documentSession) ||
        !isReviewedSessionCurrent(review.identity, documentSession.id)
      ) {
        return;
      }
      let outcome: NumberingConvertOutcome;
      try {
        mutationState.dispatched = true;
        const response = (await browser.runtime.sendMessage({
          type: 'docreview-numbering-convert',
          request: { text, line, oldLabel: change.oldLabel, newLabel: change.newLabel },
          target: bound.target,
        })) as unknown;
        if (staleWriteDisposition('write-result', isCurrentDocument(documentGeneration, documentSession)) === 'uncertain' ||
          !isBackgroundResponse(response) || !response.ok || !('numberingConvert' in response)) {
          numberingConvertDiagnostic = { status: 'uncertain' };
          setWrite('uncertain', 'uncertain', NUMBERING_UNCERTAIN);
          return;
        }
        outcome = response.numberingConvert;
      } catch {
        numberingConvertDiagnostic = { status: 'uncertain' };
        setWrite('uncertain', 'uncertain', NUMBERING_UNCERTAIN);
        return;
      }
      if (!outcome.ok) {
        if (outcome.errorCode === 'target-changed') {
          mutationState.dispatched = false;
          invalidateSession('document-changed');
          return;
        }
        if (outcome.errorCode === 'verify-failed') {
          numberingConvertDiagnostic = { status: 'uncertain' };
          setWrite('uncertain', 'uncertain', NUMBERING_UNCERTAIN);
          return;
        }
        // Refused before any command: the document is unchanged.
        mutationState.dispatched = false;
        const reason = outcome.errorCode === 'numbering-unsupported' ? outcome.reason : outcome.errorCode;
        const manualReason = describeNumberingRefusal(reason);
        presented = presented.map((item) => item.candidateIndex === candidateIndex ? { ...item, manualReason } : item);
        numberingConvertDiagnostic = { status: 'refused', reason };
        setWrite('failed', 'boundary-unsupported', '这处编号需要手动修改，原因见对应建议。');
        return;
      }
      // Expected visible text: the typed numbers at the converted line starts.
      const lines = text.split('\n');
      if (!isMatchingNumberingConvertPlan(outcome.converted, { line, newLabel: change.newLabel }, lines.length) ||
        outcome.converted.some(item => item.line !== line && labelsBefore.get(item.line) !== item.label.trim())) {
        numberingConvertDiagnostic = { status: 'uncertain' };
        setWrite('uncertain', 'uncertain', NUMBERING_UNCERTAIN);
        return;
      }
      for (const item of outcome.converted) lines[item.line - 1] = item.label + lines[item.line - 1]!;
      const expected = lines.join('\n');
      // Same bridge settle-read as a text write: the only channel both sides share.
      let settledText: string | null = null;
      for (let attempt = 0; attempt < 2 && settledText === null; attempt += 1) {
        if (attempt > 0) {
          await new Promise<void>((done) => { window.setTimeout(done, 300); });
          if (!isCurrentDocument(documentGeneration, documentSession)) return;
        }
        const settled = await requestFreshRead();
        if (!isCurrentDocument(documentGeneration, documentSession)) return;
        if (settled.ok && normalizeLineEndingsText(settled.text) === expected) settledText = settled.text;
      }
      if (settledText === null) {
        numberingConvertDiagnostic = { status: 'uncertain', converted: outcome.converted.length };
        setWrite('uncertain', 'uncertain', NUMBERING_UNCERTAIN);
        return;
      }
      mutationState.dispatched = false;
      const committed = await documentSession.commitSnapshot(settledText);
      if (staleWriteDisposition('verified-commit', isCurrentDocument(documentGeneration, documentSession)) !== 'continue') return;
      accepted = [...accepted, candidateIndex];
      reviewBasisText = expected;
      presented = refreshAfterNumberingConversion(presented, { before: text, after: expected, accepted, ignored });
      listLabelsMessage = null;
      if (numberingDiagnostic !== null) numberingDiagnostic = { ...numberingDiagnostic, state: 'edited' };
      numberingConvertDiagnostic = { status: 'verified', converted: outcome.converted.length };
      const nextFingerprint = documentSession.snapshot().fingerprint;
      if (committed && review.identity !== null && nextFingerprint !== null) {
        review = { ...review, identity: { ...review.identity, sourceFingerprint: nextFingerprint } };
      }
      const frozen = outcome.converted.length - 1;
      setWrite('verified', null, frozen > 0
        ? `已修改编号；其后 ${String(frozen)} 处同组自动编号已转为文字编号，序号不变。`
        : '已修改编号，该处已转为文字编号。');
    }

    // Review cards numbered as the sidebar shows them: visible ones first, then ignored ones.
    function chatSuggestions(contextChanged = false): string | null {
      const shown = [...orderPendingIssues(visibleReviewIssues(presented, ignored)), ...ignoredReviewIssues(presented, ignored)];
      return describeSuggestionsForChat(shown.map((issue, index) => {
        const manual = manualReviewReason(issue);
        return {
          ordinal: index + 1,
          title: issue.title,
          originalText: issue.originalText,
          suggestedText: issue.suggestedText,
          explanation: issue.explanation,
          ...(issue.members !== undefined && issue.members.length > 0
            ? {
                members: issue.members.map((member) => ({
                  title: member.title,
                  originalText: member.originalText,
                  suggestedText: member.suggestedText,
                  explanation: member.explanation,
                })),
              }
            : {}),
          status: ignored.includes(issue.candidateIndex) ? '已忽略'
            : accepted.includes(issue.candidateIndex) ? '已修改（已写入公文）'
              : isVerificationReminder(issue) ? '需要核实'
                : manual !== null ? `需手动处理：${displayManualReason(manual)}` : '待处理',
        };
      }), contextChanged);
    }

    async function sendChat(
      userText: string,
      onAccepted?: () => void,
    ): Promise<boolean> {
      if (disposed || ctx.isInvalid) return false;
      const text = userText.trim();
      const lengthError = chatDraftLengthError(text);
      if (lengthError !== null && text.length > MAX_CHAT_MESSAGE_CHARS) {
        chatError = lengthError;
        chatErrorCode = 'payload-invalid';
        render();
        return false;
      }
      const snap = session.snapshot();
      if (
        text.length === 0 ||
        chatBusy ||
        !keyPresent ||
        snap.status !== 'ready'
      ) {
        return false;
      }
      const isDocumentMutating = (): boolean =>
        mutationOwner !== null || activeBatch !== null || writeStatus === 'writing';
      if (isDocumentMutating()) {
        chatError = '正在操作公文，请稍后再发送问题。';
        render();
        return false;
      }
      const documentGeneration = readGeneration;
      const documentSession = session;
      const prior = chatTurns;
      chatBusy = true;
      chatError = null;
      chatErrorCode = null;
      render();
      let modelRequestId: string | null = null;
      let appendedUserTurnIndex = -1;
      const markAppendedTurnFailed = (): void => {
        if (appendedUserTurnIndex < 0) return;
        chatTurns = chatTurns.map((turn, idx) =>
          idx === appendedUserTurnIndex ? { ...turn, failed: true } : turn,
        );
      };
      try {
        // A read may outlive the editor that started it. Check both sides of the
        // queued read, and again after any asynchronous fingerprint computation.
        const targetMatches = async (): Promise<boolean> => {
          const bound = await confirmWpsTarget(documentSession);
          if (!isCurrentDocument(documentGeneration, documentSession)) return false;
          if (bound.ok) return true;
          if (bound.reason === 'changed') invalidateSession('document-changed');
          else {
            chatError = '无法确认当前公文编辑器，请点击「重新读取」后重试。';
            chatErrorCode = 'target-ambiguous';
          }
          return false;
        };
        const readyForChat = (): boolean => {
          if (!isCurrentDocument(documentGeneration, documentSession)) return false;
          if (!isDocumentMutating()) return true;
          chatError = '正在操作公文，请稍后再发送问题。';
          return false;
        };
        if (!(await targetMatches()) || !readyForChat()) return false;
        const beforeRead = documentSession.snapshot().rawText;
        const fresh = await requestFreshRead();
        if (!readyForChat()) return false;
        if (!fresh.ok) {
          chatError = describeReadCapacity(fresh.errorCode) ?? '暂时读不到当前公文，未发送问题。请稍后重试。';
          chatErrorCode = 'source-read-failed';
          return false;
        }
        if (!(await targetMatches()) || !readyForChat()) return false;
        const staleRead = (): false => {
          chatError = '无法确认最新正文，未发送问题。请稍后重试。';
          chatErrorCode = 'source-read-failed';
          return false;
        };
        const currentText = documentSession.snapshot().rawText;
        if (fresh.text !== currentText) {
          // A write can start AND finish during target verification. Never
          // replace its committed snapshot with the earlier chat read.
          if (currentText !== beforeRead) return staleRead();
          const committed = await documentSession.commitSnapshot(fresh.text);
          if (!readyForChat()) return false;
          if (!committed) return staleRead();
          if (!(await targetMatches()) || !readyForChat()) return false;
          if (documentSession.snapshot().rawText !== fresh.text) return staleRead();
        }
        const freshNormalized = normalizeLineEndingsText(fresh.text);
        const suggestionsContextChanged =
          review.status === 'ready' &&
          reviewBasisText !== null &&
          freshNormalized !== reviewBasisText;
        const messages = buildChatWireMessages(
          freshNormalized,
          prior,
          text,
          review.status === 'ready' ? chatSuggestions(suggestionsContextChanged) : null,
          writeLocked,
        );
        // Accept the question and clear the draft only after fresh text is confirmed (W10).
        appendedUserTurnIndex = chatTurns.length;
        chatTurns = [...chatTurns, { role: 'user', text }];
        onAccepted?.();
        render();

        modelRequestId = createSecureRandomId();
        beginModelRequest('chat', modelRequestId);
        const raw = (await browser.runtime.sendMessage({
          type: 'docreview-chat',
          requestId: modelRequestId,
          messages,
        })) as unknown;
        if (!isCurrentDocument(documentGeneration, documentSession)) return false;
        if (!isBackgroundResponse(raw)) {
          markAppendedTurnFailed();
          chatError = '对话失败，请重试。';
          chatErrorCode = 'invalid-response';
          return false;
        }
        if (!raw.ok) {
          markAppendedTurnFailed();
          chatError = describeChatFailure(raw.error, raw.detail);
          chatErrorCode = raw.error;
          return false;
        }
        if (!('text' in raw) || typeof raw.text !== 'string') {
          markAppendedTurnFailed();
          chatError = '对话失败，请重试。';
          chatErrorCode = 'invalid-response';
          return false;
        }
        chatTurns = [...chatTurns, { role: 'assistant', text: raw.text }];
        // This chat turn's own models (sent with / echoed), in memory only.
        requestModels = { ...requestModels, chat: modelPairOf(raw) };
        return true;
      } catch {
        if (isCurrentDocument(documentGeneration, documentSession)) {
          markAppendedTurnFailed();
          chatError = '对话失败，请检查网络后重试。';
          chatErrorCode = 'network-error';
        }
        return false;
      } finally {
        if (modelRequestId !== null) endModelRequest(modelRequestId);
        if (isCurrentDocument(documentGeneration, documentSession)) {
          chatBusy = false;
          render();
        }
      }
    }

    function toggleIgnore(candidateIndex: number): void {
      if (disposed || ctx.isInvalid || activeBatch !== null) return;
      ignored = ignored.includes(candidateIndex)
        ? ignored.filter((i) => i !== candidateIndex)
        : [...ignored, candidateIndex];
      // The earlier “其余建议仍可继续接受” no longer holds once nothing acceptable is left.
      if (writeStatus === 'verified' && !presented.some((item) => !accepted.includes(item.candidateIndex) &&
        !ignored.includes(item.candidateIndex) && manualReviewReason(item) === null)) writeMessage = '已写入公文。';
      render();
    }

    const ui = await createShadowRootUi(ctx, {
      name: 'docreview-sidebar',
      position: 'overlay',
      alignment: 'top-right',
      zIndex: SIDEBAR_MAX_Z_INDEX,
      isolateEvents: true,
      css: sidebarCss,
      onMount(container, _shadow, shadowHost) {
        // WXT overlay host defaults to 0×0. Make it a full-viewport, click-through
        // layer so the user can drag the sidebar wider than the initial 300px.
        shadowHost.style.position = 'fixed';
        shadowHost.style.inset = '0px';
        shadowHost.style.width = 'auto';
        shadowHost.style.height = 'auto';
        shadowHost.style.overflow = 'visible';
        shadowHost.style.pointerEvents = 'none';
        container.style.pointerEvents = 'none';
        container.style.position = 'static';
        const app = document.createElement('div');
        app.style.pointerEvents = 'auto';
        container.append(app);
        reactRoot = ReactDOM.createRoot(app);
        return reactRoot;
      },
      onRemove(root) {
        root?.unmount();
        reactRoot = null;
      },
    });

    if (ctx.isInvalid) {
      ui.remove();
      return;
    }

    // Keep `mainWorldReady` current for subsequent re-reads.
    ctx.addEventListener(window, WPS_READ_READY_EVENT, () => {
      mainWorldReady = true;
    });

    ctx.addEventListener(document, 'visibilitychange', () => {
      if (ctx.isInvalid) return;
      if (document.hidden) {
        if (liveRefreshTimer !== undefined) clearTimeout(liveRefreshTimer);
        liveRefreshTimer = undefined;
      } else { layoutSchedule.reset(); scheduleLiveRefresh(); }
    });

    ctx.addEventListener(window, 'message', (event: MessageEvent) => {
      if (event.origin !== ownOrigin) return;
      if (event.source !== window) return;

      const invalidated = parseDocumentInvalidated(event.data);
      if (invalidated !== null) {
        invalidateSession('document-changed');
        return;
      }

      const finalResult = parseFinalReadResult(event.data);
      if (finalResult === null) return;
      // A fresh read for a write transaction resolves its own promise without
      // touching the normal session read path.
      if (
        pendingFreshRead !== null &&
        finalResult.requestId === pendingFreshRead.requestId
      ) {
        settleFreshRead(finalResult.ok
          ? { ok: true, text: finalResult.text }
          : { ok: false, errorCode: finalResult.errorCode });
        return;
      }
      if (activeRequestId === null || finalResult.requestId !== activeRequestId) {
        return;
      }
      activeRequestId = null;
      clearReadWatchdog();
      if (finalResult.ok) {
        // Later writes, locates and applies must find this same editor document.
        void commitSessionRead(finalResult.text);
      } else {
        session.markFailed(finalResult.errorCode);
        render();
      }
    });

    function disposePage(): void {
      if (disposed) return;
      disposed = true;
      try { browser.runtime.onMessage.removeListener(handleRuntimeMessage); } catch { /* Already invalid. */ }
      readGeneration += 1;
      if (editorRetryTimer !== undefined) { clearTimeout(editorRetryTimer); editorRetryTimer = undefined; }
      clearReadWatchdog();
      clearThinkingRenderTimer();
      cancelPendingFreshRead();
      resetReview();
      resetLayout();
      previewNumbering = null;
      activeRequestId = null;
      session.invalidate('unknown');
      ui.remove();
      // Extension reloaded/updated/disabled (not a newer copy of this script):
      // leave only a static, closable "save and refresh" notice — never a
      // clickable stale sidebar.
      if (browser.runtime?.id == null) showReloadNotice(document);
    }
    ctx.onInvalidated(disposePage);
    ctx.setInterval(() => { void ctx.isInvalid; }, INVALIDATION_CHECK_MS);

    ui.mount();
    let cachedSidebarHost: Element | null = null;
    ctx.addEventListener(document, 'pointermove', (event: Event) => {
      if (Date.now() - shownTextReadAt < SHOWN_TEXT_REFRESH_MS) return;
      if (cachedSidebarHost === null || !cachedSidebarHost.isConnected) {
        cachedSidebarHost = document.querySelector?.('docreview-sidebar') ?? null;
      }
      if (cachedSidebarHost && typeof event.composedPath === 'function' && event.composedPath().includes(cachedSidebarHost)) {
        void refreshShownText();
      }
    }, { passive: true });
    render();
    void refreshKeyPresence();
    function handleReviewProgress(message: unknown): void {
      if (disposed || ctx.isInvalid) return;
      const usage = parseReviewUsageProgress(message);
      if (usage) {
        if (timing && usage.requestId === review.identity?.requestId && ['requesting','validating','ready','failed'].includes(review.status)) {
          if (timing.usage?.finish !== 'pending' && timing.usage && usage.usage.finish === 'pending') return;
          timing.usage = usage.usage; render();
        }
        return;
      }
      const phase = parseReviewPhaseProgress(message);
      if (phase !== null) {
        if (timing !== null && ((timing.ended === null && review.status === 'requesting') || review.status === 'ready') &&
          phase.requestId === review.identity?.requestId && timing.provider[phase.phase] === undefined) {
          timing.provider[phase.phase] = phase.elapsedMs;
          render();
        }
        return;
      }
      const thinking = parseReviewThinkingProgress(message);
      if (thinking === null) return;
      if (
        review.status !== 'requesting' ||
        review.identity === null ||
        thinking.requestId !== review.identity.requestId
      ) {
        return;
      }
      const answerTransition = thinking.answer !== reviewAnswerStarted;
      reviewThinking = thinking.text;
      reviewAnswerStarted = thinking.answer;
      armReviewWatchdog(
        reviewGeneration,
        review.identity.requestId,
        reviewStreamWatchdogMs(),
      );
      const now = Date.now();
      if (answerTransition || now - lastThinkingRenderAt >= THINKING_RENDER_INTERVAL_MS) {
        clearThinkingRenderTimer();
        lastThinkingRenderAt = now;
        render();
      } else if (thinkingRenderTimer === undefined) {
        thinkingRenderTimer = setTimeout(() => {
          thinkingRenderTimer = undefined;
          lastThinkingRenderAt = Date.now();
          render();
        }, THINKING_RENDER_INTERVAL_MS - (now - lastThinkingRenderAt));
      }
    }

    function handleRuntimeMessage(message: unknown): void {
      if (disposed || ctx.isInvalid) return;
      if (isCredentialsChangedMessage(message)) {
        void refreshKeyPresence();
        return;
      }
      handleReviewProgress(message);
    }
    try {
      browser.runtime.onMessage.addListener(handleRuntimeMessage);
    } catch {
      disposePage();
      return;
    }
    startRead();
  },
});
