/**
 * M3b sidebar review state and human-readable messages. All pure; the
 * Content Script builds this from the ReviewSession reducer state, the local
 * resolution report, and in-memory accept/ignore marks.
 */

import type { ReviewFailureCode } from '../messages';
import type { RuleCatalog } from './rule-catalog';
import { MAX_ISSUES, type ValidatedGatewayIssue } from '../gateway/gateway-schema';
import type { ReviewStatus } from './review-session';
import type { WriteErrorCode, WriteStatus } from './write-transaction';
import type { SourceEvidence, ReviewTiming } from './review-diagnostics';
import type { NumberingChange } from './numbering-context';

/** One schema-valid model issue, shown even if it cannot yet be located for write. */
export interface PresentedIssue {
  candidateIndex: number;
  ruleId: string;
  title: string;
  basis: string;
  originalText: string;
  suggestedText: string;
  explanation: string;
  /** Local paragraph grouping only; never supplied by the model. */
  members?: readonly PresentedIssue[];
  manualReason?: string;
  /** Local eligibility only; MAIN must still verify live structure and formatting. */
  boundaryReview?: boolean;
  contextRefreshCount?: number;
  sourceEvidence?: SourceEvidence;
  /** Adds a typed paragraph-start number: the write confirms live that no automatic number is there. */
  numberingGuard?: true;
  /** Changes one automatic number (local only; accepted on its own, never in a batch). */
  numberingChange?: NumberingChange;
}

/** Write restrictions must not prevent read-only navigation to nonblank text. */
export function manualReviewReason(
  issue: Pick<PresentedIssue, 'originalText'> &
    Partial<Pick<PresentedIssue, 'suggestedText' | 'manualReason'>>,
): string | null {
  if (issue.manualReason !== undefined && issue.manualReason !== null) {
    return issue.manualReason;
  }
  const blank = revealReviewReason(issue);
  if (blank !== null) return blank;
  if (
    issue.suggestedText !== undefined &&
    issue.originalText === issue.suggestedText
  ) {
    return '这条建议没有给出修改后的文字，请按说明手动核对。';
  }
  return null;
}

/** On-screen form of a manual reason: a trailing source code stays in the data, not in front of the user. */
export function displayManualReason(reason: string): string {
  return reason.replace(/\s*\[[a-z-]{1,32}\]$/u, '');
}

/** Blank-only snippets lack meaningful context for navigation. */
export function revealReviewReason(issue: Pick<PresentedIssue, 'originalText'>): string | null {
  return issue.originalText.trim().length === 0
    ? '这条建议只涉及空格或空行，无法定位，请在公文中手动修改。'
    : null;
}

/** Display-only description: the actual strings used by the resolver stay intact. */
export function displayReviewText(text: string, suggestion = false): string {
  if (text.length === 0) return suggestion ? '（删除原文）' : '（空文本）';
  if (text.trim().length > 0) return text;
  const normalized = text.replace(/\r\n?/gu, '\n');
  const groups: [string, RegExp][] = [
    ['空格', / /gu], ['全角空格', /\u3000/gu], ['换行', /\n/gu], ['制表符', /\t/gu],
    ['其他空白', /[^ \u3000\n\t]/gu],
  ];
  const parts = groups.flatMap(([name, pattern]) => {
    const count = normalized.match(pattern)?.length ?? 0;
    return count > 0 ? [`${name} × ${String(count)}`] : [];
  });
  return `（${parts.join('，')}）`;
}

export type SidebarReviewStatus =
  | 'idle'
  | 'requesting'
  | 'validating'
  | 'ready'
  | 'failed'
  | 'stale';

