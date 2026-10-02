import { MAX_TRACKED_REQUEST_IDS } from './request-ledger';

/** Shared explanation for sidebar reads and pre-mutation verification. */
export function describeReadCapacity(code: string | null): string | null {
  if (code === 'read-limit-exceeded') {
    return `本页已达到 ${String(MAX_TRACKED_REQUEST_IDS)} 次读取上限（含定位和写入复核），请先手动保存未保存的改动，再刷新公文页。`;
  }
  if (code === 'capacity-exhausted') {
    return '页面编辑器登记数量已超限，无法完整确认文档来源，请先手动保存未保存的改动，再刷新公文页。';
  }
  return null;
}
