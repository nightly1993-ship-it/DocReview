import { OA_20261228 } from '../fixtures/wps-build';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readRevisionStableText } from '../../src/wps/revision-stable-read';
import { readActiveDocumentText } from '../../src/wps/wps-read';
import { createFakeWpsApi } from '../../src/testing/wps/fake-wps-api';

const scripts = [
  'index-pc.e0da7130.chunk.zh-CN.js',
  'doc_application_pc.cb443fd7.chunk.zh-CN.js',
  'doc_rc_handler_pc.c5fd2823.chunk.zh-CN.js',
  'uilManager_pc.eecedca4.chunk.zh-CN.js',
];
function fixture() {
  const raw = '正文\r旧聊天\r';
  let laidOut = false;
  const ranges: { pos: number; end: number }[] = [];
  const runs = [
    { pos: 0, len: 3, prop: { deleted: false } },
    { pos: 3, len: 3, prop: { deleted: true } },
    { pos: 6, len: 1, prop: { deleted: false } },
  ];
  const api = createFakeWpsApi({ textValue: raw });
  const publicText = () => laidOut ? '正文\r\r' : raw;
  const logic = {
    collectChpxs: () => runs,
    specHidden: {
      prime: { getText: () => raw },
      getText: () => ({ text: publicText() }),
      hiddens: { forEachHintInRange: (_a: number, _b: number, visit: (hint: { pos: number; end: number }) => void) => {
        for (const range of ranges) visit(range);
      } },
    },
  };
  const doc = {
    getMainTextLength: () => raw.length,
    getDataLogic: () => logic,
    viewSettings: { utils: { isRevisionHiddenChp: (prop: object) => (prop as { deleted: boolean }).deleted ? { delete: true } : false } },
  };
  const environment = {
    WPSOpenApi: api, APP: { data: { doc } },
    performance: { getEntriesByType: () => scripts.map(name => ({ name: `http://host/${name}` }) as PerformanceEntry) },
  };
  return { raw, api, publicText, logic, doc, runs, ranges, environment,
    finishLayout: () => { laidOut = true; ranges.push({ pos: 3, end: 6 }); },
    read: () => readRevisionStableText(api, publicText(), 500_000, environment),
  };
}
afterEach(() => vi.unstubAllGlobals());

describe('revision visibility independent of lazy glyph layout', () => {
  it('returns the same live body before and after hidden revision ranges are laid out', () => {
    const f = fixture();
    expect(f.publicText()).toBe(f.raw);
    expect(f.read()).toEqual({ ok: true, text: '正文\r\r' });
    expect(f.ranges).toEqual([]); // No host cache warming, mutation or command.
    f.finishLayout();
    expect(f.publicText()).not.toBe(f.raw);
    expect(f.read()).toEqual({ ok: true, text: '正文\r\r' });
  });

  it('wires the verified filter into actual WPS reads instead of sending stale hidden text', async () => {
    const f = fixture();
    vi.stubGlobal('WPSOpenApi', f.api);
    vi.stubGlobal('APP', f.environment.APP);
    vi.stubGlobal('performance', f.environment.performance);
    expect(await readActiveDocumentText(f.api)).toEqual({ ok: true, text: '正文\r\r' });
  });

  it('retains existing non-revision hidden ranges and merges overlaps', () => {
    const f = fixture();
    f.ranges.push({ pos: 0, end: 1 }, { pos: 4, end: 6 });
    f.logic.specHidden.getText = () => ({ text: '文\r旧\r' });
    expect(readRevisionStableText(f.api, '文\r旧\r', 500_000, f.environment))
      .toEqual({ ok: true, text: '文\r\r' });
  });

  it('uses current host visibility semantics without removing literal matching words', () => {
    const f = fixture();
    f.doc.viewSettings.utils.isRevisionHiddenChp = () => false;
    expect(f.read()).toEqual({ ok: true, text: f.raw });
  });

  it('does not treat formatting revisions as hidden', () => {
    const f = fixture();
    f.runs[1]!.prop.deleted = false;
    expect(f.read()).toEqual({ ok: true, text: f.raw });
  });

  it('never substitutes a native snapshot when the public read disagrees', () => {
    const f = fixture();
    expect(readRevisionStableText(f.api, '不同公文', 500_000, f.environment))
      .toEqual({ ok: false, errorCode: 'unknown' });
  });

  it.each(['gap', 'overlap', 'incomplete', 'bad-hidden-range', 'throw'])('fails closed on %s metadata', mode => {
    const f = fixture();
    if (mode === 'gap') f.runs[1]!.pos += 1;
    if (mode === 'overlap') f.runs[1]!.pos -= 1;
    if (mode === 'incomplete') f.runs.pop();
    if (mode === 'bad-hidden-range') f.ranges.push({ pos: 3, end: 100 });
    if (mode === 'throw') f.doc.viewSettings.utils.isRevisionHiddenChp = () => { throw new Error('private'); };
    expect(f.read()).toEqual({ ok: false, errorCode: 'unknown' });
  });

  it('bounds the original source even when nearly all text is hidden', () => {
    const f = fixture(); f.finishLayout();
    expect(readRevisionStableText(f.api, f.publicText(), 5, f.environment))
      .toEqual({ ok: false, errorCode: 'text-too-large' });
  });

  it('filters the upgraded editor only for a complete set of its own resources', () => {
    const f = fixture();
    const useFiles = (files: string[]) => {
      f.environment.performance.getEntriesByType = () => files.map(name => ({ name: `https://wps.example/${name}` }) as PerformanceEntry);
    };
    useFiles(OA_20261228);
    expect(f.read()).toEqual({ ok: true, text: '正文\r\r' });
    for (const missing of OA_20261228) {
      useFiles([...OA_20261228.filter(name => name !== missing), ...scripts.slice(0, 3)]);
      expect(f.read()).toBeNull();
    }
  });

  it('keeps the public API path on unknown builds or another API instance', () => {
    const f = fixture();
    expect(readRevisionStableText({}, f.publicText(), 500_000, f.environment)).toBeNull();
    f.environment.performance.getEntriesByType = () => [];
    expect(f.read()).toBeNull();
  });
});
