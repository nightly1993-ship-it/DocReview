/**
 * In-memory fake for the approved Gateway request/response seam (M1).
 * It performs no network, fetch, storage, browser, or timer calls. Responses
 * are returned as raw `unknown` values so the caller must still run them
 * through validateGatewayResponse. Requests are recorded without mutation and
 * never contain local session/document/fingerprint identifiers.
 */

import type { GatewayReviewRequest } from '../../review/gateway/gateway-contract';

export interface FakeReviewGatewayOptions {
  /**
   * FIFO queue of raw unknown responses. Each request resolves the next entry.
   * When the queue is exhausted, request resolves undefined.
   */
  responses?: readonly unknown[];
  /** When true, the next request rejects (simulates a Gateway failure). */
  failNext?: boolean;
}

export interface FakeReviewGateway {
  request(payload: GatewayReviewRequest): Promise<unknown>;
  /** Frozen copies of every submitted request. */
  recordedRequests(): readonly GatewayReviewRequest[];
  responsesRemaining(): number;
}

export function createFakeReviewGateway(
  options: FakeReviewGatewayOptions = {},
): FakeReviewGateway {
  const queue: unknown[] = [...(options.responses ?? [])];
  const recorded: GatewayReviewRequest[] = [];
  let failNext = options.failNext ?? false;

  return {
    async request(payload) {
      // Record exactly the four DTO fields. Never spread the payload so that
      // runtime extra fields (session/document/fingerprint/OA URL) cannot leak
      // into the safety allowlist.
      recorded.push(
        Object.freeze({
          requestId: payload.requestId,
          text: payload.text,
          profile: payload.profile,
          locale: payload.locale,
        }),
      );
      if (failNext) {
        failNext = false;
        throw new Error('fake gateway failure');
      }
      return queue.shift();
    },

    recordedRequests() {
      return recorded.map((request) => ({ ...request }));
    },

    responsesRemaining() {
      return queue.length;
    },
  };
}
