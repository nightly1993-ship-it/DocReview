/**
 * Sliding-window rate limiter for /v1/review. Tracks accepted request
 * timestamps and rejects when the window is full. Pure and injectable clock.
 */

export function createSlidingWindowLimiter({ windowMs, max, nowMs = () => Date.now() }) {
  const timestamps = [];
  return {
    tryAcquire() {
      const now = nowMs();
      const cutoff = now - windowMs;
      while (timestamps.length > 0 && timestamps[0] <= cutoff) {
        timestamps.shift();
      }
      if (timestamps.length >= max) {
        return false;
      }
      timestamps.push(now);
      return true;
    },
    size() {
      return timestamps.length;
    },
  };
}
