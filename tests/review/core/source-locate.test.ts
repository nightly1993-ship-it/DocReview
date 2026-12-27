import { describe, expect, it } from 'vitest';
import {
  expandToUniqueSlice,
  findPreferredOccurrences,
  locatePreferredUnique,
} from '../../../src/review/core/source-locate';

describe('findPreferredOccurrences', () => {
  it('ignores a short identifier nested in a longer one', () => {
    expect(
      findPreferredOccurrences('编号SZW-ZN-BF-；表ZW-ZN-BF-', 'ZW-ZN-BF-'),
    ).toEqual(['编号SZW-ZN-BF-；表ZW-ZN-BF-'.indexOf('表') + 1]);
  });

  it('keeps overlapping non-token matches ambiguous', () => {
    expect(findPreferredOccurrences('banana', 'ana')).toEqual([1, 3]);
  });

  it('keeps two complete identical identifiers ambiguous', () => {
    expect(findPreferredOccurrences('ZW-ZN-BF-；ZW-ZN-BF-', 'ZW-ZN-BF-')).toEqual([
      0, 10,
    ]);
  });
});

describe('expandToUniqueSlice', () => {
  it('does not grow an already unique window', () => {
    expect(expandToUniqueSlice('甲乙丙', 1, 2)).toEqual({ start: 1, end: 2 });
  });

  it('grows until the window is substring-unique', () => {
    const text = 'SZW-ZN-BF-；ZW-ZN-BF-';
    const start = text.lastIndexOf('ZW-ZN-BF-');
    const expanded = expandToUniqueSlice(text, start, start + 'ZW-ZN-BF-'.length);
    expect(expanded).not.toBeNull();
    expect(text.slice(expanded!.start, expanded!.end)).toContain('ZW-ZN-BF-');
    expect(text.split(text.slice(expanded!.start, expanded!.end))).toHaveLength(2);
  });

  it('keeps UTF-16 surrogate pairs indivisible and does not cross table markers', () => {
    const text = '甲😀ABC；乙😁ABC';
    const start = text.indexOf('ABC');
    const expanded = expandToUniqueSlice(text, start, start + 3);
    expect(expanded).not.toBeNull();
    expect(text.slice(expanded!.start, expanded!.end).isWellFormed()).toBe(true);
    const tableText = '甲\u0007ABC\u0007乙\u0007ABC\u0007丙';
    expect(expandToUniqueSlice(tableText, tableText.indexOf('ABC'), tableText.indexOf('ABC') + 3)).toBeNull();
  });
});

describe('locatePreferredUnique', () => {
  it('returns a unique expanded window for a nested identifier', () => {
    const text = '封面SZW-ZN-BF-\n表ZW-ZN-BF-完';
    const located = locatePreferredUnique(text, 'ZW-ZN-BF-');
    expect(located).not.toBeNull();
    expect(text.slice(located!.start, located!.end)).toContain('ZW-ZN-BF-');
    expect(text.slice(located!.start, located!.end)).not.toContain('SZW-ZN-BF-');
  });

  it('returns null when two complete identifiers remain', () => {
    expect(locatePreferredUnique('ZW-ZN-BF-；ZW-ZN-BF-', 'ZW-ZN-BF-')).toBeNull();
  });
});
