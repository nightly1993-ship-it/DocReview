import { describe, expect, it } from 'vitest';

import {
  PRE_WRITE_LAYOUT_APPLY_ERRORS,
  shouldLockAfterLayoutApply,
} from '../../src/layout/apply-lock';

describe('shouldLockAfterLayoutApply', () => {
  it('does not lock when the request was never dispatched', () => {
    expect(
      shouldLockAfterLayoutApply({ stage: 'not-dispatched' }),
    ).toBe(false);
  });

  it('does not lock on a bounded success envelope (已尝试套用 N 段)', () => {
    expect(shouldLockAfterLayoutApply({ stage: 'success' })).toBe(false);
  });

  it('does not lock on known pre-write error codes', () => {
    for (const error of PRE_WRITE_LAYOUT_APPLY_ERRORS) {
      expect(
        shouldLockAfterLayoutApply({
          stage: PRE_WRITE_LAYOUT_APPLY_ERRORS.includes(error) ? 'pre-write-failure' : 'unknown-failure',
        }),
      ).toBe(false);
    }
    expect(PRE_WRITE_LAYOUT_APPLY_ERRORS).toEqual([
      'target-ambiguous',
      'target-changed',
      'no-wps-api',
      'read-only',
      'payload-invalid',
    ]);
  });

  it('locks when sendMessage throws after dispatch', () => {
    expect(shouldLockAfterLayoutApply({ stage: 'dispatch-threw' })).toBe(true);
  });

  it('locks when the document went stale after dispatch', () => {
    expect(shouldLockAfterLayoutApply({ stage: 'document-stale' })).toBe(true);
  });

  it('locks on a lost or malformed response envelope', () => {
    expect(shouldLockAfterLayoutApply({ stage: 'bad-envelope' })).toBe(true);
  });

  it('locks on ok:false errors that may follow partial WPS writes', () => {
    for (const error of [
      'api-unsupported',
      'inject-failed',
      'apply-failed',
      'internal-error',
    ]) {
      expect(PRE_WRITE_LAYOUT_APPLY_ERRORS.includes(error)).toBe(false);
      expect(
        shouldLockAfterLayoutApply({
          stage: PRE_WRITE_LAYOUT_APPLY_ERRORS.includes(error) ? 'pre-write-failure' : 'unknown-failure',
        }),
      ).toBe(true);
    }
  });
});
