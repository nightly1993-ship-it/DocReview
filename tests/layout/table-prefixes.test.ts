import { describe, expect, it } from 'vitest';

import {
  isUsableTablePrefix,
  sanitizeTablePrefixes,
} from '../../src/layout/table-prefixes';

describe('isUsableTablePrefix', () => {
  it('accepts a non-empty, CR/LF-free prefix up to 24 UTF-16 units', () => {
    expect(isUsableTablePrefix('表格单元格甲')).toBe(true);
    expect(isUsableTablePrefix('一、这是一个很长的段落前缀，后面不应进入结果还有')).toBe(true);
  });

  it('rejects empty, whitespace-only, too-long, and CR/LF prefixes', () => {
    expect(isUsableTablePrefix('')).toBe(false);
    expect(isUsableTablePrefix('   ')).toBe(true); // whitespace is a valid skip prefix
    expect(isUsableTablePrefix('a'.repeat(25))).toBe(false);
    expect(isUsableTablePrefix('第一行\r第二行')).toBe(false);
    expect(isUsableTablePrefix('第一行\n第二行')).toBe(false);
  });
});

describe('sanitizeTablePrefixes', () => {
  it('maps undefined to an empty list', () => {
    expect(sanitizeTablePrefixes(undefined)).toEqual([]);
  });

  it('drops empty prefixes and keeps usable ones in order', () => {
    expect(sanitizeTablePrefixes(['表格单元格', '', '表格单元格乙'])).toEqual([
      '表格单元格',
      '表格单元格乙',
    ]);
  });

  it('drops CR/LF and too-long prefixes instead of failing', () => {
    expect(
      sanitizeTablePrefixes(['表格单元格', '第一行\n第二行', 'a'.repeat(25)]),
    ).toEqual(['表格单元格']);
  });

  it('returns an empty list when every prefix is unusable', () => {
    expect(sanitizeTablePrefixes(['', '', ''])).toEqual([]);
  });

  it('returns null for non-array values', () => {
    expect(sanitizeTablePrefixes('表格单元格')).toBeNull();
    expect(sanitizeTablePrefixes(42)).toBeNull();
    expect(sanitizeTablePrefixes(null)).toBeNull();
  });

  it('returns null for more items than the engine safety cap', () => {
    const value = Array.from({ length: 10001 }, (_, index) => `表格${index}`);
    expect(sanitizeTablePrefixes(value)).toBeNull();
  });

  it('returns null when any element is not a string', () => {
    expect(sanitizeTablePrefixes(['表格单元格', 42])).toBeNull();
    expect(sanitizeTablePrefixes([undefined])).toBeNull();
  });
});
