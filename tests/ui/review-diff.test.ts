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

  it('highlights new whitespace without treating a placeholder or retained spaces as insertions', () => {
    const added = renderToStaticMarkup(createElement(ReviewComparison, { original: '', suggested: '　' }));
    expect(added).toContain('<ins class="docreview-diff-added">（全角空格 × 1）</ins>');
    expect(added).not.toContain('<del');
    const retained = renderToStaticMarkup(createElement(ReviewComparison, { original: ' ', suggested: '  ' }));
    expect(retained).toContain('空格 × 2');
    expect(retained).not.toMatch(/<(?:del|ins)\b/u);
  });

  it('escapes suggested markup and renders insertion without interpreting HTML', () => {
    const html = renderToStaticMarkup(createElement(ReviewComparison, { original: '甲', suggested: '甲<script>alert(1)</script>' }));
    expect(html).toContain('<ins class="docreview-diff-added">');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<script>');
  });

  // 2026-11-06 S7 实测：卡片里的软回车显示为看不见的控制字符。
  it('draws a soft line break as a visible mark in unchanged and changed text', () => {
    const html = renderToStaticMarkup(createElement(ReviewComparison, { original: '甲\u000b乙错', suggested: '甲\u000b乙对\u000b' }));
    expect(html).not.toContain('\u000b');
    expect(html.match(/软回车/gu)!.length).toBeGreaterThanOrEqual(3);
    const reminder = renderToStaticMarkup(createElement(ReviewComparison, { original: '甲\u000b乙', suggested: '甲\u000b乙' }));
    expect(reminder).not.toContain('\u000b');
    expect(reminder).toContain('aria-label="软回车"');
    const conflict = renderToStaticMarkup(createElement(ReviewComparison, { original: '冲突句', suggested: '冲突句', isReminder: false }));
    expect(conflict).toContain('冲突句');
    expect(reminder).toContain('docreview-comparison-note');
    expect(conflict).not.toContain('docreview-comparison-note');
  });
});
