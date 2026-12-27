/**
 * Build-time gate for the formal extension's React content script bundle.
 *
 * The sidebar content script (`content-scripts/wps-reader.js`) must ship
 * production React JSX (`jsx`/`jsxs`). If it is bundled with dev JSX
 * (`jsxDEV` with `fileName`/`lineNumber` metadata) the call site becomes
 * `(0, A.jsxDEV)(...)` while the dev jsx runtime is bundled as
 * `jsxDEV=void 0`, crashing the sidebar with `TypeError: (0 , A.jsxDEV) is
 * not a function`. Dev JSX also embeds the build machine's absolute source
 * paths (`/Users/...`), which must never appear in the shipped artifact.
 *
 * WXT 0.21 runs `wxt build` without NODE_ENV=production, so Vite 8 keeps
 * `oxc.jsx.development: true` by default; wxt.config.ts pins it to false.
 * This gate makes that invariant fail the build instead of silently
 * regressing.
 */
const LEAKED_LOCAL_PATH = /(?:\/Users\/|\/home\/|[A-Za-z]:\\Users\\)/u;

export function assertProductionJsxBundling(fileRelativePath, text) {
  if (text.includes('jsxDEV')) {
    throw new Error(
      `${fileRelativePath} must be bundled with production React JSX (must not contain "jsxDEV")`,
    );
  }
  const leaked = LEAKED_LOCAL_PATH.exec(text);
  if (leaked !== null) {
    throw new Error(
      `${fileRelativePath} must not embed local absolute paths (must not contain "${leaked[0]}")`,
    );
  }
}
