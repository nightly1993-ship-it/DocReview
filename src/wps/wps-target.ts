/**
 * Identity of the WPS editor document an operation was based on.
 *
 * Chrome keeps a frame's id across navigations, so a frameId alone could
 * deliver a write meant for the document the user read to a document loaded
 * later in the same frame. The identity combines the frame's current
 * documentId (new for every loaded document) with a digest of its URL without
 * the fragment (which changes when the editor switches files in place; an
 * in-page anchor does not change the file). It is opaque to the page
 * and the content script: it never carries the URL itself, never reaches a
 * model, diagnostics, logs or storage, and is only compared for equality.
 */

const TARGET = /^[A-Za-z0-9-]{8,128}:[0-9a-f]{8}$/u;

/** Bounded, opaque target identity as produced by `wpsTargetOf`. */
export function isWpsTarget(value: unknown): value is string {
  return typeof value === 'string' && TARGET.test(value);
}

/** FNV-1a 32-bit digest; equality only, not a secret. */
function digest(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/** The identity of a frame's current document, or undefined without a documentId. */
export function wpsTargetOf(documentId: unknown, url: string): string | undefined {
  if (typeof documentId !== 'string' || !/^[A-Za-z0-9-]{8,128}$/u.test(documentId)) return undefined;
  const fragment = url.indexOf('#');
  return `${documentId}:${digest(fragment === -1 ? url : url.slice(0, fragment))}`;
}

/**
 * Compares the identity recorded when the document was read with the one
 * found now: `changed` means a different document, `unknown` that either
 * could not be determined. Only `same` may proceed to a write.
 */
export function compareWpsTargets(recorded: string | null | undefined, current: string | null | undefined): 'same' | 'changed' | 'unknown' {
  if (!isWpsTarget(recorded) || !isWpsTarget(current)) return 'unknown';
  return recorded === current ? 'same' : 'changed';
}
