import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyDiagnosticText, formatDiagnostics } from '../../src/ui/diagnostics';
import { IDLE_SIDEBAR_REVIEW } from '../../src/review/core/review-ui';
import type { DocumentSessionSnapshot } from '../../src/document/document-session';
import type { LayoutReport } from '../../src/layout/report';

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
  it('records how the signature blank lines were handled as an enum only', () => {
    const base = { version: '2.1.52', snapshot: { status: 'ready' } as DocumentSessionSnapshot, review: IDLE_SIDEBAR_REVIEW };
    const apply = (summary: string) => JSON.parse(formatDiagnostics({ ...base,
      extras: { layoutApply: { applied: 3, summary } } })).layout.apply;
    expect(apply('落款空行:已调整，页边:0/4').signatureSpacing).toBe('adjusted');
    expect(apply('落款空行:未调整，页边:0/4').signatureSpacing).toBe('skipped');
    expect(apply('页边:0/4').signatureSpacing).toBeNull();
    expect(JSON.stringify(apply('落款空行:已调整'))).not.toContain('落款');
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
    expect(JSON.parse(result)).toMatchObject({ diagnosticSchema: 4, version: '2.1.14', read: { chars: 3790 },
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
