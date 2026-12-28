/**
 * M2 MAIN-world reader (Chromium `world: 'MAIN'`, injected in every matching
 * frame of the approved OA and WPS origins). Runs beside the page and implements the
 * user-approved flat-registry flow:
 *
 * - every frame generates a secure `frameInstanceId` and announces directly to
 *   `window.top` (`frame-announce`); on `pagehide` it departs (`frame-depart`);
 * - the top frame keeps a fixed-capacity registry, waits a bounded quiet
 *   period, freezes the snapshot, reads its own local WPS branch, and posts
 *   `frame-read-request` to every registered frame (exact target origin);
 * - every frame replies with one `frame-read-result`; the top aggregates only
 *   after every branch completed and posts a single final `read-result` (and
 *   `document-invalidated` on detected lifecycle changes) to the Isolated
 *   coordinator.
 *
 * It performs no writes, no arbitrary WPS method forwarding, no network, no
 * storage, and no logging. Every `postMessage` uses an exact allowlisted
 * target origin (never `*`). Detected frame lifecycle changes immediately fail
 * active reads or invalidate published snapshots; undetected same-frame SPA
 * switches, renderer crashes without pagehide, and silent cross-origin
 * navigations are the user-approved M2 read-only residual risk.
 */

import { defineContentScript } from 'wxt/utils/define-content-script';
import {
  announceRetryDelayMs,
  announceTargetOrigins,
  departTargetOrigin,
  handleChildReadRequest,
  shouldAcceptAck,
  shouldAckAnnounce,
  shouldAnnounceToTop,
} from '../src/wps/announce-handshake';
import {
  ReadAggregator,
  type ReadOutcome,
} from '../src/wps/read-aggregator';
import type { ReadOutcomeErrorCode } from '../src/wps/read-protocol';
import { FrameRegistry } from '../src/wps/frame-registry';
import { OA_TOP_ORIGIN, WPS_READ_MATCHES } from '../src/wps/origins';
import {
  WPS_READ_READY_EVENT,
  createDocumentInvalidated,
  createFinalReadResultFail,
  createFinalReadResultOk,
  createFrameAck,
  createFrameAnnounce,
  createFrameDepart,
  createFrameReadRequest,
  isApprovedOrigin,
  parseFrameAck,
  parseFrameAnnounce,
  parseFrameDepart,
  parseFrameReadRequest,
  parseFrameReadResult,
  parseReadRequest,
} from '../src/wps/read-protocol';
import { RequestIdLedger } from '../src/wps/request-ledger';
import { createSecureRandomId } from '../src/wps/secure-id';
import { readActiveDocumentText } from '../src/wps/wps-read';

/** Bounded registration quiet period before the first snapshot is frozen. */
const QUIET_PERIOD_MS = 600;
/** Deadline for every branch of a read once dispatched. */
const READ_TIMEOUT_MS = 3000;

