import type { RuleCatalog } from './rule-catalog';
import { describeBoundaryReason, describeNumberingRefusal, manualReviewReason, type PresentedIssue } from './review-ui';
import { minimalReplaceSpan } from './write-transaction';
import { describeSourceLocationFailure } from './source-diagnostic';
import { findPreferredOccurrences } from './source-locate';

interface LocatedIssue {
  issue: PresentedIssue;
  start: number;
  end: number;
}

interface Edit {
  start: number;
  end: number;
  text: string;
}

function uniqueStart(text: string, needle: string): number | null {
  const preferred = findPreferredOccurrences(text, needle);
  return preferred.length === 1 ? preferred[0]! : null;
}

function conflict(a: Edit, b: Edit): boolean {
  // Insertions at replacement boundaries are conservatively ambiguous.
  if (a.start === a.end || b.start === b.end) {
    return a.start <= b.end && b.start <= a.end;
  }
  return a.start < b.end && b.start < a.end;
}

/**
 * Build immutable, document-ordered cards from the locally-read normalized
 * snapshot. A merged card is one existing M4 transaction, never a write loop.
 * Positions are used here for composition only; Accept re-resolves its full
 * context against a fresh read after the fingerprint guard.
 */
export function organizeParagraphReview(
  issues: readonly PresentedIssue[],
  normalizedText: string,
  catalog: RuleCatalog,
): readonly PresentedIssue[] {
  // A table-cell marker also ends a merge unit; replacement is one code
  // unit wide so indices still refer to the original normalized snapshot.
  const paragraphText = normalizedText.replaceAll('\u0007', '\n');
  const paragraphs = Array.from(paragraphText.matchAll(/[^\n]+/gu), (match) => ({
    start: match.index,
    end: match.index + match[0].length,
  }));
  const findParagraph = (from: number, to: number): { start: number; end: number } | undefined => {
    let low = 0;
    let high = paragraphs.length - 1;
    while (low <= high) {
      const mid = (low + high) >>> 1;
      const item = paragraphs[mid]!;
      if (from < item.start) high = mid - 1;
      else if (from >= item.end) low = mid + 1;
      else return to <= item.end ? item : undefined;
    }
    return undefined;
  };
  let lineStarts: number[] | null = null;
  const lineStartOf = (lineNumber: number): number => {
    if (lineStarts === null) {
      lineStarts = [0];
      for (let i = 0; i < normalizedText.length; i += 1) {
        if (normalizedText.charCodeAt(i) === 10) lineStarts.push(i + 1);
      }
    }
    const clamped = Math.max(0, Math.min(lineNumber - 1, lineStarts.length - 1));
    return lineStarts[clamped] ?? normalizedText.length;
  };
  const grouped = new Map<number, LocatedIssue[]>();
  const unlocated: PresentedIssue[] = [];
  const standalone: { start: number; issue: PresentedIssue }[] = [];
  for (const candidate of issues) {
    let issue = {
      ...candidate,
      originalText: candidate.originalText.replace(/\r\n?/gu, '\n'),
      suggestedText: candidate.suggestedText.replace(/\r\n?/gu, '\n'),
    };
    if (issue.numberingChange !== undefined) {
      // Its quote starts with an automatic number, which is not in the text:
      // place it at its line and never merge it with ordinary edits.
      const lineStart = lineStartOf(issue.numberingChange.line);
      standalone.push({ start: lineStart, issue: catalog.get(issue.ruleId) === undefined
        ? { ...issue, manualReason: '该建议未列入本地规则，请手动核对。' } : issue });
      continue;
    }
    if (manualReviewReason(issue) !== null) {
      const manualStart = uniqueStart(normalizedText, issue.originalText);
      if (manualStart === null || issue.originalText.trim() === '') unlocated.push(issue);
      else standalone.push({ start: manualStart, issue });
      continue;
    }
    const start = uniqueStart(normalizedText, issue.originalText);
    if (start === null) {
      unlocated.push({ ...issue, manualReason: describeSourceLocationFailure(normalizedText, issue.originalText) });
      continue;
    }
    let end = start + issue.originalText.length;
    let sourceStart = start;
    let paragraph = findParagraph(start, end);
    if (paragraph === undefined || /[\r\n]/u.test(issue.suggestedText) || issue.suggestedText.includes('\u0007')) {
      const diff = minimalReplaceSpan(issue.originalText, issue.suggestedText);
      const changed = issue.originalText.slice(diff.originalStart, diff.originalEnd) + diff.insertText;
      const editStart = start + diff.originalStart;
      const editEnd = start + diff.originalEnd;
      const affected = findParagraph(editStart, editEnd);
      if (affected === undefined || /[\r\n]/u.test(changed) || changed.includes('\u0007')) {
        const boundedPlainContext = [issue.originalText, issue.suggestedText].every((text) =>
          text.length <= 2048 && text.split('\n').length <= 4 && text.trim().length > 0 &&
          !text.startsWith('\n') && !text.endsWith('\n') && !Array.from(text).some((char) => char.charCodeAt(0) < 32 && char !== '\n'));
        standalone.push({ start, issue: {
          ...issue,
          ...(catalog.get(issue.ruleId) === undefined
            ? { manualReason: '该建议未列入本地规则，请手动核对。' }
            : boundedPlainContext
              ? { boundaryReview: true }
              : { manualReason: '段落边界修改超出短范围普通文本条件，或缺少完整文字上下文，请手动核对。' }),
        } });
        continue;
      }
      const paragraphOriginal = normalizedText.slice(affected.start, affected.end);
      const paragraphSuggested = paragraphOriginal.slice(0, editStart - affected.start) +
        diff.insertText + paragraphOriginal.slice(editEnd - affected.start);
      if (uniqueStart(normalizedText, paragraphOriginal) !== affected.start ||
        paragraphOriginal.length > 2048 || paragraphSuggested.length > 2048) {
        // Preserve the unique multi-paragraph anchor for the existing MAIN
        // guard. Only the local diff will be written; never guess a repeated
        // heading after discarding the context that identified it.
        standalone.push({ start: editStart, issue: catalog.get(issue.ruleId) === undefined
          ? { ...issue, manualReason: '该建议未列入本地规则，请手动核对。' }
          : issue });
        continue;
      }
      issue = {
        ...issue,
        originalText: paragraphOriginal,
        suggestedText: paragraphSuggested,
      };
      paragraph = affected;
      sourceStart = affected.start;
      end = affected.end;
    }
    if (catalog.get(issue.ruleId) === undefined) {
      standalone.push({ start: sourceStart, issue: { ...issue, manualReason: '该建议未列入本地规则，请手动核对。' } });
      continue;
    }
    const group = grouped.get(paragraph.start) ?? [];
    group.push({ issue, start: sourceStart, end });
    grouped.set(paragraph.start, group);
  }

  /** The actual change of one located suggestion, in paragraph offsets. */
  const editOf = (issue: PresentedIssue, start: number, paragraphStart: number): Edit => {
    const span = minimalReplaceSpan(issue.originalText, issue.suggestedText);
    // Keep a Unicode character indivisible when detecting conflicting
    // edits; disjoint halves of one surrogate pair are not independent.
    let localStart = span.originalStart;
    let localEnd = span.originalEnd;
    let replacement = span.insertText;
    if (localStart > 0 && /[\uD800-\uDBFF]/u.test(issue.originalText[localStart - 1]!)) {
      localStart -= 1;
      replacement = issue.originalText[localStart]! + replacement;
    }
    if (localEnd < issue.originalText.length && /[\uDC00-\uDFFF]/u.test(issue.originalText[localEnd]!)) {
      replacement += issue.originalText[localEnd]!;
      localEnd += 1;
    }
    return { start: start - paragraphStart + localStart, end: start - paragraphStart + localEnd, text: replacement };
  };
  const sameEdit = (a: Edit, b: Edit): boolean => a.start === b.start && a.end === b.end && a.text === b.text;
  const noEdit = (edit: Edit): boolean => edit.start === edit.end && edit.text.length === 0;

  /**
   * 段落太长、合成一张卡会超过单次文字修订上限时（用户 2026-11-06 决定）不合成整段卡：
   * 各条建议各自成卡，按自己的原文判断上限（写入本来就是逐处进行）；相同的改动只出一张卡；
   * 改到同一处文字的几条（含经另一条间接相连的）合成一张冲突卡转手动，不替用户挑，
   * 其余照常可接受。普通长度段落的冲突仍是整段一张冲突卡。
   */
  const splitParagraph = (entries: readonly LocatedIssue[], paragraphStart: number): { start: number; issue: PresentedIssue }[] => {
    const edits = entries.map(({ issue, start }) => editOf(issue, start, paragraphStart));
    const root = entries.map((_, index) => index);
    const find = (index: number): number => {
      while (root[index] !== index) index = root[index]!;
      return index;
    };
    const conflicting = new Set<number>();
    for (let i = 1; i < entries.length; i += 1) {
      for (let j = 0; j < i; j += 1) {
        const a = edits[i]!;
        const b = edits[j]!;
        if (noEdit(a) || noEdit(b)) continue;
        const same = sameEdit(a, b);
        if (!same && !conflict(a, b)) continue;
        root[find(i)] = find(j);
        if (!same) { conflicting.add(i); conflicting.add(j); }
      }
    }
    const groups = new Map<number, number[]>();
    entries.forEach((_, index) => { groups.set(find(index), [...(groups.get(find(index)) ?? []), index]); });
    return [...groups.values()].map((members) => {
      const first = entries[members[0]!]!;
      if (!members.some((index) => conflicting.has(index))) return { start: first.start, issue: first.issue };
      const start = Math.min(...members.map((index) => entries[index]!.start));
      const end = Math.max(...members.map((index) => entries[index]!.end));
      const text = normalizedText.slice(start, end);
      return { start, issue: {
        ...first.issue,
        title: `同一处 ${String(members.length)} 条建议`,
        basis: '这几条建议改动同一处文字，类别和说明保留在下方。',
        originalText: text,
        suggestedText: text,
        explanation: '各条问题及说明见下方。',
        members: members.map((index) => entries[index]!.issue),
        manualReason: '这几条建议改动同一处文字、互相冲突，无法同时接受。请对照各条建议手动选择。',
      } };
    });
  };

  const cards = [...standalone];
  for (const [paragraphStart, entries] of grouped) {
    entries.sort((a, b) => a.start - b.start || a.issue.candidateIndex - b.issue.candidateIndex);
    const first = entries[0]!;
    if (entries.length === 1) {
      cards.push({ start: first.start, issue: first.issue });
      continue;
    }
    const paragraph = paragraphs.find((item) => item.start === paragraphStart)!;
    const originalText = normalizedText.slice(paragraph.start, paragraph.end);
    if (originalText.length > 2048) {
      cards.push(...splitParagraph(entries, paragraph.start));
      continue;
    }
    const edits: Edit[] = [];
    let manualReason: string | undefined;
    for (const { issue, start } of entries) {
      const edit = editOf(issue, start, paragraph.start);
      if (noEdit(edit)) continue;
      if (edits.some((other) => sameEdit(other, edit))) continue;
      if (edits.some((other) => conflict(edit, other))) {
        manualReason = '本段建议对同一处文字存在冲突，无法合并接受。请对照各条建议手动选择。';
        break;
      }
      edits.push(edit);
    }
    let suggestedText = originalText;
    if (manualReason === undefined) {
      for (const edit of edits.sort((a, b) => b.start - a.start)) {
        suggestedText = suggestedText.slice(0, edit.start) + edit.text + suggestedText.slice(edit.end);
      }
      if (suggestedText.length > 2048) {
        cards.push(...splitParagraph(entries, paragraph.start));
        continue;
      }
      if (uniqueStart(normalizedText, originalText) === null) {
        manualReason = '本段原文在正文中不唯一，请手动核对。';
      } else if (suggestedText === originalText) {
        manualReason = '本段建议没有可写入的文字变化。';
      }
    }
    cards.push({ start: paragraph.start, issue: {
      ...first.issue,
      title: `本段 ${String(entries.length)} 条建议`,
      basis: '同段问题集中展示，类别和说明保留在下方。',
      originalText,
      suggestedText,
      explanation: '各条问题及说明见下方。',
      members: entries.map(({ issue }) => issue),
      ...(entries.some(({ issue }) => issue.numberingGuard === true) ? { numberingGuard: true as const } : {}),
      ...(manualReason === undefined ? {} : { manualReason }),
    } });
  }
  cards.sort((a, b) => a.start - b.start || a.issue.candidateIndex - b.issue.candidateIndex);
  return [...cards.map(({ issue }) => issue), ...unlocated];
}

