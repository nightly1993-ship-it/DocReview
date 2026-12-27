/**
 * Build gate: content scripts must not access extension storage.
 *
 * storage.local (keys, OAuth tokens) is restricted to trusted extension
 * contexts at runtime; content scripts run inside the OA page renderer and
 * must ask the Background instead. Any `storage.local|session|sync|managed`
 * property access in a content-script bundle fails the build.
 */
const STORAGE_ACCESS = /(?:\bstorage|\[\s*['"`]storage['"`]\s*\])\s*(?:\?\.\s*\[|\?\.|\.|\[)\s*['"`]?(local|session|sync|managed)\b/u;

export function assertNoContentScriptStorage(fileRelativePath, text) {
  const match = STORAGE_ACCESS.exec(text);
  if (match !== null) {
    throw new Error(
      `${fileRelativePath} must not access extension storage (found "${match[0]}"); ask the Background instead`,
    );
  }
}
