/**
 * Pure ReviewSession state machine (ADR-003). The reducer has no I/O, clock,
 * randomness, storage, logging, network, or browser dependencies. M1 adds no
 * cancellation/Abort, Worker recovery, persistence, acceptance, writing, or
 * transaction events.
 */

import type { DocumentSessionId, RequestId } from '../../domain/review';

export type ReviewStatus =
  | 'idle'
  | 'requesting'
  | 'validating'
  | 'ready'
  | 'stale'
  | 'failed';

export type ReviewFailureReason = 'gateway-failed' | 'schema-invalid';
export type ReviewStaleReason = 'document-changed' | 'source-changed';

/** Local identity retained by the session. Never leaves the extension. */
export interface ReviewIdentity {
  requestId: RequestId;
  documentSessionId: DocumentSessionId;
  sourceFingerprint: string;
}

export interface ReviewSessionState {
  status: ReviewStatus;
  identity: ReviewIdentity | null;
  failureReason: ReviewFailureReason | null;
  staleReason: ReviewStaleReason | null;
}

export type ReviewEvent =
  | { type: 'START_REVIEW'; identity: ReviewIdentity }
  | { type: 'RESPONSE_ARRIVED'; requestId: RequestId }
  | { type: 'REQUEST_FAILED'; requestId: RequestId }
  | { type: 'VALIDATION_FAILED'; requestId: RequestId }
  | {
      type: 'VALIDATION_SUCCEEDED';
      responseRequestId: RequestId;
      documentSessionId: DocumentSessionId;
      fingerprint: string;
    }
  | {
      type: 'SOURCE_OBSERVED';
      documentSessionId: DocumentSessionId;
      fingerprint: string;
    };

export interface ReviewTransition {
  state: ReviewSessionState;
  /**
   * `discarded`: the event was dropped without changing state (e.g. a late
   * response). `superseded`: a prior active request was invalidated by a new
   * review.
   */
  disposition?: 'discarded' | 'superseded';
}

export const initialReviewSessionState: ReviewSessionState = {
  status: 'idle',
  identity: null,
  failureReason: null,
  staleReason: null,
};

const ACTIVE_STATUSES: readonly ReviewStatus[] = [
  'requesting',
  'validating',
  'ready',
];

/**
 * Pure reducer. On a no-op it returns the same state reference.
 * Raw Gateway responses are never stored in state.
 */
export function reduceReviewSession(
  state: ReviewSessionState,
  event: ReviewEvent,
): ReviewTransition {
  switch (event.type) {
    case 'START_REVIEW': {
      const superseded = ACTIVE_STATUSES.includes(state.status);
      return {
        state: {
          status: 'requesting',
          identity: event.identity,
          failureReason: null,
          staleReason: null,
        },
        disposition: superseded ? 'superseded' : undefined,
      };
    }

    case 'RESPONSE_ARRIVED': {
      if (
        state.status !== 'requesting' ||
        state.identity === null ||
        event.requestId !== state.identity.requestId
      ) {
        return { state, disposition: 'discarded' };
      }
      return { state: { ...state, status: 'validating' } };
    }

    case 'REQUEST_FAILED': {
      if (
        state.status !== 'requesting' ||
        state.identity === null ||
        event.requestId !== state.identity.requestId
      ) {
        return { state, disposition: 'discarded' };
      }
      return {
        state: { ...state, status: 'failed', failureReason: 'gateway-failed' },
      };
    }

    case 'VALIDATION_FAILED': {
      if (
        state.status !== 'validating' ||
        state.identity === null ||
        event.requestId !== state.identity.requestId
      ) {
        return { state, disposition: 'discarded' };
      }
      return {
        state: { ...state, status: 'failed', failureReason: 'schema-invalid' },
      };
    }

    case 'VALIDATION_SUCCEEDED': {
      if (state.status !== 'validating' || state.identity === null) {
        return { state, disposition: 'discarded' };
      }
      if (event.responseRequestId !== state.identity.requestId) {
        return { state, disposition: 'discarded' };
      }
      if (event.documentSessionId !== state.identity.documentSessionId) {
        return {
          state: { ...state, status: 'stale', staleReason: 'document-changed' },
        };
      }
      if (event.fingerprint !== state.identity.sourceFingerprint) {
        return {
          state: { ...state, status: 'stale', staleReason: 'source-changed' },
        };
      }
      return { state: { ...state, status: 'ready' } };
    }

    case 'SOURCE_OBSERVED': {
      if (!ACTIVE_STATUSES.includes(state.status) || state.identity === null) {
        return { state };
      }
      if (event.documentSessionId !== state.identity.documentSessionId) {
        return {
          state: { ...state, status: 'stale', staleReason: 'document-changed' },
        };
      }
      if (event.fingerprint !== state.identity.sourceFingerprint) {
        return {
          state: { ...state, status: 'stale', staleReason: 'source-changed' },
        };
      }
      return { state };
    }
  }
}
