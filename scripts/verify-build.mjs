import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath, URL } from 'node:url';

const outputDirectory = new URL('../.output/chrome-mv3/', import.meta.url);
const manifestUrl = new URL('manifest.json', outputDirectory);
const manifest = JSON.parse(await readFile(manifestUrl, 'utf8'));

// User-approved access scope. The formal extension must never widen this.
const APPROVED_OA_MATCH = 'http://192.168.1.2:8089/*';
const APPROVED_WPS_MATCH = 'http://192.168.1.7:8089/*';
// MAIN-world reader targets both approved origins in all frames; the Isolated
// sidebar coordinator stays scoped to the OA top page only.
const APPROVED_MAIN_MATCHES = [APPROVED_OA_MATCH, APPROVED_WPS_MATCH];
const APPROVED_ISOLATED_MATCHES = [APPROVED_OA_MATCH];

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

function assertContentScripts() {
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
  }

  const worlds = entries
    .map((entry) => (entry.world === 'MAIN' ? 'MAIN' : 'ISOLATED'))
    .sort();
  if (worlds.join(',') !== 'ISOLATED,MAIN') {
    throw new Error(
      `Expected one MAIN and one ISOLATED content script, got ${worlds.join(',')}`,
    );
  }

  const mainEntry = entries.find((entry) => entry.world === 'MAIN');
  const isolatedEntry = entries.find((entry) => entry.world !== 'MAIN');
  if (mainEntry?.all_frames !== true) {
    throw new Error('MAIN-world content script must target all frames');
  }
  assertMatchesEquals(mainEntry, APPROVED_MAIN_MATCHES, 'MAIN-world content script');
  if (
    isolatedEntry?.all_frames !== false &&
    isolatedEntry?.all_frames !== undefined
  ) {
    throw new Error('Isolated content script must target only the top frame');
  }
  assertMatchesEquals(
    isolatedEntry,
    APPROVED_ISOLATED_MATCHES,
    'Isolated content script',
  );
}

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

// M4 approved permission set: storage + scripting + webNavigation, one DeepSeek host.
assertExactArray('permissions', ['storage', 'scripting', 'webNavigation'], 'permissions');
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

if (Object.hasOwn(manifest, 'web_accessible_resources')) {
  throw new Error('Built manifest must omit web_accessible_resources');
}

if (JSON.stringify(manifest).includes('<all_urls>')) {
  throw new Error('Built manifest must not contain <all_urls>');
}

assertContentScripts();

const outputPath = fileURLToPath(outputDirectory);
const outputFiles = (await collectFiles(outputPath)).map((path) =>
  relative(outputPath, path),
);

if (outputFiles.some((path) => path.includes('probe-extension'))) {
  throw new Error('Formal build must not contain the isolated probe');
}

if (outputFiles.some((path) => path.includes('gateway'))) {
  throw new Error('Formal build must not contain the standalone gateway/ process');
}

if (outputFiles.some((path) => path.includes('.env'))) {
  throw new Error('Formal build must not contain .env files');
}

console.log(
  `Verified MV3 build: ${outputFiles.length} files; MAIN matches ${APPROVED_MAIN_MATCHES.join(', ')}, Isolated matches ${APPROVED_ISOLATED_MATCHES.join(', ')}; permissions ${JSON.stringify(manifest.permissions)}, host_permissions ${JSON.stringify(manifest.host_permissions)}, background service worker present; no web-accessible resources.`,
);
