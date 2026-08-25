import { describe, expect, it } from 'vitest';

import {
  SIDEBAR_AVAILABLE_CUSTOM_PROPERTY,
  SIDEBAR_BOTTOM_CUSTOM_PROPERTY,
  SIDEBAR_DEFAULT_WIDTH_PX,
  SIDEBAR_MAX_Z_INDEX,
  SIDEBAR_MIN_HEIGHT_PX,
  SIDEBAR_MIN_USABLE_HEIGHT_PX,
  SIDEBAR_MIN_WIDTH_PX,
  SIDEBAR_SAFE_BOTTOM_GAP_PX,
  SIDEBAR_SAFE_TOP_PX,
  SIDEBAR_TOP_CUSTOM_PROPERTY,
  clampSidebarWidth,
  expandedSidebarStyle,
  resolveExpandedSidebarLayout,
} from '../../src/ui/sidebar-layout';

/**
 * Reference implementation of the CSS expressions (same degradation rules) so
 * the pure resolver and the emitted CSS can be proven equivalent without a
 * browser:
 * - bottom = min(8, 100vh)
 * - top = max(0, min(172, 100vh - bottom - 40))
 * - available = max(0, 100vh - top - bottom)
 * - minHeight = min(120, available)
 */
function cssReference(viewportHeight: number): {
  top: number;
  bottom: number;
  available: number;
  minHeight: number;
} {
  const bottom = Math.min(SIDEBAR_SAFE_BOTTOM_GAP_PX, viewportHeight);
  const top = Math.max(
    0,
    Math.min(
      SIDEBAR_SAFE_TOP_PX,
      viewportHeight - bottom - SIDEBAR_MIN_USABLE_HEIGHT_PX,
    ),
  );
  const available = Math.max(0, viewportHeight - top - bottom);
  const minHeight = Math.min(SIDEBAR_MIN_HEIGHT_PX, available);
  return { top, bottom, available, minHeight };
}

describe('sidebar layout contract (expanded panel)', () => {
  it('starts below the OA/WPS fixed top toolbar', () => {
    // Conservative safe-top range agreed for the current desktop OA toolbar.
    expect(SIDEBAR_SAFE_TOP_PX).toBeGreaterThanOrEqual(168);
    expect(SIDEBAR_SAFE_TOP_PX).toBeLessThanOrEqual(176);
  });

  it('uses the CSS maximum integer z-index for panel and host', () => {
    expect(SIDEBAR_MAX_Z_INDEX).toBe(2147483647);
    expect(expandedSidebarStyle().zIndex).toBe(2147483647);
  });

  it('emits the same-source custom-property family for top/bottom/available', () => {
    const style = expandedSidebarStyle() as Record<string, unknown>;
    expect(style[SIDEBAR_BOTTOM_CUSTOM_PROPERTY]).toBe('min(8px, 100vh)');
    expect(style[SIDEBAR_TOP_CUSTOM_PROPERTY]).toBe(
      'max(0px, min(172px, calc(100vh - var(--docreview-sidebar-bottom) - 40px)))',
    );
    expect(style[SIDEBAR_AVAILABLE_CUSTOM_PROPERTY]).toBe(
      'max(0px, calc(100vh - var(--docreview-sidebar-top) - var(--docreview-sidebar-bottom)))',
    );
    // Every consumed property reads the same variables; no independent numbers.
    expect(style.top).toBe('var(--docreview-sidebar-top)');
    expect(style.bottom).toBe('var(--docreview-sidebar-bottom)');
    expect(style.maxHeight).toBe('var(--docreview-sidebar-available)');
    expect(style.minHeight).toBe(
      `min(120px, var(--docreview-sidebar-available))`,
    );
    expect(style.width).toBe(`${SIDEBAR_DEFAULT_WIDTH_PX}px`);
  });

  it('clamps drag width between the minimum and the viewport',
    () => {
      expect(clampSidebarWidth(1280, 200)).toBe(SIDEBAR_MIN_WIDTH_PX);
      expect(clampSidebarWidth(1280, 500)).toBe(500);
      expect(clampSidebarWidth(1280, 4000)).toBe(1272);
      expect(clampSidebarWidth(280, 400)).toBe(SIDEBAR_MIN_WIDTH_PX);
    },
  );
});

