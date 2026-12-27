import { describe, expect, it } from 'vitest';

import {
  findDesktopBoundaryViolations,
  readBoundarySources,
  repoRootFromScript,
} from '../../scripts/desktop-boundary-gate.mjs';
import { assertNoContentScriptStorage } from '../../scripts/content-storage-gate.mjs';
import { assertMainWorldReadOnly } from '../../scripts/main-world-write-gate.mjs';

const files = (entries: Record<string, string>) => new Map(Object.entries(entries));

describe('scripts/desktop-boundary-gate', () => {
  it('accepts desktop code that reaches only pure shared modules', () => {
    expect(findDesktopBoundaryViolations(files({
      'wps-desktop/src/a.ts': "import { x } from '../../src/document/normalizer';",
      'src/document/normalizer.ts': "import type { T } from '../domain/review';\nexport const x = 1;",
      'src/domain/review.ts': 'export type T = string;',
    }))).toEqual([]);
  });

  it('follows the import chain into shared modules that use extension APIs', () => {
    const violations = findDesktopBoundaryViolations(files({
      'wps-desktop/src/a.ts': "import { b } from '../../src/review/b';",
      'src/review/b.ts': "import { c } from './c';\nexport const b = c;",
      'src/review/c.ts': 'export const c = await browser.storage.local.get();',
    }));
    expect(violations).toEqual([
      'desktop reaches a module using browser-extension APIs: wps-desktop/src/a.ts → src/review/b.ts → src/review/c.ts',
    ]);
  });

  it('rejects extension-only trees, WXT imports and chrome.* usage', () => {
    const violations = findDesktopBoundaryViolations(files({
      'wps-desktop/src/a.ts': [
        "import '../../src/wps/one-shot-write';",
        "import { d } from '../../src/review/d';",
        "import { e } from '../../src/review/e';",
      ].join('\n'),
      'src/wps/one-shot-write.ts': 'export {};',
      'src/review/d.ts': "import { browser } from 'wxt/browser';\nexport const d = browser;",
      'src/review/e.ts': 'export const e = chrome.runtime.id;',
    }));
    expect(violations).toHaveLength(3);
    expect(violations.join('\n')).toMatch(/extension-only module: .*src\/wps\/one-shot-write\.ts/u);
    expect(violations.join('\n')).toMatch(/(browser-extension APIs|WXT): .*src\/review\/d\.ts/u);
    expect(violations.join('\n')).toMatch(/browser-extension APIs: .*src\/review\/e\.ts/u);
  });

  it.each([
    'globalThis.chrome.runtime.id', 'window.browser.runtime', 'self.chrome', 'chrome?.runtime?.id',
    "chrome['runtime']", "globalThis['chrome']", 'browser?.storage',
  ])('rejects the extension API spelled %s (audit A-11)', (code) => {
    expect(findDesktopBoundaryViolations(files({
      'wps-desktop/src/a.ts': "import { e } from '../../src/review/e';",
      'src/review/e.ts': `export const e = ${code};`,
    }))).toEqual(['desktop reaches a module using browser-extension APIs: wps-desktop/src/a.ts → src/review/e.ts']);
  });

  it.each(["import { storage } from '@wxt-dev/storage';", "const m = import('wxt/browser');"])(
    'rejects the WXT import %s (audit A-11)', (code) => {
      expect(findDesktopBoundaryViolations(files({
        'wps-desktop/src/a.ts': "import { e } from '../../src/review/e';",
        'src/review/e.ts': code,
      }))).toEqual(['desktop reaches a module importing WXT: wps-desktop/src/a.ts → src/review/e.ts']);
    },
  );

  it('follows root-alias imports instead of skipping them (audit A-11)', () => {
    expect(findDesktopBoundaryViolations(files({
      'wps-desktop/src/a.ts': "import { b } from '../../src/review/b';",
      'src/review/b.ts': "import { w } from '@/src/wps/one-shot-write';\nexport const b = w;",
      'src/wps/one-shot-write.ts': 'export const w = 1;',
    }))).toEqual(['desktop reaches extension-only module: wps-desktop/src/a.ts → src/review/b.ts → src/wps/one-shot-write.ts']);
    expect(findDesktopBoundaryViolations(files({
      'src/review/x.ts': "import { y } from '~~/wps-desktop/src/y';",
    }))).toEqual(['extension imports desktop code: src/review/x.ts → ~~/wps-desktop/src/y']);
  });

  it('skips type-only imports, which bring no runtime code', () => {
    expect(findDesktopBoundaryViolations(files({
      'wps-desktop/src/a.ts': "import type { T } from '../../src/review/messages';\nimport { g } from '../../src/review/g';",
      'src/review/messages.ts': "import { x } from '../wps/read-protocol';\nexport type T = string;",
      'src/wps/read-protocol.ts': 'export const x = 1;',
      'src/review/g.ts': "import type {\n  U,\n  V,\n} from '../wps/one-shot-write';\nexport type { W } from '../wps/w';\nexport const g = 1;",
    }))).toEqual([]);
  });

  it('ignores mentions in comments and unrelated identifiers', () => {
    expect(findDesktopBoundaryViolations(files({
      'wps-desktop/src/a.ts': "import { f } from '../../src/review/f';",
      'src/review/f.ts': '// uses browser.storage in the extension only\nconst mybrowser = { x: 1 };\nexport const f = mybrowser.x;',
    }))).toEqual([]);
  });

  it('rejects extension code that imports desktop code', () => {
    expect(findDesktopBoundaryViolations(files({
      'entrypoints/background.ts': "import { x } from '../wps-desktop/src/host/document-host';",
    }))).toEqual(['extension imports desktop code: entrypoints/background.ts → ../wps-desktop/src/host/document-host']);
  });

  it('holds for the current repository', () => {
    const sources = readBoundarySources(repoRootFromScript);
    expect([...sources.keys()].some((path) => path.startsWith('wps-desktop/src/'))).toBe(true);
    expect(findDesktopBoundaryViolations(sources)).toEqual([]);
  });

  it('A-27: a type export without a semicolon and comment markers in strings do not hide runtime dependencies', () => {
    expect(findDesktopBoundaryViolations(files({
      'wps-desktop/src/a.ts': "export type X = 1\nimport { y } from '../../src/wps/y'",
      'src/wps/y.ts': 'export const y = 2',
    }))).toHaveLength(1);
    expect(findDesktopBoundaryViolations(files({
      'wps-desktop/src/a.ts': "const a = '/*'; chrome.runtime.id; const b = '*/';",
    }))).toHaveLength(1);
    expect(findDesktopBoundaryViolations(files({
      'wps-desktop/src/a.ts': "const example = 'browser.storage.local';",
    }))).toEqual([]);
  });

  it('A-27: catches AST re-exports, mixed imports, optional-chaining/bracket storage, and persistent MAIN format access', () => {
    expect(findDesktopBoundaryViolations(files({
      'wps-desktop/src/a.ts': "export { x } from '../../src/review/re';",
      'src/review/re.ts': "import {\n  type T,\n  w,\n} from '../wps/one-shot-write';\nexport const x = w;",
      'src/wps/one-shot-write.ts': 'export const w = 1; export type T = number;',
    }))).toEqual([
      'desktop reaches extension-only module: wps-desktop/src/a.ts → src/review/re.ts → src/wps/one-shot-write.ts',
    ]);
    expect(() => assertNoContentScriptStorage('content-scripts/wps-reader.js', "chrome.storage?.['local'].get()")).toThrow(/storage/u);
    expect(() => assertNoContentScriptStorage('content-scripts/wps-reader.js', 'browser.storage?.session.get()')).toThrow(/storage/u);
    expect(() => assertMainWorldReadOnly('content-scripts/wps-reader-main.js', 'range?.Text = "x"')).toThrow(/text assignment/u);
    expect(() => assertMainWorldReadOnly('content-scripts/wps-reader-main.js', 'range.Font.Bold = true')).toThrow(/formatting assignment/u);
    expect(() => assertMainWorldReadOnly('content-scripts/wps-reader-main.js', 'range.Font?.Name = "x"')).toThrow(/formatting assignment/u);
    expect(() => assertMainWorldReadOnly('content-scripts/wps-reader-main.js', "range['ParagraphFormat']['Alignment'] = 1")).toThrow(/formatting assignment/u);
    expect(() => assertMainWorldReadOnly('content-scripts/wps-reader-main.js', "doc['Save']?.()")).toThrow(/document command/u);
  });
});
