import { describe, expect, it } from 'vitest';

import { assertContentScripts } from '../scripts/content-script-gate.mjs';
import { assertProductionJsxBundling } from '../scripts/production-jsx-gate.mjs';
import { assertPackagedFiles } from '../scripts/package-files-gate.mjs';
import { assertNoContentScriptStorage } from '../scripts/content-storage-gate.mjs';
import { assertMainWorldReadOnly } from '../scripts/main-world-write-gate.mjs';
import mainSource from '../entrypoints/wps-reader-main.content.ts?raw';
import wpsReadSource from '../src/wps/wps-read.ts?raw';
import { assertManifestIcons, readPngSize } from '../scripts/icon-size-gate.mjs';

describe('scripts/package-files-gate', () => {
  const manifest = { version: '2.1.12', background: { service_worker: 'background.js' },
    action: { default_popup: 'popup.html' }, content_scripts: [{ js: ['reader.js'], css: ['reader.css'] }] };
  const files = ['background.js', 'popup.html', 'reader.js', 'reader.css'];
  it('checks version and all runtime entry assets', () => {
    expect(() => assertPackagedFiles(manifest, files, '2.1.12')).not.toThrow();
    expect(() => assertPackagedFiles(manifest, files, '2.1.13')).toThrow(/version/);
    for (const missing of files) {
      expect(() => assertPackagedFiles(manifest, files.filter((file) => file !== missing), '2.1.12')).toThrow(/asset/);
    }
  });
  it('rejects missing icons, outside paths and sensitive extra files', () => {
    expect(() => assertPackagedFiles({ ...manifest, icons: { 16: 'missing.png' } }, files, '2.1.12')).toThrow(/asset/);
    for (const path of ['../outside.js', 'https://outside.test/icon.png']) {
      expect(() => assertPackagedFiles({ ...manifest, icons: { 16: path } }, [...files, path], '2.1.12')).toThrow(/asset/);
    }
    for (const extra of ['signing.pem', '.env.local', 'assets/secret.key', 'reader.js.map']) {
      expect(() => assertPackagedFiles(manifest, [...files, extra], '2.1.12')).toThrow(/Package/);
    }
  });
});

const WPS_READER = 'content-scripts/wps-reader.js';

