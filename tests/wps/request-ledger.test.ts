import { describe, expect, it } from 'vitest';

import {
  MAX_TRACKED_REQUEST_IDS,
  RequestIdLedger,
} from '../../src/wps/request-ledger';

describe('RequestIdLedger', () => {
  it('records a new request id once', () => {
    const ledger = new RequestIdLedger();
    expect(ledger.record('req-1')).toBe('recorded');
    expect(ledger.has('req-1')).toBe(true);
    expect(ledger.size).toBe(1);
  });

  it('rejects a replayed request id and never forgets it', () => {
    const ledger = new RequestIdLedger();
    ledger.record('req-1');
    expect(ledger.record('req-1')).toBe('duplicate');
    expect(ledger.has('req-1')).toBe(true);
    expect(ledger.size).toBe(1);
  });

  it('rejects new ids once full without evicting old records (no revival)', () => {
    const ledger = new RequestIdLedger(2);
    expect(ledger.record('req-1')).toBe('recorded');
    expect(ledger.record('req-2')).toBe('recorded');
    expect(ledger.record('req-3')).toBe('capacity-exhausted');
    expect(ledger.size).toBe(2);
    // Old ids are never evicted, so replays remain rejected.
    expect(ledger.record('req-1')).toBe('duplicate');
    expect(ledger.has('req-1')).toBe(true);
    expect(ledger.has('req-2')).toBe(true);
  });

  it('defaults to the configured bounded capacity', () => {
    const ledger = new RequestIdLedger();
    for (let index = 0; index < MAX_TRACKED_REQUEST_IDS; index += 1) {
      expect(ledger.record(`req-${index}`)).toBe('recorded');
    }
    expect(ledger.record('req-extra')).toBe('capacity-exhausted');
    expect(ledger.record('req-0')).toBe('duplicate');
    expect(ledger.size).toBe(MAX_TRACKED_REQUEST_IDS);
  });
});
