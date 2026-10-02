import { describe, expect, it } from 'vitest';

import type { GatewayReviewRequest } from '../../src/review/gateway/gateway-contract';
import { createFakeReviewGateway } from '../../src/testing/review/fake-review-gateway';

function request(overrides: Partial<GatewayReviewRequest> = {}): GatewayReviewRequest {
  return {
    requestId: 'req-1',
    text: 'a\nb',
    profile: 'official-v1',
    locale: 'zh-CN',
    ...overrides,
  };
}

describe('createFakeReviewGateway', () => {
  it('returns queued unknown responses in FIFO order', async () => {
    const first = { schemaVersion: 1, requestId: 'req-1', issues: [] };
    const second = 'garbage';
    const gateway = createFakeReviewGateway({ responses: [first, second] });
    await expect(gateway.request(request())).resolves.toBe(first);
    await expect(gateway.request(request())).resolves.toBe(second);
  });

  it('resolves undefined when the queue is exhausted', async () => {
    const gateway = createFakeReviewGateway({ responses: [] });
    await expect(gateway.request(request())).resolves.toBeUndefined();
  });

  it('rejects the next request when configured to fail, then recovers', async () => {
    const gateway = createFakeReviewGateway({ responses: ['ok'], failNext: true });
    await expect(gateway.request(request())).rejects.toThrow('fake gateway failure');
    await expect(gateway.request(request())).resolves.toBe('ok');
  });

  it('records requests without mutating the caller payload', async () => {
    const payload = request();
    const gateway = createFakeReviewGateway({ responses: ['ok'] });
    await gateway.request(payload);
    payload.text = 'mutated';
    const recorded = gateway.recordedRequests();
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toEqual({
      requestId: 'req-1',
      text: 'a\nb',
      profile: 'official-v1',
      locale: 'zh-CN',
    });
  });

  it('records only the exact four Gateway fields', async () => {
    const gateway = createFakeReviewGateway({ responses: ['ok'] });
    await gateway.request(request());
    const recorded = gateway.recordedRequests()[0]!;
    expect(Object.keys(recorded).sort()).toEqual([
      'locale',
      'profile',
      'requestId',
      'text',
    ]);
  });

  it('records only the four DTO fields when passed extra runtime properties', async () => {
    const payload = {
      requestId: 'req-1',
      text: 'a\nb',
      profile: 'official-v1',
      locale: 'zh-CN',
      documentSessionId: 'session-1',
      documentId: 'doc-1',
      frameId: 0,
      sourceFingerprint: 'sha256:34021c80aa5d3eaf0c011df153d31d7bf8377e39b1fb0a55d7dc6b60895cd587',
      oaUrl: 'https://oa.example/doc?id=1',
    } as unknown as GatewayReviewRequest;
    const gateway = createFakeReviewGateway({ responses: ['ok'] });
    await gateway.request(payload);
    const recorded = gateway.recordedRequests()[0]!;
    expect(recorded).toEqual({
      requestId: 'req-1',
      text: 'a\nb',
      profile: 'official-v1',
      locale: 'zh-CN',
    });
    expect(Object.keys(recorded).sort()).toEqual([
      'locale',
      'profile',
      'requestId',
      'text',
    ]);
    const serialized = JSON.stringify(gateway.recordedRequests());
    expect(serialized).not.toContain('session-1');
    expect(serialized).not.toContain('doc-1');
    expect(serialized).not.toContain('frameId');
    expect(serialized).not.toContain('34021c80');
    expect(serialized).not.toContain('https://oa.example');
  });

  it('records no local session, document, frame, or fingerprint identifiers', async () => {
    const gateway = createFakeReviewGateway({ responses: ['ok'] });
    await gateway.request(request());
    const serialized = JSON.stringify(gateway.recordedRequests());
    expect(serialized).not.toContain('documentSession');
    expect(serialized).not.toContain('documentId');
    expect(serialized).not.toContain('frameId');
    expect(serialized).not.toContain('fingerprint');
    expect(serialized).not.toContain('http://');
    expect(serialized).not.toContain('session-');
  });

  it('does not mutate the queued response objects', async () => {
    const response = { schemaVersion: 1, requestId: 'req-1', issues: [] };
    const gateway = createFakeReviewGateway({ responses: [response] });
    const resolved = await gateway.request(request());
    expect(resolved).toBe(response);
    expect(resolved).toEqual({ schemaVersion: 1, requestId: 'req-1', issues: [] });
  });

  it('tracks the remaining response count', async () => {
    const gateway = createFakeReviewGateway({ responses: ['a', 'b'] });
    expect(gateway.responsesRemaining()).toBe(2);
    await gateway.request(request());
    expect(gateway.responsesRemaining()).toBe(1);
  });
});
