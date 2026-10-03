import { useMemo } from 'react';
import { displayReviewText } from '../review/core/review-ui';
import { reviewTextDiff, type ReviewDiffSegment } from './review-diff';

function ChangedText({ text }: { text: string }) {
  return Array.from(text).map((char, index) => {
    const whitespace = ({ ' ': ['·', '空格'], '\u3000': ['□', '全角空格'], '\t': ['⇥', '制表符'], '\n': ['↵\n', '换行'], '\r': ['↵', '回车'] } as Record<string, string[]>)[char];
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
  if (text.trim().length === 0) return <>{displayReviewText(text, side === 'added')}</>;
  return segments.map((segment, index) => {
    if (segment.kind === 'equal') return segment.text;
    if (segment.kind !== side) return null;
    return side === 'removed'
      ? <del key={index} className="docreview-diff-removed"><ChangedText text={segment.text} /></del>
      : <ins key={index} className="docreview-diff-added"><ChangedText text={segment.text} /></ins>;
  });
}

export function ReviewComparison({ original, suggested }: { original: string; suggested: string }) {
  const segments = useMemo(() => reviewTextDiff(original, suggested), [original, suggested]);
  // A reminder without replacement text: an identical "suggestion" box would
  // look like a broken edit, so show the quote once and say what to do.
  if (original === suggested) {
    return (
      <div className="docreview-comparison docreview-comparison-single">
        <div className="docreview-issue-original">
          <span className="docreview-issue-label">原文</span>
          <p className="docreview-comparison-text">{displayReviewText(original)}</p>
        </div>
        <p className="docreview-comparison-note">这条是需要核实的提醒，AI 没有给出修改后的文字，请按说明核实后自行决定是否修改。</p>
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
}
