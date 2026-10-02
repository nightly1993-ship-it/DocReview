/**
 * M2 announce-handshake decisions and per-request child response routing.
 *
 * These are pure, testable seams for the flat-registry registration handshake
 * and the child-frame read responses:
 *
 * - `shouldAckAnnounce`: the top acks a `frame-announce` only when the frame
 *   is actually registered, replaced, or already known (`duplicate`). A
 *   capacity or unapproved rejection is never acked, so a child keeps
 *   retrying on a bounded, backing-off schedule (or, for unapproved, is never
 *   registered).
 * - `shouldAnnounceToTop` / `announceRetryDelayMs`: a child only announces
 *   when the top-level origin is the OA top (or unknown), and re-announces on
 *   a fast-then-slow schedule instead of a fixed 250 ms forever.
 * - `shouldAcceptAck`: a child accepts a `frame-ack` only when it comes from
 *   `window.top`, from an approved origin, and names this frame's own
 *   instance id.
 * - `handleChildReadRequest`: binds each `frame-read-request` to the exact
 *   origin captured from that event (`responseOrigin`). The capacity failure
 *   and the asynchronous read reply both post to that captured origin, so a
 *   later request can never redirect an older in-flight reply.
 *
 * The module is pure: no window, document, timers, storage, network, or WPS
 * access.
 */

import type { RegistryChange } from './frame-registry';
import {
  OA_TOP_ORIGIN,
  createFrameReadResultFail,
  createFrameReadResultOk,
  isApprovedOrigin,
  type FrameReadRequest,
  type FrameReadResult,
  type WpsReadErrorCode,
} from './read-protocol';
import type { RequestIdLedger } from './request-ledger';
import type { WpsReadAttempt } from './wps-read';

/**
 * Origins a child frame targets for its `frame-announce`. Always exactly the
 * fixed OA top origin; never the WPS origin, so the browser never logs a
 * target-origin mismatch for a recipient top that lives on the OA origin.
 */
export function announceTargetOrigins(): readonly string[] {
  return [OA_TOP_ORIGIN];
}

/**
 * Child-side top-origin gate. Chromium exposes the ancestor chain through
 * `location.ancestorOrigins`; its last entry is the top-level origin. When the
 * top is known and is not the OA top (e.g. the WPS editor opened under a
 * portal or another host), no OA registry can ever ack, and every announce
 * would only produce a target-origin mismatch — so the child stays silent.
 * When the chain is unavailable the child falls back to announcing.
 */
export function shouldAnnounceToTop(
  ancestorOrigins: ArrayLike<string> | null | undefined,
): boolean {
  if (ancestorOrigins === null || ancestorOrigins === undefined) return true;
  if (ancestorOrigins.length === 0) return true;
  return ancestorOrigins[ancestorOrigins.length - 1] === OA_TOP_ORIGIN;
}

/** Fast re-announce cadence while the OA top may still be initialising. */
export const ANNOUNCE_RETRY_MS = 250;
/** Fast attempts (~10 s) before backing off. */
export const ANNOUNCE_FAST_ATTEMPTS = 40;
/** Slow steady cadence once backed off; retries pause while the page is hidden. */
export const ANNOUNCE_RETRY_MAX_MS = 4_000;

/**
 * Delay before re-announce number `attempt` (0-based, counted since the last
 * (re)start). A fast window absorbs a late-initialising OA top; afterwards the
 * delay doubles up to a slow steady cadence. Retries never stop for good while
 * the page is visible (a rejected or late frame can still register), and the
 * caller pauses them while hidden and restarts the fast window on visibility.
 */
export function announceRetryDelayMs(attempt: number): number {
  if (!Number.isFinite(attempt) || attempt < ANNOUNCE_FAST_ATTEMPTS) {
    return ANNOUNCE_RETRY_MS;
  }
  const doublings = Math.min(attempt - ANNOUNCE_FAST_ATTEMPTS + 1, 8);
  return Math.min(ANNOUNCE_RETRY_MS * 2 ** doublings, ANNOUNCE_RETRY_MAX_MS);
}

/**
 * Origin a child frame targets for its `frame-depart` on pagehide. Uses the
 * captured top origin (the origin of the ack) when known, otherwise the fixed
 * OA top origin. The result is always one exact origin, never a probe loop.
 */
export function departTargetOrigin(capturedTopOrigin: string | null): string {
  return capturedTopOrigin ?? OA_TOP_ORIGIN;
}

/**
 * Top-side: whether a registration outcome warrants a `frame-ack`. Only a
 * real registration (`registered`/`replaced`) or an already-known instance
 * (`duplicate`) is acked; `rejected-capacity`/`rejected-unapproved` are never
 * acked so a rejected frame is never told it registered successfully.
 */
export function shouldAckAnnounce(change: RegistryChange): boolean {
  return (
    change === 'registered' ||
    change === 'replaced' ||
    change === 'duplicate'
  );
}

export interface AcceptAckParams {
  eventSourceIsTop: boolean;
  eventOrigin: string;
  ackFrameInstanceId: string;
  ownFrameInstanceId: string;
}

/**
 * Child-side: a child accepts a `frame-ack` only when it originates from
 * `window.top`, from an approved origin, and names this frame's own instance.
 */
export function shouldAcceptAck(params: AcceptAckParams): boolean {
  if (!params.eventSourceIsTop) return false;
  if (!isApprovedOrigin(params.eventOrigin)) return false;
  return params.ackFrameInstanceId === params.ownFrameInstanceId;
}

export interface ChildReadHandlerParams {
  request: FrameReadRequest;
  /** Exact origin captured from this request's event; never shared/overwritten. */
  responseOrigin: string;
  frameInstanceId: string;
  ledger: RequestIdLedger;
  read: (maxTextLength: number) => Promise<WpsReadAttempt>;
  postToTop: (message: FrameReadResult, targetOrigin: string) => void;
}

/**
 * Child-side: handles one validated `frame-read-request`. The request must
 * name this frame's own instance. The request id is recorded once in the
 * ledger (replays rejected, full ledger fails closed with
 * `read-limit-exceeded`). Both the immediate capacity failure and the async
 * read reply are posted to the captured `responseOrigin`, never to a shared
 * mutable origin.
 */
export function handleChildReadRequest(params: ChildReadHandlerParams): void {
  const { request, responseOrigin, frameInstanceId, ledger, read, postToTop } =
    params;
  if (request.frameInstanceId !== frameInstanceId) return;
  const record = ledger.record(request.requestId);
  if (record === 'duplicate') return; // replay rejected
  if (record === 'capacity-exhausted') {
    postToTop(
      createFrameReadResultFail(
        request.requestId,
        frameInstanceId,
        'read-limit-exceeded',
      ),
      responseOrigin,
    );
    return;
  }
  void read(request.maxTextLength).then((attempt: WpsReadAttempt) => {
    const message: FrameReadResult = attempt.ok
      ? createFrameReadResultOk(request.requestId, frameInstanceId, attempt.text)
      : createFrameReadResultFail(
          request.requestId,
          frameInstanceId,
          attempt.errorCode as WpsReadErrorCode,
        );
    postToTop(message, responseOrigin);
  });
}
