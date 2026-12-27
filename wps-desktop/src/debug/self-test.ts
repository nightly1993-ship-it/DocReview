/**
 * One-click simulation run over the synthetic test corpus.
 *
 * For every open document whose file name starts with `docreview-test-`, the
 * run activates it, performs the read-only layout check, a mock review (no
 * model, no network) and accepts every card that is not manual, then counts
 * the mock typos left in the text. Results hold file names of test documents,
 * counts, reason codes and timings only — never document text. Real documents
 * are skipped entirely; the run never saves or closes a document.
 */

import type { LayoutReport } from '../../../src/layout/report';
import type { DeepSeekReviewer } from '../../../src/review/provider/deepseek-adapter';
import { buildLayoutView } from '../../../src/ui/layout-view';
import { activeDocument, documentIdentity, readActiveDocument } from '../host/document-host';
import { convertNumberingChange } from '../host/numbering-convert';
import { readLiveNumbering } from '../host/numbering-read';
import { revealTextSpan } from '../host/reveal';
import { writeTextRange } from '../host/text-write';
import type { WpsRuntime } from '../host/wps-runtime';
import { isMockDocument, MOCK_TYPOS } from '../model/mock-reviewer';
import { DesktopReviewController, desktopManualReason, type DesktopReviewEvent } from '../review/review-controller';
import type { ApplyResult } from '../layout/layout-apply';

export interface SelfTestDocumentResult {
  name: string;
  activated: boolean;
  layout?: { source: string; problems: string[]; uncertain: string[]; passed: number; ms: number };
  review?: { phase: string; failure: string | null; cards: number; manual: number; ms: number };
  /** Read-only jump to each acceptable card before the accepts. */
  reveals?: { tried: number; selected: number };
  accepts?: { tried: number; verified: number; outcomes: Record<string, number>; ms: number; locked: boolean };
  typosBefore?: number;
  typosAfter?: number;
  /** Format-only apply, then the live re-check. */
  apply?: { status: string; reason: string | null; paragraphs: number; blanks: number; skippedTables: number; ms: number;
    text: string | null; numberFonts: number; numberFontsFailed: number; titleBlanks: number; titleGap: number; closingBlanks: number; signatureMarks: number; signatureBlanks: number; trimmed: number; leading: number };
  afterApply?: { problems: string[]; uncertain: string[]; passed: number };
  error?: string;
}

type Obj = Record<string, unknown>;
const get = (target: unknown, key: string): unknown => {
  try {
    return target !== null && typeof target === 'object' ? (target as Obj)[key] : undefined;
  } catch {
    return undefined;
  }
};

function baseName(identity: string): string {
  return identity.split(/[\\/]/u).pop() ?? identity;
}

function countTypos(text: string): number {
  return MOCK_TYPOS.reduce((total, [wrong]) => total + text.split(wrong).length - 1, 0);
}

export interface SelfTestDeps {
  runtime: WpsRuntime;
  reviewer: DeepSeekReviewer;
  readLayout: () => Promise<LayoutReport>;
  /** Optional format-only apply run after the accepts. */
  applyLayout?: () => Promise<ApplyResult>;
  now?: () => number;
  pause?: () => Promise<void>;
  onProgress?: (done: number, total: number) => void;
}

