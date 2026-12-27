import type { PresentedIssue } from './review-ui';
import { minimalReplaceSpan } from './write-transaction';
import { findPreferredOccurrences } from './source-locate';
import { observeSource } from './review-diagnostics';
import { describeSourceLocationFailure } from './source-diagnostic';
import { locateNumberingChange, numberingWritePlan } from './numbering-context';

const NUMBERING_LOST = '前一条修改改变了要修改编号的段落，无法确认位置，请重新核稿或在 WPS 中手动修改。';

/** A numbering card is located by its line, not by its quote; follow the line or stop. */
function refreshNumberingChange(issue: PresentedIssue, after: string): PresentedIssue {
  const change = issue.numberingChange;
  if (change === undefined || issue.manualReason !== undefined) return issue;
  const located = locateNumberingChange(change, after);
  return located === null ? { ...issue, manualReason: NUMBERING_LOST }
    : { ...issue, numberingChange: { ...change, line: located.line } };
}

/**
 * After a verified numbering conversion, typed numbers were inserted at line
 * starts. Cards whose quote no longer occurs exactly once leave the writable
 * set; numbering cards follow their line. Nothing is rebased.
 */
export function refreshAfterNumberingConversion(
  issues: readonly PresentedIssue[],
  input: { before: string; after: string; accepted: readonly number[]; ignored: readonly number[] },
): readonly PresentedIssue[] {
  const acceptedSet = new Set(input.accepted);
  const ignoredSet = new Set(input.ignored);
  return issues.map((issue) => {
    if (acceptedSet.has(issue.candidateIndex) || ignoredSet.has(issue.candidateIndex)) return issue;
    if (issue.numberingChange !== undefined) return refreshNumberingChange(issue, input.after);
    const current = observeSource(input.after, issue.originalText);
    const next = current.matches === 1 || issue.manualReason !== undefined ? issue : {
      ...issue, manualReason: describeSourceLocationFailure(input.after, issue.originalText,
        (issue.sourceEvidence?.initial ?? observeSource(input.before, issue.originalText)).matches === 1),
    };
    return { ...next, sourceEvidence: {
      initial: issue.sourceEvidence?.initial ?? observeSource(input.before, issue.originalText), current, stage: 'verified-write' as const,
    } };
  });
}

function characterSpan(original: string, suggestion: string) {
  const span = minimalReplaceSpan(original, suggestion);
  if (span.originalStart > 0 && /[\uD800-\uDBFF]/u.test(original[span.originalStart - 1]!)) {
    span.originalStart--;
    span.insertText = original[span.originalStart]! + span.insertText;
  }
  if (span.originalEnd < original.length && /[\uDC00-\uDFFF]/u.test(original[span.originalEnd]!)) {
    span.insertText += original[span.originalEnd]!;
    span.originalEnd++;
  }
  return span;
}

/** Follow only an exact, already verified local transaction. Never rebase a
 * proposed edit itself, an arbitrary fresh-read difference, or an ambiguous hit. */
