/**
 * Boundary gate between the browser extension and the WPS desktop add-in.
 *
 * - Every module the desktop add-in reaches (directly or through shared
 *   modules) must not use browser-extension APIs or WXT, and must not live in
 *   the extension-only `src/wps/` or `entrypoints/` trees.
 * - Extension code (`src/`, `entrypoints/`) must not import `wps-desktop/`.
 *
 * ESLint only sees direct imports; this gate follows the whole relative and
 * root-alias (`@/`, `~/`, `@@/`, `~~/`) runtime import graph (type-only
 * imports are skipped: they are erased at build time) so a shared module that
 * later starts touching `browser.*` fails the desktop boundary. Runs before
 * every `desktop:build` (`node scripts/desktop-boundary-gate.mjs`).
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, posix, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const DESKTOP_SOURCE_ROOT = 'wps-desktop/src/';
const EXTENSION_ONLY = ['src/wps/', 'entrypoints/'];
// The WXT tsconfig maps these prefixes to the repository root.
const ROOT_ALIAS = /^(?:@@|~~|@|~)\//u;
const RESOLVE_SUFFIXES = ['', '.ts', '.tsx', '.mts', '.js', '.mjs', '/index.ts', '/index.tsx'];

function scriptKindFor(path) {
  if (path.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (path.endsWith('.jsx')) return ts.ScriptKind.JSX;
  if (path.endsWith('.js') || path.endsWith('.mjs')) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

// Parse TS/TSX/JS/MJS with the TypeScript AST so multi-line, re-exported,
// dynamic and string-escaped imports are classified accurately (A-27).
function analyzeModule(text, path) {
  const sourceFile = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, scriptKindFor(path));
  const specifiers = [];
  let extensionApi = false;
  const visit = (node) => {
    if (ts.isTypeNode(node)) return;
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      const base = ts.skipParentheses(node.expression);
      const name = ts.isPropertyAccessExpression(node) ? node.name.text
        : node.argumentExpression && ts.isStringLiteralLike(node.argumentExpression) ? node.argumentExpression.text : undefined;
      if (ts.isIdentifier(base) && (['browser', 'chrome'].includes(base.text)
        || (['globalThis', 'self', 'window'].includes(base.text) && ['browser', 'chrome'].includes(name)))) {
        extensionApi = true;
      }
    }
    if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier)) {
      const clause = node.importClause;
      const isTypeOnly = clause !== undefined && (
        clause.isTypeOnly ||
        (clause.name === undefined &&
          clause.namedBindings !== undefined &&
          ts.isNamedImports(clause.namedBindings) &&
          clause.namedBindings.elements.length > 0 &&
          clause.namedBindings.elements.every((el) => el.isTypeOnly))
      );
      if (!isTypeOnly) specifiers.push(node.moduleSpecifier.text);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier !== undefined && ts.isStringLiteralLike(node.moduleSpecifier)) {
      const isTypeOnly = node.isTypeOnly || (
        node.exportClause !== undefined &&
        ts.isNamedExports(node.exportClause) &&
        node.exportClause.elements.length > 0 &&
        node.exportClause.elements.every((el) => el.isTypeOnly)
      );
      if (!isTypeOnly) specifiers.push(node.moduleSpecifier.text);
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length >= 1 &&
      ts.isStringLiteralLike(node.arguments[0])
    ) {
      specifiers.push(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return { specifiers, extensionApi };
}

function moduleReader(files) {
  const cache = new Map();
  return path => {
    if (!cache.has(path)) cache.set(path, analyzeModule(files.get(path), path));
    return cache.get(path);
  };
}

function resolveRelative(fromPath, specifier, files) {
  const bare = specifier.replace(/\?.*$/u, '');
  const base = ROOT_ALIAS.test(bare)
    ? posix.normalize(bare.replace(ROOT_ALIAS, ''))
    : posix.normalize(posix.join(posix.dirname(fromPath), bare));
  for (const suffix of RESOLVE_SUFFIXES) {
    if (files.has(`${base}${suffix}`)) return `${base}${suffix}`;
  }
  return null;
}

/**
 * Follows relative imports from every desktop source file.
 * @param {Map<string, string>} files
 * @returns {Map<string, string>} reached path → the file that first imported it (entries map to themselves)
 */
export function collectDesktopReach(files, read = moduleReader(files)) {
  const reached = new Map();
  const queue = [...files.keys()].filter((path) => path.startsWith(DESKTOP_SOURCE_ROOT) && /\.(?:ts|tsx)$/u.test(path));
  for (const entry of queue) reached.set(entry, entry);

  while (queue.length > 0) {
    const path = queue.shift();
    for (const specifier of read(path).specifiers) {
      if (!specifier.startsWith('.') && !ROOT_ALIAS.test(specifier)) continue;
      const target = resolveRelative(path, specifier, files);
      if (target === null || reached.has(target)) continue;
      reached.set(target, path);
      queue.push(target);
    }
  }
  return reached;
}

/**
 * @param {Map<string, string>} files repo-relative POSIX path → source text
 * @returns {string[]} human-readable violations (empty when the boundary holds)
 */
export function findDesktopBoundaryViolations(files) {
  const violations = [];
  const read = moduleReader(files);
  const reached = collectDesktopReach(files, read);
  const chain = (path) => {
    const steps = [path];
    while (reached.get(steps[0]) !== steps[0]) steps.unshift(reached.get(steps[0]));
    return steps.join(' → ');
  };
  for (const path of reached.keys()) {
    if (!/\.(?:ts|tsx|mts|js|mjs)$/u.test(path)) continue;
    const info = read(path);
    if (EXTENSION_ONLY.some((prefix) => path.startsWith(prefix))) {
      violations.push(`desktop reaches extension-only module: ${chain(path)}`);
    } else if (info.extensionApi) {
      violations.push(`desktop reaches a module using browser-extension APIs: ${chain(path)}`);
    } else if (info.specifiers.some((s) => /^(?:wxt(?:\/|$)|@wxt-dev\/|#imports$)/u.test(s))) {
      violations.push(`desktop reaches a module importing WXT: ${chain(path)}`);
    }
  }

  for (const path of files.keys()) {
    if (!path.startsWith('src/') && !path.startsWith('entrypoints/')) continue;
    for (const specifier of read(path).specifiers) {
      if (!specifier.startsWith('.') && !ROOT_ALIAS.test(specifier)) continue;
      const target = ROOT_ALIAS.test(specifier)
        ? posix.normalize(specifier.replace(ROOT_ALIAS, ''))
        : posix.normalize(posix.join(posix.dirname(path), specifier));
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

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  assertDesktopBoundary(repoRootFromScript);
  console.log('WPS desktop boundary holds.');
}
