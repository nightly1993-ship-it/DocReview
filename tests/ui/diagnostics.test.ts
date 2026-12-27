import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyDiagnosticText, formatDiagnostics } from '../../src/ui/diagnostics';
import { IDLE_SIDEBAR_REVIEW } from '../../src/review/core/review-ui';
import type { DocumentSessionSnapshot } from '../../src/document/document-session';
import type { LayoutReport } from '../../src/layout/report';
import { NUMBERING_CONVERT_REFUSALS } from '../../src/review/numbering-messages';
import { READ_OUTCOME_ERROR_CODES } from '../../src/wps/read-protocol';

afterEach(() => vi.unstubAllGlobals());
describe('diagnostic privacy allowlist', () => {
  it('includes only bounded performance fields and never arbitrary engine metadata', () => {
    const input = { version: '2.1.34', snapshot: { status: 'ready' } as DocumentSessionSnapshot,
      review: IDLE_SIDEBAR_REVIEW, layoutPerformance: {
        totalMs: 1000, readMs: 100, writeMs: 20, settleMs: 500, settleCalls: 2,
        settleTimeouts: 0, stylePasses: 3, fallbackPasses: 0, body: 'private document', url: 'private URL',
      } };
    const result = formatDiagnostics(input);
    expect(result).not.toContain('private');
    expect(JSON.parse(result).layout.performance).toEqual({ totalMs: 1000, readMs: 100, writeMs: 20,
      settleMs: 500, settleCalls: 2, settleTimeouts: 0, stylePasses: 3, fallbackPasses: 0 });
    expect(JSON.parse(formatDiagnostics({ ...input, layoutPerformance: null })).layout.performance).toBeNull();
  });
  it('keeps each request\'s own models instead of the current selection', () => {
    // Code review P3: switching to model B after a review with A must not read as "requested B, served A".
    const result = JSON.parse(formatDiagnostics({ version: '2.1.54', snapshot: { status: 'ready' } as DocumentSessionSnapshot,
      review: IDLE_SIDEBAR_REVIEW, currentModel: { id: 'model-b' },
      modelRequests: { review: { requested: 'model-a', served: 'model-a-0601' }, chat: null } }));
    expect(result.model).toEqual({ current: 'model-b', review: { requested: 'model-a', served: 'model-a-0601' }, chat: null });
  });
  it('drops a URL or key mistakenly entered as the model id', () => {
    // Audit A-18: the id allowlist accepted ':', '/' and long tokens.
    const model = (id: string) => JSON.parse(formatDiagnostics({ version: '2.1.65',
      snapshot: { status: 'ready' } as DocumentSessionSnapshot, review: IDLE_SIDEBAR_REVIEW, currentModel: { id } })).model.current;
    for (const id of ['https://api.example.invalid/v1', 'sk-abcdef0123456789', 'key_abc', 'AbCdEf0123456789AbCdEf0123456789']) {
      expect(model(id)).toBeNull();
    }
    for (const id of ['deepseek-v4-pro', 'gpt-5.6', 'deepseek-ai/DeepSeek-V3.2', 'claude-opus-5-5@20261001', 'glm-5.3-flash',
      'ep-20250101123456-abcde', 'models/gemini-3-pro', 'llama:8b']) {
      expect(model(id)).toBe(id);
    }
  });
  it('shows where an unconfirmed apply stopped, as enums and an item index only', () => {
    // 2.1.64: apply-failed was dropped from the code allowlist and serialized as null.
    const base = { version: '2.1.64', snapshot: { status: 'ready' } as DocumentSessionSnapshot, review: IDLE_SIDEBAR_REVIEW };
    const layout = (layoutError: string | null, layoutApplyFailure: string | null) =>
      JSON.parse(formatDiagnostics({ ...base, extras: { layoutError, layoutApplyFailure } })).layout;
    expect(layout('apply-failed', 'signature-whitespace@0:s')).toMatchObject({ error: 'apply-failed',
      applyFailure: { stage: 'signature-whitespace', paragraph: 0, table: null, kind: 'strict' } });
    expect(layout('apply-failed', 'group-write@57:e').applyFailure)
      .toEqual({ stage: 'group-write', paragraph: 57, table: null, kind: 'error' });
    // Audit A-01: the table-fit stage counts tables, not paragraph Items.
    expect(layout('apply-failed', 'table-fit@1:s').applyFailure)
      .toEqual({ stage: 'table-fit', paragraph: null, table: 1, kind: 'strict' });
    expect(layout(null, 'no-response').applyFailure).toEqual({ stage: 'no-response', paragraph: null, table: null, kind: null });
    expect(layout('apply-failed', 'private text@1:s').applyFailure).toBeNull();
    expect(layout('apply-failed', null).applyFailure).toBeNull();
  });
  it('keeps every produced write, read, conversion and chat code instead of serializing null', () => {
    // Audit A-07: a refused conversion's target-ambiguous and a chat reply without text became null.
    const base = { version: '2.1.65', snapshot: { status: 'ready' } as DocumentSessionSnapshot, review: IDLE_SIDEBAR_REVIEW };
    const out = (extras: object) => JSON.parse(formatDiagnostics({ ...base, extras }));
    const reasons = [...Object.keys(NUMBERING_CONVERT_REFUSALS), 'no-wps-api', 'target-ambiguous'];
    for (const reason of reasons) {
      expect(out({ numberingConvert: { status: 'refused', reason } }).numberingConvert.reason).toBe(reason);
    }
    const writeCauses = ['boundary-unsupported', 'range-mismatch', 'no-wps-api', 'write-failed', 'verify-failed',
      'inject-failed', 'target-ambiguous', ...READ_OUTCOME_ERROR_CODES];
    for (const writeCause of writeCauses) expect(out({ writeCause }).write.cause).toBe(writeCause);
    expect(out({ writeCause: 'private text' }).write.cause).toBeNull();
    expect(out({ chatError: 'invalid-response' }).chat.error).toBe('invalid-response');
  });
  it('records how the signature blank lines were handled as an enum only', () => {
    const base = { version: '2.1.52', snapshot: { status: 'ready' } as DocumentSessionSnapshot, review: IDLE_SIDEBAR_REVIEW };
    const apply = (summary: string) => JSON.parse(formatDiagnostics({ ...base,
      extras: { layoutApply: { applied: 3, summary } } })).layout.apply;
    expect(apply('落款空行:已调整，页边:0/4').signatureSpacing).toBe('adjusted');
    expect(apply('落款空行:未调整，页边:0/4').signatureSpacing).toBe('skipped');
    expect(apply('页边:0/4').signatureSpacing).toBeNull();
    expect(JSON.stringify(apply('落款空行:已调整'))).not.toContain('落款');
    // 2.1.61: closing-phrase blank lines as a count, signature-line spaces as an enum.
    expect(apply('落款空行:已调整，结束语空行:已删除2行，落款空格:已删除，页边:0/4'))
      .toMatchObject({ signatureSpacing: 'adjusted', closingBlankRemoved: 2, signatureWhitespace: 'trimmed' });
    expect(apply('落款空格:未删除，页边:0/4')).toMatchObject({ closingBlankRemoved: null, signatureWhitespace: 'skipped' });
    expect(apply('页边:0/4')).toMatchObject({ closingBlankRemoved: null, signatureWhitespace: null });
    expect(JSON.stringify(apply('结束语空行:已删除1行，落款空格:已删除'))).not.toMatch(/结束语|落款/u);
    // 2.1.63: blank lines above the title as a count and a skipped flag.
    expect(apply('标题空行:已删除3行，页边:0/4')).toMatchObject({ titleBlankRemoved: 3, titleBlankSkipped: false });
    expect(apply('标题空行:未删除，页边:0/4')).toMatchObject({ titleBlankRemoved: null, titleBlankSkipped: true });
    expect(apply('页边:0/4')).toMatchObject({ titleBlankRemoved: null, titleBlankSkipped: false });
    expect(JSON.stringify(apply('标题空行:已删除1行'))).not.toContain('标题');
  });
  it('exports useful numbers and known codes while excluding every free-text field', () => {
    const secret = '公文秘密 sk-private https://oa.private/doc/123';
    const result = formatDiagnostics({ version: '2.1.14',
      snapshot: { id: secret, rawText: secret, normalizedText: secret, fingerprint: secret,
        preview: secret, charCount: 3790, status: 'ready', errorCode: null } as DocumentSessionSnapshot,
      writeError: 'range-mismatch', writeStage: 'context', reviewError: secret,
      reveal: { errorCode: 'range-mismatch', stage: 'range', contentLength: 3790, rangeLength: 3825, divergenceIndex: 3790 },
      review: { ...IDLE_SIDEBAR_REVIEW, writeStatus: 'failed', thinkingPreview: secret, message: secret,
        revealMessage: secret, writeMessage: secret, issues: [{ candidateIndex: 5, title: secret,
          basis: secret, explanation: secret, ruleId: secret, originalText: secret, suggestedText: secret + '改',
          sourceEvidence: { stage: 'accept', initial: { chars: 1, matches: 1, line: 3, tail: 0 },
            current: { chars: 1, matches: 0, line: null, tail: null } } }],
        timing: { totalMs: 60000, preparationMs: 3, roundTripMs: 59990, localMs: 7,
          provider: { request: 0, answer: 55000 }, finished: true },
      },
    });
    expect(result).not.toContain(secret);
    expect(result).not.toMatch(/sk-private|oa.private|fingerprint|originalText|suggestedText|thinkingPreview/u);
    expect(JSON.parse(result)).toMatchObject({ diagnosticSchema: 5, version: '2.1.14', read: { chars: 3790 },
      model: { current: null, review: null, chat: null }, chat: { error: null }, numbering: null,
      write: { error: 'range-mismatch', stage: 'context' }, review: { error: null, suggestions: 1 },
      reveal: { error: 'range-mismatch', stage: 'range', contentLength: 3790, rangeLength: 3825, divergenceIndex: 3790 },
      sources: [{ item: 1, state: 'pending', observationStage: 'accept', initialMatches: 1, currentMatches: 0 }], timing: { totalMs: 60000 } });
  });
});