export function refreshAfterVerifiedWrite(
  issues: readonly PresentedIssue[],
  input: { before: string; after: string; start: number; original: string; suggestion: string; accepted: readonly number[]; ignored: readonly number[] },
): readonly PresentedIssue[] {
  const { before, after, start, original, suggestion } = input;
  if (before.slice(start, start + original.length) !== original ||
    before.slice(0, start) + suggestion + before.slice(start + original.length) !== after) return issues;
  const edit = characterSpan(original, suggestion);
  const editStart = start + edit.originalStart;
  const editEnd = start + edit.originalEnd;
  const acceptedSet = new Set(input.accepted);
  const ignoredSet = new Set(input.ignored);
  return issues.map((issue) => {
    const isResolved = acceptedSet.has(issue.candidateIndex) || ignoredSet.has(issue.candidateIndex);
    if (issue.numberingChange !== undefined) {
      return isResolved ? issue : refreshNumberingChange(issue, after);
    }
    let next = issue;
    if (!isResolved) {
      const matches = findPreferredOccurrences(before, issue.originalText);
      if (matches.length === 1) {
        const at = matches[0]!;
        const end = at + issue.originalText.length;
        // Edits merely touching the outside of this context need no refresh.
        const inside = editStart < end && editEnd > at ||
          editStart === editEnd && editStart > at && editStart < end;
        if (inside && issue.originalText === issue.suggestedText) {
          // A reminder without replacement text has no edit to protect: follow
          // a verified edit inside its quote; otherwise leave the quote and let
          // the location check below report that it changed.
          if (editStart >= at && editEnd <= end) {
            const newOriginal = issue.originalText.slice(0, editStart - at) + edit.insertText + issue.originalText.slice(editEnd - at);
            const newMatches = findPreferredOccurrences(after, newOriginal);
            if (newOriginal.trim().length > 0 && newOriginal.length <= 2048 && newMatches.length === 1 && newMatches[0] === at) {
              next = { ...issue, originalText: newOriginal, suggestedText: newOriginal,
                contextRefreshCount: (issue.contextRefreshCount ?? 0) + 1 };
            }
          }
        } else if (inside) {
          const intent = characterSpan(issue.originalText, issue.suggestedText);
          const intentStart = at + intent.originalStart;
          const intentEnd = at + intent.originalEnd;
          const insertion = editStart === editEnd;
          const beforeIntent = insertion ? editEnd < intentStart : editEnd <= intentStart;
          const afterIntent = insertion ? editStart > intentEnd : editStart >= intentEnd;
          if (editStart >= at && editEnd <= end && (beforeIntent || afterIntent)) {
            const localStart = editStart - at;
            const localEnd = editEnd - at;
            const shift = beforeIntent ? 0 : issue.suggestedText.length - issue.originalText.length;
            const newOriginal = issue.originalText.slice(0, localStart) + edit.insertText + issue.originalText.slice(localEnd);
            const newSuggestion = issue.suggestedText.slice(0, localStart + shift) + edit.insertText + issue.suggestedText.slice(localEnd + shift);
            const updatedIntent = characterSpan(newOriginal, newSuggestion);
            const newMatches = findPreferredOccurrences(after, newOriginal);
            if (newOriginal.length <= 2048 && newSuggestion.length <= 2048 && newMatches.length === 1 && newMatches[0] === at &&
              updatedIntent.insertText === intent.insertText &&
              newOriginal.slice(updatedIntent.originalStart, updatedIntent.originalEnd) === issue.originalText.slice(intent.originalStart, intent.originalEnd)) {
              next = { ...issue, originalText: newOriginal, suggestedText: newSuggestion,
                contextRefreshCount: (issue.contextRefreshCount ?? 0) + 1 };
            } else {
              next = { ...issue, manualReason: '前一条已确认修订改变了本条引用范围，无法保持原修改意图，请重新核稿或手动核对。[source-not-found]' };
            }
          } else {
            next = { ...issue, manualReason: '本条与已确认修订涉及同一修改范围，已停止自动接受，避免覆盖前一条结果。请重新核稿或手动核对。' };
          }
        }
      }
    }
    const current = observeSource(after, next.originalText);
    if (!isResolved &&
      current.matches !== 1 && next.manualReason === undefined) {
      next = { ...next, manualReason: describeSourceLocationFailure(after, next.originalText,
        (issue.sourceEvidence?.initial ?? observeSource(before, issue.originalText)).matches === 1) };
    } else if (!isResolved && next.manualReason === undefined && next.originalText !== next.suggestedText) {
      // Never drop an existing guard; also detect a paragraph-start number
      // newly exposed after an earlier write altered the context (W04).
      const plan = numberingWritePlan(next, after);
      if (plan.kind === 'manual') {
        next = { ...next, manualReason: plan.reason };
      } else if (plan.kind === 'guard' || issue.numberingGuard === true) {
        next = { ...next, numberingGuard: true };
      }
    }
    return { ...next, sourceEvidence: {
      initial: issue.sourceEvidence?.initial ?? observeSource(before, issue.originalText), current, stage: 'verified-write',
    } };
  });
}
