import { memo, useMemo } from 'react';
import { displayReviewText } from '../review/core/review-ui';
import { reviewTextDiff, type ReviewDiffSegment } from './review-diff';

const WHITESPACE_MARKS: Readonly<Record<string, readonly [string, string]>> = {
  ' ': ['·', '空格'],
  '\u3000': ['□', '全角空格'],
  '\t': ['⇥', '制表符'],
  '\n': ['↵\n', '换行'],
  '\r': ['↵', '回车'],
  '\u000b': ['↓\n', '软回车（换行不分段）'],
};

/**
 * Text as read, with the in-paragraph line break (软回车, U+000B) drawn as a
 * visible mark followed by a line break. On its own the character renders as
 * nothing or a box (2026-11-06 S7 实测), unlike a paragraph break.
 */
export function VisibleBreaks({ text }: { text: string }) {
  if (!text.includes('\u000b')) return <>{text}</>;
  return text.split('\u000b').map((part, index) => index === 0 ? part : (
    <span key={index}><span className="docreview-diff-space" title="软回车（换行不分段）" aria-label="软回车">↓{'\n'}</span>{part}</span>
  ));
}

function ChangedText({ text }: { text: string }) {
  return Array.from(text).map((char, index) => {
    const whitespace = WHITESPACE_MARKS[char];
    return whitespace === undefined ? char : (
      <span key={index} className="docreview-diff-space" title={whitespace[1]} aria-label={whitespace[1]}>{whitespace[0]}</span>
    );
  });
}

function DiffText({ segments, side, text }: {
  segments: readonly ReviewDiffSegment[];
  side: 'removed' | 'added';
  text: string;
}) {
  if (text.trim().length === 0) {
    const label = displayReviewText(text, side === 'added');
    // Keep the readable count for whitespace. Mark the entire count only when
    // every character on this side changed. Empty placeholders aren't edits.
    if (!text || segments.some(segment => segment.kind === 'equal')) return <>{label}</>;
    return side === 'removed'
      ? <del className="docreview-diff-removed">{label}</del>
      : <ins className="docreview-diff-added">{label}</ins>;
  }
  return segments.map((segment, index) => {
    if (segment.kind === 'equal') return <VisibleBreaks key={index} text={segment.text} />;
    if (segment.kind !== side) return null;
    return side === 'removed'
      ? <del key={index} className="docreview-diff-removed"><ChangedText text={segment.text} /></del>
      : <ins key={index} className="docreview-diff-added"><ChangedText text={segment.text} /></ins>;
  });
}

export const ReviewComparison = memo(function ReviewComparison({
  original,
  suggested,
  isReminder,
}: {
  original: string;
  suggested: string;
  isReminder?: boolean;
}) {
  const segments = useMemo(
    () => (original === suggested ? [] : reviewTextDiff(original, suggested)),
    [original, suggested],
  );
  // A reminder without replacement text: an identical "suggestion" box would
  // look like a broken edit, so show the quote once and say what to do.
  // Conflict cards also have original === suggested (with members listed below),
  // so callers pass isReminder={false} to omit the misleading reminder note.
  if (original === suggested) {
    return (
      <div className="docreview-comparison docreview-comparison-single">
        <div className="docreview-issue-original">
          <span className="docreview-issue-label">原文</span>
          <p className="docreview-comparison-text"><VisibleBreaks text={displayReviewText(original)} /></p>
        </div>
        {(isReminder ?? true) && (
          <p className="docreview-comparison-note">AI 没有给出修改后的文字，请按说明核实。</p>
        )}
      </div>
    );
  }
  return (
    <div className="docreview-comparison">
      <div className="docreview-issue-original">
        <span className="docreview-issue-label">原文</span>
        <p className="docreview-comparison-text"><DiffText segments={segments} side="removed" text={original} /></p>
      </div>
      <div className="docreview-issue-suggested">
        <span className="docreview-issue-label">修改建议</span>
        <p className="docreview-comparison-text"><DiffText segments={segments} side="added" text={suggested} /></p>
      </div>
    </div>
  );
});
