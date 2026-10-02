import { findAllOccurrences, findPreferredOccurrences } from './source-locate';

/** Read-only explanation; never returns offsets or authorizes a write. */
export function describeSourceLocationFailure(text: string, original: string, previouslyMatched = false): string {
  const count = (haystack: string, needle: string): number =>
    findAllOccurrences(haystack, needle).length;
  const exactCount = findPreferredOccurrences(text, original).length;
  if (exactCount > 1) {
    return `原文在正文中匹配到 ${String(exactCount)} 处，无法确定应修改哪一处。可点击查看第 1 处并手动核对。[source-ambiguous]`;
  }
  if (previouslyMatched && exactCount === 0) {
    return '核稿时这段原文曾唯一匹配，现在已找不到。可能是后续修订改变了引用上下文，或读取结果发生变化；请重新核稿或手动核对。[source-not-found]';
  }
  const whitespaceCount = count(text.replace(/\s/gu, ''), original.replace(/\s/gu, ''));
  const detail = whitespaceCount > 0
    ? `忽略空白后有 ${String(whitespaceCount)} 处相似文本，可能存在空格或换行差异；请对照原文手动核对。`
    : 'AI 摘录可能与正文文字或标点不一致，请对照原文手动核对。';
  return `未找到与 AI 摘录完全一致的原文。${detail}[source-not-found]`;
}
