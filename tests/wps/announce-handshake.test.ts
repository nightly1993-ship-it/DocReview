import { describe, expect, it } from 'vitest';

import {
  ANNOUNCE_FAST_ATTEMPTS,
  ANNOUNCE_RETRY_MAX_MS,
  ANNOUNCE_RETRY_MS,
  announceRetryDelayMs,
  announceTargetOrigins,
  departTargetOrigin,
  shouldAnnounceToTop,
  handleChildReadRequest,
  shouldAcceptAck,
  shouldAckAnnounce,
} from '../../src/wps/announce-handshake';
import {
  OA_TOP_ORIGIN,
  createFrameReadRequest,
  createFrameReadResultFail,
  createFrameReadResultOk,
} from '../../src/wps/read-protocol';
import { RequestIdLedger } from '../../src/wps/request-ledger';
import type { WpsReadAttempt } from '../../src/wps/wps-read';

const OA_ORIGIN = 'http://192.168.1.2:8089';
const WPS_ORIGIN = 'http://192.168.1.7:8089';

/** Flushes pending microtasks so `.then` continuations have run. */
async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe('announce/depart target origins (fixed OA top, no probe loop)', () => {
  it('targets exactly the OA top origin for the initial announce, never the WPS origin', () => {
    expect(announceTargetOrigins()).toEqual([OA_TOP_ORIGIN]);
    expect(announceTargetOrigins()).not.toContain(WPS_ORIGIN);
    expect(announceTargetOrigins()).toEqual([OA_ORIGIN]);
  });

  it('departs to the fixed OA top origin before any ack is captured', () => {
    expect(departTargetOrigin(null)).toBe(OA_TOP_ORIGIN);
    expect(departTargetOrigin(null)).not.toBe(WPS_ORIGIN);
  });

  it('departs to the captured top origin once acked (still the OA top)', () => {
    expect(departTargetOrigin(OA_ORIGIN)).toBe(OA_TOP_ORIGIN);
  });
});

describe('shouldAckAnnounce (top side)', () => {
  it('acks a real registration, a replacement, and an already-known instance', () => {
    expect(shouldAckAnnounce('registered')).toBe(true);
    expect(shouldAckAnnounce('replaced')).toBe(true);
    expect(shouldAckAnnounce('duplicate')).toBe(true);
  });

  it('never acks a capacity or unapproved rejection', () => {
    expect(shouldAckAnnounce('rejected-capacity')).toBe(false);
    expect(shouldAckAnnounce('rejected-unapproved')).toBe(false);
  });
});

describe('shouldAcceptAck (child side)', () => {
  it('accepts an ack from the top, an approved origin, for this frame', () => {
    expect(
      shouldAcceptAck({
        eventSourceIsTop: true,
        eventOrigin: OA_ORIGIN,
        ackFrameInstanceId: 'frame-1',
        ownFrameInstanceId: 'frame-1',
      }),
    ).toBe(true);
  });

  it('rejects an ack that is not from the top', () => {
    expect(
      shouldAcceptAck({
        eventSourceIsTop: false,
        eventOrigin: OA_ORIGIN,
        ackFrameInstanceId: 'frame-1',
        ownFrameInstanceId: 'frame-1',
      }),
    ).toBe(false);
  });

  it.each(['http://evil.example:8089', WPS_ORIGIN, 'http://10.20.11.21:65501'])('rejects an ack from a non-OA origin %s', (eventOrigin) => {
    expect(
      shouldAcceptAck({
        eventSourceIsTop: true,
        eventOrigin,
        ackFrameInstanceId: 'frame-1',
        ownFrameInstanceId: 'frame-1',
      }),
    ).toBe(false);
  });

  it('rejects an ack naming a different frame instance', () => {
    expect(
      shouldAcceptAck({
        eventSourceIsTop: true,
        eventOrigin: OA_ORIGIN,
        ackFrameInstanceId: 'frame-other',
        ownFrameInstanceId: 'frame-1',
      }),
    ).toBe(false);
  });
});

