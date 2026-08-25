/**
 * M2 expanded-panel layout contract.
 *
 * The OA page (and the WPS editor it hosts) renders a fixed top toolbar that
 * visually overlays the top of the viewport. The expanded 300px panel must
 * therefore start below that toolbar so its header (title / 收起 / 关闭
 * buttons) stays fully visible and clickable.
 *
 * The panel's `top`, `bottom`, `max-height` and `min-height` all derive from a
 * single family of CSS custom properties so they can never disagree, and the
 * pure numeric resolver `resolveExpandedSidebarLayout` mirrors exactly those
 * CSS expressions.
 *
 * Degradation rules (viewport height in CSS px):
 * - viewport >= 48px: keep `bottom = 8px`, always leave at least
 *   `SIDEBAR_MIN_USABLE_HEIGHT_PX = 40px` of usable height, and on normal
 *   desktop viewports keep `top = 172px`;
 * - viewport < 48px: `top`/`bottom`/available height are all non-negative,
 *   `bottom` may shrink with `100vh`, and the panel uses the full remaining
 *   available height — the 40px minimum is no longer promised;
 * - a negative `top` and a `min-height` that exceeds the available height are
 *   both impossible.
 */

import type { CSSProperties } from 'react';

/** CSS maximum integer z-index (never exceeds browser chrome). */
export const SIDEBAR_MAX_Z_INDEX = 2147483647;

/** Default / minimum expanded width. Users can drag left up to the viewport. */
export const SIDEBAR_DEFAULT_WIDTH_PX = 420;
export const SIDEBAR_MIN_WIDTH_PX = 300;
export const SIDEBAR_VIEWPORT_MARGIN_PX = 8;

/**
 * Conservative vertical offset below the top of the viewport where the
 * expanded panel begins, in CSS px. Chosen so the panel clears the current
 * OA/WPS fixed top toolbar (observed ~160-170px tall); kept as a constant for
 * testability and future per-environment tuning.
 */
export const SIDEBAR_SAFE_TOP_PX = 172;

/** Small gap left at the bottom of the viewport so the panel never touches the edge. */
export const SIDEBAR_SAFE_BOTTOM_GAP_PX = 8;

/** Minimum panel height so a very short viewport keeps a usable header/body. */
export const SIDEBAR_MIN_HEIGHT_PX = 120;

/**
 * Target minimum usable height (viewport minus top minus bottom) the panel
 * keeps whenever the viewport is at least 48px tall. On viewports below 48px
 * this target is no longer promised; the panel simply uses all remaining
 * height (see `resolveExpandedSidebarLayout` and the CSS formulas).
 */
export const SIDEBAR_MIN_USABLE_HEIGHT_PX = 40;

/** Custom property names carrying the single source of truth for the layout. */
export const SIDEBAR_BOTTOM_CUSTOM_PROPERTY =
  '--docreview-sidebar-bottom' as const;
export const SIDEBAR_TOP_CUSTOM_PROPERTY = '--docreview-sidebar-top' as const;
export const SIDEBAR_AVAILABLE_CUSTOM_PROPERTY =
  '--docreview-sidebar-available' as const;

export interface ExpandedSidebarLayout {
  topPx: number;
  bottomPx: number;
  /** Available height between `top` and `bottom` (>= 0). */
  availableHeightPx: number;
  minHeightPx: number;
}

/**
 * Pure numeric resolution of the expanded-panel layout for a given viewport
 * height (CSS px). Mirrors the CSS expressions below exactly:
 * - `bottomPx = min(8, 100vh)`, clamped non-negative;
 * - `topPx = max(0, min(172, 100vh - bottom - 40))`;
 * - `availableHeightPx = max(0, 100vh - top - bottom)`;
 * - `minHeightPx = min(120, available)`.
 */
