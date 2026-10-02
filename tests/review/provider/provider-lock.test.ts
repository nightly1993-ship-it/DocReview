import { describe, expect, it } from 'vitest';

import {
  createInMemoryProviderLock,
  createWebLocksProviderLock,
} from '../../../src/review/provider/provider-lock';

describe('provider mutation lock', () => {
  it('serializes concurrent mutations for the same provider id', async () => {
    const lock = createInMemoryProviderLock();
    const order: string[] = [];
    const first = lock.withLock('a', async () => {
      order.push('a-start');
      await new Promise((resolve) => setTimeout(resolve, 10));
      order.push('a-end');
    });
    const second = lock.withLock('a', async () => {
      order.push('b');
    });
    await Promise.all([first, second]);
    expect(order).toEqual(['a-start', 'a-end', 'b']);
  });

  it('does not serialize across different provider ids', async () => {
    const lock = createInMemoryProviderLock();
    const order: string[] = [];
    await Promise.all([
      lock.withLock('a', async () => {
        order.push('a');
      }),
      lock.withLock('b', async () => {
        order.push('b');
      }),
    ]);
    expect(order.sort()).toEqual(['a', 'b']);
  });

  it('keeps the queue alive when a body rejects', async () => {
    const lock = createInMemoryProviderLock();
    await expect(lock.withLock('a', async () => Promise.reject(new Error('x')))).rejects.toThrow(
      'x',
    );
    let ran = false;
    await lock.withLock('a', async () => {
      ran = true;
    });
    expect(ran).toBe(true);
  });

  it('fails closed when Web Locks are unavailable', async () => {
    const lock = createWebLocksProviderLock(null);
    await expect(lock.withLock('a', async () => 1)).rejects.toThrow(
      'provider-mutation-lock-unavailable',
    );
  });
});