describe('handleChildReadRequest (per-request response origin)', () => {
  it('ignores a request that names another frame instance', () => {
    const ledger = new RequestIdLedger();
    const posts: Array<{ targetOrigin: string }> = [];
    handleChildReadRequest({
      request: createFrameReadRequest('req-1', 'other-frame', 100),
      responseOrigin: WPS_ORIGIN,
      frameInstanceId: 'frame-1',
      ledger,
      read: async () => ({ ok: true, text: 'x' }),
      postToTop: (message, targetOrigin) => {
        posts.push({ targetOrigin });
        void message;
      },
    });
    expect(posts).toEqual([]);
  });

  it('rejects a replayed request id without re-reading', async () => {
    const ledger = new RequestIdLedger();
    let readCalls = 0;
    const posts: Array<unknown> = [];
    handleChildReadRequest({
      request: createFrameReadRequest('req-1', 'frame-1', 100),
      responseOrigin: WPS_ORIGIN,
      frameInstanceId: 'frame-1',
      ledger,
      read: async () => {
        readCalls += 1;
        return { ok: true, text: 'first' };
      },
      postToTop: (message) => {
        posts.push(message);
      },
    });
    handleChildReadRequest({
      request: createFrameReadRequest('req-1', 'frame-1', 100),
      responseOrigin: WPS_ORIGIN,
      frameInstanceId: 'frame-1',
      ledger,
      read: async () => {
        readCalls += 1;
        return { ok: true, text: 'second' };
      },
      postToTop: (message) => {
        posts.push(message);
      },
    });
    await flushMicrotasks();
    expect(readCalls).toBe(1);
    expect(posts).toEqual([createFrameReadResultOk('req-1', 'frame-1', 'first')]);
  });

  it('posts a capacity failure to the captured origin when the ledger is full', async () => {
    const ledger = new RequestIdLedger(1);
    const posts: Array<{ message: unknown; targetOrigin: string }> = [];
    handleChildReadRequest({
      request: createFrameReadRequest('req-1', 'frame-1', 100),
      responseOrigin: WPS_ORIGIN,
      frameInstanceId: 'frame-1',
      ledger,
      read: async () => ({ ok: true, text: 'x' }),
      postToTop: (message, targetOrigin) => posts.push({ message, targetOrigin }),
    });
    await flushMicrotasks();
    expect(posts).toEqual([
      {
        message: createFrameReadResultOk('req-1', 'frame-1', 'x'),
        targetOrigin: WPS_ORIGIN,
      },
    ]);
    const second: Array<{ message: unknown; targetOrigin: string }> = [];
    handleChildReadRequest({
      request: createFrameReadRequest('req-2', 'frame-1', 100),
      responseOrigin: OA_ORIGIN,
      frameInstanceId: 'frame-1',
      ledger,
      read: async () => ({ ok: true, text: 'y' }),
      postToTop: (message, targetOrigin) => second.push({ message, targetOrigin }),
    });
    expect(second).toEqual([
      {
        message: createFrameReadResultFail(
          'req-2',
          'frame-1',
          'read-limit-exceeded',
        ),
        targetOrigin: OA_ORIGIN,
      },
    ]);
  });

  it('routes two concurrent requests to their own captured origins, even when the older reply resolves last', async () => {
    const ledger = new RequestIdLedger();
    const posts: Array<{ message: unknown; targetOrigin: string }> = [];

    // First request comes from the OA top (1.2) and reads slowly.
    let resolveSlow!: (attempt: WpsReadAttempt) => void;
    const slowRead = new Promise<WpsReadAttempt>((resolve) => {
      resolveSlow = resolve;
    });
    handleChildReadRequest({
      request: createFrameReadRequest('req-1', 'frame-1', 100),
      responseOrigin: OA_ORIGIN,
      frameInstanceId: 'frame-1',
      ledger,
      read: async () => slowRead,
      postToTop: (message, targetOrigin) => posts.push({ message, targetOrigin }),
    });

    // Second request comes from another approved origin and resolves quickly.
    handleChildReadRequest({
      request: createFrameReadRequest('req-2', 'frame-1', 100),
      responseOrigin: WPS_ORIGIN,
      frameInstanceId: 'frame-1',
      ledger,
      read: async () => ({ ok: false, errorCode: 'no-wps-api' }),
      postToTop: (message, targetOrigin) => posts.push({ message, targetOrigin }),
    });
    await flushMicrotasks();

    // The quick reply already used the second request's captured origin.
    expect(posts).toEqual([
      {
        message: createFrameReadResultFail('req-2', 'frame-1', 'no-wps-api'),
        targetOrigin: WPS_ORIGIN,
      },
    ]);

    // The older request resolves late; it must still go to ITS origin (1.2),
    // never to the shared mutable origin of the newer request.
    resolveSlow({ ok: true, text: 'slow text' });
    await flushMicrotasks();
    expect(posts).toEqual([
      {
        message: createFrameReadResultFail('req-2', 'frame-1', 'no-wps-api'),
        targetOrigin: WPS_ORIGIN,
      },
      {
        message: createFrameReadResultOk('req-1', 'frame-1', 'slow text'),
        targetOrigin: OA_ORIGIN,
      },
    ]);
  });
});

describe('announce top-origin gate', () => {
  it('announces when the top-level origin is the OA top', () => {
    expect(shouldAnnounceToTop([OA_ORIGIN])).toBe(true);
    expect(shouldAnnounceToTop([WPS_ORIGIN, OA_ORIGIN])).toBe(true);
  });

  it('stays silent when the top-level origin is anything else', () => {
    expect(shouldAnnounceToTop(['http://portal.example'])).toBe(false);
    expect(shouldAnnounceToTop([OA_ORIGIN, 'http://portal.example'])).toBe(false);
    expect(shouldAnnounceToTop([WPS_ORIGIN])).toBe(false);
    expect(shouldAnnounceToTop(['null'])).toBe(false);
  });

  it('falls back to announcing when the ancestor chain is unavailable', () => {
    expect(shouldAnnounceToTop(undefined)).toBe(true);
    expect(shouldAnnounceToTop(null)).toBe(true);
    expect(shouldAnnounceToTop([])).toBe(true);
  });
});

describe('announce retry schedule', () => {
  it('keeps the fast cadence for the initial window', () => {
    for (let attempt = 0; attempt < ANNOUNCE_FAST_ATTEMPTS; attempt += 1) {
      expect(announceRetryDelayMs(attempt)).toBe(ANNOUNCE_RETRY_MS);
    }
    expect(ANNOUNCE_FAST_ATTEMPTS * ANNOUNCE_RETRY_MS).toBe(10_000);
  });

  it('then doubles up to a slow steady cadence and never stops', () => {
    const delays = Array.from({ length: 8 }, (_, i) => announceRetryDelayMs(ANNOUNCE_FAST_ATTEMPTS + i));
    expect(delays).toEqual([500, 1000, 2000, 4000, 4000, 4000, 4000, 4000]);
    expect(announceRetryDelayMs(10_000)).toBe(ANNOUNCE_RETRY_MAX_MS);
    expect(announceRetryDelayMs(Number.MAX_SAFE_INTEGER)).toBe(ANNOUNCE_RETRY_MAX_MS);
  });

  it('treats invalid attempt counts as the fast cadence', () => {
    expect(announceRetryDelayMs(Number.NaN)).toBe(ANNOUNCE_RETRY_MS);
    expect(announceRetryDelayMs(-1)).toBe(ANNOUNCE_RETRY_MS);
  });
});
