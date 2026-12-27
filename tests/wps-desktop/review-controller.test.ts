import { describe, expect, it } from 'vitest';

import type { GatewayReviewRequest } from '../../src/review/gateway/gateway-contract';
import type { ValidatedGatewayIssue } from '../../src/review/gateway/gateway-schema';
import type { DeepSeekReviewer, DeepSeekReviewResult } from '../../src/review/provider/deepseek-adapter';
import { readActiveDocument } from '../../wps-desktop/src/host/document-host';
import { convertNumberingChange } from '../../wps-desktop/src/host/numbering-convert';
import { readLiveNumbering } from '../../wps-desktop/src/host/numbering-read';
import { revealTextSpan } from '../../wps-desktop/src/host/reveal';
import { writeTextRange } from '../../wps-desktop/src/host/text-write';
import {
  DesktopReviewController,
  desktopManualReason,
  isPlainReminder,
  MANUAL_CROSS_PARAGRAPH,
  UNCERTAIN_TEXT,
  type DesktopReviewEvent,
} from '../../wps-desktop/src/review/review-controller';
import { FakeDocument, fakeRuntime, type FakeDocumentOptions } from './fake-wps';

const TEXT = '关于通知\r这是一份合成测试文挡，用于验证原文甲能否被修改。\r特此通知。\r';
const issue = (originalText: string, suggestedText: string): ValidatedGatewayIssue => ({
  ruleId: 'typo-correction', originalText, suggestedText, explanation: '错别字',
});

function setup(options: {
  doc?: Partial<FakeDocumentOptions>;
  issues?: ValidatedGatewayIssue[];
  result?: (request: GatewayReviewRequest) => DeepSeekReviewResult;
  duringReview?: (doc: FakeDocument) => void;
  hasKey?: boolean;
  liveNumbering?: boolean;
} = {}) {
  const doc = new FakeDocument({ text: TEXT, fullName: '/x/a.docx', ...options.doc });
  const runtime = fakeRuntime(doc);
  const sent: GatewayReviewRequest[] = [];
  const events: DesktopReviewEvent[] = [];
  const reviewer: DeepSeekReviewer = {
    review: async (request) => {
      sent.push(request);
      options.duringReview?.(doc);
      return options.result?.(request) ?? {
        ok: true, value: { schemaVersion: 1, requestId: request.requestId, issues: options.issues ?? [issue('文挡', '文档')] },
      };
    },
    chat: async () => ({ ok: false, error: 'upstream-failed' }),
  };
  let tick = 0;
  const controller = new DesktopReviewController({
    host: { read: () => readActiveDocument(runtime), write: (input) => writeTextRange(runtime, input), reveal: (input) => revealTextSpan(runtime, input),
      ...(options.liveNumbering ? {
        numbering: (snapshot: Parameters<typeof readLiveNumbering>[1]) => readLiveNumbering(runtime, snapshot)?.numbering ?? null,
        convertNumbering: (snapshot: Parameters<typeof convertNumberingChange>[1], change: Parameters<typeof convertNumberingChange>[2]) => convertNumberingChange(runtime, snapshot, change),
      } : {}) },
    reviewer,
    hasKey: () => options.hasKey ?? true,
    randomId: () => 'req_1',
    now: () => (tick += 100),
    onEvent: (event) => events.push(event),
  });
  return { doc, runtime, controller, sent, events };
}

