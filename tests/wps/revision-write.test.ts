import { afterEach, describe, expect, it, vi } from 'vitest';
import { executeOneShotWrite, type OneShotWriteArgs } from '../../src/wps/one-shot-write';
import { readActiveDocumentText } from '../../src/wps/wps-read';
import { runInNewContext } from 'node:vm';

const scripts = ['index-pc.e0da7130.chunk.zh-CN.js', 'doc_application_pc.cb443fd7.chunk.zh-CN.js',
  'doc_rc_handler_pc.c5fd2823.chunk.zh-CN.js', 'uilManager_pc.eecedca4.chunk.zh-CN.js'];

function fixture(cached: boolean, prefix = '删除历史'.repeat(30), middle = '旧措辞') {
  let raw = `${prefix}标题\r应当${middle}及时办理。\r其他事项。\r`;
  const hidden = [{ pos: 0, end: prefix.length }, { pos: prefix.length + 5, end: prefix.length + 5 + middle.length }]
    .filter(range => range.end > range.pos);
  const writes: { start: number; end: number; text: string }[] = [];
  let rangeStart = 0;
  let rangeEnd = 0;
  let onRangeRead = () => {};
  const project = (start: number, end: number, hide: boolean) => Array.from({ length: Math.max(0, Math.min(end, raw.length) - start) }, (_, i) => i + start)
    .filter(i => !hide || !hidden.some(range => i >= range.pos && i < range.end)).map(i => raw[i]).join('');
  const runs = () => {
    const points = [...new Set([0, raw.length, ...hidden.flatMap(range => [range.pos, range.end])])].sort((a, b) => a - b);
    return points.slice(0, -1).map((pos, i) => ({ pos, len: points[i + 1]! - pos,
      prop: { deleted: hidden.some(range => pos >= range.pos && pos < range.end) } }));
  };
  const logic = {
    collectChpxs: runs,
    specHidden: {
      prime: { getText: (start: number, length: number) => raw.slice(start, start + length) },
      getText: (start: number, length: number) => ({ text: project(start, start + length, cached) }),
      hiddens: { forEachHintInRange: (_start: number, _end: number, visit: (range: { pos: number; end: number }) => void) => {
        if (cached) hidden.forEach(visit);
      } },
    },
  };
  const range = {
    get Text(): unknown { onRangeRead(); return Promise.resolve(project(rangeStart, rangeEnd, cached)); },
    set Text(text: string) {
      writes.push({ start: rangeStart, end: rangeEnd, text });
      const delta = text.length - (rangeEnd - rangeStart);
      raw = raw.slice(0, rangeStart) + text + raw.slice(rangeEnd);
      for (const span of hidden) if (span.pos >= rangeEnd) { span.pos += delta; span.end += delta; }
    },
  };
  const doc = {
    Content: { get Text() { return Promise.resolve(project(0, raw.length, cached)); } },
    Range: (start: number, end: number) => { rangeStart = start; rangeEnd = end; return Promise.resolve(range); },
  };
  const native = { getMainTextLength: () => raw.length, getDataLogic: () => logic,
    viewSettings: { utils: { isRevisionHiddenChp: (prop: object) => (prop as { deleted: boolean }).deleted ? {} : null } } };
  const api = { Application: { ActiveDocument: doc } };
  vi.stubGlobal('WPSOpenApi', api);
  vi.stubGlobal('APP', { data: { doc: native } });
  vi.stubGlobal('performance', { getEntriesByType: () => scripts.map(name => ({ name: `https://wps.example/${name}` })) });
  return { api, doc, native, logic, hidden, writes, raw: () => raw,
    change: (value: string) => { raw = value; },
    layout: () => { cached = true; },
    onRead: (callback: () => void) => { onRangeRead = callback; },
    visible: () => project(0, raw.length, true),
  };
}
const args: OneShotWriteArgs = { phase: 'write', rawStart: 3, rawEnd: 10, originalText: '应当及时办理。', suggestedText: '应当及时处理。' };
afterEach(() => vi.unstubAllGlobals());

