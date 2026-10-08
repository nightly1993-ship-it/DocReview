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

// Same ordinal rules as the live check and the apply path: full- or
// half-width brackets and digits, 百千零〇, and no decimal such as 1.5亿元.
const H1_PREFIX = /^[零〇一二三四五六七八九十百千]+、/u;
const H2_PREFIX = /^[（(][零〇一二三四五六七八九十百千]+[）)]/u;
const H3_PREFIX = /^[0-9０-９]+[.．](?![0-9０-９])/u;
const H4_PREFIX = /^[（(][0-9０-９]+[）)]/u;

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

/**
 * Document roles outside the style cards, with the same rules as the live
 * check and the apply path: title continuation lines, 主送, 成文日期, the
 * 发文机关署名 lines right above the date and 附注 (联系人). Saved paragraphs
 * carry only a bounded prefix, so a rule that needs the whole line applies
 * only when the prefix is shorter than that bound.
 */
export type DocumentRole = 'title' | 'recipient' | 'date' | 'signature' | 'note';

const PREFIX_BOUND = 24;
const DOCUMENT_TYPE_END =
  /(?:通知|通报|报告|请示|批复|复函|函|意见|决定|决议|公告|通告|公报|公示|命令|议案|纪要|办法|规定|规则|细则|方案|计划|规划|要点|总结|讲话|说明|章程|制度|条例|准则|标准|指引|指南|预案|清单|名单|简报|建议|提案|协议|合同|倡议书|声明|启事)$/u;
const isOrdinal = (line: string): boolean =>
  H1_PREFIX.test(line) || H2_PREFIX.test(line) || H3_PREFIX.test(line) || H4_PREFIX.test(line);

export const isDateLine = (line: string): boolean => line.length <= 24 &&
  /^(?:[0-9０-９]{4}|[〇零一二三四五六七八九]{4})\s*年\s*(?:[0-9０-９]{1,2}|[一二三四五六七八九十]{1,3})?\s*月\s*(?:[0-9０-９]{1,2}|[一二三四五六七八九十]{1,3})?\s*日\s*。?$/u.test(line);
export const isNoteLine = (line: string): boolean => line.length <= 80 && /^[（(]?\s*(?:联系人|联系电话|联系方式)/u.test(line);
export const isSignatureCandidate = (line: string): boolean => line.length >= 2 && line.length <= 30 &&
  !/[。！？；：:，,]/u.test(line) && !isOrdinal(line) && !isDateLine(line) && !isNoteLine(line) &&
  !/^(?:特此|此复|此致|专此|谨此|妥否|当否|以上|附件|附：|抄送|印发)/u.test(line);
const isRecipientText = (line: string): boolean =>
  line.length <= 120 && /[:：]$/u.test(line) && !/[。！？；]|(?:如下|下列)[:：]$/u.test(line);
export const endsWithDocumentType = (line: string): boolean => DOCUMENT_TYPE_END.test(line);
export const isTitleContinuation = (previous: string, line: string): boolean => previous.length <= 40 &&
  !/[。！？；：:，,、]$/u.test(previous) && !endsWithDocumentType(previous) &&
  line.length >= 2 && line.length <= 25 && !/[。！？；：:，,]/u.test(line) && !/^[（(—–-]/u.test(line) &&
  !isOrdinal(line) && !isDateLine(line) && !isNoteLine(line) && !isRecipientText(line);

/** Full-width characters count 1, half-width 0.5. */
export const lineWidth = (line: string): number => Array.from(line).reduce((total, char) => {
  const code = char.codePointAt(0) ?? 0;
  return total + (code <= 0x7e || (code >= 0xff61 && code <= 0xff9f) ? 0.5 : 1);
}, 0);

/** 发文机关署名 centered on the 成文日期, which sits 4 characters from the right. */
export const signatureRightIndent = (signature: string, date: string): number =>
  Math.max(0, Math.round((4 + (lineWidth(date.trim()) - lineWidth(signature.trim())) / 2) * 100) / 100);

/**
 * Roles by paragraph index. `kinds` are the format/ordinal kinds from
 * `classifyParagraph` (undefined for empty, table or skipped paragraphs).
 */
export function documentRoles(
  paragraphs: readonly { prefix: string; inTable?: boolean }[],
  kinds: readonly (ParagraphKind | undefined)[],
): Map<number, DocumentRole> {
  const roles = new Map<number, DocumentRole>();
  const line = (index: number): string | undefined => {
    const paragraph = paragraphs[index];
    if (paragraph === undefined || paragraph.inTable === true || kinds[index] === undefined) return undefined;
    const text = paragraph.prefix.trim();
    return text.length > 0 ? text : undefined;
  };
  const complete = (index: number): string | undefined => {
    const text = line(index);
    return text !== undefined && text.length < PREFIX_BOUND ? text : undefined;
  };
  let lastTitle: { index: number; continued: number } | undefined;
  let previousNonEmpty: DocumentRole | ParagraphKind | undefined;
  for (let index = 0; index < paragraphs.length; index += 1) {
    const text = line(index);
    if (text === undefined) continue;
    const kind = kinds[index]!;
    let role: DocumentRole | undefined;
    const previous = lastTitle !== undefined && lastTitle.index === index - 1 ? complete(index - 1) : undefined;
    const own = complete(index);
    if (kind === 'title') role = 'title';
    else if (kind === 'body' && previous !== undefined && own !== undefined && lastTitle!.continued < 2 &&
      isTitleContinuation(previous, own)) {
      const next = complete(index + 1);
      if (endsWithDocumentType(own) || (lastTitle!.continued === 0 && next !== undefined &&
        isTitleContinuation(own, next) && endsWithDocumentType(next))) role = 'title';
    }
    if (role === undefined && kind === 'body') {
      if (own !== undefined && isDateLine(own)) role = 'date';
      else if (isNoteLine(text)) role = 'note';
      else if (own !== undefined && previousNonEmpty === 'title' && isRecipientText(own)) role = 'recipient';
    }
    if (role === 'title') {
      lastTitle = { index, continued: lastTitle !== undefined && lastTitle.index === index - 1 ? lastTitle.continued + 1 : 0 };
    }
    if (role !== undefined) roles.set(index, role);
    previousNonEmpty = role ?? kind;
  }
  // 署名: 1–2 complete candidate lines directly above each 成文日期.
  const dates = [...roles].filter(([, role]) => role === 'date').map(([index]) => index);
  for (const index of dates) {
    for (let above = index - 1; above >= index - 2; above -= 1) {
      const text = complete(above);
      if (text === undefined || kinds[above] !== 'body' || roles.has(above) || !isSignatureCandidate(text)) break;
      roles.set(above, 'signature');
    }
  }
  return roles;
}
