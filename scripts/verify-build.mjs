import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import {
  APPROVED_ISOLATED_MATCHES,
  APPROVED_MAIN_MATCHES,
  assertContentScripts,
} from './content-script-gate.mjs';
import { assertProductionJsxBundling } from './production-jsx-gate.mjs';
import { assertPackagedFiles } from './package-files-gate.mjs';
import { assertNoContentScriptStorage } from './content-storage-gate.mjs';
import { assertManifestIcons } from './icon-size-gate.mjs';

// ① Every build carries exactly the committed public key, so the extension ID
// is fixed (config/extension-key.json) and independent of the folder path.
const extensionKey = JSON.parse(await readFile(new URL('../config/extension-key.json', import.meta.url), 'utf8'));
const outputDirectory = new URL('../.output/chrome-mv3/', import.meta.url);
const manifestUrl = new URL('manifest.json', outputDirectory);
const manifest = JSON.parse(await readFile(manifestUrl, 'utf8'));

async function collectFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectFiles(path)));
    } else {
      files.push(path);
    }
  }

  return files;
}

if (manifest.key !== extensionKey.publicKey) {
  throw new Error('Built manifest must declare exactly the public key from config/extension-key.json (fixed extension ID)');
}

if (manifest.manifest_version !== 3) {
  throw new Error('Built extension must use Manifest V3');
}

function assertExactArray(field, expected, label) {
  const actual = manifest[field];
  if (
    !Array.isArray(actual) ||
    actual.length !== expected.length ||
    expected.some((value, index) => actual[index] !== value)
  ) {
    throw new Error(
      `${label} must be exactly ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
    );
  }
}

// Cumulative M0–M6 permission set. New provider/login origins stay optional
// and are requested as exact origins at runtime; fixed hosts remain unchanged.
assertExactArray(
  'permissions',
  ['storage', 'scripting', 'webNavigation', 'identity'],
  'permissions',
);
assertExactArray(
  'optional_host_permissions',
  ['https://*/*', 'http://*/*'],
  'optional_host_permissions',
);
assertExactArray(
  'host_permissions',
  [
    'https://api.deepseek.com/*',
    'http://192.168.1.2:8089/*',
    'http://192.168.1.7:8089/*',
  ],
  'host_permissions',
);

if (
  manifest.background === undefined ||
  typeof manifest.background.service_worker !== 'string'
) {
  throw new Error('Built manifest must declare a background service worker');
}

// Minimum Chrome = floor of static MAIN-world content scripts and Vite 8's
// default chrome111 JS target (see config/manifest.ts).
if (manifest.minimum_chrome_version !== '111') {
  throw new Error(
    `Built manifest must declare minimum_chrome_version "111", got ${JSON.stringify(manifest.minimum_chrome_version)}`,
  );
}

if (Object.hasOwn(manifest, 'web_accessible_resources')) {
  throw new Error('Built manifest must omit web_accessible_resources');
}

if (JSON.stringify(manifest).includes('<all_urls>')) {
  throw new Error('Built manifest must not contain <all_urls>');
}

assertContentScripts(manifest);

const outputPath = fileURLToPath(outputDirectory);

// Hard gate: the sidebar content script must ship production React JSX and
// must not embed the build machine's absolute source paths. See
// scripts/production-jsx-gate.mjs for why dev JSX crashes the sidebar.
const wpsReaderPath = join(outputPath, 'content-scripts', 'wps-reader.js');
const wpsReaderText = await readFile(wpsReaderPath, 'utf8');
assertProductionJsxBundling('content-scripts/wps-reader.js', wpsReaderText);

// Hard gate: content scripts never touch extension storage (storage.local is
// restricted to trusted contexts at runtime). See scripts/content-storage-gate.mjs.
assertNoContentScriptStorage('content-scripts/wps-reader.js', wpsReaderText);
const wpsReaderMainText = await readFile(
  join(outputPath, 'content-scripts', 'wps-reader-main.js'),
  'utf8',
);
assertNoContentScriptStorage('content-scripts/wps-reader-main.js', wpsReaderMainText);

const outputFiles = (await collectFiles(outputPath)).map((path) =>
  relative(outputPath, path),
);
const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
assertPackagedFiles(manifest, outputFiles, version);

// Hard gate: icons are real PNGs at their declared sizes (16/32/48/128).
await assertManifestIcons(manifest, async (path) => new Uint8Array(await readFile(join(outputPath, path))));

if (
  outputFiles.some(
    (path) =>
      path.includes('experiments/') ||
      path.includes('local-gateway') ||
      path.includes('wps-probe'),
  )
) {
  throw new Error('Formal build must not contain isolated experiments');
}

if (outputFiles.some((path) => path.includes('.env'))) {
  throw new Error('Formal build must not contain .env files');
}

const requiredProviderIcons = [
  'anthropic.svg',
  'custom.svg',
  'deepseek.svg',
  'glm.svg',
  'google.svg',
  'kimi.svg',
  'minimax.svg',
  'openai.svg',
  'openrouter.svg',
  'volcengine.svg',
  'xai.svg',
];
for (const icon of requiredProviderIcons) {
  if (!outputFiles.includes(`provider-icons/${icon}`)) {
    throw new Error(`Built extension is missing bundled provider icon ${icon}`);
  }
}

console.log(
  `Verified MV3 build (fixed ID ${extensionKey.extensionId}): ${outputFiles.length} files; MAIN matches ${APPROVED_MAIN_MATCHES.join(', ')}, Isolated matches ${APPROVED_ISOLATED_MATCHES.join(', ')}; permissions ${JSON.stringify(manifest.permissions)}, host_permissions ${JSON.stringify(manifest.host_permissions)}, ${requiredProviderIcons.length} bundled provider icons, background service worker present; minimum Chrome ${manifest.minimum_chrome_version}; icons 16/32/48/128 PNG at declared sizes; no web-accessible resources; sidebar content script uses production JSX (no jsxDEV, no local paths); content scripts do not access extension storage.`,
);
