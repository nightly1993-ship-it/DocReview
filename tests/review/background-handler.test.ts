import { describe, expect, it, vi } from 'vitest';

import type { RequestId } from '../../src/domain/review';
import { handleBackgroundMessage } from '../../src/review/background-handler';
import type { DeepSeekReviewer } from '../../src/review/deepseek-adapter';
import { createKeyStore, type LocalStorageAdapter } from '../../src/review/key-store';
import type { OneShotWriteOutcome } from '../../src/wps/one-shot-write';

const requestId = 'req-123' as RequestId;

function fakeKeyStore() {
  return createKeyStore({
    async get() {
      return { deepseekApiKey: 'sk-abc' };
    },
    async set() {},
    async remove() {},
  } satisfies LocalStorageAdapter);
}

function fakeReviewer(impl?: Partial<DeepSeekReviewer>): DeepSeekReviewer {
  return {
    review: impl?.review ?? (async () => ({ ok: false, error: 'upstream-failed' })),
    chat: impl?.chat ?? (async () => ({ ok: false, error: 'upstream-failed' })),
  };
}

function fakeWriter(impl?: Partial<Parameters<typeof handleBackgroundMessage>[0]['writer']>) {
  return {
    write: impl?.write ?? (async () => ({ ok: false, errorCode: 'write-failed' })),
  } as Parameters<typeof handleBackgroundMessage>[0]['writer'];
}

function deps(writer = fakeWriter()) {
  return { keyStore: fakeKeyStore(), reviewer: fakeReviewer(), writer };
}

describe('handleBackgroundMessage', () => {
  it('answers has-key with a boolean, never the key', async () => {
    const response = await handleBackgroundMessage(deps(), {
      type: 'docreview-has-key',
    });
    expect(response).toEqual({ ok: true, hasKey: true });
    expect(JSON.stringify(response)).not.toContain('sk-abc');
  });

  it('routes a valid review request to the reviewer', async () => {
    const review = vi.fn(async () => ({ ok: true as const, value: {} as never }));
    const response = await handleBackgroundMessage(
      { keyStore: fakeKeyStore(), reviewer: fakeReviewer({ review }), writer: fakeWriter() },
      {
        type: 'docreview-review',
        request: {
          requestId,
          text: '测试正文',
          profile: 'official-v1',
          locale: 'zh-CN',
        },
      },
    );
    expect(review).toHaveBeenCalledTimes(1);
    expect(response).toEqual({ ok: true, value: {} });
  });

  it('rejects unknown message types as payload-invalid', async () => {
    expect(await handleBackgroundMessage(deps(), { type: 'nope' })).toEqual({
      ok: false,
      error: 'payload-invalid',
    });
  });

  it('rejects review requests with extra or malformed fields', async () => {
    const withExtra = await handleBackgroundMessage(deps(), {
      type: 'docreview-review',
      request: {
        requestId,
        text: 'a',
        profile: 'official-v1',
        locale: 'zh-CN',
        oaUrl: 'http://evil',
      },
    });
    expect(withExtra).toEqual({ ok: false, error: 'payload-invalid' });

    const wrongProfile = await handleBackgroundMessage(deps(), {
      type: 'docreview-review',
      request: { requestId, text: 'a', profile: 'other', locale: 'zh-CN' },
    });
    expect(wrongProfile).toEqual({ ok: false, error: 'payload-invalid' });

    const wrongLocale = await handleBackgroundMessage(deps(), {
      type: 'docreview-review',
      request: { requestId, text: 'a', profile: 'official-v1', locale: 'en' },
    });
    expect(wrongLocale).toEqual({ ok: false, error: 'payload-invalid' });
  });

  it('routes a valid write request to the writer with the sender tab', async () => {
    const write = vi.fn(async (): Promise<OneShotWriteOutcome> => ({
      ok: true,
      textAfter: 'x',
    }));
    const response = await handleBackgroundMessage(
      { keyStore: fakeKeyStore(), reviewer: fakeReviewer(), writer: { write } },
      {
        type: 'docreview-write',
        request: {
          transactionId: 'tx-1',
          phase: 'write',
          rawStart: 0,
          rawEnd: 4,
          originalText: '事项',
          suggestedText: '事项（修正）',
        },
      },
      42,
    );
    expect(write).toHaveBeenCalledWith(
      expect.objectContaining({ transactionId: 'tx-1' }),
      42,
    );
    expect(response).toEqual({ ok: true, outcome: { ok: true, textAfter: 'x' } });
  });

  it('rejects malformed write requests as payload-invalid', async () => {
    const write = vi.fn();
    const response = await handleBackgroundMessage(
      { keyStore: fakeKeyStore(), reviewer: fakeReviewer(), writer: { write } },
      {
        type: 'docreview-write',
        request: { transactionId: 'tx-1', phase: 'write', rawStart: 0, rawEnd: 4 },
      },
    );
    expect(response).toEqual({ ok: false, error: 'payload-invalid' });
    expect(write).not.toHaveBeenCalled();
  });

  it('rejects a non-object message', async () => {
    expect(await handleBackgroundMessage(deps(), 'junk')).toEqual({
      ok: false,
      error: 'payload-invalid',
    });
  });
});
