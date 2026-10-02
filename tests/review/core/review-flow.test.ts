import { describe, expect, it } from 'vitest';

import type { DocumentSessionId, RequestId } from '../../../src/domain/review';
import type { DocumentSessionSnapshot } from '../../../src/document/document-session';
import type { ValidatedGatewayResponse } from '../../../src/review/gateway/gateway-schema';
import {
  applyBackgroundError,
  initialReview,
  onResponseArrived,
  onValidationSucceeded,
  startReviewFlow,
} from '../../../src/review/core/review-flow';

const requestId = 'req-1' as RequestId;
const sessionId = 'session-1' as DocumentSessionId;
const fingerprint = 'sha256:abc';

function sessionSnapshot(
  overrides: Partial<DocumentSessionSnapshot> = {},
): DocumentSessionSnapshot {
  return {
    id: sessionId,
    status: 'ready',
    rawText: '测试正文',
    normalizedText: '测试正文',
    fingerprint,
    charCount: 4,
    preview: '测试正文',
    errorCode: null,
    ...overrides,
  };
}

function validatedResponse(rid: string = requestId): ValidatedGatewayResponse {
  return { schemaVersion: 1, requestId: rid, issues: [] };
}

describe('review-flow reducer wiring', () => {
  it('starts a review and records the local identity', () => {
    const state = startReviewFlow(initialReview(), sessionSnapshot(), requestId);
    expect(state.status).toBe('requesting');
    expect(state.identity?.requestId).toBe(requestId);
    expect(state.identity?.documentSessionId).toBe(sessionId);
    expect(state.identity?.sourceFingerprint).toBe(fingerprint);
  });

  it('reaches ready only when all three identity guards match', () => {
    let state = startReviewFlow(initialReview(), sessionSnapshot(), requestId);
    state = onResponseArrived(state, requestId);
    state = onValidationSucceeded(state, validatedResponse(), sessionSnapshot());
    expect(state.status).toBe('ready');
  });

  it('goes stale when the document session changed during the request', () => {
    let state = startReviewFlow(initialReview(), sessionSnapshot(), requestId);
    state = onResponseArrived(state, requestId);
    state = onValidationSucceeded(
      state,
      validatedResponse(),
      sessionSnapshot({ id: 'session-2' as DocumentSessionId }),
    );
    expect(state.status).toBe('stale');
    expect(state.staleReason).toBe('document-changed');
  });

  it('goes stale when the source fingerprint changed during the request', () => {
    let state = startReviewFlow(initialReview(), sessionSnapshot(), requestId);
    state = onResponseArrived(state, requestId);
    state = onValidationSucceeded(
      state,
      validatedResponse(),
      sessionSnapshot({ fingerprint: 'sha256:other' }),
    );
    expect(state.status).toBe('stale');
    expect(state.staleReason).toBe('source-changed');
  });

  it('maps schema-invalid failures through validating to failed(schema-invalid)', () => {
    const started = startReviewFlow(initialReview(), sessionSnapshot(), requestId);
    const state = applyBackgroundError(started, 'schema-invalid', requestId);
    expect(state.status).toBe('failed');
    expect(state.failureReason).toBe('schema-invalid');
  });

  it('maps transport/upstream failures to failed(gateway-failed)', () => {
    const started = startReviewFlow(initialReview(), sessionSnapshot(), requestId);
    const state = applyBackgroundError(started, 'upstream-failed', requestId);
    expect(state.status).toBe('failed');
    expect(state.failureReason).toBe('gateway-failed');
  });

  it('keeps a watchdog timeout terminal when the same response arrives late', () => {
    let state = startReviewFlow(initialReview(), sessionSnapshot(), requestId);
    state = applyBackgroundError(state, 'timeout', requestId);
    expect(state.status).toBe('failed');
    expect(state.failureReason).toBe('gateway-failed');

    state = onResponseArrived(state, requestId);
    expect(state.status).toBe('failed');
  });

  it('discards a response whose requestId does not match', () => {
    let state = startReviewFlow(initialReview(), sessionSnapshot(), requestId);
    state = onResponseArrived(state, 'req-other' as RequestId);
    expect(state.status).toBe('requesting');
  });

  it('supersedes an active review when a new one starts', () => {
    let state = startReviewFlow(initialReview(), sessionSnapshot(), requestId);
    state = onResponseArrived(state, requestId);
    state = startReviewFlow(state, sessionSnapshot(), 'req-2' as RequestId);
    expect(state.status).toBe('requesting');
    expect(state.identity?.requestId).toBe('req-2');
  });
});