export interface SidebarReviewState {
  timing?: ReviewTiming | null;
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
  /** Read-only jump status; never a write result. */
  revealMessage?: string | null;
  /** In-flight model thinking; page memory only, never persisted. */
  thinkingPreview?: string | null;
  /** True once the model moved from thinking to writing the answer. */
  thinkingAnswerStarted?: boolean;
  /** performance.now() when the running review started, for the elapsed time shown while waiting. */
  startedAt?: number | null;
  batch?: {
    total: number;
    completed: number;
    manual: number;
    status: 'running' | 'stopping' | 'stopped' | 'complete' | 'failed';
  } | null;
}

/** A numbering conversion changes several paragraphs and cannot be restored: accept it on its own. */
export function batchAcceptCandidates(review: Pick<SidebarReviewState, 'issues' | 'accepted' | 'ignored'>): readonly PresentedIssue[] {
  return review.issues.filter((issue) => !review.accepted.includes(issue.candidateIndex) &&
    !review.ignored.includes(issue.candidateIndex) && manualReviewReason(issue) === null &&
    issue.numberingChange === undefined);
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
};

/**
 * Identity guard for page-memory work that crosses an async boundary.
 * Session object identity is intentional: a newly-read document must never
 * inherit a late result even if an id-like value were accidentally reused.
 */
export function isDocumentOperationCurrent<T extends object>(
  capturedGeneration: number,
  capturedSession: T,
  currentGeneration: number,
  currentSession: T,
): boolean {
  return (
    capturedGeneration === currentGeneration &&
    capturedSession === currentSession
  );
}

export type WriteAsyncBoundary =
  | 'before-write'
  | 'write-result'
  | 'verified-commit'
  | 'restore-result';

/**
 * A stale result is uncertain only after an injected mutation may be in
 * flight. A verified result whose local snapshot commit later becomes stale
 * is discarded because the remote result was already proven and the commit
 * targets the captured session object.
 */
export function staleWriteDisposition(
  boundary: WriteAsyncBoundary,
  current: boolean,
): 'continue' | 'discard' | 'uncertain' {
  if (current) return 'continue';
  return boundary === 'write-result' || boundary === 'restore-result'
    ? 'uncertain'
    : 'discard';
}

export function describeReviewFailure(
  failureReason: ReviewFailureCode | 'gateway-failed' | 'schema-invalid' | null,
): string {
  switch (failureReason) {
    case 'no-key':
      return '尚未配置模型，请点击浏览器工具栏中的 DocReview 图标进行设置。';
    case 'unauthorized':
      return '模型的 Key 无效或已过期，请在设置中更新后重试。';
    case 'rate-limited':
      return '请求过于频繁，请稍后再试。';
    case 'timeout':
      return '核稿超时，请稍后重试，或在设置中降低思考档位。';
    case 'schema-invalid':
    case 'request-id-mismatch':
    case 'bad-model-output':
      return 'AI 返回的结果格式不正确，请重新核稿。';
    case 'payload-invalid':
      return '核稿请求无效，请点击「重新读取」后再试。';
    case 'internal-error':
      return '插件内部出错，请在扩展管理页重新加载 DocReview 后重试。';
    case 'transport-failed':
      return '无法连接模型服务，请检查网络后重试。';
    case 'source-read-failed':
      return '读取公文失败，请点击「重新读取」后再试。';
    case 'upstream-failed':
    case 'gateway-failed':
    case null:
      return '模型服务暂时不可用，请稍后重试。';
  }
}

/**
 * Category of a failure detail for diagnostics. Details may carry upstream
 * text, so only this fixed category is ever copied.
 */
