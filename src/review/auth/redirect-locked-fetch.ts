import {
  STREAM_IDLE_TIMEOUT_MS,
  STREAM_TOTAL_TIMEOUT_MS,
} from '../provider/thinking';

export interface RedirectLockedPostInput {
  signal?: AbortSignal;
  url: string;
  headers: Readonly<Record<string, string>>;
  body: string;
  timeoutMs: number;
  onSseData?: (data: string) => void;
  /** Local stream policy and activity; never included in the request body. */
  streamTotalTimeoutMs?: number;
  onStreamActivity?: () => void;
}

export interface RedirectLockedPostResult {
  status: number;
  bodyText: string;
}

/**
 * Bounded cap for redirect-locked response bodies (model, OAuth, and
 * model-list responses). Bodies are streamed and aborted as soon as the cap
 * is exceeded so a fast oversized response can never be fully buffered in the
 * Worker. Deliberately independent from the Gateway inbound MAX_BODY_BYTES
 * (98304): this cap only prevents memory exhaustion, not payload validation.
 */
export const MAX_MODEL_LIST_BODY_BYTES = 4_194_304 as const;
export const MAX_REDIRECT_LOCKED_BODY_BYTES = 1_048_576 as const;
/** Received-byte cap for SSE bodies that are parsed incrementally and not stored. */
// Small deltas include repeated SSE/JSON metadata. Allow up to 1 KiB per
// token for a 131072-token profile without retaining the complete wire body.
export const MAX_REDIRECT_LOCKED_STREAM_BYTES = 134_217_728 as const;
/** Keep the previous bound for a single buffered SSE data line. */
const MAX_SSE_LINE_CHARS = 8_388_608;
/** Stored prefix when SSE is discarded after callbacks; enough for HTTP error JSON. */
const MAX_REDIRECT_LOCKED_STORED_SSE_BYTES = 8_192 as const;

/** Safe metadata only: neither error retains body text or an upstream cause. */
export class BodyTooLargeError extends Error {
  readonly detail: string;
  constructor(scope: 'body' | 'stream' | 'sse-line', received: number, limit: number) {
    super('body-too-large');
    this.name = 'BodyTooLargeError';
    const unit = scope === 'sse-line' ? 'chars' : 'bytes';
    this.detail = `response-too-large; scope=${scope}; received=${String(received)}; limit=${String(limit)}; unit=${unit}`;
  }
}

export class ResponseReadError extends Error {
  readonly detail: string;
  constructor(reason: 'unavailable' | 'interrupted', received: number) {
    super(`response-${reason}`);
    this.name = 'ResponseReadError';
    this.detail = `response-${reason}; receivedBytes=${String(received)}`;
  }
}

export type RedirectLockedFetch = (
  input: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body?: string;
    redirect: 'error';
    signal: AbortSignal;
  },
) => Promise<{
  status: number;
  text(): Promise<string>;
  headers: { get(name: string): string | null };
  body: ReadableStream<Uint8Array> | null;
}>;

function readDeclaredContentLength(response: {
  headers: { get(name: string): string | null };
}): number | undefined {
  try {
    const declared = response.headers.get('content-length');
    if (declared === null) return undefined;
    const parsed = Number(declared);
    if (!Number.isFinite(parsed) || parsed < 0) return undefined;
    return parsed;
  } catch {
    return undefined;
  }
}

/**
 * Streams the body through a byte cap. Overflow cancels the reader and throws
 * `body-too-large` without ever concatenating the whole payload. Without a
 * stream the read fails closed; Content-Length is only an early rejection
 * hint and never unlocks the unbounded `text()` path.
 */
function emitSseDataLines(
  pending: { text: string },
  chunk: string,
  ended: boolean,
  onSseData: (data: string) => void,
): void {
  pending.text += chunk;
  for (;;) {
    const newline = pending.text.indexOf('\n');
    if ((newline === -1 ? pending.text.length : newline) > MAX_SSE_LINE_CHARS) {
      throw new BodyTooLargeError('sse-line', newline === -1 ? pending.text.length : newline, MAX_SSE_LINE_CHARS);
    }
    if (newline === -1) break;
    const line = pending.text.slice(0, newline).replace(/\r$/u, '');
    pending.text = pending.text.slice(newline + 1);
    if (line.startsWith('data:')) {
      onSseData(line.slice(5).trim());
    }
  }
  if (ended && pending.text.startsWith('data:')) {
    onSseData(pending.text.slice(5).trim());
    pending.text = '';
  }
}

