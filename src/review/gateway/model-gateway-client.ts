/**
 * M3a ModelGatewayClient. It only talks to the frozen local Gateway endpoint,
 * copies exactly the four DTO fields (never spreads an object), treats every
 * response as `unknown` and routes it through the M1 Schema, and never touches
 * OA/session/fingerprint data. The transport is injected so the extension
 * performs no network calls in M3a and no token is persisted anywhere.
 */

import type { ProfileId } from '../../domain/review';
import {
  buildGatewayReviewRequest,
  type GatewayRequestInput,
  type GatewayReviewRequest,
} from './gateway-contract';
import {
  parseGatewayErrorBody,
  type GatewayClientErrorCode,
} from './gateway-error';
import {
  APPROVED_LOCALE,
  APPROVED_PROFILE,
  GATEWAY_BASE_URL,
  GATEWAY_REVIEW_PATH,
  REQUEST_TIMEOUT_MS,
} from './gateway-limits';
import {
  validateGatewayResponse,
  type ValidatedGatewayResponse,
} from './gateway-schema';

export interface GatewayTransportInput {
  signal?: AbortSignal;
  url: string;
  headers: Readonly<Record<string, string>>;
  body: string;
  timeoutMs: number;
  /** Invoked with each SSE `data:` payload while the body is read. */
  onSseData?: (data: string) => void;
  /** Local stream policy and activity; never included in the request body. */
  streamTotalTimeoutMs?: number;
  onStreamActivity?: () => void;
}

export interface GatewayTransportResponse {
  status: number;
  bodyText: string;
}

export interface GatewayTransport {
  postJson(input: GatewayTransportInput): Promise<GatewayTransportResponse>;
}

export type GatewayClientResult =
  | { ok: true; value: ValidatedGatewayResponse }
  | { ok: false; error: GatewayClientErrorCode };

export interface ModelGatewayClientOptions {
  transport: GatewayTransport;
  token: string;
}

export interface ModelGatewayClient {
  review(input: GatewayRequestInput): Promise<GatewayClientResult>;
}

const APPROVED_PROFILES = new Set<ProfileId>([APPROVED_PROFILE as ProfileId]);

export function createModelGatewayClient(
  options: ModelGatewayClientOptions,
): ModelGatewayClient {
  return {
    async review(input) {
      const built = buildGatewayReviewRequest(input, {
        approvedProfiles: APPROVED_PROFILES,
      });
      if (!built.ok) {
        return { ok: false, error: built.errors[0] ?? 'request-id-invalid' };
      }
      const request: GatewayReviewRequest = built.value;
      // M3a freezes the approved locale value (the M1 Builder only checks the
      // conservative BCP-47-like syntax).
      if (request.locale !== APPROVED_LOCALE) {
        return { ok: false, error: 'locale-invalid' };
      }

      let response: GatewayTransportResponse;
      try {
        response = await options.transport.postJson({
          url: `${GATEWAY_BASE_URL}${GATEWAY_REVIEW_PATH}`,
          headers: {
            Authorization: `Bearer ${options.token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(request),
          timeoutMs: REQUEST_TIMEOUT_MS,
        });
      } catch {
        return { ok: false, error: 'transport-failed' };
      }

      if (response.status !== 200) {
        const parsed = parseGatewayErrorBody(response.bodyText);
        if (parsed.ok) {
          return { ok: false, error: parsed.code };
        }
        return { ok: false, error: 'transport-failed' };
      }

      let parsedBody: unknown;
      try {
        parsedBody = JSON.parse(response.bodyText);
      } catch {
        return { ok: false, error: 'schema-invalid' };
      }
      const validated = validateGatewayResponse(parsedBody);
      if (!validated.ok) {
        return { ok: false, error: 'schema-invalid' };
      }
      if (validated.value.requestId !== request.requestId) {
        return { ok: false, error: 'request-id-mismatch' };
      }
      return { ok: true, value: validated.value };
    },
  };
}