describe('clipboard on secure and HTTP pages', () => {
  function container(copyResult = true) {
    const focus = vi.fn();
    class Element { focus = focus; }
    vi.stubGlobal('HTMLElement', Element);
    const field = { value: '', style: { cssText: '' }, setAttribute: vi.fn(), focus: vi.fn(), select: vi.fn(), remove: vi.fn() };
    const doc = { createElement: () => field, execCommand: vi.fn(() => copyResult) };
    const element = { ownerDocument: doc, getRootNode: () => ({ activeElement: new Element() }), append: vi.fn() };
    return { element: element as unknown as HTMLElement, field, doc, focus };
  }
  it('uses Async Clipboard directly', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const h = container();
    expect(await copyDiagnosticText('safe diagnostic', h.element)).toBe(true);
    expect(writeText).toHaveBeenCalledWith('safe diagnostic');
    expect(h.doc.execCommand).not.toHaveBeenCalled();
  });
  it.each([true, false])('reports fallback result %s, removes temporary text and restores focus', async (success) => {
    vi.stubGlobal('navigator', {});
    const h = container(success);
    expect(await copyDiagnosticText('safe diagnostic', h.element)).toBe(success);
    expect(h.field.value).toBe('safe diagnostic');
    expect(h.doc.execCommand).toHaveBeenCalledWith('copy');
    expect(h.field.remove).toHaveBeenCalledOnce();
    expect(h.focus).toHaveBeenCalledOnce();
  });
  it('handles denied modern API and a throwing fallback without an unhandled rejection', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } });
    const h = container();
    h.doc.execCommand.mockImplementation(() => { throw new Error('denied'); });
    expect(await copyDiagnosticText('safe', h.element)).toBe(false);
    expect(h.field.remove).toHaveBeenCalledOnce();
  });
});

