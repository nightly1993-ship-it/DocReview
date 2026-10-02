import { describe, expect, it } from 'vitest';

import { createSlidingWindowLimiter } from '../../experiments/local-gateway/rate-limit.mjs';

describe('sliding window rate limiter', () => {
  it('allows up to max requests and rejects the next', () => {
    const now = 0;
    const limiter = createSlidingWindowLimiter({
      windowMs: 100,
      max: 3,
      nowMs: () => now,
    });
    expect(limiter.tryAcquire()).toBe(true);
    expect(limiter.tryAcquire()).toBe(true);
    expect(limiter.tryAcquire()).toBe(true);
    expect(limiter.tryAcquire()).toBe(false);
    expect(limiter.size()).toBe(3);
  });

  it('expires entries outside the window', () => {
    let now = 0;
    const limiter = createSlidingWindowLimiter({
      windowMs: 100,
      max: 3,
      nowMs: () => now,
    });
    expect(limiter.tryAcquire()).toBe(true); // [0]
    now = 60;
    expect(limiter.tryAcquire()).toBe(true); // [0,60]
    now = 101; // 0 expires
    expect(limiter.tryAcquire()).toBe(true); // [60,101]
    now = 161; // 60 expires
    expect(limiter.tryAcquire()).toBe(true); // [101,161]
    expect(limiter.size()).toBe(2);
    // Still at 161: no further expiry, so the window can fill to max.
    expect(limiter.tryAcquire()).toBe(true); // [101,161,161] size 3
    expect(limiter.tryAcquire()).toBe(false);
    // Move beyond the window: everything expires and requests are allowed again.
    now = 400;
    expect(limiter.tryAcquire()).toBe(true);
    expect(limiter.size()).toBe(1);
  });
});