describe('scripts/production-jsx-gate', () => {
  it('rejects dev JSX (jsxDEV) in the sidebar content script bundle', () => {
    const devJsxBundle =
      'e.jsxDEV=void 0;let A=o(((e,t)=>{t.exports=fn()}))();var x=(0,A.jsxDEV)("div",{children:"核稿"},void 0,!1,{fileName:"/Users/relaxing/DocReview/src/ui/Sidebar.tsx",lineNumber:128,columnNumber:7},this);';
    expect(() => assertProductionJsxBundling(WPS_READER, devJsxBundle)).toThrow(
      /jsxDEV/,
    );
  });

  it('rejects embedded local absolute source paths (/Users/)', () => {
    const leakedPathBundle =
      'var f=`/Users/relaxing/DocReview/src/ui/Sidebar.tsx`;var g=`/Users/relaxing/DocReview/entrypoints/wps-reader.content.tsx`;';
    expect(() =>
      assertProductionJsxBundling(WPS_READER, leakedPathBundle),
    ).toThrow(/\/Users\//);
  });

  it('accepts production JSX (jsx/jsxs) output', () => {
    const productionBundle =
      'var x=jsx("button",{type:"button",className:"docreview-float-button",children:"核稿"});var y=jsxs("ul",{children:[jsx("li",{children:"a"}),jsx("li",{children:"b"})]});';
    expect(() =>
      assertProductionJsxBundling(WPS_READER, productionBundle),
    ).not.toThrow();
  });
});

describe('scripts/content-script-gate', () => {
  const MAIN_MATCHES = [
    'http://10.20.11.21:65501/*',
    'http://192.168.1.2:8089/*',
    'http://192.168.1.7:8089/*',
  ];
  const ISOLATED_MATCHES = ['http://192.168.1.2:8089/*'];

  type GateManifest = {
    content_scripts: Array<{
      matches?: string[];
      all_frames?: boolean;
      run_at?: string;
      js?: string[];
      world?: string;
    }>;
  };

  function baseManifest(): GateManifest {
    return {
      content_scripts: [
        {
          matches: [...MAIN_MATCHES],
          all_frames: true,
          run_at: 'document_idle',
          js: ['content-scripts/wps-reader-main.js'],
          world: 'MAIN',
        },
        {
          matches: [...ISOLATED_MATCHES],
          all_frames: false,
          run_at: 'document_idle',
          js: ['content-scripts/wps-reader.js'],
        },
      ],
    };
  }

  function entryOf(
    manifest: GateManifest,
    index: 0 | 1,
  ): GateManifest['content_scripts'][number] {
    const entry = manifest.content_scripts[index];
    if (entry === undefined) throw new Error('missing content script entry');
    return entry;
  }

  it('accepts the approved MAIN/Isolated pair bound to the exact bundles', () => {
    expect(() => assertContentScripts(baseManifest())).not.toThrow();
  });

  it('accepts an explicit ISOLATED world value', () => {
    const manifest = baseManifest();
    entryOf(manifest, 1).world = 'ISOLATED';
    expect(() => assertContentScripts(manifest)).not.toThrow();
  });

  it('rejects swapped MAIN/Isolated bundle files', () => {
    const manifest = baseManifest();
    entryOf(manifest, 0).js = ['content-scripts/wps-reader.js'];
    entryOf(manifest, 1).js = ['content-scripts/wps-reader-main.js'];
    expect(() => assertContentScripts(manifest)).toThrow(/wps-reader-main\.js/);
  });

  it('rejects a renamed or missing bundle file', () => {
    const renamed = baseManifest();
    entryOf(renamed, 0).js = ['content-scripts/wps-reader.js'];
    expect(() => assertContentScripts(renamed)).toThrow(/MAIN-world/);

    const missing = baseManifest();
    entryOf(missing, 1).js = undefined;
    expect(() => assertContentScripts(missing)).toThrow(/Isolated content script/);
  });

  it('rejects a MAIN-world world value on the sidebar entry (duplicate MAIN)', () => {
    const manifest = baseManifest();
    entryOf(manifest, 1).world = 'MAIN';
    expect(() => assertContentScripts(manifest)).toThrow(/exactly one MAIN/);
  });

  it('rejects an unexpected world value', () => {
    const manifest = baseManifest();
    entryOf(manifest, 1).world = 'main';
    expect(() => assertContentScripts(manifest)).toThrow(/world/);
  });

  it('still rejects widened matches and wrong frame targeting', () => {
    const incomplete = baseManifest();
    entryOf(incomplete, 0).matches = MAIN_MATCHES.slice(1);
    expect(() => assertContentScripts(incomplete)).toThrow(/MAIN-world content script must match/);

    const widened = baseManifest();
    entryOf(widened, 1).matches = [ISOLATED_MATCHES[0]!, 'https://*/*'];
    expect(() => assertContentScripts(widened)).toThrow(/Isolated content script must match/);

    const frames = baseManifest();
    entryOf(frames, 0).all_frames = false;
    expect(() => assertContentScripts(frames)).toThrow(/all frames/);
  });

  it('rejects duplicate or missing MAIN entries', () => {
    const twoMain = baseManifest();
    const second = entryOf(twoMain, 1);
    second.world = 'MAIN';
    second.js = ['content-scripts/wps-reader-main.js'];
    second.matches = [...MAIN_MATCHES];
    second.all_frames = true;
    expect(() => assertContentScripts(twoMain)).toThrow(/exactly one MAIN/);

    const noMain = baseManifest();
    entryOf(noMain, 0).world = 'ISOLATED';
    expect(() => assertContentScripts(noMain)).toThrow(/exactly one MAIN/);
  });
});

describe('scripts/content-storage-gate', () => {
  it('rejects any extension storage access in a content-script bundle', () => {
    expect(() => assertNoContentScriptStorage(WPS_READER, "chrome['storage']?.['local'].get()")).toThrow(/storage/);
    for (const area of ['local', 'session', 'sync', 'managed']) {
      expect(() =>
        assertNoContentScriptStorage(WPS_READER, `async function n(){return (await E.storage.${area}.get(k))[k]}`),
      ).toThrow(/must not access extension storage/);
    }
  });

  it('accepts bundles that only message the Background', () => {
    expect(() =>
      assertNoContentScriptStorage(WPS_READER, 'await E.runtime.sendMessage({type:"docreview-has-key"});var storageKey="x";'),
    ).not.toThrow();
  });
});

/** Minimal PNG header (signature + IHDR) with the given dimensions. */
function pngHeader(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

describe('scripts/icon-size-gate', () => {
  const icons = { 16: 'icons/icon-16.png', 32: 'icons/icon-32.png', 48: 'icons/icon-48.png', 128: 'icons/icon-128.png' };
  const files = (override: Record<string, Uint8Array> = {}) => async (path: string) => {
    if (path in override) return override[path]!;
    const size = Number(/icon-(\d+)\.png$/u.exec(path)![1]);
    return pngHeader(size, size);
  };

  it('reads PNG dimensions and rejects non-PNG data', () => {
    expect(readPngSize(pngHeader(48, 48), 'x')).toEqual({ width: 48, height: 48 });
    expect(() => readPngSize(new TextEncoder().encode('<svg></svg>xxxxxxxxxxxxxxxxxxxxxxx'), 'x')).toThrow(/not a PNG/);
  });

  it('accepts real icons at their declared sizes', async () => {
    await expect(assertManifestIcons({ icons }, files())).resolves.toBeUndefined();
  });

  it('rejects missing, mis-sized or incomplete icon sets', async () => {
    await expect(assertManifestIcons({}, files())).rejects.toThrow(/declare icons/);
    await expect(assertManifestIcons({ icons: { 16: icons[16], 128: icons[128] } }, files())).rejects.toThrow(/exactly/);
    await expect(assertManifestIcons({ icons }, files({ 'icons/icon-48.png': pngHeader(128, 128) }))).rejects.toThrow(/expected 48x48/);
    await expect(assertManifestIcons({ icons }, async () => { throw new Error('ENOENT'); })).rejects.toThrow(/ENOENT/);
  });
});

describe('scripts/main-world-write-gate (audit A-05)', () => {
  it('accepts reads and comparisons', () => {
    expect(() => assertMainWorldReadOnly('main.js', 'const t=r.Text;if(r.Text===x)y(r.Font.Name);')).not.toThrow();
  });
  it.each([
    ['r.Text=x', /text assignment/],
    ["r['Text'] = 'x'", /text assignment/],
    ['d.Save?.()', /document command/],
    ['const f = r.Font; f.Name = "x"', /formatting assignment/],
    ['const { PageSetup: p } = r; p.LeftMargin = 1', /formatting assignment/],
    ["const f = r['ParagraphFormat']; const next = f; next['Alignment'] = 1", /formatting assignment/],
    ['r.Text = "x"', /text assignment/],
    ['r.Font.Name="仿宋"', /formatting assignment/],
    ['r.ParagraphFormat.Alignment=1', /formatting assignment/],
    ['e.sendCommandBlock(c,f)', /format command/],
    ['p.formatOp(1)', /format command/],
    ['d.Save()', /document command/],
    ['d.Undo ()', /document command/],
    ['r.InsertAfter("x")', /document command/],
  ])('rejects %s', (code, reason) => {
    expect(() => assertMainWorldReadOnly('main.js', code)).toThrow(reason);
  });
  it('passes on the persistent MAIN sources themselves', () => {
    expect(() => assertMainWorldReadOnly('wps-reader-main.content.ts', mainSource)).not.toThrow();
    expect(() => assertMainWorldReadOnly('wps-read.ts', wpsReadSource)).not.toThrow();
  });
});
