/** Display only. These segments must never be used to build a WPS write. */
export interface ReviewDiffSegment {
  kind: 'equal' | 'removed' | 'added';
  text: string;
}

const MAX_MYERS_DISTANCE = 256;
const MAX_DIFF_CACHE_ENTRIES = 128;
const MAX_DIFF_CACHE_CHARS = 4100;
const diffCache = new Map<string, readonly ReviewDiffSegment[]>();

function computeReviewTextDiff(original: string, suggested: string): ReviewDiffSegment[] {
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
  const n = left.length;
  const m = right.length;
  if (n === 0 || m === 0) {
    append('removed', left.join(''));
    append('added', right.join(''));
  } else {
    // Bounded Myers O((N+M)·D) diff: exact and sub-millisecond for normal edits;
    // falls back to middle replacement when edit distance exceeds MAX_MYERS_DISTANCE.
    const maxD = Math.min(n + m, MAX_MYERS_DISTANCE);
    const offset = maxD;
    const v = new Int32Array(2 * maxD + 1);
    const trace: Int32Array[] = [];
    let foundD = -1;
    outer: for (let d = 0; d <= maxD; d++) {
      for (let k = -d; k <= d; k += 2) {
        let x: number;
        if (k === -d || (k !== d && v[offset + k - 1]! < v[offset + k + 1]!)) {
          x = v[offset + k + 1]!;
        } else {
          x = v[offset + k - 1]! + 1;
        }
        let y = x - k;
        while (x < n && y < m && left[x] === right[y]) {
          x++;
          y++;
        }
        v[offset + k] = x;
        if (x >= n && y >= m) {
          trace.push(v.slice(offset - d, offset + d + 1));
          foundD = d;
          break outer;
        }
      }
      trace.push(v.slice(offset - d, offset + d + 1));
    }
    if (foundD < 0) {
      append('removed', left.join(''));
      append('added', right.join(''));
    } else {
      const ops: { kind: ReviewDiffSegment['kind']; text: string }[] = [];
      let x = n;
      let y = m;
      for (let d = foundD; d > 0; d--) {
        const prev = trace[d - 1]!;
        const k = x - y;
        let prevK: number;
        if (k === -d || (k !== d && prev[k - 1 + (d - 1)]! < prev[k + 1 + (d - 1)]!)) {
          prevK = k + 1;
        } else {
          prevK = k - 1;
        }
        const prevX = prev[prevK + (d - 1)]!;
        const prevY = prevX - prevK;
        while (x > prevX && y > prevY) {
          ops.push({ kind: 'equal', text: left[x - 1]! });
          x--;
          y--;
        }
        if (x === prevX) {
          ops.push({ kind: 'added', text: right[prevY]! });
        } else {
          ops.push({ kind: 'removed', text: left[prevX]! });
        }
        x = prevX;
        y = prevY;
      }
      while (x > 0 && y > 0) {
        ops.push({ kind: 'equal', text: left[x - 1]! });
        x--;
        y--;
      }
      for (let index = ops.length - 1; index >= 0; index--) {
        const op = ops[index]!;
        append(op.kind, op.text);
      }
    }
  }
  append('equal', before.slice(endBefore).join(''));
  return segments;
}

/** Code-point Myers diff, bounded in memory/time; long rewrites highlight the middle. */
export function reviewTextDiff(original: string, suggested: string): ReviewDiffSegment[] {
  const cacheable = original.length + suggested.length <= MAX_DIFF_CACHE_CHARS;
  const cacheKey = cacheable ? `${original.length}:${original}\0${suggested}` : '';
  if (cacheable) {
    const cached = diffCache.get(cacheKey);
    if (cached !== undefined) {
      // Refresh LRU recency.
      diffCache.delete(cacheKey);
      diffCache.set(cacheKey, cached);
      return cached.map((segment) => ({ ...segment }));
    }
  }
  const segments = computeReviewTextDiff(original, suggested);
  if (cacheable) {
    if (diffCache.size >= MAX_DIFF_CACHE_ENTRIES) {
      const oldest = diffCache.keys().next().value;
      if (oldest !== undefined) diffCache.delete(oldest);
    }
    diffCache.set(cacheKey, segments.map((segment) => ({ ...segment })));
  }
  return segments;
}
