/**
 * M7 GB/T 9704-2012 comparison helpers (pure). A measured value in mm is a
 * `match` when it is within the shared ±1 mm tolerance of the template
 * baseline, otherwise `mismatch`. No write or model is involved.
 */

export function isWithinTolerance(
  observedMm: number,
  expectedMm: number,
  toleranceMm: number,
): boolean {
  return Math.abs(observedMm - expectedMm) <= toleranceMm;
}
