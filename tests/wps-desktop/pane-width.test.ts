import { describe, expect, it } from 'vitest';

import {
  DEFAULT_PANE_WIDTH,
  initialPaneWidth,
  MAX_PANE_WIDTH,
  MIN_PANE_WIDTH,
  PANE_WIDTH_STORAGE_KEY,
  savePaneWidth,
  savedPaneWidth,
} from '../../wps-desktop/src/addin/pane-width';

function memory(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => { map.set(key, value); }, map };
}

describe('pane width', () => {
  it('opens at the roomier default until the user drags it, then keeps that width within bounds', () => {
    const store = memory();
    expect(initialPaneWidth(store)).toBe(DEFAULT_PANE_WIDTH);
    savePaneWidth(452.4, store);
    expect(initialPaneWidth(store)).toBe(452);
    savePaneWidth(5000, store);
    expect(savedPaneWidth(store)).toBe(MAX_PANE_WIDTH);
    savePaneWidth(100, store);
    expect(savedPaneWidth(store)).toBe(MIN_PANE_WIDTH);
  });

  it('falls back to the default when storage is missing, broken or holds junk', () => {
    expect(initialPaneWidth(null)).toBe(DEFAULT_PANE_WIDTH);
    expect(initialPaneWidth(memory({ [PANE_WIDTH_STORAGE_KEY]: 'wide' }))).toBe(DEFAULT_PANE_WIDTH);
    const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
    expect(initialPaneWidth(broken)).toBe(DEFAULT_PANE_WIDTH);
    expect(() => savePaneWidth(400, broken)).not.toThrow();
  });
});
