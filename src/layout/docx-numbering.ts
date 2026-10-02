import { readDocxNumberingParts } from './docx-paragraph-metrics';
import { parseNumberingParts, type SavedNumbering } from './docx-numbering-parts';
export type { NumberedParagraph, SavedNumbering } from './docx-numbering-parts';

/** Read saved numbering for an auxiliary view; never add labels to source text. */
export async function parseDocxNumbering(bytes: Uint8Array): Promise<SavedNumbering> {
  const parts = await readDocxNumberingParts(bytes);
  return 'error' in parts ? { ok: false, reason: 'unavailable' } : parseNumberingParts(parts);
}