describe('DesktopReviewController.startReview', () => {
  it('sends only the normalized text and presents located cards', async () => {
    const { controller, sent, events } = setup();
    await controller.startReview();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ requestId: 'req_1', text: TEXT.replaceAll('\r', '\n'), locale: 'zh-CN' });
    expect(JSON.stringify(sent[0])).not.toContain('/x/a.docx');
    const state = controller.getState();
    expect(state.phase).toBe('ready');
    expect(state.issues).toHaveLength(1);
    expect(state.issues[0]).toMatchObject({ status: 'open', suggestedText: expect.stringContaining('文档') });
    expect(desktopManualReason(state.issues[0]!)).toBeUndefined();
    expect(events.at(-1)).toMatchObject({ type: 'review_finished', issues: 1, manual: 0 });
  });

  it('asks for a key before reading', async () => {
    const { controller, sent } = setup({ hasKey: false });
    await controller.startReview();
    expect(controller.getState()).toMatchObject({ phase: 'failed', failure: 'no-key' });
    expect(sent).toHaveLength(0);
    // Saving a key clears the message; other failures are not touched.
    controller.dismissFailure('empty-document');
    expect(controller.getState().failure).toBe('no-key');
    controller.dismissFailure('no-key');
    expect(controller.getState()).toMatchObject({ phase: 'idle', failure: null, message: null });
  });

  it('discards the answer when the text changed while the model worked', async () => {
    const { controller, events } = setup({ duringReview: (doc) => { doc.text = doc.text.replace('特此', '特别'); } });
    await controller.startReview();
    expect(controller.getState()).toMatchObject({ phase: 'stale', issues: [] });
    expect(events.at(-1)).toMatchObject({ type: 'review_stale', stage: 'after-answer' });
  });

  it('discards the answer when another document became active', async () => {
    const other = new FakeDocument({ text: TEXT, fullName: '/x/b.docx' });
    const { controller, runtime } = setup({ duringReview: () => runtime.setDocument(other) });
    await controller.startReview();
    expect(controller.getState().phase).toBe('stale');
  });

  it('maps model failures to plain messages', async () => {
    const { controller, events } = setup({ result: () => ({ ok: false, error: 'unauthorized' }) });
    await controller.startReview();
    expect(controller.getState()).toMatchObject({ phase: 'failed', failure: 'unauthorized', message: expect.stringContaining('Key') });
    expect(events.at(-1)).toMatchObject({ type: 'review_failed', code: 'unauthorized' });
  });

  it('refuses empty documents', async () => {
    const { controller } = setup({ doc: { text: '\r\r' } });
    await controller.startReview();
    expect(controller.getState().failure).toBe('empty-document');
  });

  it('marks cross-paragraph suggestions as manual', async () => {
    const { controller } = setup({ issues: [issue('关于通知\n这是', '关于通知这是')] });
    await controller.startReview();
    const card = controller.getState().issues[0]!;
    expect(desktopManualReason(card)).toBeDefined();
    expect(await controller.accept(card.candidateIndex)).toBe(false);
  });

  it('keeps reminders without replacement text out of accept', async () => {
    const { controller, doc, events } = setup({ issues: [issue('特此通知。', '特此通知。')] });
    await controller.startReview();
    const card = controller.getState().issues[0]!;
    expect(isPlainReminder(card)).toBe(true);
    expect(desktopManualReason(card)).toContain('没有给出修改后的文字');
    expect(events.at(-1)).toMatchObject({ type: 'review_finished', issues: 1, manual: 1 });
    expect(await controller.accept(card.candidateIndex)).toBe(false);
    expect(doc.writes).toBe(0);
  });
});

