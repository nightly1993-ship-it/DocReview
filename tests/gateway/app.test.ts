import { describe, expect, it } from 'vitest';

import {
  MAX_BODY_BYTES,
  MAX_TEXT_UTF16,
} from '../../experiments/local-gateway/constants.mjs';
import { createGatewayApp } from '../../experiments/local-gateway/app.mjs';
import type { UpstreamTransport } from '../../experiments/local-gateway/upstream.mjs';
import { validateGatewayResponse } from '../../src/review/gateway/gateway-schema';

const TOKEN = 'a-secret-token-'.padEnd(32, 'x');

function bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function authHeaders(overrides: Record<string, string | undefined> = {}) {
  return { authorization: `Bearer ${TOKEN}`, ...overrides };
}

function validBody(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    requestId: 'req-1',
    text: '测试正文',
    profile: 'official-v1',
    locale: 'zh-CN',
    ...overrides,
  });
}

function request(url: string, method = 'POST', body?: string, headers?: Record<string, string>) {
  return {
    method,
    url,
    headers,
    rawBody: bytes(body ?? ''),
  };
}

async function errorCode(result: { status: number; body: string }) {
  return JSON.parse(result.body) as { ok: false; error: { code: string } };
}

describe('gateway app', () => {
  it('refuses to start with a short token or invalid mode', () => {
    expect(() => createGatewayApp({ token: 'short' })).toThrow();
    expect(() =>
      createGatewayApp({ token: TOKEN, mode: 'weird' as 'mock' | 'live' }),
    ).toThrow();
  });

  it('serves the unauthenticated health check', async () => {
    const app = createGatewayApp({ token: TOKEN });
    const result = await app.processRequest(request('/health', 'GET'));
    expect(result.status).toBe(200);
    expect(JSON.parse(result.body)).toEqual({ ok: true });
  });

  it('returns not-found for unknown paths and methods', async () => {
    const app = createGatewayApp({ token: TOKEN });
    for (const req of [
      request('/other', 'POST', validBody(), authHeaders()),
      request('/v1/review', 'GET'),
    ]) {
      const result = await app.processRequest(req);
      expect(result.status).toBe(404);
      expect(await errorCode(result)).toEqual({ ok: false, error: { code: 'not-found' } });
    }
  });

  it('rejects missing or wrong tokens with 401', async () => {
    const app = createGatewayApp({ token: TOKEN });
    const noAuth = await app.processRequest(request('/v1/review', 'POST', validBody(), {}));
    expect(noAuth.status).toBe(401);
    expect(await errorCode(noAuth)).toEqual({ ok: false, error: { code: 'unauthorized' } });

    const wrong = await app.processRequest(
      request('/v1/review', 'POST', validBody(), {
        authorization: `Bearer ${'x'.repeat(32)}`,
      }),
    );
    expect(wrong.status).toBe(401);
  });

  it('returns a Schema-valid mock response with matching requestId', async () => {
    const app = createGatewayApp({ token: TOKEN });
    const result = await app.processRequest(request('/v1/review', 'POST', validBody(), authHeaders()));
    expect(result.status).toBe(200);
    const parsed = JSON.parse(result.body);
    expect(parsed.requestId).toBe('req-1');
    expect(parsed.schemaVersion).toBe(1);
    expect(parsed.issues).toHaveLength(1);
    // The mock response must pass the same M1 Schema the extension uses.
    expect(validateGatewayResponse(parsed).ok).toBe(true);
  });

  it('rejects extra JSON keys as payload-invalid', async () => {
    const app = createGatewayApp({ token: TOKEN });
    const result = await app.processRequest(
      request('/v1/review', 'POST', validBody({ fingerprint: 'sha256:x' }), authHeaders()),
    );
    expect(result.status).toBe(400);
    expect(await errorCode(result)).toEqual({ ok: false, error: { code: 'payload-invalid' } });
  });

  it('rejects empty and over-cap text with 413 text-too-long', async () => {
    const app = createGatewayApp({ token: TOKEN });
    const empty = await app.processRequest(
      request('/v1/review', 'POST', validBody({ text: '' }), authHeaders()),
    );
    expect(empty.status).toBe(413);
    expect(await errorCode(empty)).toEqual({ ok: false, error: { code: 'text-too-long' } });

    const tooLong = await app.processRequest(
      request(
        '/v1/review',
        'POST',
        validBody({ text: 'a'.repeat(MAX_TEXT_UTF16 + 1) }),
        authHeaders(),
      ),
    );
    expect(tooLong.status).toBe(413);
    expect(await errorCode(tooLong)).toEqual({ ok: false, error: { code: 'text-too-long' } });
  });

  it('rejects oversized bodies with 413 body-too-large', async () => {
    const app = createGatewayApp({ token: TOKEN });
    const big = 'a'.repeat(MAX_BODY_BYTES + 1);
    const result = await app.processRequest(request('/v1/review', 'POST', big, authHeaders()));
    expect(result.status).toBe(413);
    expect(await errorCode(result)).toEqual({ ok: false, error: { code: 'body-too-large' } });
  });

  it('rate limits beyond 10 requests per 60s window', async () => {
    const now = 0;
    const app = createGatewayApp({ token: TOKEN, nowMs: () => now });
    for (let i = 0; i < 10; i++) {
      const ok = await app.processRequest(
        request('/v1/review', 'POST', validBody({ requestId: `req-${i}` }), authHeaders()),
      );
      expect(ok.status).toBe(200);
    }
    const limited = await app.processRequest(
      request('/v1/review', 'POST', validBody({ requestId: 'req-11' }), authHeaders()),
    );
    expect(limited.status).toBe(429);
    expect(await errorCode(limited)).toEqual({ ok: false, error: { code: 'rate-limited' } });
  });

  it('rejects a concurrent second review with 409 busy', async () => {
    let resolveFirst: ((value: { status: number; bodyText: string }) => void) | undefined;
    const deferred = new Promise<{ status: number; bodyText: string }>((resolve) => {
      resolveFirst = resolve;
    });
    const transport: UpstreamTransport = () => deferred;
    const app = createGatewayApp({ token: TOKEN, mode: 'live', upstreamTransport: transport });

    const first = app.processRequest(
      request('/v1/review', 'POST', validBody({ requestId: 'req-1' }), authHeaders()),
    );
    // Let the first request reach the in-flight await.
    await Promise.resolve();
    await Promise.resolve();

    const second = await app.processRequest(
      request('/v1/review', 'POST', validBody({ requestId: 'req-2' }), authHeaders()),
    );
    expect(second.status).toBe(409);
    expect(await errorCode(second)).toEqual({ ok: false, error: { code: 'busy' } });

    resolveFirst?.({
      status: 200,
      bodyText: JSON.stringify({ choices: [{ message: { content: '{"schemaVersion":1,"issues":[]}' } }] }),
    });
    const firstResult = await first;
    expect(firstResult.status).toBe(200);
  });

  it('live mode overwrites the untrusted model requestId before returning', async () => {
    const transport: UpstreamTransport = async () => ({
      status: 200,
      bodyText: JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                schemaVersion: 1,
                requestId: 'model-echoed',
                issues: [
                  {
                    ruleId: 'live-x',
                    originalText: '测试正文',
                    suggestedText: '测试正文（修正）',
                    explanation: 'live',
                  },
                ],
              }),
            },
          },
        ],
      }),
    });
    const app = createGatewayApp({ token: TOKEN, mode: 'live', upstreamTransport: transport });
    const result = await app.processRequest(
      request('/v1/review', 'POST', validBody({ requestId: 'req-inbound' }), authHeaders()),
    );
    expect(result.status).toBe(200);
    const parsed = JSON.parse(result.body);
    expect(parsed.requestId).toBe('req-inbound');
    expect(parsed.issues[0].ruleId).toBe('live-x');
  });

  it('live mode maps upstream failures to 502 and invalid schema to 422', async () => {
    const failing: UpstreamTransport = async () => ({ status: 500, bodyText: 'boom' });
    const app1 = createGatewayApp({ token: TOKEN, mode: 'live', upstreamTransport: failing });
    const upstreamFail = await app1.processRequest(
      request('/v1/review', 'POST', validBody(), authHeaders()),
    );
    expect(upstreamFail.status).toBe(502);
    expect(await errorCode(upstreamFail)).toEqual({ ok: false, error: { code: 'upstream-failed' } });

    const badSchema: UpstreamTransport = async () => ({
      status: 200,
      bodyText: JSON.stringify({ choices: [{ message: { content: '{"not":"valid"}' } }] }),
    });
    const app2 = createGatewayApp({ token: TOKEN, mode: 'live', upstreamTransport: badSchema });
    const schemaFail = await app2.processRequest(
      request('/v1/review', 'POST', validBody(), authHeaders()),
    );
    expect(schemaFail.status).toBe(422);
    expect(await errorCode(schemaFail)).toEqual({ ok: false, error: { code: 'schema-invalid' } });
  });
});
