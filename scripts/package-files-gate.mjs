/** Build-only checks: every manifest entry must resolve inside the package. */
export function assertPackagedFiles(manifest, files, expectedVersion) {
  if (manifest.version !== expectedVersion) {
    throw new Error('Built manifest version must match package.json');
  }
  const available = new Set(files);
  const requireFile = (path) => {
    if (typeof path !== 'string' || !path ||
      /[\\?#:]/u.test(path) || path.split('/').some((part) => !part || part === '.' || part === '..') ||
      !available.has(path)) {
      throw new Error(`Missing or invalid packaged asset: ${String(path)}`);
    }
  };
  requireFile(manifest.background?.service_worker);
  requireFile(manifest.action?.default_popup);
  if (manifest.options_ui) requireFile(manifest.options_ui.page);
  if (manifest.options_page) requireFile(manifest.options_page);
  for (const entry of manifest.content_scripts ?? []) {
    for (const path of [...(entry.js ?? []), ...(entry.css ?? [])]) requireFile(path);
  }
  for (const icons of [manifest.icons, manifest.action?.default_icon]) {
    if (typeof icons === 'string') requireFile(icons);
    else if (icons != null) Object.values(icons).forEach(requireFile);
  }
  if (files.some((path) => /(?:^|\/)\.env(?:\.|$)|\.(?:pem|key|p12|pfx|map)$/iu.test(path))) {
    throw new Error('Package must not contain credentials, signing keys, or source maps');
  }
}
