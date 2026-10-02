/**
 * M7 local paragraph classification (pure, no model, no WPS access).
 *
 * Levels are detected from the leading ordinal text; the document title is
 * only recognized when a non-ordinal paragraph is centered AND either sized
 * like 2号 (22 pt) or set in a 小标宋 face. Everything else is body text.
 * A paragraph whose prefix is empty is not classified here (the caller skips
 * empty paragraphs).
 */

import type { ParagraphKind } from './values';

const H1_PREFIX = /^[一二三四五六七八九十]+、/u;
const H2_PREFIX = /^（[一二三四五六七八九十]+）/u;
const H3_PREFIX = /^\d+\./u;
const H4_PREFIX = /^（\d+）/u;

const TITLE_SIZE_PT = 22;
const TITLE_SIZE_TOLERANCE = 0.6;

/** Returns the paragraph kind for a non-empty trimmed prefix. */
export function classifyParagraph(
  prefix: string,
  alignment: number | undefined,
  size: number | undefined,
  fontName: string | undefined,
  numberingKind?: 'h1' | 'h2' | 'h3' | 'h4',
): ParagraphKind {
  if (numberingKind !== undefined) return numberingKind;
  const trimmed = prefix.trim();
  if (H1_PREFIX.test(trimmed)) return 'h1';
  if (H2_PREFIX.test(trimmed)) return 'h2';
  if (H3_PREFIX.test(trimmed)) return 'h3';
  if (H4_PREFIX.test(trimmed)) return 'h4';
  const centered = alignment === 1;
  const titleSized =
    size !== undefined && Math.abs(size - TITLE_SIZE_PT) < TITLE_SIZE_TOLERANCE;
  const titleFont = fontName !== undefined && fontName.includes('小标宋');
  if (centered && (titleSized || titleFont)) return 'title';
  return 'body';
}
