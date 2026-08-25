export interface SlidingWindowLimiter {
  tryAcquire(): boolean;
  size(): number;
}

export declare function createSlidingWindowLimiter(options: {
  windowMs: number;
  max: number;
  nowMs?: () => number;
}): SlidingWindowLimiter;
