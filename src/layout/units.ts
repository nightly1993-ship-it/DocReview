/**
 * M7 PageSetup unit detection and conversion.
 *
 * WPS/Word return page dimensions in a unit that varies by locale/version, so
 * we infer the unit from the observed `PageWidth` value against the A4 width:
 *   210 mm        ≈ 595.3 pt ≈ 11905.5 twips
 * Only values inside one of the three bands are accepted; anything else (or a
 * missing PageWidth) is `unknown`, which the report turns into `未检查` rather
 * than guessing a unit. Values are never fabricated.
 */

export type PageUnit = 'mm' | 'pt' | 'twips' | 'px' | 'unknown';

const MM_BAND: readonly [number, number] = [200, 220];
const PT_BAND: readonly [number, number] = [580, 610];
const TWIPS_BAND: readonly [number, number] = [11800, 12050];
// 96dpi CSS pixels: A4 width 210 mm = 210 / 25.4 * 96 ≈ 793.7.
const PX_BAND: readonly [number, number] = [780, 810];

const MM_PER_PT = 25.4 / 72;
const MM_PER_TWIP = 25.4 / 1440;
const MM_PER_PX = 25.4 / 96;

/**
 * Detects the unit of a PageSetup numeric value using the A4 width heuristic.
 * `undefined`/NaN/non-finite values and out-of-band numbers yield `unknown`.
 */
export function detectPageUnit(pageWidth: number | undefined): PageUnit {
  if (pageWidth === undefined || !Number.isFinite(pageWidth)) return 'unknown';
  if (pageWidth >= MM_BAND[0] && pageWidth <= MM_BAND[1]) return 'mm';
  if (pageWidth >= PT_BAND[0] && pageWidth <= PT_BAND[1]) return 'pt';
  if (pageWidth >= TWIPS_BAND[0] && pageWidth <= TWIPS_BAND[1]) return 'twips';
  if (pageWidth >= PX_BAND[0] && pageWidth <= PX_BAND[1]) return 'px';
  return 'unknown';
}

/** Converts a page value to millimetres. `unknown` is not a supported unit. */
export function toMillimetres(value: number, unit: Exclude<PageUnit, 'unknown'>): number {
  switch (unit) {
    case 'mm':
      return value;
    case 'pt':
      return value * MM_PER_PT;
    case 'twips':
      return value * MM_PER_TWIP;
    case 'px':
      return value * MM_PER_PX;
  }
}
