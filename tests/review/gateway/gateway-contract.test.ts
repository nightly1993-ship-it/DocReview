import { describe, expect, it } from 'vitest';

import type { ProfileId, RequestId } from '../../../src/domain/review';
import { buildGatewayReviewRequest } from '../../../src/review/gateway/gateway-contract';
import { MAX_TEXT_UTF16 } from '../../../src/review/gateway/gateway-limits';

const approvedProfiles = new Set<ProfileId>(['official-v1' as ProfileId]);
const requestId = 'req-123' as RequestId;

describe('buildGatewayReviewRequest', () => {
  it('builds an exact four-field request', () => {
    const result = buildGatewayReviewRequest(
      { requestId, text: 'a\nb', profile: 'official-v1' as ProfileId, locale: 'zh-CN' },
      { approvedProfiles },
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(Object.keys(result.value).sort()).toEqual([
        'locale',
        'profile',
        'requestId',
        'text',
      ]);
    }
  });

  it('accepts canonical LF text', () => {
    const result = buildGatewayReviewRequest(
      { requestId, text: 'a\nb\n', profile: 'official-v1' as ProfileId, locale: 'zh' },
      { approvedProfiles },
    );
    expect(result.ok).toBe(true);
  });

  it('rejects text containing CR line endings', () => {
    const result = buildGatewayReviewRequest(
      { requestId, text: 'a\r\nb', profile: 'official-v1' as ProfileId, locale: 'zh' },
      { approvedProfiles },
    );
    expect(result).toEqual({ ok: false, errors: ['text-contains-cr'] });
  });

  it('rejects an unsupported profile', () => {
    const result = buildGatewayReviewRequest(
      { requestId, text: 'a', profile: 'unknown' as ProfileId, locale: 'zh' },
      { approvedProfiles },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContain('profile-unsupported');
    }
  });

  it('rejects an invalid request id', () => {
    const result = buildGatewayReviewRequest(
      { requestId: 'bad id!' as RequestId, text: 'a', profile: 'official-v1' as ProfileId, locale: 'zh' },
      { approvedProfiles },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContain('request-id-invalid');
    }
  });

  it('rejects an invalid locale', () => {
    const result = buildGatewayReviewRequest(
      { requestId, text: 'a', profile: 'official-v1' as ProfileId, locale: 'not a locale!!' },
      { approvedProfiles },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContain('locale-invalid');
    }
  });

  it('accepts boundary-length requestId and profile, rejects one past the boundary', () => {
    const longRequestId = 'a'.repeat(64) as RequestId;
    const longProfile = 'a'.repeat(64) as ProfileId;
    expect(
      buildGatewayReviewRequest(
        { requestId: longRequestId, text: 'a', profile: 'a'.repeat(64) as ProfileId, locale: 'zh' },
        { approvedProfiles: new Set([longProfile]) },
      ).ok,
    ).toBe(true);
    expect(
      buildGatewayReviewRequest(
        { requestId: 'a'.repeat(65) as RequestId, text: 'a', profile: longProfile, locale: 'zh' },
        { approvedProfiles: new Set([longProfile]) },
      ).ok,
    ).toBe(false);
    expect(
      buildGatewayReviewRequest(
        { requestId: longRequestId, text: 'a', profile: 'a'.repeat(65) as ProfileId, locale: 'zh' },
        { approvedProfiles: new Set(['a'.repeat(65) as ProfileId]) },
      ).ok,
    ).toBe(false);
  });

  it('accepts boundary-length locale and rejects one past the boundary', () => {
    // 35 chars total: 3 + 1 + 8 + 1 + 8 + 1 + 8 + 1 + 4 = 35
    const exact35 = 'abc-cdefghij-klmnopqr-stuvwxyz-abcd';
    expect(exact35.length).toBe(35);
    expect(
      buildGatewayReviewRequest(
        { requestId, text: 'a', profile: 'official-v1' as ProfileId, locale: exact35 },
        { approvedProfiles },
      ).ok,
    ).toBe(true);
    expect(
      buildGatewayReviewRequest(
        { requestId, text: 'a', profile: 'official-v1' as ProfileId, locale: 'a' },
        { approvedProfiles },
      ).ok,
    ).toBe(false);
    expect(
      buildGatewayReviewRequest(
        { requestId, text: 'a', profile: 'official-v1' as ProfileId, locale: 'a' + exact35 },
        { approvedProfiles },
      ).ok,
    ).toBe(false);
  });

  it('never leaks extra session/document fields through the builder', () => {
    const session = {
      requestId,
      text: 'a',
      profile: 'official-v1' as ProfileId,
      locale: 'zh',
      documentSessionId: 'session-1',
      sourceFingerprint: 'sha256:deadbeef',
      oaUrl: 'http://oa.example',
      documentId: 'doc-1',
      frameId: 0,
    };
    const result = buildGatewayReviewRequest(session, { approvedProfiles });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(Object.keys(result.value).sort()).toEqual([
        'locale',
        'profile',
        'requestId',
        'text',
      ]);
      const serialized = JSON.stringify(result.value);
      expect(serialized).not.toContain('session-1');
      expect(serialized).not.toContain('deadbeef');
      expect(serialized).not.toContain('http://oa.example');
      expect(serialized).not.toContain('doc-1');
      expect(serialized).not.toContain('frameId');
    }
  });

  it('rejects empty and over-cap text as text-too-long (M3a limit)', () => {
    const empty = buildGatewayReviewRequest(
      { requestId, text: '', profile: 'official-v1' as ProfileId, locale: 'zh' },
      { approvedProfiles },
    );
    expect(empty).toEqual({ ok: false, errors: ['text-too-long'] });

    const boundary = buildGatewayReviewRequest(
      { requestId, text: 'a'.repeat(MAX_TEXT_UTF16), profile: 'official-v1' as ProfileId, locale: 'zh' },
      { approvedProfiles },
    );
    expect(boundary.ok).toBe(true);

    const over = buildGatewayReviewRequest(
      { requestId, text: 'a'.repeat(MAX_TEXT_UTF16 + 1), profile: 'official-v1' as ProfileId, locale: 'zh' },
      { approvedProfiles },
    );
    expect(over).toEqual({ ok: false, errors: ['text-too-long'] });
  });
});
