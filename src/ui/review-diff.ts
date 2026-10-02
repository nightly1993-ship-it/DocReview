/** Display only. These segments must never be used to build a WPS write. */
export interface ReviewDiffSegment {
  kind: 'equal' | 'removed' | 'added';
  text: string;
}

/** Code-point LCS, bounded in memory/time; long rewrites highlight the middle. */
export function reviewTextDiff(original: string, suggested: string): ReviewDiffSegment[] {
  const before = Array.from(original);
  const after = Array.from(suggested);
  const segments: ReviewDiffSegment[] = [];
  const append = (kind: ReviewDiffSegment['kind'], text: string): void => {
    if (text.length === 0) return;
    const last = segments.at(-1);
    if (last?.kind === kind) last.text += text;
    else segments.push({ kind, text });
  };
  let prefix = 0;
  while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix]) prefix++;
  let endBefore = before.length;
  let endAfter = after.length;
  while (endBefore > prefix && endAfter > prefix && before[endBefore - 1] === after[endAfter - 1]) {
    endBefore--;
    endAfter--;
  }
  append('equal', before.slice(0, prefix).join(''));
  const left = before.slice(prefix, endBefore);
  const right = after.slice(prefix, endAfter);
  const columns = right.length + 1;
  const cells = (left.length + 1) * columns;
  if (left.length === 0 || right.length === 0 || cells > 1_000_000) {
    append('removed', left.join(''));
    append('added', right.join(''));
  } else {
    const lengths = new Uint32Array(cells);
    for (let i = left.length - 1; i >= 0; i--) {
      for (let j = right.length - 1; j >= 0; j--) {
        lengths[i * columns + j] = left[i] === right[j]
          ? 1 + lengths[(i + 1) * columns + j + 1]!
          : Math.max(lengths[(i + 1) * columns + j]!, lengths[i * columns + j + 1]!);
      }
    }
    let i = 0;
    let j = 0;
    while (i < left.length || j < right.length) {
      if (i < left.length && j < right.length && left[i] === right[j]) {
        append('equal', left[i++]!);
        j++;
      } else if (i < left.length && (j === right.length || lengths[(i + 1) * columns + j]! >= lengths[i * columns + j + 1]!)) {
        append('removed', left[i++]!);
      } else {
        append('added', right[j++]!);
      }
    }
  }
  append('equal', before.slice(endBefore).join(''));
  return segments;
}