describe('resolveExpandedSidebarLayout (pure numeric invariants)', () => {
  // Normal desktop, small viewports, the >=48 boundary, and sub-48 viewports
  // (including zero) where the 40px minimum is no longer promised.
  const viewports = [1290, 300, 250, 180, 100, 48, 47, 8, 0];

  for (const viewport of viewports) {
    it(`viewport ${viewport}: non-negative, minHeight <= available, fits viewport`, () => {
      const layout = resolveExpandedSidebarLayout(viewport);
      expect(layout.topPx).toBeGreaterThanOrEqual(0);
      expect(layout.bottomPx).toBeGreaterThanOrEqual(0);
      expect(layout.availableHeightPx).toBeGreaterThanOrEqual(0);
      expect(layout.minHeightPx).toBeGreaterThanOrEqual(0);
      expect(layout.minHeightPx).toBeLessThanOrEqual(layout.availableHeightPx);
      expect(
        layout.topPx + layout.bottomPx + layout.availableHeightPx,
      ).toBeLessThanOrEqual(viewport);
    });
  }

  it('matches the CSS reference formulas exactly on every viewport', () => {
    for (const viewport of viewports) {
      const layout = resolveExpandedSidebarLayout(viewport);
      const ref = cssReference(viewport);
      expect(layout.topPx).toBe(ref.top);
      expect(layout.bottomPx).toBe(ref.bottom);
      expect(layout.availableHeightPx).toBe(ref.available);
      expect(layout.minHeightPx).toBe(ref.minHeight);
    }
  });

  it('keeps the desktop safe-top 172px for normal viewports', () => {
    expect(resolveExpandedSidebarLayout(1290).topPx).toBe(SIDEBAR_SAFE_TOP_PX);
    expect(resolveExpandedSidebarLayout(300).topPx).toBe(SIDEBAR_SAFE_TOP_PX);
    expect(resolveExpandedSidebarLayout(250).topPx).toBe(SIDEBAR_SAFE_TOP_PX);
  });

  it('keeps at least 40px usable height for every viewport >= 48px', () => {
    for (const viewport of [1290, 300, 250, 180, 100, 48]) {
      const layout = resolveExpandedSidebarLayout(viewport);
      expect(layout.availableHeightPx).toBeGreaterThanOrEqual(
        SIDEBAR_MIN_USABLE_HEIGHT_PX,
      );
      expect(layout.minHeightPx).toBeGreaterThanOrEqual(
        SIDEBAR_MIN_USABLE_HEIGHT_PX,
      );
    }
  });

  it('uses the full remaining height below 48px and may shrink bottom', () => {
    // viewport 47: bottom stays 8, top drops to 0, available = 39 (< 40).
    const v47 = resolveExpandedSidebarLayout(47);
    expect(v47.bottomPx).toBe(8);
    expect(v47.topPx).toBe(0);
    expect(v47.availableHeightPx).toBe(39);
    expect(v47.minHeightPx).toBe(v47.availableHeightPx);

    // viewport 8: bottom 8, no available height left.
    const v8 = resolveExpandedSidebarLayout(8);
    expect(v8.bottomPx).toBe(8);
    expect(v8.topPx).toBe(0);
    expect(v8.availableHeightPx).toBe(0);
    expect(v8.minHeightPx).toBe(0);

    // viewport 0: bottom shrinks to 0, all values non-negative.
    const v0 = resolveExpandedSidebarLayout(0);
    expect(v0.bottomPx).toBe(0);
    expect(v0.topPx).toBe(0);
    expect(v0.availableHeightPx).toBe(0);
    expect(v0.minHeightPx).toBe(0);
  });

  it('caps min-height at the available height when the viewport is short', () => {
    const short = resolveExpandedSidebarLayout(180);
    // 180 - 8 - 40 = 132 usable; top = min(172, 132) = 132; available = 40.
    expect(short.topPx).toBe(132);
    expect(short.availableHeightPx).toBe(SIDEBAR_MIN_USABLE_HEIGHT_PX);
    expect(short.minHeightPx).toBe(SIDEBAR_MIN_USABLE_HEIGHT_PX);
    expect(short.minHeightPx).toBeLessThan(SIDEBAR_MIN_HEIGHT_PX);
  });

  it('uses the full min-height when the viewport is tall enough', () => {
    const normal = resolveExpandedSidebarLayout(1290);
    expect(normal.availableHeightPx).toBe(1290 - SIDEBAR_SAFE_TOP_PX - 8);
    expect(normal.minHeightPx).toBe(SIDEBAR_MIN_HEIGHT_PX);
  });
});