export async function runSelfTest(deps: SelfTestDeps): Promise<SelfTestDocumentResult[]> {
  const now = deps.now ?? (() => performance.now());
  const pause = deps.pause ?? (() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
  const documents = get(deps.runtime.WpsApplication(), 'Documents');
  const total = Number(get(documents, 'Count'));
  const targets: unknown[] = [];
  for (let index = 1; Number.isSafeInteger(total) && index <= total; index += 1) {
    try {
      const document = (get(documents, 'Item') as (i: number) => unknown).call(documents, index);
      const name = get(document, 'FullName');
      if (typeof name === 'string' && isMockDocument(name)) targets.push(document);
    } catch {
      // Skip unreadable entries.
    }
  }
  const results: SelfTestDocumentResult[] = [];
  for (const [position, document] of targets.entries()) {
    const identity = String(get(document, 'FullName'));
    const result: SelfTestDocumentResult = { name: baseName(identity), activated: false };
    results.push(result);
    deps.onProgress?.(position, targets.length);
    try {
      (get(document, 'Activate') as () => void).call(document);
      await pause();
      const active = activeDocument(deps.runtime);
      result.activated = active !== null && documentIdentity(active) === identity;
      if (!result.activated) continue;

      let started = now();
      const report = await deps.readLayout();
      const view = buildLayoutView(report);
      result.layout = {
        source: view.source,
        problems: view.problems.map((item) => item.label),
        uncertain: view.uncertain.map((item) => item.label),
        passed: view.passed.length,
        ms: Math.round(now() - started),
      };

      const before = await readActiveDocument(deps.runtime);
      if (before.ok) result.typosBefore = countTypos(before.snapshot.normalizedText);
      const outcomes: Record<string, number> = {};
      const onEvent = (event: DesktopReviewEvent) => {
        if (event.type !== 'accept_result') return;
        const key = event.reason === undefined ? event.result : `${event.result}:${event.reason}`;
        outcomes[key] = (outcomes[key] ?? 0) + 1;
      };
      const controller = new DesktopReviewController({
        host: {
          read: () => readActiveDocument(deps.runtime),
          write: (input) => writeTextRange(deps.runtime, input),
          reveal: (input) => revealTextSpan(deps.runtime, input),
          numbering: (snapshot) => {
            const info = readLiveNumbering(deps.runtime, snapshot);
            return info === null ? null : { numbering: info.numbering, ...(info.tableLines === undefined ? {} : { tableLines: info.tableLines }) };
          },
          convertNumbering: (snapshot, change) => convertNumberingChange(deps.runtime, snapshot, change),
        },
        reviewer: deps.reviewer,
        hasKey: () => true,
        onEvent,
      });
      started = now();
      await controller.startReview();
      const reviewed = controller.getState();
      result.review = {
        phase: reviewed.phase, failure: reviewed.failure, cards: reviewed.issues.length,
        manual: reviewed.issues.filter((issue) => desktopManualReason(issue) !== undefined).length,
        ms: Math.round(now() - started),
      };
      const candidates = reviewed.issues.filter((issue) => desktopManualReason(issue) === undefined).map((issue) => issue.candidateIndex);
      let selected = 0;
      for (const candidate of candidates) {
        if (await controller.reveal(candidate)) selected += 1;
      }
      result.reveals = { tried: candidates.length, selected };
      started = now();
      let verified = 0;
      for (const candidate of candidates) {
        if (await controller.accept(candidate)) verified += 1;
      }
      result.accepts = { tried: candidates.length, verified, outcomes, ms: Math.round(now() - started), locked: controller.getState().writeLocked };
      const after = await readActiveDocument(deps.runtime);
      if (after.ok) result.typosAfter = countTypos(after.snapshot.normalizedText);
      if (deps.applyLayout !== undefined) {
        const applied = await deps.applyLayout();
        const summary = applied.text?.summary;
        result.apply = { status: applied.status, reason: applied.reason ?? null, paragraphs: applied.paragraphs,
          blanks: applied.blanks, skippedTables: applied.skipped.table, ms: applied.ms, text: applied.text?.status ?? null,
          numberFonts: applied.numberFonts?.written ?? 0, numberFontsFailed: applied.numberFonts?.failed ?? 0,
          titleBlanks: summary?.titleBlanks ?? 0,
          titleGap: (summary?.titleGapInserted ?? 0) - (summary?.titleGapRemoved ?? 0), closingBlanks: summary?.closingBlanks ?? 0, signatureMarks: summary?.signatureMarksInserted ?? 0,
          signatureBlanks: summary?.signatureBlanksRemoved ?? 0, trimmed: summary?.trimmedLines ?? 0, leading: summary?.leadingCleared ?? 0 };
        const recheck = buildLayoutView(await deps.readLayout());
        result.afterApply = { problems: recheck.problems.map((item) => item.label), uncertain: recheck.uncertain.map((item) => item.label), passed: recheck.passed.length };
      }
    } catch (error) {
      result.error = error instanceof Error ? error.name : 'unknown';
    }
  }
  deps.onProgress?.(targets.length, targets.length);
  return results;
}

/** Refusals the guards are designed to make (table cells, revisions), not failures. */
const GUARDED_ACCEPTS = new Set(['verified', 'refused:complex-structure', 'refused:revisions', 'refused:track-changes']);
const GUARDED_APPLY = new Set(['revisions', 'track-changes']);

/** One line per document (counts only): ✓ fine, ○ stopped by a designed guard, ✗ anything else. */
export function summarizeSelfTest(results: readonly SelfTestDocumentResult[]): string {
  let flagged = 0;
  let guarded = 0;
  const lines = results.map((result) => {
    const apply = result.apply;
    const accepts = result.accepts;
    const acceptsGuarded = accepts !== undefined && Object.keys(accepts.outcomes).every((key) => GUARDED_ACCEPTS.has(key));
    const applyGuarded = apply?.status === 'refused' && apply.reason !== null && GUARDED_APPLY.has(apply.reason);
    const basics = result.activated && result.error === undefined && accepts?.locked !== true;
    const clean = basics && (result.typosAfter ?? 0) === 0
      && (apply === undefined || (apply.status === 'applied' && result.afterApply?.problems.length === 0));
    const expected = !clean && basics && ((result.typosAfter ?? 0) === 0 || acceptsGuarded)
      && (apply === undefined || applyGuarded || (apply.status === 'applied' && result.afterApply?.problems.length === 0));
    if (expected) guarded += 1;
    else if (!clean) flagged += 1;
    const text = apply === undefined ? '' : ` 文本${apply.text ?? '-'}(上${apply.titleBlanks} 下${apply.titleGap} 结${apply.closingBlanks} 落+${apply.signatureMarks}-${apply.signatureBlanks} 空${apply.trimmed}/${apply.leading})`;
    return [
      clean ? '✓' : expected ? '○' : '✗', result.name.replace(/^docreview-test-/u, '').replace(/\.docx?$/u, ''),
      result.layout === undefined ? '' : `检查${result.layout.problems.length}项`,
      result.typosBefore === undefined ? '' : `错字${result.typosBefore}→${result.typosAfter ?? '?'}`,
      result.reveals === undefined ? '' : `定位${result.reveals.selected}/${result.reveals.tried}`,
      accepts === undefined ? '' : `接受${accepts.verified}/${accepts.tried}${accepts.locked ? '锁定' : ''}`,
      apply === undefined ? '' : `套用${apply.status}${apply.reason === null ? '' : `:${apply.reason}`}${text} ${apply.ms}ms`,
      result.afterApply === undefined ? '' : `复查${result.afterApply.problems.length === 0 ? '符合' : result.afterApply.problems.join('、')}`,
      result.error === undefined ? '' : `错误${result.error}`,
      expected ? '（按设计拦下）' : '',
    ].filter(Boolean).join(' ');
  });
  return [`共 ${results.length} 份，异常 ${flagged} 份，按设计拦下 ${guarded} 份`, ...lines].join('\n');
}
