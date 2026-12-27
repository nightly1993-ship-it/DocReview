import { describe, expect, it, vi } from 'vitest';

import {
  MAX_REDIRECT_LOCKED_BODY_BYTES,
  MAX_REDIRECT_LOCKED_STREAM_BYTES,
  createRedirectLockedGetJson,
  createRedirectLockedPostJson,
} from '../../../src/review/auth/redirect-locked-fetch';

const CAP = MAX_REDIRECT_LOCKED_BODY_BYTES;

interface FakeResponseInit {
  status?: number;
  headers?: Record<string, string>;
  stream?: ReadableStream<Uint8Array> | null;
}

function fakeResponse(bodyText: string, init: FakeResponseInit = {}) {
  return {
    status: init.status ?? 200,
    text: async () => bodyText,
    headers: {
      get: (name: string) => init.headers?.[name] ?? null,
    },
    body: init.stream === undefined ? streamOf(bodyText) : init.stream,
  };
}

function streamOf(text: string): ReadableStream<Uint8Array> {
  return chunkedStream([new TextEncoder().encode(text)]);
}

function chunkedStream(
  chunks: Uint8Array[],
  hooks: { onPull?: () => void; onCancel?: () => void } = {},
): ReadableStream<Uint8Array> {
  let index = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      hooks.onPull?.();
      const chunk = chunks[index];
      index += 1;
      if (chunk === undefined) {
        controller.close();
        return;
      }
      controller.enqueue(chunk);
    },
    cancel() {
      hooks.onCancel?.();
    },
  });
}

