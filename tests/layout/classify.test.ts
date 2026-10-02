import { describe, expect, it } from 'vitest';

import { classifyParagraph } from '../../src/layout/classify';

describe('classifyParagraph (local ordinal rules, no model)', () => {
  it('classifies the four heading levels by leading ordinal text', () => {
    expect(classifyParagraph('一、总体要求', undefined, undefined, undefined)).toBe('h1');
    expect(classifyParagraph('（一）加强领导', undefined, undefined, undefined)).toBe('h2');
    expect(classifyParagraph('1.强化责任', undefined, undefined, undefined)).toBe('h3');
    expect(classifyParagraph('（1）落实到位', undefined, undefined, undefined)).toBe('h4');
  });

  it('recognizes multi-character Chinese ordinals', () => {
    expect(classifyParagraph('十、其他事项', undefined, undefined, undefined)).toBe('h1');
    expect(classifyParagraph('（二十三）附则', undefined, undefined, undefined)).toBe('h2');
  });

  it('classifies a centered 2号 or 小标宋 paragraph as the document title', () => {
    expect(classifyParagraph('关于深入开展某项工作的通知', 1, 22, undefined)).toBe('title');
    expect(classifyParagraph('关于深入开展某项工作的通知', 1, undefined, '方正小标宋简体')).toBe('title');
  });

  it('classifies centered but non-title paragraphs and plain text as body', () => {
    // Centered but neither 22 pt nor 小标宋: treated as body, never invented.
    expect(classifyParagraph('现将有关事项通知如下', 1, 16, '仿宋_GB2312')).toBe('body');
    expect(classifyParagraph('一般正文段落', 3, 16, '仿宋_GB2312')).toBe('body');
    expect(classifyParagraph('未以序号开头', undefined, undefined, undefined)).toBe('body');
  });
});
