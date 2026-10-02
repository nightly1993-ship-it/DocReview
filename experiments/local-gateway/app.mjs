/**
 * M3a Gateway application core: request handling with injected config.
 * processRequest returns a plain { status, body } pair so it is testable
 * without real sockets; experiments/local-gateway/server.mjs bridges this to
 * node:http.
 * Fail-closed: auth, limits, concurrency, rate limiting, and Schema validation
 * all reject before any payload is echoed.
 */

import {
  errorBody,
  statusForCode,
  GATEWAY_HEALTH_PATH,
  GATEWAY_REVIEW_PATH,
  MAX_INFLIGHT_REVIEWS,
  MIN_GATEWAY_TOKEN_LENGTH,
  RATE_LIMIT_MAX_PER_WINDOW,
  RATE_LIMIT_WINDOW_MS,
} from './constants.mjs';
import { isTokenValid, parseReviewBody } from './validate.mjs';
import { createSlidingWindowLimiter } from './rate-limit.mjs';
import { createLiveUpstream, mockReviewResponse } from './upstream.mjs';
import { validateGatewayResponse } from './schema.mjs';

/**
 * Creates the Gateway application with mutable in-flight/rate state.
 * - token: shared secret, must be a string of at least 32 characters.
 * - mode: 'mock' (default, no outbound network) or 'live'.
 * - upstreamTransport: injected transport used in live mode (production uses
 *   node:https; tests inject a fake). Ignored in mock mode.
 * - nowMs: injectable clock for rate limiting (tests).
 */
export function createGatewayApp({
  token,
  mode = 'mock',
  upstreamTransport,
  nowMs = () => Date.now(),
}) {
  if (typeof token !== 'string' || token.length < MIN_GATEWAY_TOKEN_LENGTH) {
    throw new Error(
      `DOCREVIEW_GATEWAY_TOKEN must be a string of at least ${MIN_GATEWAY_TOKEN_LENGTH} characters`,
    );
  }
  if (mode !== 'mock' && mode !== 'live') {
    throw new Error('DOCREVIEW_GATEWAY_MODE must be "mock" or "live"');
  }

  const liveUpstream = mode === 'live' ? createLiveUpstream(upstreamTransport) : null;
  const limiter = createSlidingWindowLimiter({
    windowMs: RATE_LIMIT_WINDOW_MS,
    max: RATE_LIMIT_MAX_PER_WINDOW,
    nowMs,
  });
  let inFlight = 0;

  return {
    async processRequest({ method, url, headers, rawBody }) {
      const pathname = (url ?? '/').split('?')[0];

      if (method === 'GET' && pathname === GATEWAY_HEALTH_PATH) {
        return { status: 200, body: JSON.stringify({ ok: true }) };
      }

      if (method !== 'POST' || pathname !== GATEWAY_REVIEW_PATH) {
        return { status: statusForCode('not-found'), body: errorBody('not-found') };
      }

      if (!isTokenValid(headers?.authorization, token)) {
        return { status: statusForCode('unauthorized'), body: errorBody('unauthorized') };
      }

      if (!limiter.tryAcquire()) {
        return { status: statusForCode('rate-limited'), body: errorBody('rate-limited') };
      }

      if (inFlight >= MAX_INFLIGHT_REVIEWS) {
        return { status: statusForCode('busy'), body: errorBody('busy') };
      }

      const parsed = parseReviewBody(rawBody);
      if (!parsed.ok) {
        return {
          status: statusForCode(parsed.code),
          body: errorBody(parsed.code),
        };
      }

      const request = parsed.value;
      inFlight += 1;
      try {
        if (mode === 'live') {
          const upstream = await liveUpstream({ text: request.text });
          if (!upstream.ok) {
            return {
              status: statusForCode(upstream.error),
              body: errorBody(upstream.error),
            };
          }
          const candidate = upstream.value;
          // Overwrite the untrusted model requestId with the inbound id before
          // Schema validation; the model requestId is never trusted.
          if (
            candidate !== null &&
            typeof candidate === 'object' &&
            !Array.isArray(candidate)
          ) {
            candidate.requestId = request.requestId;
          }
          const validated = validateGatewayResponse(candidate);
          if (!validated.ok) {
            return { status: statusForCode('schema-invalid'), body: errorBody('schema-invalid') };
          }
          return { status: 200, body: JSON.stringify(validated.value) };
        }

        // mock mode: deterministic Schema-valid response, validated anyway.
        const value = mockReviewResponse(request.requestId, request.text);
        const validated = validateGatewayResponse(value);
        if (!validated.ok) {
          return { status: statusForCode('schema-invalid'), body: errorBody('schema-invalid') };
        }
        return { status: 200, body: JSON.stringify(validated.value) };
      } finally {
        inFlight -= 1;
      }
    },
  };
}
