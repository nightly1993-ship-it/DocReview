/** Shared explanation for sidebar reads and pre-mutation verification. */
export function describeReadCapacity(code: string | null): string | null {
  if (code === 'read-limit-exceeded') {
    return '本页已达到读取上限，请先保存公文，再刷新页面后继续。';
  }
  if (code === 'capacity-exhausted') {
    return '页面上的编辑器过多，无法确认当前公文。请先保存公文，再刷新页面后继续。';
  }
  return null;
}
