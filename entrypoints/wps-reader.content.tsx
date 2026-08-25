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
 * This script performs no writes, no storage, no logging, and never reads the
 * API key. It only sends the four-field DTO to the Background via runtime
 * messaging; OA URL, session/frame ids and fingerprints never leave the page.
 * All window messages are validated by the protocol module, origin-checked,
 * and accepted only when self-posted by the top-frame MAIN world.
 */

import { defineContentScript } from 'wxt/utils/define-content-script';
import { createShadowRootUi } from 'wxt/utils/content-script-ui/shadow-root';
import ReactDOM from 'react-dom/client';
import { browser } from 'wxt/browser';
import { DEEPSEEK_KEY_STORAGE_KEY } from '../src/review/key-store';
import {
  buildChatWireMessages,
  type ChatTurn,
} from '../src/review/chat';
import { DocumentSession } from '../src/document/document-session';
import { fingerprintRawText } from '../src/document/fingerprint';
import { normalizeLineEndings } from '../src/document/normalizer';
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
import { buildGatewayReviewRequest } from '../src/review/gateway-contract';
import { APPROVED_PROFILE, MAX_TEXT_UTF16 } from '../src/review/gateway-limits';
import { resolveIssues } from '../src/review/local-resolver';
import {
  isBackgroundResponse,
  type BackgroundResponse,
  type ReviewFailureCode,
} from '../src/review/messages';
import { createOfficialRuleCatalog } from '../src/review/official-rule-catalog';
import {
  applyBackgroundError,
  initialReview,
  onResponseArrived,
  onValidationSucceeded,
  startReviewFlow,
} from '../src/review/review-flow';
import {
  describeStale,
  describeWriteStatus,
  formatReviewFailure,
  presentGatewayIssues,
  type PresentedIssue,
  type SidebarReviewState,
} from '../src/review/review-ui';
import type { ReviewSessionState } from '../src/review/review-session';
import {
  expectedAfterNormalized,
  isRestoreVerified,
  isWriteVerified,
  locateUniqueRawRange,
  minimalReplaceSpan,
  shrinkRangeExcludingBreaks,
  mapRejectionReason,
  type WriteErrorCode,
  type WriteStatus,
} from '../src/review/write-transaction';
import { SIDEBAR_MAX_Z_INDEX } from '../src/ui/sidebar-layout';
import { Sidebar } from '../src/ui/Sidebar';
import sidebarCss from '../src/ui/sidebar.css?inline';

const MAIN_READY_TIMEOUT_MS = 1500;

const APPROVED_PROFILES = new Set<ProfileId>([APPROVED_PROFILE as ProfileId]);
const catalog = createOfficialRuleCatalog();

