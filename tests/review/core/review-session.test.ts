import { describe, expect, it } from 'vitest';

import type { DocumentSessionId, RequestId } from '../../../src/domain/review';
import {
  initialReviewSessionState,
  reduceReviewSession,
} from '../../../src/review/core/review-session';

const requestA = 'req-a' as RequestId;
const requestB = 'req-b' as RequestId;
const sessionA = 'session-a' as DocumentSessionId;
const sessionB = 'session-b' as DocumentSessionId;
const fingerprintA = 'sha256:aaaa';
const fingerprintB = 'sha256:bbbb';

function identity(
  requestId: RequestId,
  documentSessionId: DocumentSessionId,
  sourceFingerprint: string,
) {
  return { requestId, documentSessionId, sourceFingerprint };
}

function started(
  requestId = requestA,
  documentSessionId = sessionA,
  sourceFingerprint = fingerprintA,
) {
  return reduceReviewSession(initialReviewSessionState, {
    type: 'START_REVIEW',
    identity: identity(requestId, documentSessionId, sourceFingerprint),
  }).state;
}

function validating(
  requestId = requestA,
  documentSessionId = sessionA,
  sourceFingerprint = fingerprintA,
) {
  return reduceReviewSession(started(requestId, documentSessionId, sourceFingerprint), {
    type: 'RESPONSE_ARRIVED',
    requestId,
  }).state;
}

describe('START_REVIEW', () => {
  it('starts a review from idle into requesting without a disposition', () => {
    const result = reduceReviewSession(initialReviewSessionState, {
      type: 'START_REVIEW',
      identity: identity(requestA, sessionA, fingerprintA),
    });
    expect(result.state.status).toBe('requesting');
    expect(result.state.identity?.requestId).toBe(requestA);
    expect(result.state.identity?.documentSessionId).toBe(sessionA);
    expect(result.state.identity?.sourceFingerprint).toBe(fingerprintA);
    expect(result.disposition).toBeUndefined();
  });

  it('supersedes a prior active request', () => {
    const state = started();
    const result = reduceReviewSession(state, {
      type: 'START_REVIEW',
      identity: identity(requestB, sessionA, fingerprintA),
    });
    expect(result.state.status).toBe('requesting');
    expect(result.state.identity?.requestId).toBe(requestB);
    expect(result.disposition).toBe('superseded');
  });
});

describe('RESPONSE_ARRIVED', () => {
  it('moves to validating when the response matches the current request', () => {
    const result = reduceReviewSession(started(), {
      type: 'RESPONSE_ARRIVED',
      requestId: requestA,
    });
    expect(result.state.status).toBe('validating');
    expect(result.disposition).toBeUndefined();
  });

  it('discards a response whose request id does not match', () => {
    const state = started();
    const result = reduceReviewSession(state, {
      type: 'RESPONSE_ARRIVED',
      requestId: requestB,
    });
    expect(result.state).toBe(state);
    expect(result.disposition).toBe('discarded');
  });
});

describe('REQUEST_FAILED', () => {
  it('fails with gateway-failed when the matching request fails', () => {
    const result = reduceReviewSession(started(), {
      type: 'REQUEST_FAILED',
      requestId: requestA,
    });
    expect(result.state.status).toBe('failed');
    expect(result.state.failureReason).toBe('gateway-failed');
  });

  it('discards a request failure for an unrelated request', () => {
    const state = started();
    const result = reduceReviewSession(state, {
      type: 'REQUEST_FAILED',
      requestId: requestB,
    });
    expect(result.state).toBe(state);
    expect(result.disposition).toBe('discarded');
  });
});

describe('VALIDATION_FAILED', () => {
  it('fails with schema-invalid when validation fails for the matching request', () => {
    const result = reduceReviewSession(validating(), {
      type: 'VALIDATION_FAILED',
      requestId: requestA,
    });
    expect(result.state.status).toBe('failed');
    expect(result.state.failureReason).toBe('schema-invalid');
  });

  it('discards validation failure for an unrelated request', () => {
    const state = validating();
    const result = reduceReviewSession(state, {
      type: 'VALIDATION_FAILED',
      requestId: requestB,
    });
    expect(result.state).toBe(state);
    expect(result.disposition).toBe('discarded');
  });
});