it('copies bounded token diagnostics but excludes local layout anchors and unknown usage fields', () => {
  const snapshot = {status:'ready'} as DocumentSessionSnapshot;
  const timing = {totalMs:100,preparationMs:10,roundTripMs:80,localMs:10,finished:true,provider:{},usage:{requestedTokens:131072,finish:'length' as const,outputTokens:131072,reasoningTokens:120000}};
  const layoutReport: LayoutReport = { templateVersion: 'GB/T 9704-2012', unit: 'mm', items: [{
    id: 'live-font', label: '实时字体', expected: '按公文标题、各级标题和正文分类', status: 'mismatch', source: 'live-editor',
    observed: '符合1段；不符1段；无法确认0段；表格跳过2段；不符段号2',
    details: [{ paragraph: 2, observed: '私有字体名', expected: '仿宋_GB2312', status: 'mismatch', anchor: 'private locator' }],
  }] };
  const input = {version:'2.1.41',snapshot,review:{...IDLE_SIDEBAR_REVIEW,timing},layoutReport};
  const result = formatDiagnostics(input);
  expect(JSON.parse(result).timing.usage).toEqual(timing.usage);
  expect(result).not.toContain('private locator');
  expect(result).not.toContain('私有字体名');
  expect(JSON.parse(result).layout.report.live.fields['live-font']).toEqual({ good: 1, bad: 1, unknown: 0, tableSkipped: 2 });
  const invalidUsage = {...timing.usage,text:'private response'};
  expect(JSON.parse(formatDiagnostics({...input,review:{...input.review,timing:{...timing,usage:invalidUsage}}})).timing.usage).toBeNull();
});