describe('createRedirectLockedPostJson', () => {
  it('propagates external cancellation and removes its listener', async () => {
    const controller = new AbortController();
    const remove = vi.spyOn(controller.signal, 'removeEventListener');
    const post = createRedirectLockedPostJson((_url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true });
    }));
    const result = post({ url: 'https://synthetic', headers: {}, body: 'synthetic', timeoutMs: 60_000, signal: controller.signal });
    controller.abort();
    await expect(result).rejects.toThrow('request-cancelled');
    expect(remove).toHaveBeenCalledWith('abort', expect.any(Function));
    const fetch = vi.fn();
    await expect(createRedirectLockedPostJson(fetch)({ url: 'https://synthetic', headers: {}, body: '', timeoutMs: 1000,
      signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetch).not.toHaveBeenCalled();
  });
  it('always sends redirect:error so credentials never follow a redirect', async () => {
    let seenRedirect: string | undefined;
    let seenCredentials: string | undefined;
    const post = createRedirectLockedPostJson((url, init) => {
      seenRedirect = init.redirect;
      seenCredentials = init.credentials;
      return Promise.resolve(fakeResponse('ok'));
    });
    const result = await post({
      url: 'https://api.example.com/v1/chat/completions',
      headers: { Authorization: 'Bearer secret' },
      body: 'payload',
      timeoutMs: 1000,
    });
    expect(result).toEqual({ status: 200, bodyText: 'ok' });
    expect(seenRedirect).toBe('error');
    // Audit A-16: POSTs carry no cookies either.
    expect(seenCredentials).toBe('omit');
  });

  it('emits SSE data lines while reading a chunked body', async () => {
    const seen: string[] = [];
    const encoder = new TextEncoder();
    const stream = chunkedStream([
      encoder.encode('data: {"choices":[{"delta":{"reasoning_content":"ab'),
      encoder.encode('c"}}]}\n'),
    ]);
    const post = createRedirectLockedPostJson(() =>
      Promise.resolve(fakeResponse('', { stream })),
    );
    const result = await post({
      url: 'https://x',
      headers: {},
      body: 'b',
      timeoutMs: 1000,
      onSseData: (data) => {
        seen.push(data);
      },
    });
    expect(result.status).toBe(200);
    expect(seen).toEqual(['{"choices":[{"delta":{"reasoning_content":"abc"}}]}']);
  });

  it('does not fail an SSE body larger than the stored JSON cap when parsed incrementally', async () => {
    const seen: string[] = [];
    const encoder = new TextEncoder();
    const huge = 'data: {"choices":[{"delta":{"reasoning_content":"' + 'x'.repeat(1_200_000) + '"}}]}\n';
    const stream = chunkedStream([encoder.encode(huge)]);
    const post = createRedirectLockedPostJson(() =>
      Promise.resolve(fakeResponse('', { stream })),
    );
    const result = await post({
      url: 'https://x',
      headers: {},
      body: 'b',
      timeoutMs: 1000,
      onSseData: (data) => {
        seen.push(data.slice(0, 40));
      },
    });
    expect(result.status).toBe(200);
    expect(result.bodyText.length).toBeLessThanOrEqual(8192);
    expect(seen).toHaveLength(1);
  });

  it('still cancels cumulative SSE overflow and exposes only safe numeric metadata', async () => {
    let cancelled = false;
    const chunk = new TextEncoder().encode(': heartbeat\n'.repeat(8000));
    const count = Math.ceil(MAX_REDIRECT_LOCKED_STREAM_BYTES / chunk.byteLength) + 1;
    const post = createRedirectLockedPostJson(async () => fakeResponse('', {
      stream: chunkedStream(Array.from({ length: count }, () => chunk), { onCancel: () => { cancelled = true; } }),
    }));
    await expect(post({ url: 'https://x', headers: {}, body: 'private', timeoutMs: 1000, onSseData: () => undefined }))
      .rejects.toMatchObject({ name: 'BodyTooLargeError', detail: expect.stringContaining('scope=stream') });
    expect(cancelled).toBe(true);
  });

  it('bounds an unterminated SSE line independently of the larger wire allowance', async () => {
    let cancelled = false;
    const chunk = new TextEncoder().encode('x'.repeat(1_048_576));
    const post = createRedirectLockedPostJson(async () => fakeResponse('', {
      stream: chunkedStream(Array.from({ length: 10 }, () => chunk), { onCancel: () => { cancelled = true; } }),
    }));
    await expect(post({ url: 'https://x', headers: {}, body: 'private', timeoutMs: 1000, onSseData: () => undefined }))
      .rejects.toMatchObject({ name: 'BodyTooLargeError', detail: expect.stringContaining('scope=sse-line') });
    expect(cancelled).toBe(true);
  });

  it('keeps a slow-but-alive SSE stream past the non-streaming timeout', async () => {
    vi.useFakeTimers();
    try {
      const seen: string[] = [];
      const encoder = new TextEncoder();
      let push: (text: string) => void = () => undefined;
      let close: () => void = () => undefined;
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode('data: one\n'));
          push = (text) => controller.enqueue(encoder.encode(text));
          close = () => controller.close();
        },
      });
      const post = createRedirectLockedPostJson(() =>
        Promise.resolve(fakeResponse('', { stream })),
      );
      const pending = post({
        url: 'https://x',
        headers: {},
        body: 'b',
        timeoutMs: 100,
        onSseData: (data) => {
          seen.push(data);
        },
      });
      await vi.advanceTimersByTimeAsync(59_000);
      push('data: two\n');
      await vi.advanceTimersByTimeAsync(59_000);
      push('data: [DONE]\n');
      close();
      const result = await pending;
      expect(result.status).toBe(200);
      expect(seen).toEqual(['one', 'two', '[DONE]']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('aborts an SSE stream only after the idle window goes silent', async () => {
    vi.useFakeTimers();
    try {
      const encoder = new TextEncoder();
      let streamController: ReadableStreamDefaultController<Uint8Array> | null =
        null;
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          streamController = controller;
          controller.enqueue(encoder.encode('data: one\n'));
        },
      });
      const post = createRedirectLockedPostJson((_url, init) => {
        init.signal.addEventListener('abort', () => {
          streamController?.error(new DOMException('aborted', 'AbortError'));
        });
        return Promise.resolve(fakeResponse('', { stream }));
      });
      const pending = post({
        url: 'https://x',
        headers: {},
        body: 'b',
        timeoutMs: 100,
        onSseData: () => undefined,
      });
      const expectation = expect(pending).rejects.toThrow('timeout');
      await vi.advanceTimersByTimeAsync(61_000);
      await expectation;
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not mislabel a reader abort as a local timeout', async () => {
    const post = createRedirectLockedPostJson(() => {
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          controller.error(new DOMException('aborted', 'AbortError'));
        },
      });
      return Promise.resolve(fakeResponse('ignored', { stream }));
    });
    await expect(
      post({ url: 'https://x', headers: {}, body: 'b', timeoutMs: 5 }),
    ).rejects.toThrow('response-interrupted');
  });

  it('propagates a redirect rejection without sending the body anywhere', async () => {
    const post = createRedirectLockedPostJson(() => {
      throw new TypeError('Failed to fetch');
    });
    await expect(
      post({ url: 'https://x', headers: {}, body: 'secret', timeoutMs: 100 }),
    ).rejects.toThrow();
  });

  it('aborts a streamed body that exceeds the cap and cancels the reader', async () => {
    const chunk = new Uint8Array(1_500_000).fill(0x61);
    let cancelled = false;
    const stream = chunkedStream([chunk, chunk, chunk], {
      onCancel: () => {
        cancelled = true;
      },
    });
    const post = createRedirectLockedPostJson(() =>
      Promise.resolve(fakeResponse('', { stream })),
    );
    await expect(
      post({ url: 'https://x', headers: {}, body: 'b', timeoutMs: 1000 }),
    ).rejects.toThrow('body-too-large');
    // 2 × 600KB > 1 MiB: reading stops mid-stream and the source is cancelled
    // instead of concatenating the whole payload.
    expect(cancelled).toBe(true);
  });

  it('caps a streamed body whose Content-Length lies below the cap', async () => {
    const chunk = new Uint8Array(1_500_000).fill(0x61);
    const stream = chunkedStream([chunk, chunk, chunk]);
    const post = createRedirectLockedPostJson(() =>
      Promise.resolve(
        fakeResponse('', { stream, headers: { 'content-length': '16' } }),
      ),
    );
    await expect(
      post({ url: 'https://x', headers: {}, body: 'b', timeoutMs: 1000 }),
    ).rejects.toThrow('body-too-large');
  });

  it('rejects a declared Content-Length above the cap without opening the stream', async () => {
    const stream = {
      getReader: () => {
        throw new Error('reader must not be opened for a declared-oversize body');
      },
    } as unknown as ReadableStream<Uint8Array>;
    const post = createRedirectLockedPostJson(() =>
      Promise.resolve(
        fakeResponse('', {
          stream,
          headers: { 'content-length': String(CAP + 1) },
        }),
      ),
    );
    await expect(
      post({ url: 'https://x', headers: {}, body: 'b', timeoutMs: 1000 }),
    ).rejects.toThrow('body-too-large');
  });

  it('fails closed when there is no stream and no trustworthy Content-Length', async () => {
    const post = createRedirectLockedPostJson(() =>
      Promise.resolve(
        fakeResponse('should-not-be-read', {
          stream: null,
          headers: { 'content-length': 'garbage' },
        }),
      ),
    );
    await expect(
      post({ url: 'https://x', headers: {}, body: 'b', timeoutMs: 1000 }),
    ).rejects.toThrow('response-unavailable');
  });

  it('never trusts a small Content-Length to unlock an unbounded text() fallback', async () => {
    const text = vi.fn(async () => 'x'.repeat(CAP + 1));
    const post = createRedirectLockedPostJson(() => Promise.resolve({
      ...fakeResponse('', { stream: null, headers: { 'content-length': '2' } }), text,
    }));
    await expect(post({ url: 'https://x', headers: {}, body: 'b', timeoutMs: 1000 })).rejects.toThrow('response-unavailable');
    expect(text).not.toHaveBeenCalled();
  });
});