export function resolveExpandedSidebarLayout(
  viewportHeight: number,
): ExpandedSidebarLayout {
  const bottomPx = Math.min(
    SIDEBAR_SAFE_BOTTOM_GAP_PX,
    Math.max(0, viewportHeight),
  );
  const topPx = Math.max(
    0,
    Math.min(
      SIDEBAR_SAFE_TOP_PX,
      viewportHeight - bottomPx - SIDEBAR_MIN_USABLE_HEIGHT_PX,
    ),
  );
  const availableHeightPx = Math.max(0, viewportHeight - topPx - bottomPx);
  const minHeightPx = Math.min(SIDEBAR_MIN_HEIGHT_PX, availableHeightPx);
  return { topPx, bottomPx, availableHeightPx, minHeightPx };
}

/**
 * Inline layout style for the expanded panel. `bottom`, `top`, `max-height`
 * and `min-height` all read the same custom-property family, so the browser
 * resolves each once and they can never disagree on any viewport:
 *
 * ```css
 * --docreview-sidebar-bottom: min(8px, 100vh);
 * --docreview-sidebar-top: max(0px, min(172px,
 *     calc(100vh - var(--docreview-sidebar-bottom) - 40px)));
 * --docreview-sidebar-available: max(0px,
 *     calc(100vh - var(--docreview-sidebar-top) - var(--docreview-sidebar-bottom)));
 * ```
 *
 * A negative `top` is impossible (`max(0px, …)`), a negative available height
 * is impossible (`max(0px, …)`), and `min-height` never exceeds the available
 * height (`min(120px, var(--docreview-sidebar-available))`). Width is passed
 * in so the user can drag or fullscreen; box-model stays in `sidebar.css`.
 */
/** Clamp a requested panel width to [min, viewport - margin]. */
export function clampSidebarWidth(
  viewportWidth: number,
  requestedWidth: number,
): number {
  const maxWidth = Math.max(
    SIDEBAR_MIN_WIDTH_PX,
    viewportWidth - SIDEBAR_VIEWPORT_MARGIN_PX,
  );
  if (!Number.isFinite(requestedWidth)) {
    return Math.min(SIDEBAR_DEFAULT_WIDTH_PX, maxWidth);
  }
  return Math.min(maxWidth, Math.max(SIDEBAR_MIN_WIDTH_PX, requestedWidth));
}

export function expandedSidebarStyle(
  widthPx: number = SIDEBAR_DEFAULT_WIDTH_PX,
): CSSProperties {
  const style: Record<string, string | number> = {
    [SIDEBAR_BOTTOM_CUSTOM_PROPERTY]: `min(${SIDEBAR_SAFE_BOTTOM_GAP_PX}px, 100vh)`,
    [SIDEBAR_TOP_CUSTOM_PROPERTY]: `max(0px, min(${SIDEBAR_SAFE_TOP_PX}px, calc(100vh - var(${SIDEBAR_BOTTOM_CUSTOM_PROPERTY}) - ${SIDEBAR_MIN_USABLE_HEIGHT_PX}px)))`,
    [SIDEBAR_AVAILABLE_CUSTOM_PROPERTY]: `max(0px, calc(100vh - var(${SIDEBAR_TOP_CUSTOM_PROPERTY}) - var(${SIDEBAR_BOTTOM_CUSTOM_PROPERTY})))`,
    top: `var(${SIDEBAR_TOP_CUSTOM_PROPERTY})`,
    bottom: `var(${SIDEBAR_BOTTOM_CUSTOM_PROPERTY})`,
    maxHeight: `var(${SIDEBAR_AVAILABLE_CUSTOM_PROPERTY})`,
    minHeight: `min(${SIDEBAR_MIN_HEIGHT_PX}px, var(${SIDEBAR_AVAILABLE_CUSTOM_PROPERTY}))`,
    width: `${widthPx}px`,
    maxWidth: '100vw',
    zIndex: SIDEBAR_MAX_Z_INDEX,
  };
  return style as CSSProperties;
}
