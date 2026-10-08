import { usageFromBody, normalizeFinish, type ReviewUsage } from './usage';
/**
 * Vendor-agnostic model client. It resolves one immutable credential context
 * (active profile + secret), dispatches to the matching API adapter, POSTs
 * with the redirect-locked transport, and routes review responses through the
 * strict M1 Schema. Review/chat business code contains no per-vendor branches.
 */

import { BodyTooLargeError, RequestTimeoutError, ResponseReadError } from '../auth/redirect-locked-fetch';
import type { ChatWireMessage } from '../core/chat';
import type { ReviewPhase } from '../core/review-diagnostics';
import type { GatewayReviewRequest } from '../gateway/gateway-contract';
import { OFFICIAL_RULE_IDS } from '../core/official-rule-catalog';
import { validateGatewayResponse, type ValidatedGatewayResponse } from '../gateway/gateway-schema';
import type { GatewayTransport } from '../gateway/model-gateway-client';
import type { ProviderProfile } from './provider-profile';
import {
  API_ADAPTERS,
  usesCompletionsSse,
  authHeadersFor,
  coerceGatewayCandidate,
  completionsAssemblyBody,
  consumeCompletionsSseData,
  createCompletionsSseAssembly,
  consumeCodexSseData,
  codexAssemblyBody,
  reasoningDeltaFromCompletionsSseData,
  sanitizeUpstreamDetail,
  type CompletionsSseAssembly,
} from './api-adapters';
import {
  MAX_REVIEW_THINKING_CHARS,
  REVIEW_THINKING_PREVIEW_CHARS,
} from '../messages';
import {
  parseThinkingLevel,
  timeoutMsForThinking,
  streamTotalTimeoutMsForThinking,
  REVIEW_TOTAL_TIMEOUT_MS,
  type ThinkingLevel,
} from './thinking';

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
  | { ok: true; value: ValidatedGatewayResponse; requestedModel?: string; servedModel?: string }
  | { ok: false; error: DeepSeekError; detail?: string };

export type DeepSeekChatResult =
  | { ok: true; text: string; requestedModel?: string; servedModel?: string }
  | { ok: false; error: DeepSeekError; detail?: string };

export interface ReviewThinkingListener {
  signal?: AbortSignal;
  onUsage?: (usage: ReviewUsage) => void;
  onThinking?: (text: string, answerStarted: boolean) => void;
  onPhase?: (phase: ReviewPhase, elapsedMs: number) => void;
}

export interface DeepSeekReviewer {
  review(
    request: GatewayReviewRequest,
    extras?: ReviewThinkingListener,
  ): Promise<DeepSeekReviewResult>;
  chat(messages: readonly ChatWireMessage[], extras?: { signal?: AbortSignal }): Promise<DeepSeekChatResult>;
}

/** Immutable request snapshot: the credential only travels with its profile. */
export interface CredentialContext {
  profile: ProviderProfile;
  secret: string;
  accountId?: string;
}

export interface DeepSeekReviewerOptions {
  transport: GatewayTransport;
  getCredentialContext: () => Promise<CredentialContext | null>;
  getThinkingLevel?: () => Promise<ThinkingLevel>;
}

