/**
 * Boundary gate between the browser extension and the WPS desktop add-in.
 *
 * - Every module the desktop add-in reaches (directly or through shared
 *   modules) must not use browser-extension APIs or WXT, and must not live in
 *   the extension-only `src/wps/` or `entrypoints/` trees.
 * - Extension code (`src/`, `entrypoints/`) must not import `wps-desktop/`.
 *
 * ESLint only sees direct imports; this gate follows the whole relative
 * import graph so a shared module that later starts touching `browser.*`
 * fails the desktop boundary.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, posix, relative } from 'node:path';

const DESKTOP_SOURCE_ROOT = 'wps-desktop/src/';
const EXTENSION_ONLY = ['src/wps/', 'entrypoints/'];
const EXTENSION_API = /(?<![\w$.])(?:browser|chrome)\s*\.\s*[A-Za-z_$]/u;
const WXT_IMPORT = /\bfrom\s+['"](?:wxt(?:\/[^'"]*)?|#imports)['"]|\bimport\s+['"](?:wxt(?:\/[^'"]*)?|#imports)['"]/u;
const IMPORT_SPECIFIER = /(?:\bfrom\s+|\bimport\s*\(\s*|\bimport\s+)['"]([^'"]+)['"]/gu;
const RESOLVE_SUFFIXES = ['', '.ts', '.tsx', '.mts', '.js', '.mjs', '/index.ts', '/index.tsx'];

function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/(^|[^:'"`\\])\/\/.*$/gmu, '$1');
}

function importSpecifiers(text) {
  return [...stripComments(text).matchAll(IMPORT_SPECIFIER)].map((match) => match[1]);
}

function resolveRelative(fromPath, specifier, files) {
  const base = posix.normalize(posix.join(posix.dirname(fromPath), specifier.replace(/\?.*$/u, '')));
  for (const suffix of RESOLVE_SUFFIXES) {
    if (files.has(`${base}${suffix}`)) return `${base}${suffix}`;
  }
  return null;
}

/**
 * @param {Map<string, string>} files repo-relative POSIX path → source text
 * @returns {string[]} human-readable violations (empty when the boundary holds)
 */
export function findDesktopBoundaryViolations(files) {
  const violations = [];
  const reached = new Map();
  const queue = [...files.keys()].filter((path) => path.startsWith(DESKTOP_SOURCE_ROOT) && /\.(?:ts|tsx)$/u.test(path));
  for (const entry of queue) reached.set(entry, entry);

  while (queue.length > 0) {
    const path = queue.shift();
    for (const specifier of importSpecifiers(files.get(path))) {
      if (!specifier.startsWith('.')) continue;
      const target = resolveRelative(path, specifier, files);
      if (target === null || reached.has(target)) continue;
      reached.set(target, path);
      queue.push(target);
    }
  }

  const chain = (path) => {
    const steps = [path];
    while (reached.get(steps[0]) !== steps[0]) steps.unshift(reached.get(steps[0]));
    return steps.join(' → ');
  };
  for (const path of reached.keys()) {
    if (!/\.(?:ts|tsx|mts|js|mjs)$/u.test(path)) continue;
    const code = stripComments(files.get(path));
    if (EXTENSION_ONLY.some((prefix) => path.startsWith(prefix))) {
      violations.push(`desktop reaches extension-only module: ${chain(path)}`);
    } else if (EXTENSION_API.test(code)) {
      violations.push(`desktop reaches a module using browser-extension APIs: ${chain(path)}`);
    } else if (WXT_IMPORT.test(code)) {
      violations.push(`desktop reaches a module importing WXT: ${chain(path)}`);
    }
  }

  for (const [path, text] of files) {
    if (!path.startsWith('src/') && !path.startsWith('entrypoints/')) continue;
    for (const specifier of importSpecifiers(text)) {
      if (!specifier.startsWith('.')) continue;
      const target = posix.normalize(posix.join(posix.dirname(path), specifier));
      if (target.startsWith('wps-desktop/') || target === 'wps-desktop') {
        violations.push(`extension imports desktop code: ${path} → ${specifier}`);
      }
    }
  }
  return violations;
}

function collect(root, directory, files) {
  const absolute = join(root, directory);
  if (!existsSync(absolute)) return;
  for (const name of readdirSync(absolute)) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const child = join(absolute, name);
    if (statSync(child).isDirectory()) {
      collect(root, relative(root, child), files);
    } else if (/\.(?:ts|tsx|mts|js|mjs|css)$/u.test(name)) {
      files.set(relative(root, child).split('\\').join('/'), readFileSync(child, 'utf8'));
    }
  }
}

/** Reads `src/`, `entrypoints/` and `wps-desktop/src/` under `root`. */
export function readBoundarySources(root) {
  const files = new Map();
  for (const directory of ['src', 'entrypoints', 'wps-desktop/src']) collect(root, directory, files);
  return files;
}

export function assertDesktopBoundary(root) {
  const violations = findDesktopBoundaryViolations(readBoundarySources(root));
  if (violations.length > 0) {
    throw new Error(`WPS desktop boundary violated:\n${violations.join('\n')}`);
  }
}

export const repoRootFromScript = dirname(import.meta.dirname);
