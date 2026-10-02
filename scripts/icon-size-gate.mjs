/**
 * Build gate: every manifest icon is a real PNG whose pixel size matches the
 * size it is declared under (Chrome scales mismatched icons and the Web Store
 * rejects them). Reads only the PNG signature and IHDR chunk.
 */
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export const EXPECTED_ICON_SIZES = ['16', '32', '48', '128'];

/** Returns { width, height } from a PNG buffer, or throws. */
export function readPngSize(bytes, label) {
  if (
    bytes.length < 24 ||
    PNG_SIGNATURE.some((value, index) => bytes[index] !== value) ||
    String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]) !== 'IHDR'
  ) {
    throw new Error(`${label} is not a PNG file`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

/**
 * `icons` must declare exactly EXPECTED_ICON_SIZES; `readIcon(path)` returns
 * the packaged file's bytes (Uint8Array) or throws when missing.
 */
export async function assertManifestIcons(manifest, readIcon) {
  const icons = manifest.icons;
  if (icons === null || typeof icons !== 'object') {
    throw new Error('Built manifest must declare icons');
  }
  const sizes = Object.keys(icons).sort((a, b) => Number(a) - Number(b));
  if (sizes.join(',') !== EXPECTED_ICON_SIZES.join(',')) {
    throw new Error(`Built manifest icons must be exactly ${EXPECTED_ICON_SIZES.join('/')}, got ${sizes.join('/')}`);
  }
  for (const size of sizes) {
    const path = icons[size];
    const { width, height } = readPngSize(await readIcon(path), `Icon ${path}`);
    if (width !== Number(size) || height !== Number(size)) {
      throw new Error(`Icon ${path} is ${width}x${height}, expected ${size}x${size}`);
    }
  }
}