async function readBodyCapped(
  response: {
    text(): Promise<string>;
    body: ReadableStream<Uint8Array> | null;
    headers: { get(name: string): string | null };
  },
  onSseData?: (data: string) => void,
  onChunk?: () => void,
  bodyLimit: number = MAX_REDIRECT_LOCKED_BODY_BYTES,
): Promise<string> {
  const receiveCap =
    onSseData === undefined
      ? bodyLimit
      : MAX_REDIRECT_LOCKED_STREAM_BYTES;
  const declared = readDeclaredContentLength(response);
  if (declared !== undefined && declared > receiveCap) {
    throw new BodyTooLargeError(onSseData === undefined ? 'body' : 'stream', declared, receiveCap);
  }
  const stream = response.body;
  if (stream === null || typeof stream.getReader !== 'function') {
    // A header cannot bound text(), including under-declared compressed data.
    throw new ResponseReadError('unavailable', 0);
  }
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let received = 0;
  let bodyText = '';
  const pending = { text: '' };
  const storeAll = onSseData === undefined;
  try {
    for (;;) {
      const { done, value } = await reader.read().catch(() => {
        throw new ResponseReadError('interrupted', received);
      });
      if (done) break;
      onChunk?.();
      received += value.byteLength;
      if (received > receiveCap) {
        throw new BodyTooLargeError(onSseData === undefined ? 'body' : 'stream', received, receiveCap);
      }
      const piece = decoder.decode(value, { stream: true });
      if (storeAll) {
        bodyText += piece;
      } else if (bodyText.length < MAX_REDIRECT_LOCKED_STORED_SSE_BYTES) {
        bodyText = (bodyText + piece).slice(0, MAX_REDIRECT_LOCKED_STORED_SSE_BYTES);
      }
      if (onSseData !== undefined) {
        emitSseDataLines(pending, piece, false, onSseData);
      }
    }
    const tail = decoder.decode();
    if (storeAll) {
      bodyText += tail;
    } else if (tail.length > 0 && bodyText.length < MAX_REDIRECT_LOCKED_STORED_SSE_BYTES) {
      bodyText = (bodyText + tail).slice(0, MAX_REDIRECT_LOCKED_STORED_SSE_BYTES);
    }
    if (onSseData !== undefined) {
      emitSseDataLines(pending, tail, true, onSseData);
    }
    return bodyText;
  } catch (error) {
    try {
      await reader.cancel();
    } catch {
      // Reader already closed; nothing else to release.
    }
    throw error;
  }
}

/** Only local timing metadata; never expose request/response content here. */
export class RequestTimeoutError extends Error {
  readonly detail: string;
  constructor(stage: 'request' | 'first-data' | 'idle' | 'total', limitMs: number, elapsedMs: number) {
    super('timeout');
    this.name = 'RequestTimeoutError';
    const seconds = String(Math.ceil(limitMs / 1000));
    const reason = stage === 'total'
      ? `已达到本次流式请求总时限（${seconds} 秒）`
      : stage === 'idle'
        ? `连续 ${seconds} 秒未收到数据，流式连接已中止`
        : stage === 'first-data'
          ? `等待首次数据超过 ${seconds} 秒`
          : `请求超过 ${seconds} 秒`;
    this.detail = `${reason}；已等待 ${String(Math.ceil(elapsedMs / 1000))} 秒。`;
  }
}