/** What the page knows about the document's structure when the cards are built. */
export interface ReviewStructure {
  /** 1-based LF lines inside tables (live editor), or null when unknown. */
  tableLines: readonly number[] | null;
  /** 1-based LF lines that carry an automatic number, or null when unknown. */
  numberedLines: readonly number[] | null;
}

/**
 * 出卡时就标出写入前检查必然拒绝的建议（2026-11-11 用户同意；S3、S7 实测：卡片先显示「接受」，
 * 点了才提示“涉及表格，请手动修改”）。只用核稿时已读到的结构：跨段修改涉及表格或自动编号段落，
 * 以及要改的自动编号本身在表格里。判断顺序与写入门禁一致（逐段先表格、后编号）。这里只把卡片
 * 转为手动，不放宽任何门禁；结构未知时原样返回，仍由接受时的检查决定。
 */
export function markStructuralManual(
  cards: readonly PresentedIssue[],
  normalizedText: string,
  structure: ReviewStructure,
): readonly PresentedIssue[] {
  const tables = new Set(structure.tableLines ?? []);
  const numbered = new Set(structure.numberedLines ?? []);
  if (tables.size === 0 && numbered.size === 0) return cards;
  return cards.map((card) => {
    if (manualReviewReason(card) !== null) return card;
    if (card.numberingChange !== undefined) {
      return tables.has(card.numberingChange.line) ? { ...card, manualReason: describeNumberingRefusal('table') } : card;
    }
    if (card.boundaryReview !== true) return card;
    const start = uniqueStart(normalizedText, card.originalText);
    if (start === null) return card;
    const first = normalizedText.slice(0, start).split('\n').length;
    const last = first + card.originalText.split('\n').length - 1;
    for (let line = first; line <= last; line += 1) {
      if (tables.has(line)) return { ...card, manualReason: describeBoundaryReason('table') };
      if (numbered.has(line)) return { ...card, manualReason: describeBoundaryReason('numbering') };
    }
    return card;
  });
}
