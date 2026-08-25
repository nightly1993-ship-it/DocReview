/**
 * M3b sidebar review state and human-readable messages. All pure; the
 * Content Script builds this from the ReviewSession reducer state, the local
 * resolution report, and in-memory accept/ignore marks.
 */

import type { ReviewFailureCode } from './messages';
import type { RuleCatalog } from './rule-catalog';
import type { ValidatedGatewayIssue } from './gateway-schema';
import type { ReviewStatus } from './review-session';
import type { WriteErrorCode, WriteStatus } from './write-transaction';

/** One schema-valid model issue, shown even if it cannot yet be located for write. */
export interface PresentedIssue {
  candidateIndex: number;
  ruleId: string;
  title: string;
  basis: string;
  originalText: string;
  suggestedText: string;
  explanation: string;
}

export type SidebarReviewStatus =
  | 'idle'
  | 'requesting'
  | 'validating'
  | 'ready'
  | 'failed'
  | 'stale';

export interface SidebarReviewState {
  status: SidebarReviewStatus;
  issues: readonly PresentedIssue[];
  rejectedCount: number;
  /** Resolved-issue candidate indices accepted in memory (never written). */
  accepted: readonly number[];
  /** Resolved-issue candidate indices ignored in memory. */
  ignored: readonly number[];
  /** Human-readable message for idle/failed/stale; null when nothing to say. */
  message: string | null;
  /** M4 write transaction state (page memory only). */
  writeStatus?: WriteStatus;
  writeMessage?: string | null;
  writeLocked?: boolean;
  /** True after one issue of this batch was written; the rest become stale. */
  batchConsumed?: boolean;
}

export const IDLE_SIDEBAR_REVIEW: SidebarReviewState = {
  status: 'idle',
  issues: [],
  rejectedCount: 0,
  accepted: [],
  ignored: [],
  message: null,
  writeStatus: 'idle',
  writeMessage: null,
  writeLocked: false,
  batchConsumed: false,
};

export function describeReviewFailure(
  failureReason: ReviewFailureCode | 'gateway-failed' | 'schema-invalid' | null,
): string {
  switch (failureReason) {
    case 'no-key':
      return '未找到 API Key，请点击扩展图标重新保存。';
    case 'unauthorized':
      return 'API Key 无效或已过期，请在扩展设置里更换后重试。';
    case 'rate-limited':
      return 'DeepSeek 请求过于频繁，请稍后再试。';
    case 'timeout':
      return '核稿超时，请稍后重试，或在设置里把思考档位调低。';
    case 'schema-invalid':
    case 'request-id-mismatch':
      return 'AI 返回内容格式异常，已安全停止，请再试一次。';
    case 'bad-model-output':
      return 'AI 返回内容格式异常，已安全停止，请再试一次。';
    case 'payload-invalid':
      return '核稿请求格式无效，已安全停止。';
    case 'internal-error':
      return '扩展后台异常，请到 chrome://extensions 重新加载 DocReview。';
    case 'transport-failed':
      return '无法连接到 DeepSeek，请检查本机网络后重试。';
    case 'upstream-failed':
    case 'gateway-failed':
    case null:
      return 'DeepSeek 暂时无法完成核稿，请稍后重试。';
  }
}

export function formatReviewFailure(
  failureReason: ReviewFailureCode | 'gateway-failed' | 'schema-invalid' | null,
  detail?: string,
): string {
  const truncated =
    detail !== undefined && /\blength\b/.test(detail);
  const base = truncated
    ? 'AI 输出被长度截断，请把思考档位调到「关闭思考」后再试。'
    : describeReviewFailure(failureReason);
  const code = failureReason ?? 'unknown';
  const extra = detail !== undefined && detail.length > 0 ? ` ${detail}` : '';
  return `${base}${extra} [${code}]`;
}

export function describeStale(): string {
  return '文档已变化，结果已失效，请重新核稿。';
}

export function describeIdleBlock(
  keyPresent: boolean,
  textLength: number | null,
  maxTextLength: number,
): string | null {
  if (!keyPresent) return '请先点击扩展图标，在设置里填写 DeepSeek API Key。';
  if (textLength === null || textLength === 0) return '正文为空，暂不支持核稿。';
  if (textLength > maxTextLength) {
    return `正文超过 ${maxTextLength} 字，当前版本不分段，无法核稿。`;
  }
  return null;
}

/** Maps the reducer status to the sidebar status (failed carries a message). */
export function toSidebarStatus(status: ReviewStatus): SidebarReviewStatus {
  return status;
}