describe('writes against the same revision-visible body as review', () => {
  it.each([false, true])('preserves hidden history and changes only the visible typo (cached=%s)', async cached => {
    const f = fixture(cached);
    expect(await readActiveDocumentText(f.api)).toEqual({ ok: true, text: f.visible() });
    const before = f.raw();
    const result = await executeOneShotWrite(args);
    expect(result.ok).toBe(true);
    expect(f.raw()).toBe(before.replace('办理', '处理'));
    expect(f.writes).toEqual([{ start: before.indexOf('办理'), end: before.indexOf('办理') + 1, text: '处' }]);
    expect(await readActiveDocumentText(f.api)).toEqual({ ok: true, text: '标题\r应当及时处理。\r其他事项。\r' });
    if (!result.ok || !result.restoreRange) throw new Error('missing restore coordinates');
    expect(await executeOneShotWrite({ ...args, phase: 'restore', rawStart: result.restoreRange.start, rawEnd: result.restoreRange.end }))
      .toMatchObject({ ok: true });
    expect(f.raw()).toBe(before);
  });

  it('does not guess an offset from the difference in full-text lengths', async () => {
    const f = fixture(true, '旧'.repeat(4500), '');
    expect(await executeOneShotWrite(args)).toMatchObject({ ok: true });
    expect(f.writes[0]?.start).toBe(4507);
  });

  it('handles layout filling the hidden cache between Range reads', async () => {
    const f = fixture(false);
    f.onRead(() => f.layout());
    expect(await executeOneShotWrite(args)).toMatchObject({ ok: true });
    expect(f.visible()).toContain('应当及时处理。');
  });

  it('recomputes native coordinates for consecutive length-changing writes', async () => {
    const f = fixture(true);
    expect(await executeOneShotWrite({ ...args, suggestedText: '应当尽快及时办理。' })).toMatchObject({ ok: true });
    const visible = f.visible();
    const originalText = '其他事项。';
    const rawStart = visible.indexOf(originalText);
    expect(await executeOneShotWrite({ phase: 'write', rawStart, rawEnd: rawStart + originalText.length,
      originalText, suggestedText: '其他安排。' })).toMatchObject({ ok: true });
    expect(f.visible()).toBe('标题\r应当尽快及时办理。\r其他安排。\r');
    expect(f.writes).toHaveLength(2);
  });

  it('rejects a change that would also consume a hidden revision', async () => {
    const f = fixture(true);
    expect(await executeOneShotWrite({ ...args, suggestedText: '应时办理。' }))
      .toMatchObject({ ok: false, errorCode: 'range-mismatch', stage: 'revision-overlap' });
    expect(f.writes).toHaveLength(0);
  });

  it('rejects duplicated visible sources even with an exact hint', async () => {
    const f = fixture(true);
    f.change(f.raw() + args.originalText);
    expect(await executeOneShotWrite(args)).toMatchObject({ ok: false, stage: 'content' });
    expect(f.writes).toHaveLength(0);
  });

  it('refuses stale metadata and genuine text changes before assignment', async () => {
    const f = fixture(true);
    f.onRead(() => f.change(f.raw().replace('及时', '马上')));
    expect(await executeOneShotWrite(args)).toMatchObject({ ok: false, errorCode: 'range-mismatch' });
    expect(f.writes).toHaveLength(0);
  });

  it('does not use native mappings on an unverified build', async () => {
    const f = fixture(false);
    vi.stubGlobal('performance', { getEntriesByType: () => [] });
    expect(await executeOneShotWrite(args)).toMatchObject({ ok: false, errorCode: 'range-mismatch' });
    expect(f.writes).toHaveLength(0);
  });

  it('never relocates a restore with incorrect coordinates', async () => {
    const f = fixture(true);
    await executeOneShotWrite(args);
    expect(await executeOneShotWrite({ ...args, phase: 'restore' })).toMatchObject({ ok: false, errorCode: 'range-mismatch' });
    expect(f.writes).toHaveLength(1);
  });

  it('works when serialized into a fresh MAIN world without module bindings', async () => {
    const f = fixture(true);
    const globals = globalThis as unknown as { APP: unknown; performance: unknown };
    const injected = runInNewContext(`(${executeOneShotWrite.toString()})`, {
      WPSOpenApi: f.api, APP: globals.APP, performance: globals.performance, URL,
    }) as typeof executeOneShotWrite;
    expect(await injected(args)).toMatchObject({ ok: true });
    expect(f.writes).toHaveLength(1);
  });

  it.each(['gap', 'hidden-overrun', 'public-mismatch', 'throws', 'oversized'])('fails closed with invalid %s metadata', async kind => {
    const f = fixture(true);
    if (kind === 'gap') f.logic.collectChpxs = () => [{ pos: 1, len: f.raw().length, prop: { deleted: true } }];
    if (kind === 'hidden-overrun') f.hidden.push({ pos: f.raw().length, end: f.raw().length + 3 });
    if (kind === 'public-mismatch') f.doc.Content = { Text: Promise.resolve('不同正文') };
    if (kind === 'throws') f.native.getDataLogic = () => { throw new Error('sensitive host data'); };
    if (kind === 'oversized') f.native.getMainTextLength = () => 500_001;
    const result = await executeOneShotWrite(args);
    expect(result).toEqual({ ok: false, errorCode: 'range-mismatch', stage: 'revision-read' });
    expect(f.writes).toHaveLength(0);
  });

  it('does not authorize a native coordinate when the public Range disagrees', async () => {
    const f = fixture(true);
    f.doc.Range = () => Promise.resolve({ get Text() { return '错误范围'; }, set Text(_value: string) { throw new Error('must not write'); } });
    expect(await executeOneShotWrite(args)).toMatchObject({ ok: false, stage: 'context' });
    expect(f.writes).toHaveLength(0);
  });

  it('rejects changed revision visibility even when native text is unchanged', async () => {
    const f = fixture(true);
    f.onRead(() => { f.native.viewSettings.utils.isRevisionHiddenChp = () => null; });
    expect(await executeOneShotWrite(args)).toMatchObject({ ok: false, stage: 'context' });
    expect(f.writes).toHaveLength(0);
  });

  it('keeps the final assignment guard when the document changes on the last range read', async () => {
    const f = fixture(true);
    let count = 0;
    f.onRead(() => {
      count += 1;
      if (count === 5) f.change(f.raw().replace('其他', '别的'));
    });
    expect(await executeOneShotWrite(args)).toMatchObject({ ok: false, stage: 'final-range' });
    expect(f.writes).toHaveLength(0);
  });

  it('refuses paragraph-boundary edits when the native paragraph model is unavailable', async () => {
    const f = fixture(true);
    expect(await executeOneShotWrite({ ...args, suggestedText: '应当\n及时办理。' }))
      .toEqual({ ok: false, errorCode: 'boundary-unsupported', reason: 'unverified-editor' });
    expect(f.writes).toHaveLength(0);
  });

  it('normalizes unchanged CRLF context while preserving native positions and hidden history', async () => {
    const f = fixture(true);
    const before = f.raw().replace('。\r其他', '。\r\n其他');
    f.change(before);
    expect(await executeOneShotWrite({ ...args, originalText: '应当及时办理。\n其他事项。', suggestedText: '应当及时处理。\n其他事项。' }))
      .toMatchObject({ ok: true });
    expect(f.raw()).toBe(before.replace('办理', '处理'));
    expect(f.writes).toHaveLength(1);
  });

  it('keeps UTF-16 surrogate pairs intact in the actual assignment', async () => {
    const f = fixture(true);
    f.change(f.raw().replace('办理', '😀办理'));
    expect(await executeOneShotWrite({ ...args, originalText: '应当及时😀办理。', suggestedText: '应当及时😁办理。' }))
      .toMatchObject({ ok: true });
    expect(f.writes[0]?.text).toBe('😁');
    expect(f.writes[0]!.end - f.writes[0]!.start).toBe(2);
  });

  it('rejects a new non-revision hidden range during verification', async () => {
    const f = fixture(true);
    f.onRead(() => {
      const visitCached = f.logic.specHidden.hiddens.forEachHintInRange;
      f.logic.specHidden.hiddens.forEachHintInRange = (start, end, visit) => {
        visitCached(start, end, visit);
        visit({ pos: f.raw().length - 2, end: f.raw().length - 1 });
      };
    });
    expect(await executeOneShotWrite(args)).toMatchObject({ ok: false, stage: 'context' });
    expect(f.writes).toHaveLength(0);
  });
});
