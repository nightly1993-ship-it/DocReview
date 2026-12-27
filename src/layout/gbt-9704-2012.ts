/**
 * M7 versioned GB/T 9704-2012 layout template (data only).
 *
 * Paper and margin baselines for the PageSetup cards; paragraph formats are
 * checked by the live editor reader, which carries its own baselines (2.1.60:
 * the saved-file style cards and their targets were removed). Read-only;
 * nothing here writes to WPS and nothing comes from a model.
 *
 * The numeric baselines come from GB/T 9704-2012 §5.1 (A4 paper 210×297 mm)
 * and §5.2.1 (top white edge 37 mm ±1 mm, binding white edge 28 mm ±1 mm,
 * type area 156×225 mm). The bottom/right white edges are derived from the
 * type area: 297−37−225 = 35 mm, 210−28−156 = 26 mm. Tolerances are ±1 mm.
 *
 * Only the published numeric baselines are stored here; the standard's prose
 * is not transcribed.
 */

export interface LayoutTemplateMeasured {
  id: string;
  label: string;
  expectedMm: number;
  toleranceMm: number;
  /** Key in the PageSetup probe result this item maps to. */
  valuesKey:
    | 'pageWidth'
    | 'pageHeight'
    | 'topMargin'
    | 'bottomMargin'
    | 'leftMargin'
    | 'rightMargin';
}

export const GBT_9704_2012_TEMPLATE = {
  version: 'GBT-9704-2012',
  /** Shared tolerance used for every measured item. */
  toleranceMm: 1,
  measured: [
    {
      id: 'paper-width',
      label: 'A4 纸宽',
      expectedMm: 210,
      toleranceMm: 1,
      valuesKey: 'pageWidth',
    },
    {
      id: 'paper-height',
      label: 'A4 纸高',
      expectedMm: 297,
      toleranceMm: 1,
      valuesKey: 'pageHeight',
    },
    {
      id: 'top-margin',
      label: '天头（上白边）',
      expectedMm: 37,
      toleranceMm: 1,
      valuesKey: 'topMargin',
    },
    {
      id: 'bottom-margin',
      label: '下白边',
      expectedMm: 35,
      toleranceMm: 1,
      valuesKey: 'bottomMargin',
    },
    {
      id: 'left-margin',
      label: '订口（左白边）',
      expectedMm: 28,
      toleranceMm: 1,
      valuesKey: 'leftMargin',
    },
    {
      id: 'right-margin',
      label: '右白边',
      expectedMm: 26,
      toleranceMm: 1,
      valuesKey: 'rightMargin',
    },
  ] satisfies readonly LayoutTemplateMeasured[],
} as const;