export function reviewFailureDetailKind(detail: string | null | undefined): string | null {
  if (detail === undefined || detail === null || detail.length === 0) return null;
  if (detail === 'too-many-issues') return 'too-many-issues';
  for (const prefix of [
    'watchdog', 'source-read', 'extension-invalidated', 'background-unreachable',
    'response-too-large', 'response-interrupted', 'response-unavailable', 'origin-permission',
  ]) {
    if (detail.startsWith(`${prefix};`)) return prefix;
  }
  if (
    /\b(?:max_tokens|max_completion_tokens|max_output_tokens|maxOutputTokens)\b/iu.test(detail) &&
    /(?:\b(?:range|should\s+be|must\s+be|exceed\w*|too\s+large|above\s+maximum|at\s+most|less\s+than|invalid|limit)\b|<=|\[\s*1\s*,)/iu.test(detail)
  ) {
    return 'max-tokens-range';
  }
  if (/\bcontext[_ -]?(?:length|window)|prompt\s+is\s+too\s+long|maximum\s+context/iu.test(detail)) {
    return 'context-length';
  }
  if (detail === 'length-cap' || detail === 'length' || detail === 'content-not-json length') return 'length';
  if (detail === 'content-not-json' || detail.startsWith('content-not-json;')) return 'content-not-json';
  const http = /\bhttp[- ](\d{3})\b/iu.exec(detail);
  return http === null ? 'other' : `http-${http[1]}`;
}

const ORIGIN_PERMISSION_MESSAGE =
  '插件没有访问当前模型服务的授权，请点击浏览器工具栏中的 DocReview 图标，打开完整设置后重新连接该模型。';
const MAX_TOKENS_RANGE_MESSAGE =
  '当前设置的输出上限超出该模型支持范围，请在设置中调低输出上限后重试。';

/** Plain-language failure text; codes and details are kept for diagnostics only. */
export function formatReviewFailure(
  failureReason: ReviewFailureCode | 'gateway-failed' | 'schema-invalid' | null,
  detail?: string,
): string {
  if (failureReason === 'schema-invalid' && detail === 'too-many-issues') {
    return `AI 返回的修改建议和核实提醒合计超过 ${MAX_ISSUES} 条，整份结果未采用。请将公文分成较短的稿件后分别核稿。`;
  }
  switch (reviewFailureDetailKind(detail)) {
    case 'watchdog':
      return '长时间没有收到核稿进度，已停止等待。请检查网络后重试；仍无响应时，请在扩展管理页重新加载 DocReview。';
    case 'extension-invalidated':
      return '插件已更新或重新加载，请先保存公文，再刷新页面后重试。';
    case 'background-unreachable':
      return '无法连接插件后台，请在扩展管理页确认 DocReview 已启用后重试。';
    case 'response-too-large':
      return 'AI 返回的内容过长，本次核稿未完成，请重试。';
    case 'response-interrupted':
      return '接收 AI 结果时连接中断，本次核稿未完成，请稍后重试。';
    case 'response-unavailable':
      return '无法读取 AI 返回的结果，本次核稿未完成，请稍后重试。';
    case 'max-tokens-range':
      return MAX_TOKENS_RANGE_MESSAGE;
    case 'length':
      return 'AI 的输出达到长度上限，结果不完整。请在设置中提高输出上限或降低思考档位后重试。';
    case 'origin-permission':
      return ORIGIN_PERMISSION_MESSAGE;
    default:
      return describeReviewFailure(failureReason);
  }
}

/** Plain-language chat failure; the code is kept for diagnostics only. */
export function describeChatFailure(code: string, detail?: string): string {
  const kind = reviewFailureDetailKind(detail);
  if (kind === 'origin-permission') return ORIGIN_PERMISSION_MESSAGE;
  if (kind === 'max-tokens-range') return MAX_TOKENS_RANGE_MESSAGE;
  if (kind?.startsWith('response-') === true || kind === 'length') {
    return '接收 AI 回复时出错，内容可能不完整，请稍后重试。';
  }
  switch (code) {
    case 'no-key':
      return '尚未配置模型，请点击浏览器工具栏中的 DocReview 图标进行设置。';
    case 'unauthorized':
      return '模型的 Key 无效或已过期，请在设置中更新后重试。';
    case 'rate-limited':
      return '请求过于频繁，请稍后再试。';
    case 'timeout':
      return 'AI 回复超时，请稍后重试。';
    case 'transport-failed':
      return '无法连接模型服务，请检查网络后重试。';
    case 'internal-error':
      return '插件内部出错，请在扩展管理页重新加载 DocReview 后重试。';
    default:
      return '对话失败，请稍后重试。';
  }
}

export function describeStale(): string {
  return '公文内容已变化，这次核稿结果已失效，请重新核稿。';
}

/**
 * Whether the read text has anything besides blank lines and table-cell marks.
 * 空公文读到的只是一个段落标记，此前显示“共 1 字”、可以核稿和套用（2026-11-06 S8a 实测）。
 */
export function hasBodyText(text: string | null | undefined): boolean {
  return typeof text === 'string' && text.replaceAll('\u0007', '').trim().length > 0;
}

// A drawing is content for the layout pass, but its anchor is not text
// for the model. Leave the source and its range coordinates untouched.
export function hasReviewableText(text: string | null | undefined): boolean {
  return hasBodyText(text?.replaceAll('\u0001', '').replaceAll('\ufffc', '').replaceAll('\u000f', ''));
}

export function describeIdleBlock(
  keyPresent: boolean,
  textLength: number | null,
  maxTextLength: number,
  hasBody = true,
): string | null {
  if (!keyPresent) return '尚未配置模型，请点击浏览器工具栏中的 DocReview 图标进行设置。';
  if (textLength === null || textLength === 0) return '没有读取到正文，无法核稿。';
  if (!hasBody) return '公文没有正文，无法核稿。';
  if (textLength > maxTextLength) {
    // 按含换行、表格分隔在内的字符计，可能多于 WPS 状态栏的字数（2026-11-05 实测：
    // 约 2 万字的公文被拒，用户无从对照），所以写明实际字符数与口径。
    return `正文共 ${textLength} 个字符（含换行），超过单次核稿上限 ${maxTextLength} 个字符，暂不支持核稿。`;
  }
  return null;
}

/** Maps the reducer status to the sidebar status (failed carries a message). */
export function toSidebarStatus(status: ReviewStatus): SidebarReviewStatus {
  return status;
}

/**
 * A reminder to verify: the model quoted text but gave no replacement. Shown
 * and counted apart from the suggestions (2026-11-04 用户同意).
 */
export function isVerificationReminder(issue: { originalText: string; suggestedText: string; members?: unknown }): boolean {
  return issue.members === undefined && issue.originalText === issue.suggestedText;
}

/** Pending cards in on-screen order: suggestions first, then reminders. */
export function orderPendingIssues<T extends { originalText: string; suggestedText: string; members?: unknown }>(
  issues: readonly T[],
): readonly T[] {
  return [...issues.filter(issue => !isVerificationReminder(issue)), ...issues.filter(isVerificationReminder)];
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
      basis: rule?.basis ?? '仅供参考',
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
      return '正在修改公文…';
    case 'verified':
      return '已修改公文。';
    case 'restored':
      return '修改未能确认，已恢复原文。';
    case 'uncertain':
      return '无法确认修改结果，已暂停本页的修改功能，请检查公文后刷新页面。';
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
      return '请直接点击按钮操作。';
    case 'document-changed':
      return '公文内容已变化，请重新核稿后再接受。';
    case 'source-not-found':
      return '公文中找不到这段原文，请手动核对。';
    case 'source-ambiguous':
      return '这段原文在公文中出现多次，无法确定位置，请手动修改。';
    case 'no-change':
      return '这条建议没有给出修改后的文字，请按说明手动核对。';
    case 'target-ambiguous':
      return '无法确定要修改的公文编辑器，请刷新页面后重试。';
    case 'range-mismatch':
      return '无法在编辑器中准确找到这段文字，已取消修改，请手动修改。';
    case 'boundary-unsupported':
      return '这条修改涉及分段、编号、表格或修订等内容，无法自动修改，请手动修改。';
    case 'read-only':
      return '当前公文为只读，本条未写入。请切换到可编辑状态后再试。';
    case 'write-failed':
      return '修改失败，请重试。';
    case 'inject-failed':
      return '无法连接公文编辑器，请刷新页面后重试。';
    case 'verify-failed':
      return '修改后无法确认结果，请检查公文。';
    case 'restore-failed':
      return '无法恢复原文，请检查公文。';
    case 'uncertain':
      return '无法确认修改结果，已暂停本页的修改功能，请检查公文后刷新页面。';
    case 'write-locked':
      return '本页的修改功能已暂停，请刷新页面后重新核稿。';
    case 'payload-invalid':
      return '修改请求无效，请重新核稿后再试。';
    case 'internal-error':
      return '插件内部出错，请在扩展管理页重新加载 DocReview 后重试。';
    default:
      return '修改失败，请重试。';
  }
}