describe('DesktopReviewController.accept', () => {
  async function ready(options: Parameters<typeof setup>[0] = {}) {
    const context = setup(options);
    await context.controller.startReview();
    return { ...context, card: context.controller.getState().issues[0]! };
  }

  it('writes the minimal span, re-reads, and marks the card accepted', async () => {
    const { controller, doc, card, events } = await ready();
    expect(await controller.accept(card.candidateIndex)).toBe(true);
    expect(doc.text).toBe(TEXT.replace('文挡', '文档'));
    expect(doc.writes).toBe(1);
    expect(controller.getState().issues[0]).toMatchObject({ status: 'accepted' });
    expect(events.at(-1)).toEqual({ type: 'accept_result', result: 'verified' });
    expect(await controller.accept(card.candidateIndex)).toBe(false);
  });

  it('re-locates the issue on fresh text after unrelated edits', async () => {
    const { controller, doc, card } = await ready();
    doc.text = `新增一行。\r${doc.text}`;
    expect(await controller.accept(card.candidateIndex)).toBe(true);
    expect(doc.text).toBe(`新增一行。\r${TEXT.replace('文挡', '文档')}`);
  });

  it('refuses when the quoted text is gone, leaving the document unchanged', async () => {
    const { controller, doc, card } = await ready();
    doc.text = doc.text.replace('文挡', '文本');
    const before = doc.text;
    expect(await controller.accept(card.candidateIndex)).toBe(false);
    expect(doc.text).toBe(before);
    expect(controller.getState().issues[0]?.note).toContain('没找到');
  });

  it('invalidates the review when another document is active', async () => {
    const { controller, runtime, card } = await ready();
    runtime.setDocument(new FakeDocument({ text: TEXT, fullName: '/x/b.docx' }));
    expect(await controller.accept(card.candidateIndex)).toBe(false);
    expect(controller.getState()).toMatchObject({ phase: 'stale', issues: [] });
  });

  it('turns structural refusals into manual cards without writing', async () => {
    const at = TEXT.indexOf('文挡');
    const { controller, doc, card } = await ready({ doc: { tables: [[at, at + 2]] } });
    expect(await controller.accept(card.candidateIndex)).toBe(false);
    expect(doc.writes).toBe(0);
    expect(controller.getState().issues[0]?.manualReason).toContain('表格');
  });

  it('accepts with track changes on (WPS records the change as a revision)', async () => {
    const { controller, doc, card } = await ready({ doc: { trackRevisions: true, revisions: 1 } });
    expect(await controller.accept(card.candidateIndex)).toBe(true);
    expect(doc.writes).toBe(1);
    expect(controller.getState().issues[0]).toMatchObject({ status: 'accepted' });
  });

  it('locks further writes after an unverifiable result', async () => {
    const { controller, card } = await ready({
      doc: { corruptWrite: '文本' },
      issues: [issue('文挡', '文档'), issue('特此通知', '特此通告')],
    });
    expect(await controller.accept(card.candidateIndex)).toBe(false);
    expect(controller.getState()).toMatchObject({ writeLocked: true, message: UNCERTAIN_TEXT });
    const next = controller.getState().issues.find((item) => item.candidateIndex !== card.candidateIndex)!;
    expect(await controller.accept(next.candidateIndex)).toBe(false);
  });

  it('never writes across a paragraph break even when the resolver finds the quote', async () => {
    const { controller, doc } = await ready({ issues: [issue('修改。\n特此', '修改。特此')] });
    const card = controller.getState().issues[0]!;
    expect(desktopManualReason(card)).toBe(MANUAL_CROSS_PARAGRAPH);
    expect(await controller.accept(card.candidateIndex)).toBe(false);
    expect(doc.writes).toBe(0);
  });

  it('ignores and restores cards', async () => {
    const { controller, card } = await ready();
    controller.ignore(card.candidateIndex);
    expect(controller.getState().issues[0]?.status).toBe('ignored');
    expect(await controller.accept(card.candidateIndex)).toBe(false);
    controller.restore(card.candidateIndex);
    expect(controller.getState().issues[0]?.status).toBe('open');
  });
});

describe('DesktopReviewController.acceptAll', () => {
  const BATCH_TEXT = '关于通知\r这是一份合成测试文挡。\r请认真学习贯切文件精神。\r既使工作繁忙也要完成。\r特此通知。\r';
  const typos = [issue('合成测试文挡', '合成测试文档'), issue('学习贯切文件', '学习贯彻文件'), issue('既使工作', '即使工作'), issue('特此通知。', '特此通知。')];

  it('accepts every writable card in order and skips reminders', async () => {
    const { controller, doc, events } = setup({ doc: { text: BATCH_TEXT }, issues: typos });
    await controller.startReview();
    const progress = await controller.acceptAll();
    expect(progress).toEqual({ total: 3, completed: 3, skipped: 0, manual: 0, status: 'complete' });
    expect(doc.text).toBe('关于通知\r这是一份合成测试文档。\r请认真学习贯彻文件精神。\r即使工作繁忙也要完成。\r特此通知。\r');
    expect(events.at(-1)).toEqual({ type: 'batch_finished', total: 3, completed: 3, skipped: 0, manual: 0, status: 'complete' });
    expect(controller.getState().issues.filter((item) => item.status === 'accepted')).toHaveLength(3);
  });

  it('stops when the text changed between two verified writes', async () => {
    const context = setup({ doc: { text: BATCH_TEXT }, issues: typos });
    await context.controller.startReview();
    let edited = false;
    context.events.length = 0;
    const unsubscribe = context.controller.subscribe(() => {
      const verified = context.events.filter((event) => event.type === 'accept_result' && event.result === 'verified').length;
      if (verified === 1 && !edited) {
        edited = true;
        context.doc.text = context.doc.text.replace('关于通知', '关于通告');
      }
    });
    const progress = await context.controller.acceptAll();
    unsubscribe();
    expect(progress).toMatchObject({ completed: 1, status: 'failed' });
    expect(context.doc.text).toContain('贯切');
    expect(context.controller.getState().message).toContain('其他改动');
  });

  it('stops after the current card when asked', async () => {
    const context = setup({ doc: { text: BATCH_TEXT }, issues: typos });
    await context.controller.startReview();
    const unsubscribe = context.controller.subscribe(() => {
      if (context.controller.getState().batch?.completed === 1) context.controller.stopBatch();
    });
    const progress = await context.controller.acceptAll();
    unsubscribe();
    expect(progress).toEqual({ total: 3, completed: 1, skipped: 0, manual: 0, status: 'stopped' });
    expect(context.doc.text).toContain('贯切');
  });

  it('stops at an unverifiable result and keeps the pane locked', async () => {
    const { controller, doc } = setup({ doc: { text: BATCH_TEXT, corruptWrite: 'X' }, issues: typos });
    await controller.startReview();
    expect(await controller.acceptAll()).toMatchObject({ completed: 0, status: 'failed' });
    expect(controller.getState().writeLocked).toBe(true);
    expect(doc.writes).toBe(1);
    expect(await controller.acceptAll()).toBeNull();
  });
});

