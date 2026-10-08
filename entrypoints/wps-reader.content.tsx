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
  buildChatWireMessages,
  type ChatTurn,
} from '../src/review/core/chat';
import { describeReadCapacity } from '../src/wps/read-capacity-message';
import { DocumentSession } from '../src/document/document-session';
import { normalizeLineEndings } from '../src/document/normalizer';
import { observeSource, parseReviewPhaseProgress, parseReviewUsageProgress, type ReviewTiming } from '../src/review/core/review-diagnostics';
import { modelPairOf, type DiagnosticExtras, type ModelRequests, type NumericRevealDiagnostic } from '../src/ui/diagnostics';
import type { BoundaryReason, WriteMismatchStage } from '../src/wps/one-shot-write';
import { refreshAfterVerifiedWrite } from '../src/review/core/refresh-context';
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
import { organizeParagraphReview } from '../src/review/core/paragraph-review';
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
import {
  markDocxUnavailable,
  mergeSavedDocx,
  type LayoutReport,
} from '../src/layout/report';
import {
  discoverFileId,
  discoverSavedDocxUrl,
  fetchSavedDocx,
} from '../src/layout/docx-format-source';
import {
  parseDocxParagraphMetrics,
} from '../src/layout/docx-paragraph-metrics';
import { parseDocxNumbering } from '../src/layout/docx-numbering';
import { matchSavedNumbering, numberingWriteReason, protectNumberingSuggestions, type ReviewNumbering } from '../src/review/core/numbering-context';
import { LAYOUT_PARAGRAPH_SAFETY_CAP } from '../src/layout/values';
import { isUsableTablePrefix } from '../src/layout/table-prefixes';
import { describeLayoutApplyResult } from '../src/layout/apply-message';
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
  describeBoundaryReason,
  isDocumentOperationCurrent,
  manualReviewReason,
  revealReviewReason,
  presentGatewayIssues,
  staleWriteDisposition,
  type PresentedIssue,
  type SidebarReviewState,
  batchAcceptCandidates,
} from '../src/review/core/review-ui';
import type { ReviewSessionState } from '../src/review/core/review-session';
import {
  expectedAfterNormalized,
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
const LAYOUT_RECHECK_UNAVAILABLE = '暂时无法复查当前格式，请保存公文并刷新页面后重新检查。';

/** Plain-language layout failure; the code itself is kept for diagnostics. */
function describeLayoutFailure(code: string, action: '格式检查' | '套用'): string {
  switch (code) {
    case 'target-ambiguous':
      return '页面上有多个公文编辑器，无法确定处理哪一个。请只打开一份公文后重试。';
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
    let numberingDiagnostic: DiagnosticExtras['numbering'] = null;
    let listLabelsMessage: string | null = null;

    function render(): void {
      if (disposed || ctx.isInvalid || reactRoot === null) return;
      reactRoot.render(
        <Sidebar
          snapshot={session.snapshot()}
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
            layoutError: layoutErrorCode,
            chatError: chatErrorCode,
            layoutApply: layoutApplyDiagnostic,
            numbering: numberingDiagnostic,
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
      verifyAfterLiveRead = false;
      layoutSchedule.reset();
      layoutLocateMessage = null;
      layoutReport = null;
      layoutBusy = false;
      layoutError = null;
      layoutApplyBusy = false;
      layoutApplyError = null;
      layoutApplyMessage = null;
      layoutPerformance = null;
      layoutErrorCode = null;
      layoutApplyBase = null;
      layoutApplyDiagnostic = null;
    }

    function resetReview(): void {
      cancelModelRequests();
      timing = null;
      if (activeBatch !== null) activeBatch.cancelled = true;
      batchProgress = null;
      clearReviewWatchdog();
      reviewPorts.forEach(closeReviewPort);
      reviewGeneration += 1;
      review = initialReview();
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
      window.postMessage(createReadRequest(requestId, MAX_TEXT_LENGTH), ownOrigin);
    }

    function startRead(): void {
      if (disposed || ctx.isInvalid) return;
      if (mutationOwner !== null) return;
      readGeneration += 1;
      cancelPendingFreshRead();
      resetReview();
      resetLayout();
      listLabelsMessage = null;
      numberingDiagnostic = null;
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
      cancelPendingFreshRead();
      resetReview();
      resetLayout();
      listLabelsMessage = null;
      numberingDiagnostic = null;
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

    async function loadReviewNumbering(
      documentGeneration: number,
      documentSession: DocumentSession,
      generation: number,
      text: string,
    ): Promise<ReviewNumbering | null> {
      const current = (): boolean => generation === reviewGeneration && isCurrentDocument(documentGeneration, documentSession);
      if (!current()) return null;
      listLabelsMessage = '正在识别公文中的自动编号…';
      numberingDiagnostic = { state: 'checking' };
      render();
      let failure = 'unavailable';
      try {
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
        const metadata = matchSavedNumbering(parsed, text);
        if (metadata === null) {
          listLabelsMessage = '自动编号与当前内容对不上（可能有未保存的修改），涉及编号的建议需手动核对。保存公文并刷新页面后可重新识别。';
          numberingDiagnostic = { state: 'unmatched' };
          return null;
        }
        const fresh = await requestFreshRead();
        if (!current()) return null;
        if (!fresh.ok || normalizeLineEndings(fresh.text).normalizedText !== text) {
          listLabelsMessage = '未能确认自动编号，涉及编号的建议需手动核对。';
          numberingDiagnostic = { state: 'fresh-failed' };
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
        };
        return metadata;
      } catch {
        if (current()) {
          listLabelsMessage = '暂时无法识别自动编号，不影响核稿；涉及编号的建议需手动核对。';
          numberingDiagnostic = { state: 'failed', failure };
        }
        return null;
      } finally {
        if (current()) render();
      }
    }

    /**
     * M7R: ask the Background for the read-only PageSetup values, then read
     * only the OA saved docx in this page's isolated world and merge bounded
     * paragraph metrics into the report. Never writes, saves, or calls a model.
     */
    let layoutVisible = false;
    function setLayoutVisible(visible: boolean): void {
      layoutVisible = visible;
      if (visible) { layoutSchedule.reset(); scheduleLiveRefresh(); }
      else if (liveRefreshTimer !== undefined) { clearTimeout(liveRefreshTimer); liveRefreshTimer = undefined; }
    }
    let liveReadBusy = false;
    let verifyAfterLiveRead = false;
    let liveRefreshTimer: ReturnType<typeof setTimeout> | undefined;
    function scheduleLiveRefresh(): void {
      if (liveRefreshTimer !== undefined) clearTimeout(liveRefreshTimer);
      if (disposed || ctx.isInvalid || layoutReport === null || !layoutVisible || document.hidden) return;
      liveRefreshTimer = setTimeout(() => { void refreshLiveLayout(); }, layoutSchedule.delayMs);
    }
    async function refreshLiveLayout(afterApply = false): Promise<void> {
      if (afterApply && liveReadBusy) { verifyAfterLiveRead = true; return; }
      if (disposed || ctx.isInvalid || liveReadBusy || (!afterApply && (!layoutVisible || layoutReport === null || layoutBusy || layoutApplyBusy || mutationOwner !== null || document.hidden))) {
        if (!afterApply) scheduleLiveRefresh();
        return;
      }
      const generation = readGeneration, owner = session;
      if (afterApply) layoutSchedule.reset();
      liveReadBusy = true;
      try {
        const raw = await browser.runtime.sendMessage({ type: 'docreview-layout-live-read' });
        if (!isCurrentDocument(generation, owner)) return;
        if (!afterApply && (layoutApplyBusy || mutationOwner !== null)) return;
        const parsed = parseLayoutReportResponse(raw);
        const live = parsed?.items.filter(item => item.source === 'live-editor') ?? [];
        layoutSchedule.observe(live);
        if (live.length > 0) {
          const base = layoutReport ?? parsed!;
          layoutReport = { ...base, items: [...live, ...base.items.filter(item => item.source !== 'live-editor')] };
          if (afterApply) {
            // The summary card above already shows the re-check result.
            const conclusion = buildLayoutView(layoutReport).source === 'live'
              ? '已自动重新检查，结果见上方。' : LAYOUT_RECHECK_UNAVAILABLE;
            layoutApplyMessage = `${layoutApplyBase ?? ''}${conclusion}`;
          }
          render();
        } else if (afterApply) {
          layoutApplyMessage = `${layoutApplyBase ?? ''}${LAYOUT_RECHECK_UNAVAILABLE}`;
        }
      } catch {
        if (afterApply && isCurrentDocument(generation, owner)) layoutApplyMessage = `${layoutApplyBase ?? ''}${LAYOUT_RECHECK_UNAVAILABLE}`;
      } finally {
        liveReadBusy = false;
        if (isCurrentDocument(generation, owner)) {
          render();
          if (verifyAfterLiveRead) { verifyAfterLiveRead = false; void refreshLiveLayout(true); }
          else scheduleLiveRefresh();
        }
      }
    }

    async function startLayoutRead(): Promise<void> {
      if (disposed || ctx.isInvalid) return;
      const snap = session.snapshot();
      if (snap.status !== 'ready' || layoutBusy || layoutApplyBusy) return;
      const documentGeneration = readGeneration;
      const documentSession = session;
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
        if (!isCurrentDocument(documentGeneration, documentSession)) return;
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
        const fileId = discoverSavedDocxUrl(document) ?? discoverFileId(document);
        if (fileId === undefined) {
          layoutReport = markDocxUnavailable(parsed, 'fileid-not-found');
          return;
        }
        const saved = await fetchSavedDocx(
          fileId,
          window.fetch.bind(window),
          ownOrigin,
        );
        if (!isCurrentDocument(documentGeneration, documentSession)) return;
        if ('error' in saved) {
          layoutReport = markDocxUnavailable(parsed, saved.error);
          return;
        }
        const docx = await parseDocxParagraphMetrics(saved);
        if (!isCurrentDocument(documentGeneration, documentSession)) return;
        if ('error' in docx) {
          layoutReport = markDocxUnavailable(parsed, docx.error);
          return;
        }
        // Includes paper size and margins of the saved file's last section
        // (ADR-004); the public PageSetup bridge is only the fallback.
        layoutReport = mergeSavedDocx(parsed, docx);
      } catch {
        if (isCurrentDocument(documentGeneration, documentSession)) {
          layoutError = '格式检查失败，请检查网络后重试。';
          layoutErrorCode = 'network-error';
        }
      } finally {
        if (isCurrentDocument(documentGeneration, documentSession)) {
          layoutBusy = false;
          render();
          if (layoutReport !== null && buildLayoutView(layoutReport).source === 'live'
            && performance.now() - checkStartedAt <= LIVE_READING_FRESH_MS) {
            // The check already holds a usable, fresh live reading: a second
            // full read now would repeat it, so only the backoff re-reads.
            layoutSchedule.observe(layoutReport.items.filter(item => item.source === 'live-editor'));
            scheduleLiveRefresh();
          } else {
            // Read the current editor right away so the merged result does not
            // switch from the saved view a few seconds later; backoff follows.
            void refreshLiveLayout();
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
      mutationOwner = 'layout';
      layoutApplyBusy = true;
      layoutApplyError = null;
      layoutApplyMessage = null;
      layoutApplyBase = null;
      layoutApplyDiagnostic = null;
      layoutErrorCode = null;
      layoutPerformance = null;
      render();
      try {
        // 表格段落前缀来自已保存 docx（ADR-004 数据源）：套用时用来跳过表格，
        // 避免改到表格内字体/缩进。失败则不带前缀，套用回退到桥内探测。
        let tablePrefixes: string[] = [];
        // 仅当已保存 docx 成功完整解析、前缀未截断时才置 true（0 表格亦可）：
        // 该证据允许 MAIN 对「桥内表格信号未知」的正文段做连续正文合并。
        // 若截断、解析失败或超界则不得宣称 complete。
        let tableScanComplete = false;
        try {
          const tableFileId = discoverSavedDocxUrl(document) ?? discoverFileId(document);
          if (tableFileId !== undefined) {
            const savedTable = await fetchSavedDocx(
              tableFileId,
              window.fetch.bind(window),
              ownOrigin,
            );
            if (!('error' in savedTable)) {
              const tableDocx = await parseDocxParagraphMetrics(savedTable);
              if (!('error' in tableDocx)) {
                tablePrefixes = tableDocx.paragraphs
                  .filter((item) => item.inTable === true)
                  .map((item) => item.prefix)
                  .filter(isUsableTablePrefix)
                  .slice(0, LAYOUT_PARAGRAPH_SAFETY_CAP);
                // 解析完整且段落总数未超安全上限（前缀未因截断丢失）才
                // 允许宣称 scanComplete。docx 看不到未保存的新表格，该
                // 限制在 Contract 中明示。
                tableScanComplete =
                  tableDocx.truncated !== true &&
                  tableDocx.paragraphs.length <= LAYOUT_PARAGRAPH_SAFETY_CAP;
              }
            }
          }
        } catch {
          // Best-effort: fall back to bridge-only table detection.
        }
        if (!isCurrentDocument(documentGeneration, documentSession)) return;
        // 编辑器必须仍是本次读取的那份公文；换了文档则会话失效、要求重新读取。
        const bound = await confirmWpsTarget(documentSession);
        if (!isCurrentDocument(documentGeneration, documentSession)) return;
        if (!bound.ok) {
          if (bound.reason === 'changed') invalidateSession('document-changed');
          else layoutApplyError = '无法确认当前公文编辑器，未套用格式。请点击「重新读取」后重试。';
          return;
        }
        // 从这里开始请求可能已经写入文档（页边先于段落遍历）。请求一旦发出，
        // 任何无法证明“有界结果”的返回都必须置共享 writeLocked（M8 §6 失败关闭）。
        applyDispatched = true;
        let raw: unknown;
        let dispatchThrew = false;
        try {
          raw = (await browser.runtime.sendMessage({
            type: 'docreview-layout-apply',
            ...(tablePrefixes.length > 0 ? { tablePrefixes } : {}),
            ...(tableScanComplete ? { tableScanComplete: true } : {}),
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
          return;
        }
        // Counts, the technical summary and timings go to diagnostics.
        layoutPerformance = applied.performance ?? null;
        layoutApplyDiagnostic = {
          applied: applied.applied,
          ...(applied.counts === undefined ? {} : { counts: applied.counts }),
          ...(applied.summary === undefined ? {} : { summary: applied.summary }),
        };
        layoutApplyBase = describeLayoutApplyResult(applied);
        layoutApplyMessage = `${layoutApplyBase}正在重新检查…`;
      } catch {
        if (
          applyDispatched &&
          shouldLockAfterLayoutApply({ stage: 'dispatch-threw' })
        ) {
          writeLocked = true;
          if (isCurrentDocument(documentGeneration, documentSession)) {
            layoutApplyError = LAYOUT_APPLY_UNKNOWN_MESSAGE;
          }
        } else if (isCurrentDocument(documentGeneration, documentSession)) {
          layoutApplyError = '套用失败，请确认公文编辑器正常后重试。';
        }
      } finally {
        if (mutationOwner === 'layout') mutationOwner = null;
        if (isCurrentDocument(documentGeneration, documentSession)) {
          layoutApplyBusy = false;
          if (layoutApplyError === null && layoutApplyMessage !== null) void refreshLiveLayout(true);
        }
        render();
      }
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
        snap.normalizedText.length === 0 ||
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
      // A cached sidebar snapshot is for display, not authority for a new
      // model request. Always read the live document before preparing it.
      const freshBefore = await requestFreshRead();
      if (!currentReview()) return;
      if (!freshBefore.ok) { failFreshRead(freshBefore.errorCode); return; }
      const committedBefore = await documentSession.commitSnapshot(freshBefore.text);
      if (!currentReview()) return;
      if (!committedBefore) { failFreshRead('unknown'); return; }
      snap = documentSession.snapshot();
      if (snap.normalizedText === null || snap.fingerprint === null || snap.normalizedText.length === 0 || snap.normalizedText.length > MAX_TEXT_UTF16) {
        failFreshRead('unknown'); return;
      }
      review = startReviewFlow(review, snap, requestId);
      render();
      const numbering = await loadReviewNumbering(documentGeneration, documentSession, generation, snap.normalizedText);
      if (disposed || ctx.isInvalid || generation !== reviewGeneration || !isCurrentDocument(documentGeneration, documentSession)) return;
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
      // Saved-DOCX discovery and settings reads may take time. A mismatch
      // must not silently fall back to the earlier cached body.
      const freshBeforeSend = await requestFreshRead();
      if (!currentReview()) return;
      if (!freshBeforeSend.ok) { failFreshRead(freshBeforeSend.errorCode); return; }
      if (normalizeLineEndings(freshBeforeSend.text).normalizedText !== snap.normalizedText) {
        await documentSession.commitSnapshot(freshBeforeSend.text);
        if (!currentReview()) return;
        review = { ...review, status: 'stale', staleReason: 'source-changed' };
        if (timing !== null) timing.ended = performance.now();
        render(); return;
      }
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
      if (normalizeLineEndings(freshAfter.text).normalizedText !== built.value.text) {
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
        presented = organizeParagraphReview(
          protectNumberingSuggestions(presentGatewayIssues(validated.issues, catalog), snap.normalizedText, numbering),
          session.snapshot().normalizedText ?? '',
          catalog,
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
          ...(current.matches === 1 ? {} : { manualReason: `本次原文核对未通过，已移出可接受列表。${describeSourceLocationFailure(text, issue.originalText, issue.sourceEvidence?.initial.matches === 1)}` }),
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
    ): void {
      writeStatus = status;
      writeError = errorCode;
      writeMessage = message;
      writeStage = stage;
      writeReason = reason;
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
        const located = locateRevealRawRange(fresh.text, anchor);
        if (!located || located.occurrenceCount !== 1) {
          layoutLocateMessage = '这一段已变化或有重复内容，无法定位，请重新检查或手动查找。'; return;
        }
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
          revealMessage = describeReadCapacity(fresh.errorCode) ?? `无法读取当前公文，定位已取消。[${fresh.errorCode}]`;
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
        const located = locateRevealRawRange(raw, issue.originalText);
        refreshSourceEvidence(candidateIndex, normalizeLineEndings(raw).normalizedText, 'reveal');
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
                ? `原文范围复核不匹配，已取消定位（阶段：${parsed.reveal.stage ?? '未知'}${
                    parsed.reveal.contentLength !== undefined &&
                    parsed.reveal.rangeLength !== undefined
                      ? `，正文 ${String(parsed.reveal.contentLength)} 字 / Range ${String(parsed.reveal.rangeLength)} 字`
                      : ''
                  }${
                    parsed.reveal.divergenceIndex !== undefined
                      ? `，两种读取结果首个差异位置 ${String(parsed.reveal.divergenceIndex)}`
                      : ''
                  }），请手动核对原文。[range-mismatch]`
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
      const countManual = () => presented.filter((issue) => !accepted.includes(issue.candidateIndex) &&
        !ignored.includes(issue.candidateIndex) && manualReviewReason(issue) !== null).length;
      let completed = 0;
      let status: NonNullable<SidebarReviewState['batch']>['status'] = 'running';
      batchProgress = { total: items.length, completed, manual: countManual(), status };
      render();
      try {
        for (const frozen of items) {
          if (!current()) return;
          if (batch.cancelled) { status = 'stopped'; break; }
          const issue = presented.find((item) => item.candidateIndex === frozen.candidateIndex);
          if (issue === undefined || manualReviewReason(issue) !== null) {
            setWrite('failed', null, issue === undefined ? '建议状态已变化，请重新核稿。' : manualReviewReason(issue));
            status = 'failed'; break;
          }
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
          if (status === 'running') status = completed === items.length ? 'complete' : 'stopped';
          batchProgress = { total: items.length, completed, manual: countManual(), status };
        }
      } finally {
        // No other operation can acquire the slot until this batch settles.
        if (activeBatch === batch) {
          activeBatch = null;
          if (mutationOwner === 'text') mutationOwner = null;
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
        setWrite('failed', null, manualReason);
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

      // 1. Fresh re-read of the active document (no model offsets).
      const fresh = await requestFreshRead();
      if (!isCurrentDocument(documentGeneration, documentSession)) return;
      if (!fresh.ok) {
        setWrite(
          'failed',
          'document-changed',
          fresh.errorCode === 'document-changed'
            ? '文档状态已变化，请重新读取并核稿后再接受。'
            : describeReadCapacity(fresh.errorCode) !== null
              ? `本次未写入。${describeReadCapacity(fresh.errorCode) ?? ''}`
              : '未能完成写前全文读取，本次未写入。请等编辑器就绪后重试。',
        );
        return;
      }
      const raw = fresh.text;
      const freshSnapshot = normalizeLineEndings(raw);
      if (!isCurrentDocument(documentGeneration, documentSession)) return;
      refreshSourceEvidence(candidateIndex, freshSnapshot.normalizedText, 'accept');
      if (batchGuard !== undefined) {
        if (batchGuard.cancelled()) { setWrite('idle'); return; }
        if (batchGuard.expectedText !== null && freshSnapshot.normalizedText !== batchGuard.expectedText) {
          const previous = batchGuard.expectedText;
          const next = freshSnapshot.normalizedText;
          let difference = 0;
          while (difference < previous.length && difference < next.length && previous[difference] === next[difference]) difference += 1;
          setWrite('failed', 'document-changed', `本次读取与上一条写入后确认的正文不一致，已停止后续写入（上次 ${previous.length} 字 / 本次 ${next.length} 字，首个差异位置 ${difference}）。请核对编辑器状态。`);
          return;
        }
      }
      const numberingReason = numberingWriteReason(issue, freshSnapshot.normalizedText);
      if (numberingReason !== null) {
        setWrite('failed', null, numberingReason);
        return;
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
      if (!bound.ok) {
        if (bound.reason === 'changed') {
          invalidateSession('document-changed');
          return;
        }
        setWrite('failed', 'target-ambiguous', '无法确认当前公文编辑器，本次未写入。请点击「重新读取」后重试。');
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
              | 'write-failed'
              | 'verify-failed'
              | 'inject-failed'
              | 'target-ambiguous'
              | 'target-changed';
            stage?: WriteMismatchStage;
            reason?: BoundaryReason;
          };
      try {
        mutationState.dispatched = true;
        const rawResponse = (await browser.runtime.sendMessage({
          type: 'docreview-write',
          request: {
            transactionId: createSecureRandomId(),
            phase: 'write',
            rawStart: rawRange.start,
            rawEnd: rawRange.end,
            originalText: raw.slice(rawRange.start, rawRange.end),
            suggestedText: writeSuggested,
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
        if (outcome.errorCode === 'boundary-unsupported') {
          // Refused before any assignment: the card becomes a manual item with
          // the specific reason; the document is unchanged.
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
          );
          return;
        }
        const mapped: WriteErrorCode =
          outcome.errorCode === 'range-mismatch'
            ? 'range-mismatch'
            : outcome.errorCode === 'write-failed'
              ? 'write-failed'
              : 'target-ambiguous';
        if (outcome.stage === 'revision-overlap') {
          presented = presented.map(item => item.candidateIndex === candidateIndex
            ? { ...item, manualReason: '这段文字中夹有已删除的修订记录，自动修改会破坏修订历史，请在 WPS 中手动修改。' }
            : item);
        }
        setWrite('failed', mapped, outcome.stage === 'revision-overlap'
          ? '为保留修订记录，这一条需要手动修改。'
          : null, outcome.stage ?? null);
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
        }
        const settled = await requestFreshRead();
        if (!isCurrentDocument(documentGeneration, documentSession)) return;
        if (!settled.ok) continue;
        const settledNormalized = normalizeLineEndings(
          settled.text,
        ).normalizedText;
        if (isWriteVerified(settledNormalized, expectedAfter)) {
          settledText = settled.text;
        }
      }
      if (settledText !== null) {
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
        presented = refreshAfterVerifiedWrite(presented, {
          before: freshSnapshot.normalizedText, after: expectedAfter, start: resolved.normalizedRange.start,
          original: resolved.originalText, suggestion: resolved.suggestedText, accepted, ignored,
        });
        listLabelsMessage = '公文已修改，下次核稿时会重新识别自动编号。';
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
        setWrite(
          'verified',
          null,
          '已写入公文。其余建议仍可继续接受，不必重新核稿。',
        );
        return;
      }

      // Restore only the calibrated context returned by this exact write.
      // Never search the document for a replacement character or suggestion.
      if (outcome.restoreRange === undefined) {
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
              }
              const settled = await requestFreshRead();
              if (!isCurrentDocument(documentGeneration, documentSession)) return;
              if (!settled.ok) continue;
              const settledNormalized = normalizeLineEndings(
                settled.text,
              ).normalizedText;
              if (isRestoreVerified(settledNormalized, freshSnapshot.normalizedText)) {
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

    async function sendChat(userText: string): Promise<void> {
      if (disposed || ctx.isInvalid) return;
      const text = userText.trim();
      const snap = session.snapshot();
      if (
        text.length === 0 ||
        chatBusy ||
        !keyPresent ||
        snap.status !== 'ready'
      ) {
        return;
      }
      const documentGeneration = readGeneration;
      const documentSession = session;
      const prior = chatTurns;
      chatTurns = [...chatTurns, { role: 'user', text }];
      chatBusy = true;
      chatError = null;
      chatErrorCode = null;
      render();
      const messages = buildChatWireMessages(
        session.snapshot().normalizedText,
        prior,
        text,
      );
      const modelRequestId = createSecureRandomId();
      try {
        beginModelRequest('chat', modelRequestId);
        const raw = (await browser.runtime.sendMessage({
          type: 'docreview-chat',
          requestId: modelRequestId,
          messages,
        })) as unknown;
        if (!isCurrentDocument(documentGeneration, documentSession)) return;
        if (!isBackgroundResponse(raw)) {
          chatError = '对话失败，请重试。';
          chatErrorCode = 'invalid-response';
          return;
        }
        if (!raw.ok) {
          chatError = describeChatFailure(raw.error, raw.detail);
          chatErrorCode = raw.error;
          return;
        }
        if (!('text' in raw) || typeof raw.text !== 'string') {
          chatError = '对话失败，请重试。';
          return;
        }
        chatTurns = [...chatTurns, { role: 'assistant', text: raw.text }];
        // This chat turn's own models (sent with / echoed), in memory only.
        requestModels = { ...requestModels, chat: modelPairOf(raw) };
      } catch {
        if (isCurrentDocument(documentGeneration, documentSession)) {
          chatError = '对话失败，请检查网络后重试。';
          chatErrorCode = 'network-error';
        }
      } finally {
        endModelRequest(modelRequestId);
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
      cancelPendingFreshRead();
      resetReview();
      resetLayout();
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
      reviewThinking = thinking.text;
      reviewAnswerStarted = thinking.answer;
      armReviewWatchdog(
        reviewGeneration,
        review.identity.requestId,
        reviewStreamWatchdogMs(),
      );
      render();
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
