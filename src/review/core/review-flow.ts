/**
 * M3b thin orchestration helpers over the pure M1 ReviewSession reducer.
 * They keep the Content Script coordinator small and make the request
 * lifecycle testable without a browser: start → response → validation, with
 * the ADR-003 identity guards applied at completion time.
 */

import type { DocumentSessionSnapshot } from '../../document/document-session';
import type { DocumentSessionId, RequestId } from '../../domain/review';
import type { ReviewFailureCode } from '../messages';
import {
  initialReviewSessionState,
  reduceReviewSession,
  type ReviewEvent,
  type ReviewSessionState,
} from './review-session';
import type { ValidatedGatewayResponse } from '../gateway/gateway-schema';

export function initialReview(): ReviewSessionState {
  return initialReviewSessionState;
}

export function startReviewFlow(
  state: ReviewSessionState,
  session: DocumentSessionSnapshot,
  requestId: RequestId,
): ReviewSessionState {
  return reduceReviewSession(state, {
    type: 'START_REVIEW',
    identity: {
      requestId,
      documentSessionId: session.id,
      sourceFingerprint: session.fingerprint ?? '',
    },
  }).state;
}

export function onResponseArrived(
  state: ReviewSessionState,
  requestId: RequestId,
): ReviewSessionState {
  return reduceReviewSession(state, {
    type: 'RESPONSE_ARRIVED',
    requestId,
  }).state;
}

export function onRequestFailed(
  state: ReviewSessionState,
  requestId: RequestId,
): ReviewSessionState {
  return reduceReviewSession(state, {
    type: 'REQUEST_FAILED',
    requestId,
  }).state;
}

export function onValidationFailed(
  state: ReviewSessionState,
  requestId: RequestId,
): ReviewSessionState {
  return reduceReviewSession(state, {
    type: 'VALIDATION_FAILED',
    requestId,
  }).state;
}

export function onValidationSucceeded(
  state: ReviewSessionState,
  response: ValidatedGatewayResponse,
  session: DocumentSessionSnapshot,
): ReviewSessionState {
  return reduceReviewSession(state, {
    type: 'VALIDATION_SUCCEEDED',
    responseRequestId: response.requestId as RequestId,
    documentSessionId: session.id as DocumentSessionId,
    fingerprint: session.fingerprint ?? '',
  }).state;
}

/**
 * Maps a Background failure to the reducer event. Schema-level failures pass
 * through the validating state so the reducer lands on
 * `failed(schema-invalid)`; everything else is a gateway failure.
 */
export function applyBackgroundError(
  state: ReviewSessionState,
  error: ReviewFailureCode,
  requestId: RequestId,
): ReviewSessionState {
  if (
    error === 'schema-invalid' ||
    error === 'request-id-mismatch' ||
    error === 'bad-model-output'
  ) {
    return onValidationFailed(onResponseArrived(state, requestId), requestId);
  }
  return onRequestFailed(state, requestId);
}

/** Discards a superseded run: a no-op against the reducer, kept explicit. */
export function discardEvent(
  state: ReviewSessionState,
  event: ReviewEvent,
): ReviewSessionState {
  return reduceReviewSession(state, event).state;
}
