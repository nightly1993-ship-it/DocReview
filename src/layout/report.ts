/**
 * M7 read-only layout report builder. Turns the current editor's PageSetup
 * probe into 纸张 / 页面设置 cards against the GB/T 9704-2012 template; the
 * paragraph findings come from the live editor reader. It never fabricates a
 * value: unknown units and missing fields are `unchecked` with a reason.
 * Live findings may carry bounded local-only locators (never diagnostics,
 * model requests or storage). Pure and testable without a browser or WPS.
 *
 * 2.1.60: the saved OA file is no longer a source of this report.
 */

import { isWithinTolerance } from './compare';
import { GBT_9704_2012_TEMPLATE, type LayoutTemplateMeasured } from './gbt-9704-2012';
import { detectPageUnit, toMillimetres, type PageUnit } from './units';
import type { LayoutValues } from './values';

export type LayoutFindingStatus = 'match' | 'mismatch' | 'unchecked';

export type LayoutFindingReason =
  | 'not-probed'
  | 'unit-unknown'
  | 'api-unsupported'
  | 'not-number';

export type LayoutFindingSource = 'live-editor';

export interface LayoutParagraphFinding {
  paragraph: number;
  observed: string;
  expected: string;
  status: LayoutFindingStatus;
  /** Bounded local-only locator; excluded from copied diagnostics and storage. */
  anchor?: string;
}

export interface LayoutFinding {
  details?: readonly LayoutParagraphFinding[];
  id: string;
  label: string;
  /** Human display of the template baseline, e.g. "210 mm". */
  expected: string;
  /** Human display of the observed value; may be a bounded machine code when unchecked. */
  observed: string | null;
  status: LayoutFindingStatus;
  reason?: LayoutFindingReason;
  source?: LayoutFindingSource;
}

export interface LayoutReport {
  templateVersion: string;
  unit: PageUnit;
  items: readonly LayoutFinding[];
}

function formatMm(value: number): string {
  return `${value.toFixed(1)} mm`;
}

/** Raw observed value shown when the unit cannot be judged (bounded number only). */
function formatRaw(value: number): string {
  return `原始读数 ${value}`;
}

function stripMmLabel(value: string): string {
  return value.endsWith(' mm') ? value.slice(0, -3) : value;
}

function mergeStatus(findings: readonly LayoutFinding[]): LayoutFindingStatus {
  if (findings.some((finding) => finding.status === 'mismatch')) return 'mismatch';
  if (findings.every((finding) => finding.status === 'match')) return 'match';
  return 'unchecked';
}

/** Representative reason for an unchecked merged card, preferring hard failures. */
function mergeReason(
  findings: readonly LayoutFinding[],
): LayoutFindingReason | undefined {
  const reasons = findings
    .map((finding) => finding.reason)
    .filter((reason): reason is LayoutFindingReason => reason !== undefined);
  if (reasons.includes('api-unsupported')) return 'api-unsupported';
  if (reasons.includes('unit-unknown')) return 'unit-unknown';
  return reasons[0];
}

function buildMeasuredFinding(
  measured: LayoutTemplateMeasured,
  values: LayoutValues,
  unit: PageUnit,
  groupUnavailable: boolean,
): LayoutFinding {
  const expected = formatMm(measured.expectedMm);
  const raw = values[measured.valuesKey];
  if (groupUnavailable || raw === undefined || !Number.isFinite(raw)) {
    return {
      id: measured.id,
      label: measured.label,
      expected,
      observed: null,
      status: 'unchecked',
      reason: 'api-unsupported',
    };
  }
  if (unit === 'unknown') {
    return {
      id: measured.id,
      label: measured.label,
      expected,
      observed: formatRaw(raw),
      status: 'unchecked',
      reason: 'unit-unknown',
    };
  }
  const observedMm = toMillimetres(raw, unit);
  return {
    id: measured.id,
    label: measured.label,
    expected,
    observed: formatMm(observedMm),
    status: isWithinTolerance(observedMm, measured.expectedMm, measured.toleranceMm)
      ? 'match'
      : 'mismatch',
  };
}

/** 纸张 card: A4 width × height merged into one measured card. */
function buildPaperCard(
  measuredById: ReadonlyMap<string, LayoutFinding>,
  unit: PageUnit,
): LayoutFinding {
  const width = measuredById.get('paper-width');
  const height = measuredById.get('paper-height');
  const subs = [width, height].filter((item): item is LayoutFinding => item !== undefined);
  const card: LayoutFinding = {
    id: 'paper',
    label: '纸张',
    expected: 'A4 210 × 297 mm',
    observed: null,
    status: 'unchecked',
  };
  if (subs.length === 0) return card;
  card.status = mergeStatus(subs);
  const reason = mergeReason(subs);
  if (card.status !== 'match' && reason !== undefined) card.reason = reason;
  const widthObserved = width?.observed ?? null;
  const heightObserved = height?.observed ?? null;
  if (widthObserved !== null && heightObserved !== null) {
    card.observed =
      unit === 'unknown'
        ? `${widthObserved} × ${heightObserved}`
        : `${stripMmLabel(widthObserved)} × ${stripMmLabel(heightObserved)} mm`;
  }
  return card;
}

const PAGE_SHORT_LABELS: Readonly<Record<string, string>> = {
  'top-margin': '天头',
  'left-margin': '订口',
  'bottom-margin': '下白边',
  'right-margin': '右白边',
};

/** 页面设置 card: the four white edges merged into one measured card. */
function buildPageCard(
  measuredById: ReadonlyMap<string, LayoutFinding>,
): LayoutFinding {
  const ids = ['top-margin', 'left-margin', 'bottom-margin', 'right-margin'];
  const subs = ids
    .map((id) => measuredById.get(id))
    .filter((item): item is LayoutFinding => item !== undefined);
  const card: LayoutFinding = {
    id: 'page',
    label: '页面设置',
    expected: '天头 37 mm，订口 28 mm，下白边 35 mm，右白边 26 mm',
    observed: null,
    status: 'unchecked',
  };
  if (subs.length === 0) return card;
  card.status = mergeStatus(subs);
  const reason = mergeReason(subs);
  if (card.status !== 'match' && reason !== undefined) card.reason = reason;
  const parts = subs
    .filter((item) => item.observed !== null)
    .map((item) => `${PAGE_SHORT_LABELS[item.id] ?? item.id} ${item.observed}`);
  if (parts.length > 0) card.observed = parts.join('，').slice(0, 120);
  return card;
}

/** Builds the read-only report from the current editor's PageSetup probe. */
export function buildLayoutReport(values: LayoutValues): LayoutReport {
  const unit = detectPageUnit(values.pageWidth);
  // When PageWidth is absent we cannot identify the unit context at all, so
  // the whole measured group is "WPS 未提供该属性" instead of unit-unknown.
  const groupUnavailable =
    values.pageWidth === undefined || !Number.isFinite(values.pageWidth);
  const measuredById = new Map<string, LayoutFinding>();
  for (const measured of GBT_9704_2012_TEMPLATE.measured) {
    measuredById.set(measured.id, buildMeasuredFinding(measured, values, unit, groupUnavailable));
  }
  return {
    templateVersion: GBT_9704_2012_TEMPLATE.version,
    unit,
    items: [buildPaperCard(measuredById, unit), buildPageCard(measuredById)],
  };
}