async function lockedFetch(
  fetchFn: RedirectLockedFetch,
  input: {
    url: string;
    method: 'POST' | 'GET';
    signal?: AbortSignal;
    headers: Readonly<Record<string, string>>;
    body?: string;
    timeoutMs: number;
    onSseData?: (data: string) => void;
    streamTotalTimeoutMs?: number;
    onStreamActivity?: () => void;
  },
): Promise<RedirectLockedPostResult> {
  const controller = new AbortController();
  const externalAbort = () => controller.abort();
  input.signal?.throwIfAborted();
  input.signal?.addEventListener('abort', externalAbort, { once: true });
  const startedAt = Date.now();
  let timeoutError: RequestTimeoutError | undefined;
  const abort = (stage: 'request' | 'first-data' | 'idle' | 'total', limitMs: number): void => {
    timeoutError ??= new RequestTimeoutError(stage, limitMs, Date.now() - startedAt);
    controller.abort();
  };
  let timer: ReturnType<typeof setTimeout>;
  let totalTimer: ReturnType<typeof setTimeout> | undefined;
  let idleArm: (() => void) | undefined;
  if (input.onSseData === undefined) {
    timer = setTimeout(() => abort('request', input.timeoutMs), input.timeoutMs);
  } else {
    idleArm = (): void => {
      clearTimeout(timer);
      timer = setTimeout(() => abort('idle', STREAM_IDLE_TIMEOUT_MS), STREAM_IDLE_TIMEOUT_MS);
      input.onStreamActivity?.();
    };
    const totalMs = input.streamTotalTimeoutMs ?? STREAM_TOTAL_TIMEOUT_MS;
    totalTimer = setTimeout(() => abort('total', totalMs), totalMs);
    // Before the first body chunk, allow the chosen thinking level's budget.
    timer = setTimeout(() => abort('first-data', input.timeoutMs), input.timeoutMs);
  }
  try {
    const response = await fetchFn(input.url, {
      method: input.method,
      headers: { ...input.headers },
      ...(input.body !== undefined ? { body: input.body } : {}),
      redirect: 'error',
      signal: controller.signal,
    });
    const bodyText = await readBodyCapped(response, input.onSseData, idleArm, input.method === 'GET' ? MAX_MODEL_LIST_BODY_BYTES : MAX_REDIRECT_LOCKED_BODY_BYTES);
    return { status: response.status, bodyText };
  } catch (error) {
    if (input.signal?.aborted) throw new Error('request-cancelled', { cause: error });
    if (error instanceof BodyTooLargeError) throw error;
    if (timeoutError !== undefined) throw timeoutError;
    if (error instanceof ResponseReadError) throw error;
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new Error('timeout', { cause: error });
    }
    throw new Error('redirect-or-network-failed', { cause: error });
  } finally {
    input.signal?.removeEventListener('abort', externalAbort);
    controller.abort();
    clearTimeout(timer);
    if (totalTimer !== undefined) clearTimeout(totalTimer);
  }
}

export function createRedirectLockedPostJson(
  fetchFn: RedirectLockedFetch = fetch as unknown as RedirectLockedFetch,
): (input: RedirectLockedPostInput) => Promise<RedirectLockedPostResult> {
  return async function postJson(input) {
    return lockedFetch(fetchFn, {
      url: input.url,
      method: 'POST',
      signal: input.signal,
      headers: input.headers,
      body: input.body,
      timeoutMs: input.timeoutMs,
      ...(input.onSseData === undefined ? {} : { onSseData: input.onSseData }),
      ...(input.streamTotalTimeoutMs === undefined ? {} : { streamTotalTimeoutMs: input.streamTotalTimeoutMs }),
      ...(input.onStreamActivity === undefined ? {} : { onStreamActivity: input.onStreamActivity }),
    });
  };
}

export interface RedirectLockedGetInput {
  url: string;
  headers: Readonly<Record<string, string>>;
  timeoutMs: number;
}

/**
 * Redirect-locked GET for read-only model discovery. `redirect: 'error'`
 * keeps the Bearer/account headers from ever following a redirect; the caller
 * re-checks origin permission before each call. No request body, no cookies.
 */
export function createRedirectLockedGetJson(
  fetchFn: RedirectLockedFetch = fetch as unknown as RedirectLockedFetch,
): (input: RedirectLockedGetInput) => Promise<RedirectLockedPostResult> {
  return async function getJson(input) {
    return lockedFetch(fetchFn, {
      url: input.url,
      method: 'GET',
      headers: input.headers,
      timeoutMs: input.timeoutMs,
    });
  };
}
