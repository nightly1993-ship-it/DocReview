import { describe, expect, it } from 'vitest';

import { createStorageRestriction, restrictStorageToTrustedContexts } from '../../../src/review/provider/storage-access';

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

describe('createStorageRestriction (audit A-06)', () => {
  it('restricts once and then lets writes through', async () => {
    let calls = 0;
    const ensure = createStorageRestriction({ setAccessLevel: async () => { calls += 1; } });
    await ensure();
    await ensure();
    expect(calls).toBe(1);
  });

  it('refuses a write while the browser rejects the restriction and retries on the next one', async () => {
    let fail = true;
    let calls = 0;
    const ensure = createStorageRestriction({ setAccessLevel: async () => {
      calls += 1;
      if (fail) throw new Error('rejected');
    } });
    await expect(ensure()).rejects.toThrow('storage-unprotected');
    fail = false;
    await ensure();
    await ensure();
    expect(calls).toBe(2);
  });

  it('allows writes where the area has no access levels at all', async () => {
    await expect(createStorageRestriction({})()).resolves.toBeUndefined();
  });
});