describe('createRedirectLockedGetJson', () => {
  it('sends GET with redirect:error and no request body so auth headers never follow a redirect and Chromium accepts the GET', async () => {
    let seen: { method?: string; redirect?: string; hasBody: boolean; cache?: string; credentials?: string } | undefined;
    const get = createRedirectLockedGetJson((url, init) => {
      seen = { method: init.method, redirect: init.redirect, hasBody: 'body' in init, cache: init.cache, credentials: init.credentials };
      return Promise.resolve(fakeResponse('[]'));
    });
    const result = await get({
      url: 'https://chatgpt.com/backend-api/codex/models?client_version=0.0.0',
      headers: {
        Authorization: 'Bearer secret',
        'ChatGPT-Account-Id': 'acct-1',
      },
      timeoutMs: 1000,
    });
    expect(result).toEqual({ status: 200, bodyText: '[]' });
    expect(seen).toEqual({ method: 'GET', redirect: 'error', hasBody: false, cache: 'no-store', credentials: 'omit' });
  });

  it('maps a GET abort to a timeout error', async () => {
    const get = createRedirectLockedGetJson(() => {
      throw new DOMException('aborted', 'AbortError');
    });
    await expect(
      get({ url: 'https://x', headers: {}, timeoutMs: 100 }),
    ).rejects.toThrow('timeout');
  });

  it('propagates a GET redirect rejection without forwarding the headers', async () => {
    const get = createRedirectLockedGetJson(() => {
      throw new TypeError('Failed to fetch');
    });
    await expect(
      get({
        url: 'https://x',
        headers: { Authorization: 'Bearer secret' },
        timeoutMs: 100,
      }),
    ).rejects.toThrow();
  });

  it('caps a GET response body that exceeds the cap mid-stream', async () => {
    const half = new Uint8Array(1_500_000).fill(0x62);
    const get = createRedirectLockedGetJson(() =>
      Promise.resolve(fakeResponse('', { stream: chunkedStream([half, half, half]) })),
    );
    await expect(
      get({ url: 'https://x', headers: {}, timeoutMs: 1000 }),
    ).rejects.toThrow('body-too-large');
  });
});

