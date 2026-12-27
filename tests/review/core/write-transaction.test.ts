import { describe, expect, it } from 'vitest';

import {
  expectedAfterNormalized,
  focusLayoutAnchorRange,
  isRestoreVerified,
  isReviewedSessionCurrent,
  isWriteVerified,
  locateRevealRawRange,
  locateUniqueRawRange,
  minimalReplaceSpan,
  shrinkRangeExcludingBreaks,
  mapRejectionReason,
} from '../../../src/review/core/write-transaction';

describe('isReviewedSessionCurrent', () => {
  const identity = { documentSessionId: 's1' };

  it('accepts the reviewed page session', () => {
    expect(isReviewedSessionCurrent(identity, 's1')).toBe(true);
  });

  it('rejects a different session or missing identity', () => {
    expect(isReviewedSessionCurrent(identity, 's2')).toBe(false);
    expect(isReviewedSessionCurrent(null, 's1')).toBe(false);
  });
});

describe('mapRejectionReason', () => {
  it('maps resolver rejection reasons to write error codes', () => {
    expect(mapRejectionReason('source-not-found')).toBe('source-not-found');
    expect(mapRejectionReason('source-ambiguous')).toBe('source-ambiguous');
    expect(mapRejectionReason('no-change')).toBe('no-change');
    expect(mapRejectionReason('unknown-rule-id')).toBe('source-not-found');
    expect(mapRejectionReason('range-conflict')).toBe('source-ambiguous');
    expect(mapRejectionReason(undefined)).toBe('source-not-found');
  });
});

describe('minimalReplaceSpan', () => {
  it('replaces only the differing middle', () => {
    expect(minimalReplaceSpan('明显的冲突和滞后', '明显冲突和滞后')).toEqual({
      originalStart: 2,
      originalEnd: 3,
      insertText: '',
    });
    expect(minimalReplaceSpan('以下是内容：', '现将内容说明如下：')).toEqual({
      originalStart: 0,
      originalEnd: 5,
      insertText: '现将内容说明如下',
    });
  });
});

describe('shrinkRangeExcludingBreaks', () => {
  it('drops trailing paragraph marks from the write range', () => {
    expect(shrinkRangeExcludingBreaks('abc\rdef', 0, 4)).toEqual({
      start: 0,
      end: 3,
    });
  });
});

describe('locateUniqueRawRange', () => {
  it('finds a unique LF original inside a CR raw document', () => {
    expect(locateUniqueRawRange('甲\r乙\r丙', '乙')).toEqual({ start: 2, end: 3 });
    expect(locateUniqueRawRange('foo\r\nbar\r\nbaz', 'foo\nbar')).toEqual({
      start: 0,
      end: 8,
    });
  });

  it('returns null when the original appears twice', () => {
    expect(locateUniqueRawRange('是是', '是')).toBeNull();
  });
});

describe('focusLayoutAnchorRange', () => {
  // 2026-11-03 实测：落款“深圳湾科技发展有限公司”也是标题开头，单凭本段文字定位不唯一。
  const text = '深圳湾科技发展有限公司关于报告\r正文。\r \r深圳湾科技发展有限公司\r2026年10月29日\r';
  it('selects only the paragraph once its neighbours made the locator unique', () => {
    const anchor = ' \n深圳湾科技发展有限公司\n2026年10月29日';
    const match = locateRevealRawRange(text, anchor)!;
    expect(match.occurrenceCount).toBe(1);
    const focused = focusLayoutAnchorRange(text, match, anchor);
    expect(text.slice(focused.start, focused.end)).toBe('深圳湾科技发展有限公司');
    expect(focused.start).toBe(text.lastIndexOf('深圳湾'));
  });
  it('keeps the whole range for a blank paragraph or a plain locator', () => {
    const blank = { start: 16, end: 23 };
    expect(focusLayoutAnchorRange(text, blank, '正文。\n\n深圳湾')).toBe(blank);
    expect(focusLayoutAnchorRange(text, blank, '正文。')).toBe(blank);
    expect(focusLayoutAnchorRange(text, { start: 0, end: 5 }, 'x\n不在范围内\ny')).toEqual({ start: 0, end: 5 });
  });
});

describe('locateRevealRawRange', () => {
  it('returns the first occurrence and the count when the snippet repeats', () => {
    expect(locateRevealRawRange('是是', '是')).toEqual({
      start: 0,
      end: 1,
      occurrenceCount: 2,
    });
  });

  it('jumps to the standalone identifier rather than the nested one', () => {
    const text = 'SZW-ZN-BF-；ZW-ZN-BF-';
    const located = locateRevealRawRange(text, 'ZW-ZN-BF-');
    expect(located?.occurrenceCount).toBe(1);
    expect(text.slice(located!.start, located!.end)).toContain('ZW-ZN-BF-');
    expect(text.slice(located!.start, located!.end).startsWith('S')).toBe(false);
  });

  it('maps an LF original onto CR raw text', () => {
    expect(locateRevealRawRange('甲\r乙\r丙', '乙')).toEqual({
      start: 2,
      end: 3,
      occurrenceCount: 1,
    });
  });

  it('returns null when the snippet is absent', () => {
    expect(locateRevealRawRange('现将有关事项通知如下', '没有这段')).toBeNull();
  });

  it('ignores fullwidth spaces and punctuation differences for jump', () => {
    expect(
      locateRevealRawRange('现将有关事项通知如下', '现将 有关事项通知如下：'),
    ).toEqual({
      start: 0,
      end: 10,
      occurrenceCount: 1,
    });
    expect(
      locateRevealRawRange('各有关单位：', '各有关单位:'),
    ).toEqual({
      start: 0,
      end: 5,
      occurrenceCount: 1,
    });
  });
});

describe('expectedAfterNormalized', () => {
  it('replaces only the single range', () => {
    expect(
      expectedAfterNormalized('今天是星期一', { start: 3, end: 6 }, '周二'),
    ).toBe('今天是周二');
    expect(expectedAfterNormalized('abc', { start: 0, end: 3 }, 'xyz')).toBe('xyz');
    expect(expectedAfterNormalized('abc', { start: 0, end: 0 }, 'xyz')).toBe('xyzabc');
  });
});

describe('write / restore verification', () => {
  it('verifies only an exact full-text match', () => {
    expect(isWriteVerified('今天是周二', '今天是周二')).toBe(true);
    expect(isWriteVerified('今天是周二。', '今天是周二')).toBe(false);
    expect(isRestoreVerified('今天是星期一', '今天是星期一')).toBe(true);
    expect(isRestoreVerified('今天是星期二', '今天是星期一')).toBe(false);
  });
});
