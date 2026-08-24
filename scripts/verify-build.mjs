import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath, URL } from 'node:url';

const outputDirectory = new URL('../.output/chrome-mv3/', import.meta.url);
const manifestUrl = new URL('manifest.json', outputDirectory);
const manifest = JSON.parse(await readFile(manifestUrl, 'utf8'));

function assertMissing(field) {
  if (Object.hasOwn(manifest, field)) {
    throw new Error(`Built manifest must omit ${field} before M2 integration`);
  }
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

for (const field of [
  'permissions',
  'host_permissions',
  'content_scripts',
  'background',
  'web_accessible_resources',
]) {
  assertMissing(field);
}

const outputPath = fileURLToPath(outputDirectory);
const outputFiles = (await collectFiles(outputPath)).map((path) =>
  relative(outputPath, path),
);

if (outputFiles.some((path) => path.includes('probe-extension'))) {
  throw new Error('Formal build must not contain the isolated probe');
}

console.log(
  `Verified MV3 build: ${outputFiles.length} files, no permissions, content scripts, background, or web-accessible resources.`,
);