describe('model discovery body allowance', () => {
  it('accepts a model catalog over 1 MiB without widening ordinary POST bodies', async () => {
    const body = 'x'.repeat(1_200_000);
    const fetch = async () => fakeResponse(body);
    const base = { url: 'https://model.example/v1/models', headers: {}, timeoutMs: 1000 };
    expect((await createRedirectLockedGetJson(fetch)(base)).bodyText.length).toBe(body.length);
    await expect(createRedirectLockedPostJson(fetch)({ ...base, body: '{}' })).rejects.toMatchObject({ name: 'BodyTooLargeError' });
  });
});

describe('F03 incremental SSE chunk boundary equivalence and safety', () => {
  it('yields identical events across arbitrary chunk sizes including split UTF-8 Chinese, split CRLF, comments, and EOF without newline', async () => {
    const payload = [
      ': keepalive comment\r\n',
      'data: {"choices":[{"delta":{"content":"第一段：关于公文核稿的说明"}}]}\r\n',
      '\r\n',
      'data:{"choices":[{"delta":{"content":"第二段：含特殊符号（测试）& 表情🎉"}}]}\n',
      'event: ping\r\n',
      'data: [DONE]', // intentionally no trailing newline
    ].join('');
    const bytes = new TextEncoder().encode(payload);
    const expected = [
      '{"choices":[{"delta":{"content":"第一段：关于公文核稿的说明"}}]}',
      '{"choices":[{"delta":{"content":"第二段：含特殊符号（测试）& 表情🎉"}}]}',
      '[DONE]',
    ];

    for (const chunkSize of [1, 2, 3, 7, 13, 64, 1024, 65536]) {
      const chunks: Uint8Array[] = [];
      for (let i = 0; i < bytes.byteLength; i += chunkSize) {
        chunks.push(bytes.subarray(i, i + chunkSize));
      }
      const seen: string[] = [];
      const post = createRedirectLockedPostJson(() =>
        Promise.resolve(fakeResponse('', {
          headers: { 'content-type': 'text/event-stream' },
          stream: chunkedStream(chunks),
        })),
      );
      await post({
        url: 'https://x',
        headers: {},
        body: '{}',
        timeoutMs: 5000,
        onSseData: (data) => seen.push(data),
      });
      expect(seen).toEqual(expected);
    }
  });

  it('rejects an overlong SSE line split across small chunks and cancels the stream reader immediately', async () => {
    let cancelled = false;
    let pulls = 0;
    const chunk = new TextEncoder().encode('a'.repeat(65_536));
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        controller.enqueue(pulls === 1 ? new TextEncoder().encode('data: ') : chunk);
      },
      cancel() {
        cancelled = true;
      },
    });
    const post = createRedirectLockedPostJson(() =>
      Promise.resolve(fakeResponse('', {
        headers: { 'content-type': 'text/event-stream' },
        stream,
      })),
    );
    await expect(
      post({ url: 'https://x', headers: {}, body: '{}', timeoutMs: 5000, onSseData: () => {} }),
    ).rejects.toMatchObject({ name: 'BodyTooLargeError' });
    expect(cancelled).toBe(true);
    // 8 Mi chars / 64 KiB = 128 chunks + 1 prefix + 1 crossing chunk.
    expect(pulls).toBeLessThanOrEqual(135);
  });

  it('handles mid-line stream interruption cleanly without emitting truncated data', async () => {
    const seen: string[] = [];
    let step = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        step += 1;
        if (step === 1) {
          controller.enqueue(new TextEncoder().encode('data: {"ok":1}\n'));
        } else if (step === 2) {
          controller.enqueue(new TextEncoder().encode('data: {"partial":'));
        } else {
          controller.error(new Error('network drop'));
        }
      },
    });
    const post = createRedirectLockedPostJson(() =>
      Promise.resolve(fakeResponse('', {
        headers: { 'content-type': 'text/event-stream' },
        stream,
      })),
    );
    await expect(
      post({ url: 'https://x', headers: {}, body: '{}', timeoutMs: 5000, onSseData: (d) => seen.push(d) }),
    ).rejects.toMatchObject({ name: 'ResponseReadError' });
    expect(seen).toEqual(['{"ok":1}']);
  });
});
