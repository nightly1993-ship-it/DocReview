import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { reviewTextDiff } from '../../src/ui/review-diff';
import { ReviewComparison } from '../../src/ui/ReviewComparison';

describe('display-only review differences', () => {
  it('isolates multiple edits while leaving their shared context unmarked', () => {
    const diff = reviewTextDiff('前期，生态部已编制方案(2026年)。', '前期，生态运营部已编制方案（2026年）。');
    expect(diff.filter((part) => part.kind === 'added').map((part) => part.text)).toEqual(['运营', '（', '）']);
    expect(diff.filter((part) => part.kind === 'removed').map((part) => part.text)).toEqual(['(', ')']);
  });

  it.each([
    ['', '新增'], ['删除', ''], ['', ''], ['无需修改', '无需修改'],
    ['特此 通知。', '特此通知。'], ['2026年8月 日', '2026年8月×日'],
    ['甲\r\n乙', '甲\n乙'], ['甲😀乙', '甲😄乙'], ['甲\u3000乙\t丙', '甲乙丙'],
    ['甲'.repeat(2048), '乙'.repeat(2048)], ['相同甲'.repeat(700), '相同乙'.repeat(700)],
  ])('preserves both inputs losslessly (%#)', (original, suggested) => {
    const diff = reviewTextDiff(original, suggested);
    expect(diff.filter((part) => part.kind !== 'added').map((part) => part.text).join('')).toBe(original);
    expect(diff.filter((part) => part.kind !== 'removed').map((part) => part.text).join('')).toBe(suggested);
    for (const part of diff) {
      expect(part.text.isWellFormed()).toBe(true);
      expect(part.text.length).toBeGreaterThan(0);
    }
  });

  it('renders semantic changes and makes removed whitespace visible', () => {
    const html = renderToStaticMarkup(createElement(ReviewComparison, { original: '特此 通知。', suggested: '特此通知。' }));
    expect(html).toContain('<del class="docreview-diff-removed">');
    expect(html).toContain('title="空格"');
    expect(html).toContain('>·</span>');
    expect(html).toContain('修改建议');
  });

  it('escapes suggested markup and renders insertion without interpreting HTML', () => {
    const html = renderToStaticMarkup(createElement(ReviewComparison, { original: '甲', suggested: '甲<script>alert(1)</script>' }));
    expect(html).toContain('<ins class="docreview-diff-added">');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<script>');
  });
});