/** Why a paragraph-boundary edit has to be made by hand, in plain language. */
export function describeBoundaryReason(reason: string | null | undefined): string {
  switch (reason) {
    case 'table':
      return '这条修改涉及表格，自动修改可能破坏表格结构，请在 WPS 中手动修改。';
    case 'numbering':
      return '这条修改涉及自动编号的段落，自动修改可能打乱编号，请在 WPS 中手动修改。';
    case 'paragraph-format':
      return '要合并或拆分的段落格式不一致，自动修改后的格式无法确定，请手动修改。';
    case 'character-format':
      return '要连在一起的文字字体格式不同，请手动修改。';
    case 'objects':
      return '公文中含有图形、域或内容控件，跨段修改可能影响它们，请手动修改。';
    case 'special-content':
      return '这段内容含有公式、分页符、表格标记或域等特殊内容，请手动修改。';
    case 'size':
      return '这条修改涉及的段落过多或文字过长（超过 4 段或 2048 字），请手动修改。';
    case 'view':
      return '当前的修订显示方式下无法确认修改结果，请手动修改。';
    case 'timeout':
      return '检查段落格式超时，请稍后重试，或手动修改。';
    case 'encoding':
      return '这段文字的分段方式无法识别，请手动修改。';
    default:
      return '当前编辑器无法确认段落结构和格式，请手动修改这一条。';
  }
}

