import { describe, expect, it } from 'vitest';

import {
  SIDEBAR_COLLAPSE_ARIA_LABEL,
  SIDEBAR_COLLAPSE_LABEL,
  SIDEBAR_FLOAT_ARIA_LABEL,
  SIDEBAR_FLOAT_LABEL,
  toggleSidebarPane,
} from '../../src/ui/sidebar-state';

describe('sidebar pane state (pure toggle seam)', () => {
  it('defaults to the low-obstruction launcher label', () => {
    expect(SIDEBAR_FLOAT_LABEL).toBe('核稿');
    expect(SIDEBAR_FLOAT_ARIA_LABEL).toContain('展开');
  });

  it('exposes the collapse button label and aria', () => {
    expect(SIDEBAR_COLLAPSE_LABEL).toBe('收起');
    expect(SIDEBAR_COLLAPSE_ARIA_LABEL).toContain('收起');
  });

  it('toggles collapsed -> expanded', () => {
    expect(toggleSidebarPane('collapsed')).toBe('expanded');
  });

  it('toggles expanded -> collapsed', () => {
    expect(toggleSidebarPane('expanded')).toBe('collapsed');
  });

  it('is a pure function (input unchanged, deterministic)', () => {
    const first = toggleSidebarPane('collapsed');
    const second = toggleSidebarPane('collapsed');
    expect(first).toBe(second);
  });
});