describe('numbering diagnostics (2.1.59)', () => {
  it('keeps only allowlisted numbering source, live-read result and conversion outcome', () => {
    const base = { version: '2.1.59', snapshot: { status: 'ready', charCount: 1 } as DocumentSessionSnapshot, review: IDLE_SIDEBAR_REVIEW };
    const parsed = JSON.parse(formatDiagnostics({ ...base, extras: {
      numbering: { state: 'recognized', paragraphs: 2, labels: 2, source: 'live', live: 'unverified-editor' },
      numberingConvert: { status: 'refused', reason: 'follow', converted: 0 },
    } })) as Record<string, unknown>;
    expect(parsed).toMatchObject({ numbering: { source: 'live', live: 'unverified-editor' },
      numberingConvert: { status: 'refused', reason: 'follow', converted: 0 } });
    const leaked = JSON.parse(formatDiagnostics({ ...base, extras: {
      numbering: { state: 'recognized', source: '一、正文', live: 'list 3210745659' },
      numberingConvert: { status: '已修改', reason: '投资后评价' },
    } })) as Record<string, unknown>;
    expect(leaked).toMatchObject({ numbering: { source: null, live: null }, numberingConvert: { status: null, reason: null } });
  });

  it('keeps allowlisted review outputShape for content-not-json failures and fails closed otherwise', () => {
    const base = {
      version: '2.1.69',
      snapshot: { status: 'ready', charCount: 2842 } as DocumentSessionSnapshot,
      review: { ...IDLE_SIDEBAR_REVIEW, status: 'failed' as const },
      reviewError: 'bad-model-output',
    };
    const parsed = JSON.parse(
      formatDiagnostics({
        ...base,
        extras: { reviewDetail: 'content-not-json; chars=2010; shape=prose' },
      }),
    ) as { review: Record<string, unknown> };
    expect(parsed.review).toMatchObject({
      error: 'bad-model-output',
      detail: 'content-not-json',
      outputShape: { chars: 2010, shape: 'prose' },
    });

    const rejected = JSON.parse(
      formatDiagnostics({
        ...base,
        extras: { reviewDetail: 'content-not-json; chars=10; shape=secret-text' },
      }),
    ) as { review: Record<string, unknown> };
    expect(rejected.review).toMatchObject({
      error: 'bad-model-output',
      detail: 'content-not-json',
    });
    expect(rejected.review).not.toHaveProperty('outputShape');
    expect(JSON.stringify(rejected)).not.toContain('secret-text');
  });

  it('A-25/A-30: redacts UUID/IPv4/hex-hyphen model ids and extracts 2.1.66-2.1.69 apply summary tags', () => {
    const base = {
      version: '2.1.69',
      snapshot: { status: 'ready', charCount: 100 } as DocumentSessionSnapshot,
      review: IDLE_SIDEBAR_REVIEW,
    };
    for (const bad of ['550e8400-e29b-41d4-a716-446655440000', '192.168.1.1:8080/v1', 'intra.lan:8000/v1', 'localhost:11434', 'abcd-1234-ef56-7890']) {
      const out = JSON.parse(formatDiagnostics({ ...base, currentModel: { id: bad } })) as { model: { current: string | null } };
      expect(out.model.current).toBeNull();
    }
    const out = JSON.parse(formatDiagnostics({
      ...base,
      extras: {
        layoutApply: {
          applied: 10,
          summary: '编辑器重载:第9段；段落读取:未完成1段；标题加粗:未完成2段；字距缩放:未完成3段；字体颜色:未完成4段；附件说明:未合并；附件对齐:未完成5行；附件空行:已删6；全角半角:已改7处/未改8处',
        },
      },
    })) as { layout: { apply: Record<string, unknown> } };
    expect(out.layout.apply).toMatchObject({
      editorReloaded: true,
      editorReloadedAt: 9,
      unreadParagraphs: 1,
      headingBoldSkipped: 2,
      characterResetSkipped: 3,
      colorResetSkipped: 4,
      attachmentLeadSkipped: true,
      attachmentAlignSkipped: 5,
      attachmentBlanksRemoved: 6,
      widthFixed: 7,
      widthSkipped: 8,
    });
  });
});
