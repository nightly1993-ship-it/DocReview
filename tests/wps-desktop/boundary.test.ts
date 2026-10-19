import { describe, expect, it } from 'vitest';

import {
  findDesktopBoundaryViolations,
  readBoundarySources,
  repoRootFromScript,
} from '../../scripts/desktop-boundary-gate.mjs';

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
});
