/**
 * The outbound Gateway request DTO: four fields plus optional numbering, no local
 * identifiers. M1 defines the shape and validates the inputs but does not
 * transmit anything (no transport in M1).
 */

import type { ProfileId, RequestId } from '../../domain/review';

import { isTextTooLong } from './gateway-limits';
import { parseReviewNumbering, type ReviewNumbering } from '../core/numbering-context';

export interface GatewayReviewRequest {
  requestId: string;
  text: string;
  profile: string;
  locale: string;
  numbering?: ReviewNumbering;
}

export interface GatewayRequestInput {
  /** 1-64 ASCII characters matching [A-Za-z0-9_-]+. */
  requestId: RequestId;
  /** Must already be line-ending normalized text (no \r). */
  text: string;
  /** 1-64 characters; must be present in the injected approved profile set. */
  profile: ProfileId;
  /** 2-35 characters with conservative BCP-47-like syntax. */
  locale: string;
  numbering?: ReviewNumbering;
}

export interface BuildGatewayRequestOptions {
  /** Injected local approved-profile set. */
  approvedProfiles: ReadonlySet<ProfileId>;
}

export type GatewayRequestBuildResult =
  | { ok: true; value: GatewayReviewRequest }
  | { ok: false; errors: readonly GatewayRequestError[] };

export type GatewayRequestError =
  | 'request-id-invalid'
  | 'profile-unsupported'
  | 'locale-invalid'
  | 'text-contains-cr'
  | 'text-too-long'
  | 'numbering-invalid';

const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]+$/;
const LOCALE_PATTERN = /^[a-zA-Z]{2,8}(?:-[a-zA-Z0-9]{1,8})*$/;

/**
 * Builds a fresh allowlisted request object. Never spreads a session/document
 * object, so extra session fields cannot leak into the request. Returns a
 * structured error list when any field is invalid.
 */
export function buildGatewayReviewRequest(
  input: GatewayRequestInput,
  options: BuildGatewayRequestOptions,
): GatewayRequestBuildResult {
  const errors: GatewayRequestError[] = [];

  if (
    input.requestId.length < 1 ||
    input.requestId.length > 64 ||
    !REQUEST_ID_PATTERN.test(input.requestId)
  ) {
    errors.push('request-id-invalid');
  }

  if (
    input.profile.length < 1 ||
    input.profile.length > 64 ||
    !options.approvedProfiles.has(input.profile)
  ) {
    errors.push('profile-unsupported');
  }

  if (
    input.locale.length < 2 ||
    input.locale.length > 35 ||
    !LOCALE_PATTERN.test(input.locale)
  ) {
    errors.push('locale-invalid');
  }

  if (input.text.includes('\r')) {
    errors.push('text-contains-cr');
  }

  if (isTextTooLong(input.text)) {
    errors.push('text-too-long');
  }

  const numbering = input.numbering === undefined ? undefined : parseReviewNumbering(input.numbering, input.text);
  if (numbering === null) errors.push('numbering-invalid');

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    value: {
      requestId: input.requestId,
      text: input.text,
      profile: input.profile,
      locale: input.locale,
      ...(numbering === undefined || numbering === null ? {} : { numbering }),
    },
  };
}
