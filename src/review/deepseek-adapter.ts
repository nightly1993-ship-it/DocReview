/**
 * M3b single replaceable DeepSeek adapter. It reads the user's API key via an
 * injected getter (never stores it), POSTs the fixed chat-completions payload,
 * treats the model output as `unknown`, overwrites the untrusted requestId,
 * and routes the result through the M1 Schema. `redirect: 'error'` semantics
 * are the transport's responsibility (the injected transport must not follow
 * redirects off the fixed host).
 */

import type { ChatWireMessage } from './chat';
import { MAX_ASSISTANT_CHARS, clipChatText } from './chat';
import type { GatewayReviewRequest } from './gateway-contract';
import { validateGatewayResponse, type ValidatedGatewayResponse } from './gateway-schema';
import type { GatewayTransport } from './model-gateway-client';
import {
  mapThinkingToDeepSeek,
  maxTokensForThinking,
  parseThinkingLevel,
  timeoutMsForThinking,
  type ThinkingLevel,
} from './thinking';

export const DEEPSEEK_URL = 'https://api.deepseek.com/chat/completions' as const;
/** Current official chat model id. `deepseek-chat` is the legacy alias. */
export const DEEPSEEK_MODEL = 'deepseek-v4-flash' as const;

/** Rule ids the prompt tells the model to emit, matching the local catalog. */
export const DEEPSEEK_ALLOWED_RULE_IDS: readonly string[] = [
  'typo-correction',
  'redundant-word',
  'punctuation-standard',
  'official-format',
  'number-format',
  'naming-consistency',
];

export type DeepSeekError =
  | 'no-key'
  | 'unauthorized'
  | 'rate-limited'
  | 'upstream-failed'
  | 'timeout'
  | 'transport-failed'
  | 'schema-invalid'
  | 'bad-model-output'
  | 'request-id-mismatch';

export type DeepSeekReviewResult =
  | { ok: true; value: ValidatedGatewayResponse }
  | { ok: false; error: DeepSeekError; detail?: string };

export type DeepSeekChatResult =
  | { ok: true; text: string }
  | { ok: false; error: DeepSeekError; detail?: string };

export interface DeepSeekReviewer {
  review(request: GatewayReviewRequest): Promise<DeepSeekReviewResult>;
  chat(messages: readonly ChatWireMessage[]): Promise<DeepSeekChatResult>;
}

export interface DeepSeekReviewerOptions {
  transport: GatewayTransport;
  getKey: () => Promise<string | null>;
  getThinkingLevel?: () => Promise<ThinkingLevel>;
}

/** Builds the fixed chat-completions request body for the given DTO text. */
export function buildChatBody(
  request: GatewayReviewRequest,
  thinkingLevel: ThinkingLevel = 'none',
): string {
  const allowed = DEEPSEEK_ALLOWED_RULE_IDS.join('、');
  return JSON.stringify({
    model: DEEPSEEK_MODEL,
    messages: [
      { role: 'system', content: '你是公文核稿助手。只返回 JSON，不要输出任何其他文本。' },
      {
        role: 'user',
        content:
          `请核稿以下公文正文，并按规范给出建议。只返回完整 JSON，不要截断。结构为 ` +
          `{"schemaVersion":1,"issues":[{"ruleId":"...","originalText":"...","suggestedText":"...","explanation":"..."}]}。` +
          `ruleId 只能取以下受控值之一：${allowed}。请尽量全面列出问题，不要为了缩短而省略；originalText/suggestedText 摘能定位的最短原句即可。正文：\n${request.text}`,
      },
    ],
    stream: false,
    temperature: 0,
    max_tokens: maxTokensForThinking(thinkingLevel),
    thinking: mapThinkingToDeepSeek(thinkingLevel),
    response_format: { type: 'json_object' },
  });
}

