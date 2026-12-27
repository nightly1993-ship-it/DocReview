import { describe, expect, it } from 'vitest';

import {
  SIDEBAR_COLLAPSE_ARIA_LABEL,
  SIDEBAR_COLLAPSE_LABEL,
  SIDEBAR_FLOAT_ARIA_LABEL,
  SIDEBAR_FLOAT_LABEL,
  SIDEBAR_PANE_STORAGE_KEY,
  readRememberedPane,
  rememberPane,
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

// 2026-11-11 用户同意：刷新公文页后保持上次展开/收起，只在本标签页的 sessionStorage 记一个标记。
describe('remembered pane state (this tab only)', () => {
  const memory = () => {
    const values = new Map<string, string>();
    return { values, storage: { getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); } } };
  };

  it('starts collapsed, stays expanded after the user expanded, and forgets on collapse', () => {
    const { values, storage } = memory();
    expect(readRememberedPane(() => storage)).toBe('collapsed');
    rememberPane(() => storage, 'expanded');
    expect([...values]).toEqual([[SIDEBAR_PANE_STORAGE_KEY, 'expanded']]);
    expect(readRememberedPane(() => storage)).toBe('expanded');
    rememberPane(() => storage, 'collapsed');
    expect(values.size).toBe(0);
    expect(readRememberedPane(() => storage)).toBe('collapsed');
  });

  it('falls back to collapsed when storage is missing, blocked or holds anything else', () => {
    const blocked = (): never => { throw new Error('blocked'); };
    expect(readRememberedPane(() => undefined)).toBe('collapsed');
    expect(readRememberedPane(blocked)).toBe('collapsed');
    expect(() => rememberPane(blocked, 'expanded')).not.toThrow();
    const { values, storage } = memory();
    values.set(SIDEBAR_PANE_STORAGE_KEY, 'true');
    expect(readRememberedPane(() => storage)).toBe('collapsed');
  });
});
