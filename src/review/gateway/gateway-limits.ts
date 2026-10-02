/**
 * M3a frozen hard limits and the single approved Gateway destination.
 * These constants are the single source of truth on the extension side and are
 * mirrored in experiments/local-gateway/constants.mjs (the standalone Node
 * process cannot import TypeScript). Fail-closed: exceeding a limit rejects the
 * request; nothing is truncated, retried, or queued.
 */

export const GATEWAY_BASE_URL = 'http://127.0.0.1:8787' as const;
export const GATEWAY_REVIEW_PATH = '/v1/review' as const;
export const GATEWAY_HEALTH_PATH = '/health' as const;

/** Approved M3a profile and locale; anything else is rejected. */
export const APPROVED_PROFILE = 'official-v1' as const;
export const APPROVED_LOCALE = 'zh-CN' as const;

/** Hard limits (fail-closed). */
export const MAX_TEXT_UTF16 = 20000 as const;
export const MAX_BODY_BYTES = 98304 as const;
export const REQUEST_TIMEOUT_MS = 90000 as const;
export const MAX_INFLIGHT_REVIEWS = 1 as const;
export const RATE_LIMIT_WINDOW_MS = 60000 as const;
export const RATE_LIMIT_MAX_PER_WINDOW = 10 as const;
export const MIN_GATEWAY_TOKEN_LENGTH = 32 as const;

/**
 * True when the text cannot be reviewed because it is empty or over the cap.
 * Length is measured in UTF-16 code units (String.length), matching the M1
 * DTO rules.
 */
export function isTextTooLong(text: string): boolean {
  return text.length === 0 || text.length > MAX_TEXT_UTF16;
}
