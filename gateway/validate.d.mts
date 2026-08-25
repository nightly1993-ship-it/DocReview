export interface ReviewRequestBody {
  requestId: string;
  text: string;
  profile: string;
  locale: string;
}

export type ParseReviewBodyResult =
  | { ok: true; value: ReviewRequestBody }
  | { ok: false; code: string };

export declare function isTokenValid(
  authHeader: unknown,
  expectedToken: string,
): boolean;

export declare function parseReviewBody(
  rawBody: Uint8Array,
): ParseReviewBodyResult;

export declare function validateRequestFields(input: ReviewRequestBody): string | null;
