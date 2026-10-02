import { describe, expect, it } from 'vitest';

import type { RequestId } from '../../../src/domain/review';
import type { GatewayRequestInput } from '../../../src/review/gateway/gateway-contract';
import type { ProfileId } from '../../../src/domain/review';
import { MAX_TEXT_UTF16 } from '../../../src/review/gateway/gateway-limits';
import { createModelGatewayClient } from '../../../src/review/gateway/model-gateway-client';
import { createFakeGatewayTransport } from '../../../src/testing/review/fake-gateway-transport';

const requestId = 'req-123' as RequestId;
const profile = 'official-v1' as ProfileId;

function validResponse(id: string = requestId) {
  return JSON.stringify({
    schemaVersion: 1,
    requestId: id,
    issues: [
      {
        ruleId: 'synthetic-mock',
        originalText: 'abc',
        suggestedText: 'abd',
        explanation: 'synthetic',
      },
    ],
  });
}

function input(overrides: Partial<{ text: string; requestId: RequestId }> = {}): GatewayRequestInput {
  return {
    requestId: overrides.requestId ?? requestId,
    text: overrides.text ?? 'abc',
    profile,
    locale: 'zh-CN',
  };
}

describe('ModelGatewayClient', () => {
  it('returns a validated response on a matching 200', async () => {
    const fake = createFakeGatewayTransport({
      responses: [{ status: 200, bodyText: validResponse() }],
    });
    const client = createModelGatewayClient({ transport: fake.transport, token: 't'.repeat(32) });
    const result = await client.review(input());
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.requestId).toBe(requestId);
      expect(result.value.issues).toHaveLength(1);
    }
    expect(fake.callCount()).toBe(1);
  });

  it('sends exactly the four DTO fields to the frozen endpoint', async () => {
    const fake = createFakeGatewayTransport({
      responses: [{ status: 200, bodyText: validResponse() }],
    });
    const client = createModelGatewayClient({
      transport: fake.transport,
      token: 'secret-token-abcdef',
    });
    const sessionish = {
      ...input(),
      documentSessionId: 'session-1',
      sourceFingerprint: 'sha256:deadbeef',
      oaUrl: 'http://192.168.1.2:8089',
      frameId: 7,
    };
    const result = await client.review(sessionish);
    expect(result.ok).toBe(true);
    const call = fake.calls()[0]!;
    expect(call.url).toBe('http://127.0.0.1:8787/v1/review');
    expect(call.headers['Authorization']).toBe('Bearer secret-token-abcdef');
    expect(call.headers['Content-Type']).toBe('application/json');
    const body = JSON.parse(call.body);
    expect(Object.keys(body).sort()).toEqual(['locale', 'profile', 'requestId', 'text']);
    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain('session-1');
    expect(serialized).not.toContain('deadbeef');
    expect(serialized).not.toContain('192.168.1.2');
    expect(serialized).not.toContain('frameId');
  });

  it('rejects a mismatched requestId in the response', async () => {
    const fake = createFakeGatewayTransport({
      responses: [{ status: 200, bodyText: validResponse('other-req') }],
    });
    const client = createModelGatewayClient({ transport: fake.transport, token: 't'.repeat(32) });
    const result = await client.review(input());
    expect(result).toEqual({ ok: false, error: 'request-id-mismatch' });
  });

  it('fails closed when a 200 body does not pass the Schema', async () => {
    const fake = createFakeGatewayTransport({
      responses: [
        { status: 200, bodyText: JSON.stringify({ schemaVersion: 1, requestId }) },
        { status: 200, bodyText: 'not json' },
      ],
    });
    const client = createModelGatewayClient({ transport: fake.transport, token: 't'.repeat(32) });
    expect(await client.review(input())).toEqual({ ok: false, error: 'schema-invalid' });
    expect(await client.review(input())).toEqual({ ok: false, error: 'schema-invalid' });
  });

  it('maps non-200 error bodies to contract codes', async () => {
    const cases: Array<[number, string, string]> = [
      [401, 'unauthorized', 'unauthorized'],
      [400, 'payload-invalid', 'payload-invalid'],
      [413, 'body-too-large', 'body-too-large'],
      [413, 'text-too-long', 'text-too-long'],
      [409, 'busy', 'busy'],
      [429, 'rate-limited', 'rate-limited'],
      [422, 'schema-invalid', 'schema-invalid'],
      [502, 'upstream-failed', 'upstream-failed'],
      [504, 'timeout', 'timeout'],
      [404, 'not-found', 'not-found'],
    ];
    for (const [status, code, expected] of cases) {
      const fake = createFakeGatewayTransport({
        responses: [{ status, bodyText: JSON.stringify({ ok: false, error: { code } }) }],
      });
      const client = createModelGatewayClient({ transport: fake.transport, token: 't'.repeat(32) });
      const result = await client.review(input());
      expect(result, `status ${status}`).toEqual({ ok: false, error: expected });
    }
  });

  it('fails closed on an unknown status with a non-error body', async () => {
    const fake = createFakeGatewayTransport({
      responses: [{ status: 599, bodyText: 'opaque' }],
    });
    const client = createModelGatewayClient({ transport: fake.transport, token: 't'.repeat(32) });
    expect(await client.review(input())).toEqual({ ok: false, error: 'transport-failed' });
  });

  it('does not retry after a transport failure', async () => {
    const fake = createFakeGatewayTransport({
      handler: () => {
        throw new Error('socket closed');
      },
    });
    const client = createModelGatewayClient({ transport: fake.transport, token: 't'.repeat(32) });
    expect(await client.review(input())).toEqual({ ok: false, error: 'transport-failed' });
    expect(fake.callCount()).toBe(1);
  });

  it('rejects over-limit text before any transport call', async () => {
    const fake = createFakeGatewayTransport({
      responses: [{ status: 200, bodyText: validResponse() }],
    });
    const client = createModelGatewayClient({ transport: fake.transport, token: 't'.repeat(32) });
    const result = await client.review(input({ text: 'a'.repeat(MAX_TEXT_UTF16 + 1) }));
    expect(result).toEqual({ ok: false, error: 'text-too-long' });
    expect(fake.callCount()).toBe(0);
  });

  it('rejects CR text and invalid profile/locale/requestId before transport', async () => {
    const fake = createFakeGatewayTransport({
      responses: [{ status: 200, bodyText: validResponse() }],
    });
    const client = createModelGatewayClient({ transport: fake.transport, token: 't'.repeat(32) });
    expect(await client.review(input({ text: 'a\r\nb' }))).toEqual({
      ok: false,
      error: 'text-contains-cr',
    });
    expect(
      await client.review({ requestId, text: 'a', profile: 'nope' as ProfileId, locale: 'zh-CN' }),
    ).toEqual({ ok: false, error: 'profile-unsupported' });
    expect(
      await client.review({ requestId, text: 'a', profile, locale: 'en' }),
    ).toEqual({ ok: false, error: 'locale-invalid' });
    expect(
      await client.review({
        requestId: 'bad id' as RequestId,
        text: 'a',
        profile,
        locale: 'zh-CN',
      }),
    ).toEqual({ ok: false, error: 'request-id-invalid' });
    expect(fake.callCount()).toBe(0);
  });
});