export function createDeepSeekReviewer(options: DeepSeekReviewerOptions): DeepSeekReviewer {
  async function thinkingLevel(): Promise<ThinkingLevel> {
    return parseThinkingLevel(
      options.getThinkingLevel === undefined
        ? 'none'
        : await options.getThinkingLevel(),
    );
  }

  async function post(
    profile: ProviderProfile,
    secret: string,
    accountId: string | undefined,
    body: string,
    level: ThinkingLevel,
    stream?: { onSseData: (data: string) => void; onStreamActivity: () => void },
    isReview = false,
    signal?: AbortSignal,
  ) {
    signal?.throwIfAborted();
    const adapter = API_ADAPTERS[profile.api];
    return options.transport.postJson({
      signal,
      url: `${profile.baseUrl}${profile.chatPath}`.replace(
        '{model}',
        encodeURIComponent(profile.model),
      ),
      headers: {
        ...adapter.protocolHeaders(profile),
        ...authHeadersFor(profile, secret, accountId),
      },
      body,
      timeoutMs: stream === undefined && isReview ? REVIEW_TOTAL_TIMEOUT_MS : timeoutMsForThinking(level),
      ...(stream === undefined ? {} : { ...stream, streamTotalTimeoutMs: isReview ? REVIEW_TOTAL_TIMEOUT_MS : streamTotalTimeoutMsForThinking(level) }),
    });
  }

  function bindCompletionsSse(
    profile: ProviderProfile,
    onThinking: ((text: string, answerStarted: boolean) => void) | undefined,
    onPhase?: (phase: 'first-data' | 'answer') => void,
  ):
    | { assembly: CompletionsSseAssembly; body: () => string | undefined; onSseData: (data: string) => void; onStreamActivity: () => void }
    | undefined {
    const codex = profile.api === 'openai-codex-responses';
    if (!codex && !usesCompletionsSse(profile)) {
      return undefined;
    }
    const assembly = createCompletionsSseAssembly();
    let thinking = '';
    let lastAt = -Infinity;
    let answerNotified = false;
    // Throttled, tail-only progress: the sidebar shows a live window, so the
    // transported text stays small and re-renders stay cheap.
    const emitThinking = (force: boolean): void => {
      if (onThinking === undefined) return;
      const now = Date.now();
      if (!force && now - lastAt < 250) return;
      lastAt = now;
      onThinking(
        thinking.slice(-REVIEW_THINKING_PREVIEW_CHARS),
        assembly.content.length > 0,
      );
    };
    return {
      assembly,
      body: () => codex ? codexAssemblyBody(assembly) : completionsAssemblyBody(assembly),
      onStreamActivity: () => { onPhase?.('first-data'); emitThinking(false); },
      onSseData: (data: string) => {
        onPhase?.('first-data');
        if (codex) consumeCodexSseData(assembly, data);
        else consumeCompletionsSseData(assembly, data);
        if (assembly.content.length > 0) onPhase?.('answer');
        const piece = codex ? undefined : reasoningDeltaFromCompletionsSseData(data);
        // Roll the buffer tail: a head clip (slice(0, max)) would freeze the
        // preview at the cap boundary while the stream keeps flowing.
        const combined = thinking + (piece ?? '');
        thinking =
          combined.length <= MAX_REVIEW_THINKING_CHARS
            ? combined
            : combined.slice(-MAX_REVIEW_THINKING_CHARS);
        const firstAnswer = !answerNotified && assembly.content.length > 0;
        answerNotified ||= firstAnswer;
        emitThinking(firstAnswer);
      },
    };
  }

  function mapStatus(
    status: number,
    bodyText: string,
    secret: string,
    accountId?: string,
  ): {
    ok: false;
    error: DeepSeekError;
    detail?: string;
  } {
    const detail = sanitizeUpstreamDetail(
      status,
      bodyText,
      accountId === undefined ? [secret] : [secret, accountId],
    );
    if (status === 401 || status === 403) {
      return { ok: false, error: 'unauthorized', detail };
    }
    if (status === 429) {
      return { ok: false, error: 'rate-limited', detail };
    }
    return { ok: false, error: 'upstream-failed', detail };
  }

  return {
    async review(request, extras) {
      if (extras?.signal?.aborted) return { ok: false, error: 'transport-failed' };
      let startedAt = 0;
      const phases = new Set<string>();
      const phase = (name: ReviewPhase): void => {
        if (phases.has(name)) return;
        phases.add(name);
        try { extras?.onPhase?.(name, Math.max(0, performance.now() - startedAt)); } catch { /* Diagnostics cannot affect review. */ }
      };
      const credentials = await options.getCredentialContext();
      if (credentials === null) return { ok: false, error: 'no-key' };
      const { profile, secret, accountId } = credentials;
      const level = await thinkingLevel();
      const adapter = API_ADAPTERS[profile.api];
      const completionsSse = bindCompletionsSse(profile, extras?.onThinking, phase);
      const emitUsage = (usage: Omit<ReviewUsage, 'requestedTokens'>) => {
        try { extras?.onUsage?.({ requestedTokens: profile.api === 'openai-codex-responses' ? null : profile.maxTokens, ...usage }); } catch { /* Diagnostics cannot affect review. */ }
      };
      emitUsage({ finish: 'pending' });

      let response;
      try {
        const body = adapter.buildReviewBody(profile, level, request);
        startedAt = performance.now();
        phase('request');
        response = await post(
          profile,
          secret,
          accountId,
          body,
          level,
          completionsSse === undefined ? undefined : { onSseData: completionsSse.onSseData, onStreamActivity: completionsSse.onStreamActivity },
          true,
          extras?.signal,
        );
        phase('response');
      } catch (error) {
        emitUsage({ ...completionsSse?.assembly.usage, finish: 'incomplete' });
        if (error instanceof Error && error.message === 'timeout') {
          return { ok: false, error: 'timeout', ...(error instanceof RequestTimeoutError ? { detail: error.detail } : {}) };
        }
        if (error instanceof BodyTooLargeError) {
          return { ok: false, error: 'bad-model-output', detail: error.detail };
        }
        if (error instanceof ResponseReadError) {
          return { ok: false, error: 'transport-failed', detail: error.detail };
        }
        return { ok: false, error: 'transport-failed' };
      }
      emitUsage(completionsSse ? { ...completionsSse.assembly.usage, finish: normalizeFinish(completionsSse.assembly.finishReason) } : usageFromBody(profile.api, response.bodyText));
      if (response.status !== 200) {
        emitUsage({ finish: 'error' });
        return mapStatus(response.status, response.bodyText, secret, accountId);
      }

      const reviewBody =
        completionsSse === undefined
          ? response.bodyText
          : completionsSse.body();
      if (reviewBody === undefined) {
        return {
          ok: false,
          error: 'bad-model-output',
          detail:
            completionsSse !== undefined && completionsSse.assembly.finishReason === 'length'
              ? 'length-cap'
              : 'no-choices',
        };
      }
      const extracted = adapter.extractReview(reviewBody);
      if (!extracted.ok) {
        let detail = extracted.detail;
        if (
          completionsSse !== undefined &&
          extracted.detail === 'content-not-json' &&
          completionsSse.assembly.content.length > 0
        ) {
          detail = `content-not-json; chars=${String(completionsSse.assembly.content.length)}`;
        }
        return { ok: false, error: 'bad-model-output', detail };
      }
      const candidate = coerceGatewayCandidate(extracted.value, request.requestId);
      const validated = validateGatewayResponse(candidate);
      phase('parsed');
      if (!validated.ok) return { ok: false, error: 'schema-invalid' };
      if (validated.value.requestId !== request.requestId) {
        return { ok: false, error: 'request-id-mismatch' };
      }
      // The optional echoed model id rides beside the validated schema value;
      // it never widens the M1 Gateway schema itself.
      // The model this request was sent with travels beside the upstream echo,
      // so diagnostics never pair a later selection with an older answer.
      return { ok: true, value: validated.value, requestedModel: profile.model,
        ...(extracted.servedModel === undefined ? {} : { servedModel: extracted.servedModel }) };
    },

    async chat(messages, extras) {
      if (extras?.signal?.aborted) return { ok: false, error: 'transport-failed' };
      const credentials = await options.getCredentialContext();
      if (credentials === null) return { ok: false, error: 'no-key' };
      const { profile, secret, accountId } = credentials;
      const level = await thinkingLevel();
      const adapter = API_ADAPTERS[profile.api];
      const completionsSse = bindCompletionsSse(profile, undefined);

      let response;
      try {
        response = await post(
          profile,
          secret,
          accountId,
          adapter.buildChatBody(profile, level, messages),
          level,
          completionsSse === undefined ? undefined : { onSseData: completionsSse.onSseData, onStreamActivity: completionsSse.onStreamActivity },
          false,
          extras?.signal,
        );
      } catch (error) {
        if (error instanceof Error && error.message === 'timeout') {
          return { ok: false, error: 'timeout', ...(error instanceof RequestTimeoutError ? { detail: error.detail } : {}) };
        }
        if (error instanceof BodyTooLargeError) {
          return { ok: false, error: 'bad-model-output', detail: error.detail };
        }
        if (error instanceof ResponseReadError) {
          return { ok: false, error: 'transport-failed', detail: error.detail };
        }
        return { ok: false, error: 'transport-failed' };
      }
      if (response.status !== 200) {
        return mapStatus(response.status, response.bodyText, secret, accountId);
      }

      const chatBody =
        completionsSse === undefined
          ? response.bodyText
          : completionsSse.body();
      if (chatBody === undefined) {
        return { ok: false, error: 'bad-model-output', detail: 'empty-content' };
      }
      const extracted = adapter.extractChat(chatBody);
      if (extracted === undefined) {
        return { ok: false, error: 'bad-model-output', detail: 'empty-content' };
      }
      return { ok: true, text: extracted.text, requestedModel: profile.model,
        ...(extracted.servedModel === undefined ? {} : { servedModel: extracted.servedModel }) };
    },
  };
}

/** Prompt allowlist re-exported for compatibility with existing tests. */
export const DEEPSEEK_ALLOWED_RULE_IDS: readonly string[] = OFFICIAL_RULE_IDS;

/** Generic name used by M6; the old export remains for compatibility. */
export const createOpenAICompatibleReviewer = createDeepSeekReviewer;
export type OpenAICompatibleReviewer = DeepSeekReviewer;
