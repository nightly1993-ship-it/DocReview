// Content-script gate for the built MV3 manifest (mirrors the M2/M8 trust
// boundary): exactly one MAIN-world and one Isolated-world entry, each bound
// to its exact bundle file, approved matches, and frame targeting. World and
// js are asserted together so two swapped bundles cannot pass.

// User-approved access scope. The formal extension must never widen this.
export const APPROVED_OA_MATCH = 'http://192.168.1.2:8089/*';
export const APPROVED_WPS_MATCHES = ['http://192.168.1.7:8089/*', 'http://10.20.11.21:65501/*'];
// MAIN-world reader targets all approved origins in all frames; the Isolated
// sidebar coordinator stays scoped to the OA top page only. WXT sorts matches.
export const APPROVED_MAIN_MATCHES = [APPROVED_OA_MATCH, ...APPROVED_WPS_MATCHES].sort();
export const APPROVED_ISOLATED_MATCHES = [APPROVED_OA_MATCH];

export const MAIN_BUNDLE = 'content-scripts/wps-reader-main.js';
export const ISOLATED_BUNDLE = 'content-scripts/wps-reader.js';

function assertMatchesEquals(entry, expected, label) {
  const actual = entry.matches;
  if (
    !Array.isArray(actual) ||
    actual.length !== expected.length ||
    expected.some((match, index) => actual[index] !== match)
  ) {
    throw new Error(
      `${label} must match exactly ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
    );
  }
}

function assertJsEquals(entry, expected, label) {
  const actual = entry.js;
  if (
    !Array.isArray(actual) ||
    actual.length !== expected.length ||
    expected.some((file, index) => actual[index] !== file)
  ) {
    throw new Error(
      `${label} must load exactly ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
    );
  }
}

/**
 * Fails closed unless the built manifest declares exactly the approved
 * MAIN/Isolated content-script pair, bound to the exact approved bundles.
 */
export function assertContentScripts(manifest) {
  const entries = manifest.content_scripts ?? [];
  if (!Array.isArray(entries) || entries.length !== 2) {
    throw new Error(
      `Built manifest must declare exactly 2 content scripts, got ${entries.length}`,
    );
  }

  for (const entry of entries) {
    if (entry.run_at !== 'document_idle') {
      throw new Error('Content scripts must run at document_idle');
    }
    if (
      entry.world !== undefined &&
      entry.world !== 'MAIN' &&
      entry.world !== 'ISOLATED'
    ) {
      throw new Error(
        `Content script world must be MAIN, ISOLATED, or omitted, got ${JSON.stringify(entry.world)}`,
      );
    }
  }

  const mainEntries = entries.filter((entry) => entry.world === 'MAIN');
  if (mainEntries.length !== 1) {
    throw new Error(
      `Expected exactly one MAIN-world content script, got ${mainEntries.length}`,
    );
  }
  const mainEntry = mainEntries[0];
  const isolatedEntry = entries.find((entry) => entry !== mainEntry);
  if (isolatedEntry === undefined) {
    throw new Error('Built manifest must declare an isolated content script');
  }

  if (mainEntry.all_frames !== true) {
    throw new Error('MAIN-world content script must target all frames');
  }
  assertMatchesEquals(mainEntry, APPROVED_MAIN_MATCHES, 'MAIN-world content script');
  assertJsEquals(mainEntry, [MAIN_BUNDLE], 'MAIN-world content script');

  if (
    isolatedEntry.all_frames !== false &&
    isolatedEntry.all_frames !== undefined
  ) {
    throw new Error('Isolated content script must target only the top frame');
  }
  assertMatchesEquals(
    isolatedEntry,
    APPROVED_ISOLATED_MATCHES,
    'Isolated content script',
  );
  assertJsEquals(isolatedEntry, [ISOLATED_BUNDLE], 'Isolated content script');
}
