import { describe, expect, it } from 'vitest';

import css from '../../src/ui/sidebar.css?raw';

describe('sidebar.css long result list', () => {
  it('defers rendering of off-screen issue cards but keeps the first two eager', () => {
    const rule = /\.docreview-issue-list > \.docreview-issue:nth-child\(n \+ 3\):not\(\.docreview-issue-collapsed\)\s*\{([^}]*)\}/u.exec(css);
    expect(rule).not.toBeNull();
    expect(rule![1]).toMatch(/content-visibility:\s*auto;/u);
    // Paired with a remembered intrinsic size so skipped cards do not collapse to 0px.
    expect(rule![1]).toMatch(/contain-intrinsic-size:\s*auto none auto \d+px;/u);
  });

  it('never applies content-visibility outside the issue list', () => {
    expect(css.match(/content-visibility:/gu)).toHaveLength(1);
  });
});
