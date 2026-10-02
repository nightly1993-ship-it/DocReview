import { describe, expect, it } from 'vitest';

import { restrictStorageToTrustedContexts } from '../../../src/review/provider/storage-access';

describe('restrictStorageToTrustedContexts', () => {
  it('sets storage to trusted contexts only', async () => {
    const calls: unknown[] = [];
    const result = await restrictStorageToTrustedContexts({
      setAccessLevel: async (options) => { calls.push(options); },
    });
    expect(result).toBe('restricted');
    expect(calls).toEqual([{ accessLevel: 'TRUSTED_CONTEXTS' }]);
  });

  it('keeps the browser default when the area lacks setAccessLevel', async () => {
    expect(await restrictStorageToTrustedContexts(undefined)).toBe('unsupported');
    expect(await restrictStorageToTrustedContexts({})).toBe('unsupported');
  });

  it('never throws when the browser rejects the call', async () => {
    const result = await restrictStorageToTrustedContexts({
      setAccessLevel: async () => { throw new Error('unsupported area'); },
    });
    expect(result).toBe('failed');
  });
});