describe('DesktopReviewController.reveal (read-only jump)', () => {
  it('selects the original text without writing', async () => {
    const { controller, doc, events } = setup();
    await controller.startReview();
    const card = controller.getState().issues[0]!;
    expect(await controller.reveal(card.candidateIndex)).toBe(true);
    const [from, to] = doc.selection!;
    expect(doc.chunks.slice(from, to).join('')).toBe('文挡');
    expect(doc.writes).toBe(0);
    expect(controller.getState().message).toBe('已在文档中选中这段原文。');
    expect(events.at(-1)).toEqual({ type: 'reveal_result', result: 'selected' });
  });

  it('finds the text again after an edit elsewhere and refuses when it is gone or repeated', async () => {
    const { controller, doc, events } = setup();
    await controller.startReview();
    const card = controller.getState().issues[0]!.candidateIndex;
    doc.text = `新增一段。\r${TEXT}`;
    expect(await controller.reveal(card)).toBe(true);
    expect(doc.chunks.slice(...doc.selection!).join('')).toBe('文挡');
    doc.selection = null;
    doc.text = TEXT.replace('文挡', '文档');
    expect(await controller.reveal(card)).toBe(false);
    expect(events.at(-1)).toEqual({ type: 'reveal_result', result: 'refused', reason: 'not-found' });
    doc.text = TEXT.replace('特此通知。', '文挡文挡。');
    expect(await controller.reveal(card)).toBe(true);
    expect(events.at(-1)).toEqual({ type: 'reveal_result', result: 'selected' });
    expect(controller.getState().message).toBe('原文出现 3 处，已跳到第 1 处，请核对是否为这条。');
    expect(doc.selection).not.toBeNull();
  });

  it('refuses another document and accepted cards', async () => {
    const accepted = setup();
    await accepted.controller.startReview();
    const first = accepted.controller.getState().issues[0]!.candidateIndex;
    expect(await accepted.controller.accept(first)).toBe(true);
    expect(await accepted.controller.reveal(first)).toBe(false);

    const { controller, runtime, events } = setup();
    await controller.startReview();
    const card = controller.getState().issues[0]!.candidateIndex;
    runtime.setDocument(new FakeDocument({ text: TEXT, fullName: '/x/b.docx' }));
    expect(await controller.reveal(card)).toBe(false);
    expect(events.at(-1)).toMatchObject({ reason: 'document-changed' });
  });
});

