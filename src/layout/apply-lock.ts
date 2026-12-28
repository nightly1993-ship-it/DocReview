/**
 * M8 §6 fail-closed lock decision for the layout-apply transaction.
 *
 * A layout apply mutates the WPS document (page margins run before the
 * paragraph walk; leading-space deletion and the recipient `\\r` insert mutate
 * text). Once the apply request has been dispatched to the MAIN one-shot
 * script, any result that cannot prove a bounded, well-formed outcome leaves
 * the document state unknown, so the page must set the shared sticky
 * `writeLocked` exactly like an `uncertain` text write. A valid
 * `{ ok: true, applied: N }` envelope is a bounded "已尝试套用" result and does
 * NOT lock; known pre-write failures (rejected before any WPS mutation) do not
 * lock either.
 */

/**
 * Error codes the Background can only produce before the one-shot MAIN script
 * has touched the document:
 * - `target-ambiguous`: no unique, identifiable WPS frame (nothing injected);
 * - `target-changed`: the frame holds another document (nothing injected);
 * - `no-wps-api`: the injected script could not read `Application` (first
 *   check, before page margins);
 * - `read-only`: refused before touching page margins or paragraphs;
 * - `payload-invalid`: the request never reached the layout applier.
 * `api-unsupported` is deliberately NOT listed: the paragraphs-collection
 * check that raises it runs after `applyPageMargins` has already written.
 */
export const PRE_WRITE_LAYOUT_APPLY_ERRORS: readonly string[] = [
  'target-ambiguous',
  'target-changed',
  'no-wps-api',
  'read-only',
  'payload-invalid',
] as const;

/** Classified result of one layout-apply round trip. */
export type LayoutApplyDispatchOutcome =
  /** The request was never sent (guards, editor binding, or UI state). */
  | { stage: 'not-dispatched' }
  /** `browser.runtime.sendMessage` rejected; the script may still be running. */
  | { stage: 'dispatch-threw' }
  /** Document generation/session changed after dispatch; result was dropped. */
  | { stage: 'document-stale' }
  /** Response lost, non-protocol, or a success envelope failed strict parsing. */
  | { stage: 'bad-envelope' }
  /** Well-formed `{ ok: true, applied: N }`; bounded "已尝试套用". */
  | { stage: 'success' }
  /** Well-formed `{ ok: false }` with a known pre-write error code. */
  | { stage: 'pre-write-failure' }
  /** Well-formed `{ ok: false }` whose error may follow partial WPS writes. */
  | { stage: 'unknown-failure' };

/**
 * True when the page must set the sticky shared `writeLocked` after this
 * outcome. Only provably-bounded outcomes avoid the lock.
 */
export function shouldLockAfterLayoutApply(
  outcome: LayoutApplyDispatchOutcome,
): boolean {
  switch (outcome.stage) {
    case 'not-dispatched':
    case 'success':
    case 'pre-write-failure':
      return false;
    case 'dispatch-threw':
    case 'document-stale':
    case 'bad-envelope':
    case 'unknown-failure':
      return true;
  }
}