/** Plain-language write failure; the code stays in the copied diagnostics. */
export function formatWriteFailure(errorCode: WriteErrorCode | null): string {
  return describeWriteError(errorCode);
}

/** Why an automatic-number change has to be made by hand, in plain language (2.1.59). */
export function describeNumberingRefusal(reason: string | null | undefined): string {
  switch (reason) {
    case 'unverified-editor':
      return '当前编辑器版本无法确认自动编号，请在 WPS 中手动修改这处编号。';
    case 'not-editable':
      return '公文当前不能编辑（只读、受保护，或光标在页眉、文本框等位置），请在 WPS 中手动修改这处编号。';
    case 'view':
      return '当前的修订显示方式下无法确认修改结果，请切换到最终状态显示后重试，或手动修改。';
    case 'state-changed':
      return '公文或编号已变化，请重新核稿后再修改编号。';
    case 'table':
      return '这组编号在表格中，自动修改可能破坏表格，请在 WPS 中手动修改。';
    case 'objects':
      return '这组编号所在段落含有域、控件等特殊内容，请在 WPS 中手动修改。';
    case 'follow':
      return '这组编号后面的分隔方式无法识别，转为文字编号后排版会变化，请在 WPS 中手动修改。';
    case 'level-format':
      return '这组编号带有缩进以外的段落格式，转为文字编号后排版会变化，请在 WPS 中手动修改。';
    case 'size':
      return '这组编号之后的段落过多，请在 WPS 中手动修改。';
    case 'no-wps-api':
    case 'target-ambiguous':
      return '无法连接公文编辑器，请刷新页面后重试。';
    default:
      return '这处编号无法自动修改，请在 WPS 中手动修改。';
  }
}