/** Issues still shown as full pending cards. Ignored items stay listed, collapsed. */
export function visibleReviewIssues<T extends { candidateIndex: number }>(
  issues: readonly T[],
  ignored: readonly number[],
): readonly T[] {
  if (ignored.length === 0) return issues;
  const hidden = new Set(ignored);
  return issues.filter((issue) => !hidden.has(issue.candidateIndex));
}

/** Ignored issues, in original order, for the collapsed section. */
export function ignoredReviewIssues<T extends { candidateIndex: number }>(
  issues: readonly T[],
  ignored: readonly number[],
): readonly T[] {
  if (ignored.length === 0) return [];
  const hidden = new Set(ignored);
  return issues.filter((issue) => hidden.has(issue.candidateIndex));
}

/**
 * M3b display path: show every schema-valid model issue. Local Resolver is
 * not used to hide cards; it remains available for a future write (M4).
 * Unknown rule ids still get a generic title so we never invent 规范依据.
 */
export interface IssueGroup<T extends { title: string }> {
  title: string;
  items: readonly T[];
}

/** Group issues by title, preserving first-seen type order. */
export function groupIssuesByTitle<T extends { title: string }>(
  issues: readonly T[],
): readonly IssueGroup<T>[] {
  const groups: IssueGroup<T>[] = [];
  const indexByTitle = new Map<string, number>();
  for (const issue of issues) {
    const existing = indexByTitle.get(issue.title);
    if (existing === undefined) {
      indexByTitle.set(issue.title, groups.length);
      groups.push({ title: issue.title, items: [issue] });
      continue;
    }
    const group = groups[existing];
    if (group === undefined) continue;
    groups[existing] = { title: group.title, items: [...group.items, issue] };
  }
  return groups;
}

export function presentGatewayIssues(
  candidates: readonly ValidatedGatewayIssue[],
  catalog: RuleCatalog,
): readonly PresentedIssue[] {
  return candidates.map((candidate, index) => {
    const rule = catalog.get(candidate.ruleId);
    return {
      candidateIndex: index,
      ruleId: candidate.ruleId,
      title: rule?.title ?? 'AI 建议',
      basis: rule?.basis ?? '未列入本地规范目录，仅供阅读参考。',
      originalText: candidate.originalText,
      suggestedText: candidate.suggestedText,
      explanation: candidate.explanation,
    };
  });
}

/** Human-readable write error / status messages for the sidebar. */
export function describeWriteStatus(
  status: WriteStatus,
  errorCode: WriteErrorCode | null,
): string | null {
  switch (status) {
    case 'writing':
      return '正在写入公文…';
    case 'verified':
      return '已写入公文正文。';
    case 'restored':
      return '写入未确认，已恢复原文。';
    case 'uncertain':
      return '无法确认写入结果，已锁定本页后续写入，请刷新页面。';
    case 'failed':
      return formatWriteFailure(errorCode);
    case 'idle':
      return null;
  }
}

/** Human-readable write error message. */
export function describeWriteError(errorCode: WriteErrorCode | null): string {
  switch (errorCode) {
    case 'not-trusted':
      return '未检测到可信点击，已拒绝写入。';
    case 'document-changed':
      return '文档已变化，请重新核稿后再接受。';
    case 'source-not-found':
      return '正文中找不到对应原文，已拒绝写入。';
    case 'source-ambiguous':
      return '原文在正文中出现多处，无法确定位置，已拒绝写入。';
    case 'no-change':
      return '建议与原文相同，无需修改。';
    case 'target-ambiguous':
      return '未找到唯一公文编辑器，已拒绝写入。';
    case 'range-mismatch':
      return '写入前复核不匹配，已拒绝写入。';
    case 'write-failed':
      return '写入失败，请重试。';
    case 'inject-failed':
      return '无法注入写入程序，请重新加载扩展后重试。';
    case 'verify-failed':
      return '写入后无法确认结果。';
    case 'restore-failed':
      return '无法恢复原文。';
    case 'uncertain':
      return '无法确认写入结果，已锁定本页后续写入，请刷新页面。';
    case 'write-locked':
      return '本页写入已锁定，请刷新页面后重新核稿。';
    case 'payload-invalid':
      return '写入请求格式无效。';
    case 'internal-error':
      return '扩展后台异常，请重新加载 DocReview。';
    default:
      return '写入失败，请重试。';
  }
}

export function formatWriteFailure(errorCode: WriteErrorCode | null): string {
  return `${describeWriteError(errorCode)} [${errorCode ?? 'unknown'}]`;
}
