/**
 * M3b Background message router, kept dependency-injected and side-effect free
 * enough to test without a browser. It never echoes the API key and never
 * persists the document text.
 */

import type { DeepSeekReviewer } from './deepseek-adapter';
import type { KeyStore } from './key-store';
import {
  type BackgroundRequestMessage,
  type BackgroundResponse,
  parseChatRequest,
  parseReviewRequest,
  parseWriteRequest,
} from './messages';
import type { OneShotWriteOutcome } from '../wps/one-shot-write';

export interface BackgroundHandlerDeps {
  keyStore: KeyStore;
  reviewer: DeepSeekReviewer;
  writer: {
    write(
      request: {
        transactionId: string;
        phase: 'write' | 'restore';
        rawStart: number;
        rawEnd: number;
        originalText: string;
        suggestedText: string;
      },
      tabId?: number,
    ): Promise<OneShotWriteOutcome>;
  };
}

/** Validates that `message` is a plain object with a known `type` field. */
function parseRequestMessage(message: unknown): BackgroundRequestMessage | null {
  if (message === null || typeof message !== 'object' || Array.isArray(message)) {
    return null;
  }
  const record = message as Record<string, unknown>;
  if (record.type === 'docreview-has-key') {
    return { type: 'docreview-has-key' };
  }
  if (record.type === 'docreview-review') {
    const parsed = parseReviewRequest(record.request);
    if (!parsed.ok) return null;
    return { type: 'docreview-review', request: parsed.value };
  }
  if (record.type === 'docreview-write') {
    const parsed = parseWriteRequest(record.request);
    if (!parsed.ok) return null;
    return { type: 'docreview-write', request: parsed.value };
  }
  if (record.type === 'docreview-chat') {
    const parsed = parseChatRequest(record.messages);
    if (!parsed.ok) return null;
    return { type: 'docreview-chat', messages: parsed.messages };
  }
  return null;
}

export async function handleBackgroundMessage(
  deps: BackgroundHandlerDeps,
  message: unknown,
  senderTabId?: number,
): Promise<BackgroundResponse> {
  const parsed = parseRequestMessage(message);
  if (parsed === null) {
    return { ok: false, error: 'payload-invalid' };
  }

  if (parsed.type === 'docreview-has-key') {
    return { ok: true, hasKey: await deps.keyStore.hasKey() };
  }

  if (parsed.type === 'docreview-write') {
    const outcome = await deps.writer.write(parsed.request, senderTabId);
    return { ok: true, outcome };
  }

  if (parsed.type === 'docreview-chat') {
    return deps.reviewer.chat(parsed.messages);
  }

  return deps.reviewer.review(parsed.request);
}