export default defineContentScript({
  matches: WPS_READ_MATCHES,
  runAt: 'document_idle',
  allFrames: true,
  world: 'MAIN',
  main() {
    const ownOrigin = window.location.origin;
    const isTopFrame = window === window.top;
    if (!isApprovedOrigin(ownOrigin) || (isTopFrame && ownOrigin !== OA_TOP_ORIGIN)) return;
    const ownInstanceId = createSecureRandomId();
    // The host may expose or replace the API after document_idle. Capture one
    // current reference per read, never a page-lifetime snapshot of the API.
    function readCurrentDocument(maxTextLength: number): ReturnType<typeof readActiveDocumentText> {
      try {
        return readActiveDocumentText((window as { WPSOpenApi?: unknown }).WPSOpenApi, maxTextLength);
      } catch {
        // A host getter can throw while its API is being initialized.
        return Promise.resolve({ ok: false, errorCode: 'unknown' });
      }
    }

    function postToTop(message: unknown, targetOrigin: string): void {
      const top = window.top;
      if (top === null) return;
      try {
        top.postMessage(message, targetOrigin);
      } catch {
        // Parent/top inaccessible or navigated: the browser drops the message.
      }
    }

    function postToSelf(message: unknown): void {
      try {
        window.postMessage(message, ownOrigin);
      } catch {
        // Browsers do not normally throw for a self-post; dropped otherwise.
      }
    }

    function postToFrame(target: object, message: unknown, targetOrigin: string): void {
      try {
        (target as Window).postMessage(message, targetOrigin);
      } catch {
        // Inaccessible or navigated target: the browser drops the message.
      }
    }

    if (!isTopFrame) {
      // --- Child frame -----------------------------------------------------
      const ledger = new RequestIdLedger();
      const top = window.top;
      // The top is always the OA top page, whose origin is the fixed
      // `OA_TOP_ORIGIN`; the child learns the same origin from the first ack
      // (event.origin is readable across approved origins). Announce and
      // pagehide therefore target that single exact origin only — never the
      // WPS origin — so the browser records no target-origin mismatch.
      let topOrigin: string | null = null;
      let acked = false;
      let announceTimer: number | null = null;
      let announceAttempt = 0;
      // Only an OA top can ever ack. Under any other top (portal, WPS opened
      // directly elsewhere) announcing would only log target-origin mismatches.
      const announceAllowed =
        top !== null && shouldAnnounceToTop(window.location.ancestorOrigins);

      const sendAnnounce = (): void => {
        for (const origin of announceTargetOrigins()) {
          postToTop(createFrameAnnounce(ownInstanceId), origin);
        }
      };
      const stopAnnouncing = (): void => {
        if (announceTimer !== null) {
          clearTimeout(announceTimer);
          announceTimer = null;
        }
      };
      const scheduleAnnounce = (): void => {
        stopAnnouncing();
        if (acked) return;
        announceTimer = setTimeout(() => {
          announceTimer = null;
          if (acked) return;
          sendAnnounce();
          announceAttempt += 1;
          scheduleAnnounce();
        }, announceRetryDelayMs(announceAttempt));
      };
      /** (Re)start: announce now, fast window first, then back off. */
      const restartAnnouncing = (): void => {
        if (!announceAllowed || acked) return;
        announceAttempt = 0;
        sendAnnounce();
        scheduleAnnounce();
      };

      if (announceAllowed) {
        // Re-announce until acked so a child that runs before the top's
        // listener is installed is not lost: ~10 s at 250 ms, then backing
        // off to a slow steady cadence (hidden tabs are throttled further by
        // the browser). Becoming visible restarts the fast window.
        restartAnnouncing();
        document.addEventListener('visibilitychange', () => {
          if (document.hidden) stopAnnouncing();
          else restartAnnouncing();
        });
        window.addEventListener('pagehide', () => {
          stopAnnouncing();
          postToTop(createFrameDepart(ownInstanceId), departTargetOrigin(topOrigin));
        });
      }

      window.addEventListener('message', (event: MessageEvent) => {
        if (event.source !== window.top) return;
        if (event.origin !== OA_TOP_ORIGIN) return;

        const ack = parseFrameAck(event.data);
        if (ack !== null) {
          if (
            !shouldAcceptAck({
              eventSourceIsTop: event.source === window.top,
              eventOrigin: event.origin,
              ackFrameInstanceId: ack.frameInstanceId,
              ownFrameInstanceId: ownInstanceId,
            })
          ) {
            return;
          }
          topOrigin = event.origin;
          acked = true;
          stopAnnouncing();
          return;
        }

        const request = parseFrameReadRequest(event.data);
        if (request === null) return;
        // The reply origin is captured per request; a later request can never
        // redirect an older in-flight reply.
        handleChildReadRequest({
          request,
          responseOrigin: event.origin,
          frameInstanceId: ownInstanceId,
          ledger,
          read: readCurrentDocument,
          postToTop,
        });
      });

      document.documentElement.setAttribute('data-docreview-wps-ready', '1');
      window.dispatchEvent(new CustomEvent(WPS_READ_READY_EVENT));
      return;
    }

    // --- Top frame: registry + read orchestration --------------------------
    const registry = new FrameRegistry();
    const aggregator = new ReadAggregator();
    const ledger = new RequestIdLedger();
    // The top frame is always a branch; register it locally.
    registry.announce(window, ownInstanceId, ownOrigin);

    let activeRequestId: string | null = null;
    let settleTimer: number | null = null;
    let quietTimer: number | null = null;
    let hasReadySnapshot = false;
    // Only a completed successful read proves this registry epoch settled.
    // This caches topology readiness, never document text or a read result.
    let settledRegistryEpoch: number | null = null;

    function clearTimers(): void {
      if (settleTimer !== null) {
        clearTimeout(settleTimer);
        settleTimer = null;
      }
      if (quietTimer !== null) {
        clearTimeout(quietTimer);
        quietTimer = null;
      }
    }

    function finishRead(requestId: string, outcome: ReadOutcome, completedEpoch: number | null): void {
      if (activeRequestId !== requestId) return;
      clearTimers();
      activeRequestId = null;
      aggregator.clear();
      if (outcome.status === 'ready') {
        settledRegistryEpoch = completedEpoch;
        hasReadySnapshot = true;
        postToSelf(createFinalReadResultOk(requestId, outcome.text));
      } else {
        settledRegistryEpoch = null;
        postToSelf(createFinalReadResultFail(requestId, outcome.errorCode));
      }
    }

    /** Fails any in-flight read (quiet or frozen) with the given code. */
    function failActiveRead(errorCode: ReadOutcomeErrorCode): void {
      if (activeRequestId === null) return;
      clearTimers();
      const requestId = activeRequestId;
      activeRequestId = null;
      aggregator.clear();
      hasReadySnapshot = false;
      settledRegistryEpoch = null;
      postToSelf(createFinalReadResultFail(requestId, errorCode));
    }

    /** Invalidates a published ready snapshot, if any. */
    function invalidateReadySnapshot(): void {
      if (!hasReadySnapshot) return;
      hasReadySnapshot = false;
      postToSelf(createDocumentInvalidated());
    }

    /**
     * Registry changed. Once registry capacity is latched, no aggregation can
     * ever be trusted again: fail any active read and invalidate any published
     * snapshot with `capacity-exhausted`. Otherwise, if a read is frozen on an
     * older epoch, fail it closed with `document-changed`; if a ready snapshot
     * was published, invalidate it so the Isolated coordinator drops it.
     */
    function onRegistryChanged(): void {
      settledRegistryEpoch = null;
      if (registry.isCapacityExhausted) {
        failActiveRead('capacity-exhausted');
        invalidateReadySnapshot();
        return;
      }
      const frozenEpoch = aggregator.frozenEpoch;
      if (
        aggregator.isActive &&
        frozenEpoch !== null &&
        registry.currentEpoch !== frozenEpoch
      ) {
        failActiveRead('document-changed');
        return;
      }
      invalidateReadySnapshot();
    }

    function maybeSettleWhenComplete(requestId: string): void {
      if (activeRequestId !== requestId) return;
      if (!aggregator.isActive || !aggregator.isComplete) return;
      const epoch = aggregator.frozenEpoch;
      const outcome = aggregator.settleWhenComplete();
      if (outcome !== null) finishRead(requestId, outcome, epoch);
    }

    function settleAtDeadline(requestId: string): void {
      settleTimer = null;
      if (activeRequestId !== requestId) return;
      const epoch = aggregator.frozenEpoch;
      const outcome = aggregator.settleAtDeadline();
      if (outcome !== null) finishRead(requestId, outcome, epoch);
    }

    // OA can replace the preview iframe and its nested editor without a
    // matching departure reaching the top. Only retire a detached proxy
    // before freezing a NEW read. Never drop a silent branch from a read.
    function reconcileDetachedFrames(): void {
      for (const entry of registry.snapshot()) {
        if (entry.source === window) continue;
        const child = entry.source as Window;
        try {
          if (child.closed !== true || child.parent !== null) continue;
        } catch {
          // An inaccessible proxy is still a required branch.
          continue;
        }
        if (registry.depart(entry.source, entry.instanceId) === 'departed') onRegistryChanged();
      }
    }

    function dispatchRead(requestId: string, maxTextLength: number): void {
      if (activeRequestId !== requestId) return;
      quietTimer = null;
      const epoch = registry.currentEpoch;
      const snapshot = registry.snapshot();
      aggregator.start(
        requestId,
        epoch,
        snapshot.map((entry) => ({
          source: entry.source,
          instanceId: entry.instanceId,
          origin: entry.origin,
        })),
      );

      // Local branch (this top frame).
      void readCurrentDocument(maxTextLength).then((attempt) => {
        aggregator.receive({
          source: window,
          origin: ownOrigin,
          instanceId: ownInstanceId,
          requestId,
          ok: attempt.ok,
          text: attempt.ok ? attempt.text : undefined,
          errorCode: attempt.ok ? undefined : attempt.errorCode,
        });
        maybeSettleWhenComplete(requestId);
      });

      // Dispatch to every registered frame except this one (exact origins).
      for (const entry of snapshot) {
        if (entry.source === window) continue;
        const target = entry.source as Window;
        try {
          target.postMessage(
            createFrameReadRequest(requestId, entry.instanceId, maxTextLength),
            entry.origin,
          );
        } catch {
          // Inaccessible or navigated frame: its branch stays pending, so the
          // read fails closed at the deadline.
        }
      }

      settleTimer = setTimeout(() => settleAtDeadline(requestId), READ_TIMEOUT_MS);
    }

    function onReadRequest(requestId: string, maxTextLength: number): void {
      // A new read supersedes any in-flight read: the Isolated coordinator has
      // already abandoned the previous requestId (it rendered a fresh session),
      // so clearing the old aggregation prevents a stale read from ever being
      // published or blocking the new one.
      if (activeRequestId !== null) {
        clearTimers();
        aggregator.clear();
        activeRequestId = null;
      }
      // Registry capacity latched: every later read fails immediately.
      if (registry.isCapacityExhausted) {
        postToSelf(createFinalReadResultFail(requestId, 'capacity-exhausted'));
        return;
      }
      const record = ledger.record(requestId);
      if (record === 'duplicate') return; // replay rejected
      activeRequestId = requestId;
      hasReadySnapshot = false;
      if (record === 'capacity-exhausted') {
        activeRequestId = null;
        postToSelf(createFinalReadResultFail(requestId, 'read-limit-exceeded'));
        return;
      }
      reconcileDetachedFrames();
      // After a successful read in this unchanged registry, dispatch a NEW
      // read immediately. Every branch still re-reads and all result/epoch
      // guards apply. First reads and topology changes keep the quiet period;
      // an announce after freezing still invalidates the read or ready result.
      if (settledRegistryEpoch === registry.currentEpoch) {
        dispatchRead(requestId, maxTextLength);
      } else {
        quietTimer = setTimeout(
          () => dispatchRead(requestId, maxTextLength),
          QUIET_PERIOD_MS,
        );
      }
    }

    window.addEventListener('message', (event: MessageEvent) => {
      if (event.source === null) return;
      const data: unknown = event.data;
      if (typeof data !== 'object' || data === null) return;
      const ns = Object.getOwnPropertyDescriptor(data, 'ns');
      if (ns === undefined || ns.value !== 'docreview') return;
      const source = event.source as object;
      if (!isApprovedOrigin(event.origin)) return;

      const announce = parseFrameAnnounce(event.data);
      if (announce !== null) {
        const change = registry.announce(
          source,
          announce.frameInstanceId,
          event.origin,
        );
        // Ack only a real registration; a capacity/unapproved rejection is
        // never acked so the child keeps retrying (and is never misled into
        // believing it registered).
        if (shouldAckAnnounce(change)) {
          postToFrame(
            source,
            createFrameAck(announce.frameInstanceId),
            event.origin,
          );
        }
        if (change !== 'duplicate') onRegistryChanged();
        return;
      }

      const depart = parseFrameDepart(event.data);
      if (depart !== null) {
        const change = registry.depart(source, depart.frameInstanceId);
        if (change !== 'duplicate') onRegistryChanged();
        return;
      }

      const readRequest = parseReadRequest(event.data);
      if (readRequest !== null) {
        if (event.source === window && event.origin === ownOrigin) {
          onReadRequest(readRequest.requestId, readRequest.maxTextLength);
        }
        return;
      }

      const frameResult = parseFrameReadResult(event.data);
      if (frameResult !== null) {
        const recorded = aggregator.receive({
          source,
          origin: event.origin,
          instanceId: frameResult.frameInstanceId,
          requestId: frameResult.requestId,
          ok: frameResult.ok,
          text: frameResult.ok ? frameResult.text : undefined,
          errorCode: frameResult.ok ? undefined : frameResult.errorCode,
        });
        if (recorded) maybeSettleWhenComplete(frameResult.requestId);
      }
    });

    document.documentElement.setAttribute('data-docreview-wps-ready', '1');
    window.dispatchEvent(new CustomEvent(WPS_READ_READY_EVENT));
  },
});
