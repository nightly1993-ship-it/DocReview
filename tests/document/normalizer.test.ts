import { describe, expect, it } from 'vitest';

import {
  mapNormalizedRangeToRaw,
  normalizeLineEndings,
  normalizeLineEndingsText,
} from '../../src/document/normalizer';

describe('normalizeLineEndings', () => {
  it('preserves canonical LF text unchanged', () => {
    const result = normalizeLineEndings('a\nb');
    expect(result.normalizedText).toBe('a\nb');
  });

  it('converts CRLF to LF', () => {
    expect(normalizeLineEndings('a\r\nb').normalizedText).toBe('a\nb');
  });

  it('converts a lone CR to LF', () => {
    expect(normalizeLineEndings('a\rb').normalizedText).toBe('a\nb');
  });

  it('handles mixed and consecutive endings', () => {
    expect(normalizeLineEndings('a\r\nb\rc\r\n\nd').normalizedText).toBe(
      'a\nb\nc\n\nd',
    );
  });

  it('handles empty text', () => {
    const result = normalizeLineEndings('');
    expect(result.normalizedText).toBe('');
    expect(result.normalizedBoundaryToRawBoundary).toEqual([0]);
  });

  it('preserves non-line-ending UTF-16 code units exactly', () => {
    expect(normalizeLineEndings('aB1 。\t  ').normalizedText).toBe('aB1 。\t  ');
  });
});

describe('normalizedBoundaryToRawBoundary', () => {
  it('maps plain text boundaries one-to-one', () => {
    expect(normalizeLineEndings('ab').normalizedBoundaryToRawBoundary).toEqual([
      0, 1, 2,
    ]);
  });

  it('maps a CRLF newline start before CR and end after LF', () => {
    expect(normalizeLineEndings('a\r\nb').normalizedBoundaryToRawBoundary).toEqual(
      [0, 1, 3, 4],
    );
  });

  it('maps a lone CR newline to a single raw position', () => {
    expect(normalizeLineEndings('a\rb').normalizedBoundaryToRawBoundary).toEqual([
      0, 1, 2, 3,
    ]);
  });
});

describe('mapNormalizedRangeToRaw', () => {
  const crlf = normalizeLineEndings('a\r\nb');

  it('converts a subrange that spans a CRLF to the raw CRLF span', () => {
    // normalized "a\nb": range [1,2) is the newline
    expect(
      mapNormalizedRangeToRaw(
        crlf.normalizedBoundaryToRawBoundary,
        crlf.normalizedText.length,
        { start: 1, end: 2 },
      ),
    ).toEqual({ start: 1, end: 3 });
  });

  it('converts a full-text range', () => {
    expect(
      mapNormalizedRangeToRaw(
        crlf.normalizedBoundaryToRawBoundary,
        crlf.normalizedText.length,
        { start: 0, end: 3 },
      ),
    ).toEqual({ start: 0, end: 4 });
  });

  it('supports zero-length ranges', () => {
    expect(
      mapNormalizedRangeToRaw(
        crlf.normalizedBoundaryToRawBoundary,
        crlf.normalizedText.length,
        { start: 2, end: 2 },
      ),
    ).toEqual({ start: 3, end: 3 });
  });

  it('rejects non-integer bounds', () => {
    expect(() =>
      mapNormalizedRangeToRaw(
        crlf.normalizedBoundaryToRawBoundary,
        crlf.normalizedText.length,
        { start: 0.5, end: 2 },
      ),
    ).toThrow(RangeError);
  });

  it('rejects out-of-bounds ranges', () => {
    expect(() =>
      mapNormalizedRangeToRaw(
        crlf.normalizedBoundaryToRawBoundary,
        crlf.normalizedText.length,
        { start: 0, end: 4 },
      ),
    ).toThrow(RangeError);
    expect(() =>
      mapNormalizedRangeToRaw(
        crlf.normalizedBoundaryToRawBoundary,
        crlf.normalizedText.length,
        { start: -1, end: 2 },
      ),
    ).toThrow(RangeError);
  });

  it('rejects reversed ranges where start exceeds end', () => {
    expect(() =>
      mapNormalizedRangeToRaw(
        crlf.normalizedBoundaryToRawBoundary,
        crlf.normalizedText.length,
        { start: 2, end: 1 },
      ),
    ).toThrow(RangeError);
  });

  it('rejects a boundary map whose length does not match normalized length + 1', () => {
    expect(() =>
      mapNormalizedRangeToRaw([0, 1, 3], crlf.normalizedText.length, {
        start: 0,
        end: 1,
      }),
    ).toThrow(RangeError);
  });

  it('treats surrogate pairs as two UTF-16 code units', () => {
    const pair = normalizeLineEndings('a😀b');
    expect(pair.normalizedText.length).toBe(4);
    expect(pair.normalizedBoundaryToRawBoundary).toEqual([0, 1, 2, 3, 4]);
    expect(
      mapNormalizedRangeToRaw(
        pair.normalizedBoundaryToRawBoundary,
        pair.normalizedText.length,
        { start: 1, end: 3 },
      ),
    ).toEqual({ start: 1, end: 3 });
  });
});


it('text-only normalization preserves exactly the same UTF-16 text without allocating offsets', () => {
  const cases = ['', '\r\n', '\r\r\n\n', '甲\t乙\r😀\u2028\ud800\r\n\udfff', '原文\r\n'.repeat(10000)];
  for (const raw of cases) expect(normalizeLineEndingsText(raw)).toBe(normalizeLineEndings(raw).normalizedText);
});