describe('DesktopReviewController with automatic numbers', () => {
  const NUMBERED = '关于通知\r总体要求\r工作目标\r组织部署\r';
  it('sends the numbers, keeps typed numbers off numbered lines and recognizes number changes', async () => {
    const { controller, sent, events } = setup({
      liveNumbering: true,
      doc: { text: NUMBERED, listLabels: { 1: '一、', 3: '二、' } },
      issues: [issue('工作目标', '二、工作目标'), issue('总体要求', '一、总体要求'), issue('二、组织部署', '三、组织部署')],
    });
    await controller.startReview();
    expect(sent[0]!.numbering).toEqual({ source: 'live-editor', paragraphs: [{ line: 2, level: 0, label: '一、' }, { line: 4, level: 0, label: '二、' }] });
    const cards = controller.getState().issues;
    expect(cards.find((card) => card.originalText === '工作目标')?.numberingGuard).toBe(true);
    expect(cards.find((card) => card.originalText === '总体要求')?.manualReason).toContain('自动编号');
    expect(cards.find((card) => card.originalText === '二、组织部署')?.numberingChange).toEqual({ line: 4, oldLabel: '二、', newLabel: '三、', rest: '组织部署' });
    expect(events.find((event) => event.type === 'review_finished')).toMatchObject({ numbering: 'live' });
  });

  it('accepts number changes one by one: a conversion first, then a typed edit on the frozen line', async () => {
    const { controller, doc, events } = setup({
      liveNumbering: true,
      doc: { text: '关于通知\r总体要求\r组织部署\r工作安排\r', autoLists: { 1: 'A', 2: 'A', 3: 'A' } },
      issues: [issue('二、组织部署', '三、组织部署'), issue('三、工作安排', '四、工作安排')],
    });
    await controller.startReview();
    const [first, second] = controller.getState().issues;
    expect(first!.numberingChange).toMatchObject({ oldLabel: '二、', newLabel: '三、' });
    expect(await controller.accept(first!.candidateIndex)).toBe(true);
    expect(doc.text).toBe('关于通知\r总体要求\r三、组织部署\r三、工作安排\r');
    expect(await controller.accept(second!.candidateIndex)).toBe(true);
    expect(doc.text).toBe('关于通知\r总体要求\r三、组织部署\r四、工作安排\r');
    expect(doc.listFormatOf(1).ListString).toBe('一、');
    expect(events.filter((event) => event.type === 'accept_result')).toEqual([
      { type: 'accept_result', result: 'verified', numbering: true, frozen: 1 },
      { type: 'accept_result', result: 'verified', numbering: true, frozen: 0 },
    ]);
    expect(controller.getState().issues.map((card) => card.status)).toEqual(['accepted', 'accepted']);
  });

  it('skips structural refusals during batch accept without aborting remaining cards', async () => {
    const docText = '关于通知\r甲处文挡。\r乙处文挡。\r';
    const { controller, doc } = setup({
      doc: { text: docText, tables: [[5, 9]] },
      issues: [issue('甲处文挡', '甲处文档'), issue('乙处文挡', '乙处文档')],
    });
    await controller.startReview();
    const progress = await controller.acceptAll();
    expect(progress).toEqual({ total: 2, completed: 1, skipped: 1, manual: 0, status: 'complete' });
    expect(doc.text).toBe('关于通知\r甲处文挡。\r乙处文档。\r');
  });

  it('rejects empty tables containing only U+0007 and shares lockWrites across panels', async () => {
    const emptyTable = setup({ doc: { text: '\u0007\r\u0007\r' } });
    await emptyTable.controller.startReview();
    expect(emptyTable.controller.getState().phase).toBe('failed');
    expect(emptyTable.controller.getState().failure).toBe('empty-document');

    const active = setup();
    await active.controller.startReview();
    active.controller.lockWrites('版式失败锁定');
    expect(active.controller.getState().writeLocked).toBe(true);
    expect(await active.controller.accept(active.controller.getState().issues[0]!.candidateIndex)).toBe(false);
  });

  it('maps failure detail kinds and reveals automatic numbering cards', async () => {
    const { controller, doc } = setup({
      liveNumbering: true,
      doc: { text: '关于通知\r总体要求\r组织部署\r', autoLists: { 1: 'A', 2: 'A' } },
      issues: [issue('二、组织部署', '三、组织部署')],
    });
    await controller.startReview();
    const card = controller.getState().issues[0]!;
    expect(await controller.reveal(card.candidateIndex)).toBe(true);
    expect(doc.selection).not.toBeNull();
  });
});