describe('VALIDATION_SUCCEEDED ready gate', () => {
  it('reaches ready only when all three identities match', () => {
    const result = reduceReviewSession(validating(), {
      type: 'VALIDATION_SUCCEEDED',
      responseRequestId: requestA,
      documentSessionId: sessionA,
      fingerprint: fingerprintA,
    });
    expect(result.state.status).toBe('ready');
    expect(result.state.identity?.requestId).toBe(requestA);
  });

  it('discards validation success when the response request id mismatches', () => {
    const state = validating();
    const result = reduceReviewSession(state, {
      type: 'VALIDATION_SUCCEEDED',
      responseRequestId: requestB,
      documentSessionId: sessionA,
      fingerprint: fingerprintA,
    });
    expect(result.state).toBe(state);
    expect(result.disposition).toBe('discarded');
  });

  it('goes stale on document-session mismatch at validation', () => {
    const result = reduceReviewSession(validating(), {
      type: 'VALIDATION_SUCCEEDED',
      responseRequestId: requestA,
      documentSessionId: sessionB,
      fingerprint: fingerprintA,
    });
    expect(result.state.status).toBe('stale');
    expect(result.state.staleReason).toBe('document-changed');
  });

  it('goes stale on fingerprint mismatch at validation', () => {
    const result = reduceReviewSession(validating(), {
      type: 'VALIDATION_SUCCEEDED',
      responseRequestId: requestA,
      documentSessionId: sessionA,
      fingerprint: fingerprintB,
    });
    expect(result.state.status).toBe('stale');
    expect(result.state.staleReason).toBe('source-changed');
  });

  it('does not accept validation success before a response arrived', () => {
    const state = started();
    const result = reduceReviewSession(state, {
      type: 'VALIDATION_SUCCEEDED',
      responseRequestId: requestA,
      documentSessionId: sessionA,
      fingerprint: fingerprintA,
    });
    expect(result.state).toBe(state);
    expect(result.disposition).toBe('discarded');
  });
});

describe('SOURCE_OBSERVED', () => {
  it('goes stale on document-session mismatch', () => {
    const result = reduceReviewSession(started(), {
      type: 'SOURCE_OBSERVED',
      documentSessionId: sessionB,
      fingerprint: fingerprintA,
    });
    expect(result.state.status).toBe('stale');
    expect(result.state.staleReason).toBe('document-changed');
  });

  it('goes stale on fingerprint mismatch', () => {
    const result = reduceReviewSession(started(), {
      type: 'SOURCE_OBSERVED',
      documentSessionId: sessionA,
      fingerprint: fingerprintB,
    });
    expect(result.state.status).toBe('stale');
    expect(result.state.staleReason).toBe('source-changed');
  });

  it('keeps the state when a source observation matches', () => {
    const state = started();
    const result = reduceReviewSession(state, {
      type: 'SOURCE_OBSERVED',
      documentSessionId: sessionA,
      fingerprint: fingerprintA,
    });
    expect(result.state).toBe(state);
  });
});

describe('supersede and terminal behavior', () => {
  it('discards a late response for A without changing B', () => {
    const state = reduceReviewSession(started(), {
      type: 'START_REVIEW',
      identity: identity(requestB, sessionA, fingerprintA),
    }).state;
    const result = reduceReviewSession(state, {
      type: 'RESPONSE_ARRIVED',
      requestId: requestA,
    });
    expect(result.state).toBe(state);
    expect(result.state.identity?.requestId).toBe(requestB);
    expect(result.disposition).toBe('discarded');
  });

  it('ignores duplicate events in a ready state', () => {
    const ready = reduceReviewSession(validating(), {
      type: 'VALIDATION_SUCCEEDED',
      responseRequestId: requestA,
      documentSessionId: sessionA,
      fingerprint: fingerprintA,
    }).state;
    expect(ready.status).toBe('ready');
    const duplicate = reduceReviewSession(ready, {
      type: 'RESPONSE_ARRIVED',
      requestId: requestA,
    });
    expect(duplicate.state).toBe(ready);
    expect(duplicate.disposition).toBe('discarded');
  });

  it('keeps a stale state unchanged on further stale events', () => {
    const stale = reduceReviewSession(started(), {
      type: 'SOURCE_OBSERVED',
      documentSessionId: sessionA,
      fingerprint: fingerprintB,
    }).state;
    expect(stale.status).toBe('stale');
    const result = reduceReviewSession(stale, {
      type: 'SOURCE_OBSERVED',
      documentSessionId: sessionB,
      fingerprint: fingerprintB,
    });
    expect(result.state).toBe(stale);
  });

  it('starts a new independent review from a terminal failed state', () => {
    const failed = reduceReviewSession(started(), {
      type: 'REQUEST_FAILED',
      requestId: requestA,
    }).state;
    expect(failed.status).toBe('failed');
    const result = reduceReviewSession(failed, {
      type: 'START_REVIEW',
      identity: identity(requestB, sessionA, fingerprintA),
    });
    expect(result.state.status).toBe('requesting');
    expect(result.state.identity?.requestId).toBe(requestB);
  });
});
