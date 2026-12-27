/**
 * M7 PageSetup probe result shape shared by the one-shot MAIN reader, the
 * Background report builder, and the messages protocol. All fields are
 * optional finite numbers (a missing field means PageSetup did not expose it).
 * Never contains document text, URLs, frame ids, or credentials.
 */

/** Engine safety cap for paragraph walks, not a product page-length limit. */
export const LAYOUT_PARAGRAPH_SAFETY_CAP = 10_000;

export interface LayoutValues {
  pageWidth?: number;
  pageHeight?: number;
  topMargin?: number;
  bottomMargin?: number;
  leftMargin?: number;
  rightMargin?: number;
}

/** Paragraph class derived from local ordinal rules (never a model). */
export type ParagraphKind = 'h1' | 'h2' | 'h3' | 'h4' | 'title' | 'body';

/**
 * Read-only metrics for one paragraph, produced by the one-shot MAIN probe and
 * consumed only by the Background report builder. `prefix` is bounded (first
 * 24 UTF-16 units, CR-free, trimmed) and is used solely for local
 * classification; it never reaches the LayoutReport that goes to the Content
 * Script. Optional fields mean the property was missing, threw, or was not a
 * finite number / bounded string.
 */
export interface ParagraphMetrics {
  /** Local DOCX evidence: these run properties differ within the paragraph. */
  mixedFields?: readonly ('fontName' | 'size' | 'spacing' | 'scaling')[];
  /** Local saved numbering classification; never inserted into paragraph text. */
  numberingKind?: 'h1' | 'h2' | 'h3' | 'h4' | 'unknown';
  /** First 24 UTF-16 units of the paragraph text, CR-free and trimmed. */
  prefix: string;
  /** Range boundaries used only to correlate the optional OA-top probe. */
  start?: number;
  end?: number;
  /** East-Asian font name (NameFarEast) falling back to Name. */
  fontName?: string;
  size?: number;
  spacing?: number;
  scaling?: number;
  /** First-line indent value; unit is character for WPS and may be twip for OOXML. */
  firstLineIndent?: number;
  firstLineIndentUnit?: 'character' | 'twip';
  lineSpacingRule?: number;
  lineSpacing?: number;
  alignment?: number;
  spaceBefore?: number;
  spaceAfter?: number;
  /** Local DOCX evidence; unknown on/off values never authorize a zero gap. */
  spaceBeforeAuto?: boolean | 'unknown';
  spaceAfterAuto?: boolean | 'unknown';
  /** Widow/orphan control: boolean (WPS) or numeric 0/1. */
  widowControl?: boolean | number;
  /** Bounded machine-only probe state; never contains paragraph text. */
  probeDiagnostic?: string;
}