export default defineContentScript({
  matches: ['http://192.168.1.2:8089/*'],
  runAt: 'document_idle',
  allFrames: false,
  async main(ctx) {
    if (window !== window.top) return;

    const ownOrigin = window.location.origin;
    let session = new DocumentSession();
    let activeRequestId: string | null = null;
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
    let reviewGeneration = 0;
    let lastFailure: ReviewFailureCode | null = null;
    let lastFailureDetail: string | undefined;
    let chatTurns: ChatTurn[] = [];
    let chatBusy = false;
    let chatError: string | null = null;

    // M4 write transaction state (page memory only).
    let writeStatus: WriteStatus = 'idle';
    let writeMessage: string | null = null;
    let writeError: WriteErrorCode | null = null;
    let writeLocked = false;
    let batchConsumed = false;
    let pendingFreshRead:
      | { requestId: string; resolve: (r: FreshReadResult) => void }
      | null = null;

    function render(): void {
      if (reactRoot === null) return;
      reactRoot.render(
        <Sidebar
          snapshot={session.snapshot()}
          onRetry={startRead}
          onClose={closeSidebar}
          keyPresent={keyPresent}
          review={buildSidebarReview()}
          onStartReview={startReview}
          onToggleAccept={acceptIssue}
          onToggleIgnore={toggleIgnore}
          chat={chatTurns}
          chatBusy={chatBusy}
          chatError={chatError}
          onSendChat={sendChat}
        />,
      );
    }

    function resetReview(): void {
      reviewGeneration += 1;
      review = initialReview();
      presented = [];
      accepted = [];
      ignored = [];
      lastFailure = null;
      lastFailureDetail = undefined;
      chatTurns = [];
      chatBusy = false;
      chatError = null;
      // Uncertain lock is sticky for the page lifetime; keep the banner.
      if (!writeLocked) {
        writeStatus = 'idle';
        writeMessage = null;
        writeError = null;
      }
      batchConsumed = false;
    }

    function buildSidebarReview(): SidebarReviewState {
      const message =
        review.status === 'failed'
          ? formatReviewFailure(lastFailure ?? review.failureReason, lastFailureDetail)
          : review.status === 'stale'
            ? describeStale()
            : describeWriteStatus(writeStatus, writeError);
      return {
        status: review.status,
        issues: presented,
        rejectedCount: 0,
        accepted,
        ignored,
        message,
        writeStatus,
        writeMessage: writeMessage ?? describeWriteStatus(writeStatus, writeError),
        writeLocked,
        batchConsumed,
      };
    }

    function postReadRequest(requestId: string, generation: number): void {
      if (generation !== readGeneration) return;
      window.postMessage(createReadRequest(requestId, MAX_TEXT_LENGTH), ownOrigin);
    }

    function startRead(): void {
      readGeneration += 1;
      resetReview();
      const generation = readGeneration;
      activeRequestId = createSecureRandomId();
      // A fresh DocumentSession (new id) per read; old sessions are discarded.
      session = new DocumentSession();
      render();

      if (mainWorldReady) {
        postReadRequest(activeRequestId, generation);
        return;
      }

      let posted = false;
      const sendWhenReady = (): void => {
        if (posted || generation !== readGeneration) return;
        posted = true;
        postReadRequest(activeRequestId as string, generation);
      };
      ctx.addEventListener(window, WPS_READ_READY_EVENT, sendWhenReady, {
        once: true,
      });
      ctx.setTimeout(sendWhenReady, MAIN_READY_TIMEOUT_MS);
    }

    function invalidateSession(errorCode: 'document-changed' | 'unknown'): void {
      readGeneration += 1;
      resetReview();
      activeRequestId = null;
      session.invalidate(errorCode);
      render();
    }

    function closeSidebar(): void {
      readGeneration += 1;
      resetReview();
      activeRequestId = null;
      session.invalidate('unknown');
      ui.remove();
    }

    async function refreshKeyPresence(): Promise<void> {
      let exists = false;
      try {
        const response = (await browser.runtime.sendMessage({
          type: 'docreview-has-key',
        })) as unknown;
        if (isBackgroundResponse(response) && response.ok && 'hasKey' in response) {
          exists = response.hasKey === true;
        }
      } catch {
        exists = false;
      }
      keyPresent = exists;
      render();
    }

    async function startReview(): Promise<void> {
      const snap = session.snapshot();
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

      reviewGeneration += 1;
      const generation = reviewGeneration;
      const requestId = createSecureRandomId() as RequestId;
      review = startReviewFlow(review, snap, requestId);
      presented = [];
      accepted = [];
      ignored = [];
      render();

      const built = buildGatewayReviewRequest(
        {
          requestId,
          text: snap.normalizedText,
          profile: APPROVED_PROFILE as ProfileId,
          locale: 'zh-CN',
        },
        { approvedProfiles: APPROVED_PROFILES },
      );
      if (!built.ok) {
        if (generation === reviewGeneration) {
          lastFailure = 'payload-invalid';
          review = applyBackgroundError(review, 'payload-invalid', requestId);
          render();
        }
        return;
      }

      const fail = (error: ReviewFailureCode, detail?: string): void => {
        if (generation !== reviewGeneration) return;
        lastFailure = error;
        lastFailureDetail = detail;
        review = applyBackgroundError(review, error, requestId);
        render();
      };

      let response: BackgroundResponse;
      try {
        const raw = (await browser.runtime.sendMessage({
          type: 'docreview-review',
          request: built.value,
        })) as unknown;
        if (!isBackgroundResponse(raw)) {
          fail('transport-failed');
          return;
        }
        response = raw;
      } catch {
        fail('transport-failed');
        return;
      }

      if (generation !== reviewGeneration) return;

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

      review = onResponseArrived(review, requestId);
      review = onValidationSucceeded(review, validated, session.snapshot());

      if (review.status === 'ready') {
        presented = presentGatewayIssues(validated.issues, catalog);
      }
      render();
    }

    type FreshReadResult =
      | { ok: true; text: string }
      | { ok: false; errorCode: ReadOutcomeErrorCode };

    /** Posts a fresh read-request and resolves on its final read-result. */
    function requestFreshRead(): Promise<FreshReadResult> {
      return new Promise((resolve) => {
        const requestId = createSecureRandomId();
        pendingFreshRead = { requestId, resolve };
        window.postMessage(createReadRequest(requestId, MAX_TEXT_LENGTH), ownOrigin);
      });
    }

    function setWrite(
      status: WriteStatus,
      errorCode: WriteErrorCode | null = null,
      message: string | null = null,
    ): void {
      writeStatus = status;
      writeError = errorCode;
      writeMessage = message;
      if (status === 'uncertain') writeLocked = true;
      render();
    }

    /**
     * M4 accept: fresh re-read → fingerprint check → LocalResolver → one-shot
     * guarded write → verify → restore/uncertain. `trusted` comes from the
     * native event's isTrusted; synthetic clicks are rejected.
     */
    async function acceptIssue(candidateIndex: number, trusted: boolean): Promise<void> {
      if (!trusted) {
        setWrite('failed', 'not-trusted');
        return;
      }
      if (writeLocked) {
        setWrite('failed', 'write-locked');
        return;
      }
      if (batchConsumed) return;
      if (review.status !== 'ready' || writeStatus === 'writing') return;
      const issue = presented.find((item) => item.candidateIndex === candidateIndex);
      if (issue === undefined) return;

      setWrite('writing');

      // 1. Fresh re-read of the active document (no model offsets).
      const fresh = await requestFreshRead();
      if (!fresh.ok) {
        setWrite('failed', 'document-changed');
        return;
      }
      const raw = fresh.text;
      const freshSnapshot = normalizeLineEndings(raw);
      let freshFingerprint: string;
      try {
        freshFingerprint = await fingerprintRawText(raw);
      } catch {
        setWrite('failed', 'document-changed');
        return;
      }
      // 2. Fingerprint must match the reviewed snapshot; otherwise the doc changed.
      const reviewIdentity = review.identity;
      if (
        reviewIdentity === null ||
        reviewIdentity.sourceFingerprint !== freshFingerprint ||
        reviewIdentity.documentSessionId !== session.id
      ) {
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
      const located = locateUniqueRawRange(raw, issue.originalText) ?? resolved.rawRange;
      const span = minimalReplaceSpan(issue.originalText, issue.suggestedText);
      const boundary = freshSnapshot.normalizedBoundaryToRawBoundary;
      const normStart = resolved.normalizedRange.start + span.originalStart;
      const normEnd = resolved.normalizedRange.start + span.originalEnd;
      const mappedStart = boundary[normStart];
      const mappedEnd = boundary[normEnd];
      const rawRange = shrinkRangeExcludingBreaks(
        raw,
        mappedStart ?? located.start + span.originalStart,
        mappedEnd ?? located.end - (issue.originalText.length - span.originalEnd),
      );
      const writeSuggested = span.insertText;
      if (rawRange.start === rawRange.end && writeSuggested.length === 0) {
        setWrite('failed', 'no-change');
        return;
      }
      const expectedAfter = expectedAfterNormalized(
        freshSnapshot.normalizedText,
        resolved.normalizedRange,
        issue.suggestedText,
      );

      // 4. Send the one-shot write to the Background.
      let outcome:
        | { ok: true; textAfter: string }
        | {
            ok: false;
            errorCode:
              | 'range-mismatch'
              | 'no-wps-api'
              | 'write-failed'
              | 'verify-failed'
              | 'inject-failed'
              | 'target-ambiguous';
          };
      try {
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
        })) as unknown;
        if (!isBackgroundResponse(rawResponse) || !rawResponse.ok) {
          setWrite('uncertain', 'uncertain', '写入结果不明，已锁定继续写入。请直接核对公文。');
          return;
        }
        if (!('outcome' in rawResponse)) {
          setWrite('uncertain', 'uncertain', '写入结果不明，已锁定继续写入。请直接核对公文。');
          return;
        }
        outcome = rawResponse.outcome;
      } catch {
        setWrite('uncertain', 'uncertain', '写入结果不明，已锁定继续写入。请直接核对公文。');
        return;
      }

      if (!outcome.ok) {
        if (outcome.errorCode === 'verify-failed') {
          setWrite(
            'uncertain',
            'uncertain',
            '写入后无法确认结果，已锁定继续写入。请直接核对公文。',
          );
          return;
        }
        const mapped: WriteErrorCode =
          outcome.errorCode === 'range-mismatch'
            ? 'range-mismatch'
            : outcome.errorCode === 'write-failed'
              ? 'write-failed'
              : outcome.errorCode === 'inject-failed'
                ? 'inject-failed'
                : 'target-ambiguous';
        setWrite('failed', mapped);
        return;
      }

      // 5. Verify the re-read against the expected post-write text.
      const afterNormalized = normalizeLineEndings(outcome.textAfter).normalizedText;
      if (isWriteVerified(afterNormalized, expectedAfter)) {
        accepted = [...accepted, candidateIndex];
        const committed = await session.commitSnapshot(outcome.textAfter);
        const nextFingerprint = session.snapshot().fingerprint;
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

      // 6. Not verified: attempt a guarded restore (same range must still be
      //    the suggested text), else uncertain and lock further writes.
      try {
        const rawResponse = (await browser.runtime.sendMessage({
          type: 'docreview-write',
          request: {
            transactionId: createSecureRandomId(),
            phase: 'restore',
            rawStart: rawRange.start,
            rawEnd: rawRange.end,
            originalText: raw.slice(rawRange.start, rawRange.end),
            suggestedText: writeSuggested,
          },
        })) as unknown;
        if (isBackgroundResponse(rawResponse) && rawResponse.ok && 'outcome' in rawResponse) {
          const restored = rawResponse.outcome;
          if (restored.ok) {
            const restoredNormalized = normalizeLineEndings(
              restored.textAfter,
            ).normalizedText;
            if (isRestoreVerified(restoredNormalized, freshSnapshot.normalizedText)) {
              setWrite('restored', null, '写入未确认，已恢复原文。');
              return;
            }
          }
        }
      } catch {
        // fall through to uncertain
      }
      setWrite('uncertain', 'uncertain');
    }

    async function sendChat(userText: string): Promise<void> {
      const text = userText.trim();
      if (text.length === 0 || chatBusy || !keyPresent) return;
      const prior = chatTurns;
      chatTurns = [...chatTurns, { role: 'user', text }];
      chatBusy = true;
      chatError = null;
      render();
      const messages = buildChatWireMessages(
        session.snapshot().normalizedText,
        prior,
        text,
      );
      try {
        const raw = (await browser.runtime.sendMessage({
          type: 'docreview-chat',
          messages,
        })) as unknown;
        if (!isBackgroundResponse(raw)) {
          chatError = '对话失败，请重试。';
          return;
        }
        if (!raw.ok) {
          chatError = `${raw.error}${raw.detail !== undefined ? ` ${raw.detail}` : ''}`;
          return;
        }
        if (!('text' in raw) || typeof raw.text !== 'string') {
          chatError = '对话失败，请重试。';
          return;
        }
        chatTurns = [...chatTurns, { role: 'assistant', text: raw.text }];
      } catch {
        chatError = '对话失败，请检查网络后重试。';
      } finally {
        chatBusy = false;
        render();
      }
    }

    function toggleIgnore(candidateIndex: number): void {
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

    // Keep `mainWorldReady` current for subsequent re-reads.
    ctx.addEventListener(window, WPS_READ_READY_EVENT, () => {
      mainWorldReady = true;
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
        const pending = pendingFreshRead;
        pendingFreshRead = null;
        if (finalResult.ok) {
          pending.resolve({ ok: true, text: finalResult.text });
        } else {
          pending.resolve({ ok: false, errorCode: finalResult.errorCode });
        }
        return;
      }
      if (activeRequestId === null || finalResult.requestId !== activeRequestId) {
        return;
      }
      activeRequestId = null;
      if (finalResult.ok) {
        // acceptRawText is generation-guarded: a retry, close, or invalidation
        // that happened while the fingerprint was pending makes this commit a
        // no-op, so an older read can never overwrite a newer one.
        void session.acceptRawText(finalResult.text).then(
          () => render(),
          () => {
            session.markFailed('unknown');
            render();
          },
        );
      } else {
        session.markFailed(finalResult.errorCode);
        render();
      }
    });

    ctx.onInvalidated(() => {
      readGeneration += 1;
      resetReview();
      activeRequestId = null;
      session.invalidate('unknown');
      ui.remove();
    });

    ui.mount();
    render();
    void refreshKeyPresence();
    browser.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (!Object.hasOwn(changes, DEEPSEEK_KEY_STORAGE_KEY)) return;
      void refreshKeyPresence();
    });
    startRead();
  },
});