export function createDeepSeekReviewer(options: DeepSeekReviewerOptions): DeepSeekReviewer {
  return {
    async review(request) {
      const key = await options.getKey();
      if (key === null || key.length === 0) return { ok: false, error: 'no-key' };
      const thinkingLevel = parseThinkingLevel(
        options.getThinkingLevel === undefined
          ? 'none'
          : await options.getThinkingLevel(),
      );

      let response;
      try {
        response = await options.transport.postJson({
          url: DEEPSEEK_URL,
          headers: {
            Authorization: `Bearer ${key}`,
            'Content-Type': 'application/json',
          },
          body: buildChatBody(request, thinkingLevel),
          timeoutMs: timeoutMsForThinking(thinkingLevel),
        });
      } catch (error) {
        if (error instanceof Error && error.message === 'timeout') {
          return { ok: false, error: 'timeout' };
        }
        return { ok: false, error: 'transport-failed' };
      }

      if (response.status === 401 || response.status === 403) {
        return {
          ok: false,
          error: 'unauthorized',
          detail: sanitizeUpstreamDetail(response.status, response.bodyText),
        };
      }
      if (response.status === 429) {
        return {
          ok: false,
          error: 'rate-limited',
          detail: sanitizeUpstreamDetail(response.status, response.bodyText),
        };
      }
      if (response.status !== 200) {
        return {
          ok: false,
          error: 'upstream-failed',
          detail: sanitizeUpstreamDetail(response.status, response.bodyText),
        };
      }

      const extracted = extractModelContent(response.bodyText);
      if (!extracted.ok) {
        return { ok: false, error: 'bad-model-output', detail: extracted.detail };
      }

      const candidate = coerceGatewayCandidate(extracted.value, request.requestId);
      const validated = validateGatewayResponse(candidate);
      if (!validated.ok) return { ok: false, error: 'schema-invalid' };
      if (validated.value.requestId !== request.requestId) {
        return { ok: false, error: 'request-id-mismatch' };
      }
      return { ok: true, value: validated.value };
    },

    async chat(messages) {
      const key = await options.getKey();
      if (key === null || key.length === 0) return { ok: false, error: 'no-key' };
      const thinkingLevel = parseThinkingLevel(
        options.getThinkingLevel === undefined
          ? 'none'
          : await options.getThinkingLevel(),
      );
      let response;
      try {
        response = await options.transport.postJson({
          url: DEEPSEEK_URL,
          headers: {
            Authorization: `Bearer ${key}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: DEEPSEEK_MODEL,
            messages,
            stream: false,
            temperature: 0.3,
            max_tokens: maxTokensForThinking(thinkingLevel),
            thinking: mapThinkingToDeepSeek(thinkingLevel),
          }),
          timeoutMs: timeoutMsForThinking(thinkingLevel),
        });
      } catch (error) {
        if (error instanceof Error && error.message === 'timeout') {
          return { ok: false, error: 'timeout' };
        }
        return { ok: false, error: 'transport-failed' };
      }
      if (response.status === 401 || response.status === 403) {
        return {
          ok: false,
          error: 'unauthorized',
          detail: sanitizeUpstreamDetail(response.status, response.bodyText),
        };
      }
      if (response.status === 429) {
        return {
          ok: false,
          error: 'rate-limited',
          detail: sanitizeUpstreamDetail(response.status, response.bodyText),
        };
      }
      if (response.status !== 200) {
        return {
          ok: false,
          error: 'upstream-failed',
          detail: sanitizeUpstreamDetail(response.status, response.bodyText),
        };
      }
      const text = extractAssistantPlainText(response.bodyText);
      if (text === undefined) {
        return { ok: false, error: 'bad-model-output', detail: 'empty-content' };
      }
      return { ok: true, text: clipChatText(text, MAX_ASSISTANT_CHARS) };
    },
  };
}

/**
 * Extracts the model's JSON string from the DeepSeek chat-completions response
 * and parses it as an unknown candidate. Returns undefined on any structural
 * failure so the caller fails closed as `bad-model-output`.
 */
function extractModelContent(
  bodyText: string,
): { ok: true; value: unknown } | { ok: false; detail: string } {
  let outer: unknown;
  try {
    outer = JSON.parse(bodyText);
  } catch {
    return { ok: false, detail: 'outer-json' };
  }
  if (outer === null || typeof outer !== 'object' || Array.isArray(outer)) {
    return { ok: false, detail: 'outer-shape' };
  }
  const record = outer as Record<string, unknown>;
  if (!Array.isArray(record.choices) || record.choices.length === 0) {
    return { ok: false, detail: 'no-choices' };
  }
  const first = record.choices[0];
  if (first === null || typeof first !== 'object') {
    return { ok: false, detail: 'choice-shape' };
  }
  const choice = first as Record<string, unknown>;
  const finish =
    typeof choice.finish_reason === 'string' ? choice.finish_reason : '';
  const message = choice.message;
  if (message === null || typeof message !== 'object') {
    return { ok: false, detail: finish ? `no-message ${finish}` : 'no-message' };
  }
  const payload = message as Record<string, unknown>;
  const texts = [payload.content, payload.reasoning_content];
  for (const text of texts) {
    if (typeof text !== 'string' || text.trim().length === 0) continue;
    const parsed = parseModelJson(text);
    if (parsed !== undefined) return { ok: true, value: parsed };
  }
  if (payload.content === null || payload.content === '') {
    return {
      ok: false,
      detail: finish ? `empty-content ${finish}` : 'empty-content',
    };
  }
  return { ok: false, detail: finish ? `content-not-json ${finish}` : 'content-not-json' };
}

function extractAssistantPlainText(bodyText: string): string | undefined {
  let outer: unknown;
  try {
    outer = JSON.parse(bodyText);
  } catch {
    return undefined;
  }
  if (outer === null || typeof outer !== 'object' || Array.isArray(outer)) {
    return undefined;
  }
  const record = outer as Record<string, unknown>;
  if (!Array.isArray(record.choices) || record.choices[0] === undefined) {
    return undefined;
  }
  const first = record.choices[0];
  if (first === null || typeof first !== 'object') return undefined;
  const message = (first as Record<string, unknown>).message;
  if (message === null || typeof message !== 'object') return undefined;
  const payload = message as Record<string, unknown>;
  for (const text of [payload.content, payload.reasoning_content]) {
    if (typeof text === 'string' && text.trim().length > 0) return text.trim();
  }
  return undefined;
}

/** Accepts raw JSON or a ```json fence; otherwise undefined. */
export function parseModelJson(content: string): unknown {
  const trimmed = content.trim();
  const unfenced = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/u, '')
    .trim();
  try {
    return JSON.parse(unfenced);
  } catch {
    const start = unfenced.indexOf('{');
    const end = unfenced.lastIndexOf('}');
    if (start === -1 || end <= start) return undefined;
    try {
      return JSON.parse(unfenced.slice(start, end + 1));
    } catch {
      return undefined;
    }
  }
}

/** Drop extra model keys so Schema can accept otherwise valid suggestions. */
export function coerceGatewayCandidate(raw: unknown, requestId: string): unknown {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const record = raw as Record<string, unknown>;
  if (!Array.isArray(record.issues)) return raw;
  const issues = record.issues.map((item) => {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) return item;
    const issue = item as Record<string, unknown>;
    return {
      ruleId: issue.ruleId,
      originalText: issue.originalText,
      suggestedText: issue.suggestedText,
      explanation: issue.explanation,
    };
  });
  return { schemaVersion: 1, requestId, issues };
}

/** Short, redacted upstream error text for the sidebar. Never includes the key. */
export function sanitizeUpstreamDetail(status: number, bodyText: string): string {
  let message = '';
  try {
    const parsed: unknown = JSON.parse(bodyText);
    if (parsed !== null && typeof parsed === 'object') {
      const error = (parsed as Record<string, unknown>).error;
      if (typeof error === 'string') message = error;
      else if (error !== null && typeof error === 'object') {
        const nested = (error as Record<string, unknown>).message;
        if (typeof nested === 'string') message = nested;
      }
    }
  } catch {
    message = '';
  }
  const raw = message.trim().length > 0 ? message.trim() : `HTTP ${status}`;
  return raw
    .replace(/sk-[A-Za-z0-9]+/g, 'sk-***')
    .replace(/Bearer\s+\S+/gi, 'Bearer ***')
    .slice(0, 120);
}
