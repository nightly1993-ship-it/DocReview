import { afterEach, describe, expect, it, vi } from 'vitest';
import { executeOneShotWrite } from '../../src/wps/one-shot-write';

// 2.1.67（用户 2026-11-04 决定）：同段多处修改逐处写入。test 公文实测：
// “（三）经营财务状况满足监管。依据……（财企〔2012〕15 号）”只改两处，旧写法从
// 第一处到最后一处一次赋值，整句记为删除+插入，新文字全部继承段首标题字体。

afterEach(() => vi.unstubAllGlobals());

/** A plain editor without the native model: Range.Text writes splice the text. */
function plain(initial: string, onWrite?: (count: number) => void) {
  let text = initial;
  const writes: { start: number; end: number; before: string; text: string }[] = [];
  vi.stubGlobal('WPSOpenApi', { Application: { ActiveDocument: {
    TrackRevisions: false,
    Content: { get Text() { return text; } },
    Range: (start: number, end: number) => ({
      get Text() { return text.slice(start, end); },
      set Text(value: string) {
        writes.push({ start, end, before: text.slice(start, end), text: value });
        text = text.slice(0, start) + value + text.slice(end);
        onWrite?.(writes.length);
      },
    }),
  } } });
  return { writes, text: () => text, change: (value: string) => { text = value; } };
}

const write = (document: string, originalText: string, suggestedText: string) => {
  const rawStart = document.indexOf(originalText);
  return executeOneShotWrite({ phase: 'write', rawStart, rawEnd: rawStart + originalText.length, originalText, suggestedText });
};

describe('several separate changes in one write', () => {
  const paragraph = '（三）经营财务状况满足监管。依据《国有企业负责人职务消费行为监督管理暂行办法》（财企〔2012〕15 号）规定，国有企业亏损期间不得购置更换公务车辆。\r';
  const suggestion = '（三）经营财务状况符合监管要求。依据《国有企业负责人职务消费行为监督管理暂行办法》（财企〔2012〕15号）规定，国有企业亏损期间不得购置更换公务车辆。';

  it('assigns each change on its own, last first, and leaves the unchanged text between them alone', async () => {
    const document = `关于有关事项的报告\r${paragraph}`;
    const f = plain(document);
    const result = await write(document, paragraph.slice(0, -1), suggestion);
    expect(result).toMatchObject({ ok: true });
    expect(f.text()).toBe(`关于有关事项的报告\r${suggestion}\r`);
    expect(f.writes.map(w => [w.before, w.text])).toEqual([['5 ', '5'], ['管', '管要求'], ['满足', '符合']]);
    // Restore coordinates still cover the whole changed context.
    if (!result.ok || result.restoreRange === undefined) throw new Error('missing restore range');
    expect(f.text().slice(result.restoreRange.start, result.restoreRange.end)).toBe(suggestion);
  });

  it('keeps changes separated by a single unchanged character in one assignment', async () => {
    const document = '甲乙丙丁戊。\r';
    const f = plain(document);
    expect(await write(document, '甲乙丙丁戊。', '甲己丙庚戊。')).toMatchObject({ ok: true });
    expect(f.writes.map(w => [w.before, w.text])).toEqual([['乙丙丁', '己丙庚']]);
  });

  it('keeps a single change as one assignment', async () => {
    const document = '现将有关事顶通知如下。\r';
    const f = plain(document);
    expect(await write(document, '有关事顶通知', '有关事项通知')).toMatchObject({ ok: true });
    expect(f.writes.map(w => [w.before, w.text])).toEqual([['顶', '项']]);
  });

  it('stops without writing further when the text before a later change moved after the first assignment', async () => {
    const document = `关于有关事项的报告\r${paragraph}`;
    const f = plain(document, count => { if (count === 1) f.change(f.text().replace('经营', '经菅')); });
    expect(await write(document, paragraph.slice(0, -1), suggestion)).toEqual({ ok: false, errorCode: 'verify-failed' });
    expect(f.writes).toHaveLength(1);
  });

  it('refuses before any assignment when the last change no longer reads as verified', async () => {
    const document = `关于有关事项的报告\r${paragraph}`;
    const f = plain(document);
    const original = (globalThis as unknown as { WPSOpenApi: { Application: { ActiveDocument: {
      Range: (s: number, e: number) => { Text: string } } } } }).WPSOpenApi.Application.ActiveDocument;
    const range = original.Range;
    let calls = 0;
    // The last Range() is the first change's own assignment range.
    original.Range = (s, e) => {
      calls += 1;
      const made = range(s, e);
      return e - s === 2 && made.Text === '5 ' ? { get Text() { return '5号'; }, set Text(v: string) { made.Text = v; } } : made;
    };
    expect(await write(document, paragraph.slice(0, -1), suggestion)).toEqual({ ok: false, errorCode: 'range-mismatch', stage: 'final-range' });
    expect(f.writes).toHaveLength(0);
    expect(calls).toBeGreaterThan(0);
  });
});

const scripts = ['index-pc.e0da7130.chunk.zh-CN.js', 'doc_application_pc.cb443fd7.chunk.zh-CN.js',
  'doc_rc_handler_pc.c5fd2823.chunk.zh-CN.js', 'uilManager_pc.eecedca4.chunk.zh-CN.js'];

/**
 * Tracked editor: replaced text stays as a hidden deletion, new text goes before it.
 * `landMs`: the assignment reaches the native model only after this delay
 * (2026-11-05 test document: about 60 ms).
 */
function tracked(raw: string, hidden: { pos: number; end: number }[], landMs = 0) {
  const writes: { before: string; text: string }[] = [];
  const isHidden = (i: number) => hidden.some(range => i >= range.pos && i < range.end);
  const project = (start: number, end: number) =>
    Array.from({ length: Math.max(0, Math.min(end, raw.length) - start) }, (_, i) => i + start)
      .filter(i => !isHidden(i)).map(i => raw[i]).join('');
  const runs = () => {
    const points = [...new Set([0, raw.length, ...hidden.flatMap(range => [range.pos, range.end])])].sort((a, b) => a - b);
    return points.slice(0, -1).map((pos, i) => ({ pos, len: points[i + 1]! - pos, prop: { deleted: isHidden(pos) } }));
  };
  const logic = { collectChpxs: runs, specHidden: {
    prime: { getText: (start: number, length: number) => raw.slice(start, start + length) },
    getText: (start: number, length: number) => ({ text: project(start, start + length) }),
    hiddens: { forEachHintInRange: (_s: number, _e: number, visit: (range: { pos: number; end: number }) => void) => hidden.forEach(visit) },
  } };
  // The public API runs calls one by one: a read issued after an assignment
  // returns only once that assignment has landed.
  let pending: Promise<void> = Promise.resolve();
  const settled = (read: () => string): string | Promise<string> => landMs > 0 ? pending.then(read) : read();
  vi.stubGlobal('WPSOpenApi', { Application: { ActiveDocument: {
    Content: { get Text() { return settled(() => project(0, raw.length)); } },
    Range: (start: number, end: number) => ({
      get Text(): string | Promise<string> { return settled(() => project(start, end)); },
      set Text(text: string) {
        writes.push({ before: project(start, end), text });
        const land = (): void => {
          raw = raw.slice(0, start) + text + raw.slice(start);
          for (const span of hidden) if (span.pos >= start) { span.pos += text.length; span.end += text.length; }
          hidden.push({ pos: start + text.length, end: end + text.length });
        };
        if (landMs === 0) { land(); return; }
        const landed = pending.then(() => new Promise<void>((resolve) => { setTimeout(() => { land(); resolve(); }, landMs); }));
        pending = landed;
      },
    }),
  } } });
  vi.stubGlobal('APP', { data: { doc: { getMainTextLength: () => raw.length, getDataLogic: () => logic,
    viewSettings: { utils: { isRevisionHiddenChp: (prop: object) => (prop as { deleted: boolean }).deleted ? {} : null } } } } });
  vi.stubGlobal('performance', { getEntriesByType: () => scripts.map(name => ({ name: `https://wps.example/${name}` })) });
  return { writes, raw: () => raw, visible: () => project(0, raw.length) };
}

describe('several separate changes with tracked deletions', () => {
  it('waits until each assignment has landed before checking it (2026-11-05 real host)', async () => {
    // The real editor applied each assignment about 60 ms later. The old check
    // passed at once on the unchanged document, kept that stale state and then
    // failed the second change when the first one landed: the page locked
    // although both changes were right.
    const raw = '标题旧\r应当及时办理有关手续。\r';
    const f = tracked(raw, [{ pos: 2, end: 3 }], 60);
    const result = await executeOneShotWrite({ phase: 'write', rawStart: 4, rawEnd: 15,
      originalText: '应当及时办理有关手续。', suggestedText: '应该及时处理有关手续。' });
    expect(result).toMatchObject({ ok: true });
    expect(f.writes).toEqual([{ before: '办', text: '处' }, { before: '当', text: '该' }]);
    await new Promise(resolve => setTimeout(resolve, 100));
    expect(f.visible()).toBe('标题\r应该及时处理有关手续。\r');
  });

  it('leaves an earlier deletion between two changes untouched', async () => {
    // “旧措辞” is an earlier tracked deletion between the two changes.
    const raw = '标题\r应当旧措辞及时办理有关手续。\r';
    const f = tracked(raw, [{ pos: 5, end: 8 }]);
    const result = await executeOneShotWrite({ phase: 'write', rawStart: 3, rawEnd: 15,
      originalText: '应当及时办理有关手续。', suggestedText: '应该及时处理有关手续。' });
    expect(result).toMatchObject({ ok: true });
    expect(f.writes).toEqual([{ before: '办', text: '处' }, { before: '当', text: '该' }]);
    expect(f.visible()).toBe('标题\r应该及时处理有关手续。\r');
    // The earlier deletion is still there, untouched, next to the new ones.
    expect(f.raw()).toBe('标题\r应该当旧措辞及时处办理有关手续。\r');
  });
});

describe('UTF-16 surrogate pair integrity in writes (W07)', () => {
  const isWellFormed = (value: string): boolean => {
    for (let i = 0; i < value.length; i += 1) {
      const code = value.charCodeAt(i);
      if (code >= 0xd800 && code <= 0xdbff) {
        if (i + 1 >= value.length) return false;
        const low = value.charCodeAt(i + 1);
        if (low < 0xdc00 || low > 0xdfff) return false;
        i += 1;
      } else if (code >= 0xdc00 && code <= 0xdfff) {
        return false;
      }
    }
    return true;
  };

  it('falls back to a single guarded assignment for multiple rare CJK Extension B edits and never sends half a surrogate', async () => {
    const document = '𠀀核对𠀀。\r';
    const f = plain(document);
    const result = await write(document, '𠀀核对𠀀。', '𠀁核对𠀁。');
    expect(result).toMatchObject({ ok: true });
    expect(f.text()).toBe('𠀁核对𠀁。\r');
    expect(f.writes).toHaveLength(1);
    expect(f.writes[0]).toMatchObject({ before: '𠀀核对𠀀', text: '𠀁核对𠀁' });
    for (const w of f.writes) {
      expect(isWellFormed(w.before)).toBe(true);
      expect(isWellFormed(w.text)).toBe(true);
    }
  });

  it.each([
    ['rare person name', '联系人张𠀀与李𠀀确认。', '联系人张𠀂与李𠀃确认。'],
    ['emoji replacement', '标记😀核对😀完成。', '标记😃核对😄完成。'],
    ['surrogate insertion', '核对要点完成。', '核对𠀀要点𠀁完成。'],
    ['surrogate deletion', '核对𠀀要点𠀁完成。', '核对要点完成。'],
    ['single surrogate insertion at start', '𠀀核对。', '𠀀𠀀核对。'],
    ['single surrogate deletion at start', '𠀀核对。', '核对。'],
  ])('keeps every host assignment well-formed UTF-16: %s', async (_label, originalText, suggestedText) => {
    const document = `标题\r${originalText}\r`;
    const f = plain(document);
    const result = await write(document, originalText, suggestedText);
    expect(result).toMatchObject({ ok: true });
    expect(f.text()).toBe(`标题\r${suggestedText}\r`);
    expect(f.writes).toHaveLength(1);
    for (const w of f.writes) {
      expect(isWellFormed(w.before)).toBe(true);
      expect(isWellFormed(w.text)).toBe(true);
    }
  });

  it('rejects malformed lone surrogates in input before touching the host', async () => {
    const document = '正常正文。\r';
    const f = plain(document);
    expect(await executeOneShotWrite({
      phase: 'write',
      rawStart: 0,
      rawEnd: 5,
      originalText: '正常正文。',
      suggestedText: '正常\uD840正文。',
    })).toEqual({ ok: false, errorCode: 'write-failed' });
    expect(await executeOneShotWrite({
      phase: 'write',
      rawStart: 0,
      rawEnd: 5,
      originalText: '正常\uDC00正文。',
      suggestedText: '正常正文。',
    })).toEqual({ ok: false, errorCode: 'write-failed' });
    expect(f.writes).toHaveLength(0);
    expect(f.text()).toBe(document);
  });

  it('A-05: refuses first hunk write when outside text mutates during hunk Range read', async () => {
    let raw = '标题旧\r应当及时办理有关手续。\r';
    const f = tracked(raw, [{ pos: 2, end: 3 }]);
    const app = (globalThis as unknown as {
      APP: { data: { doc: { getDataLogic: () => { specHidden: { prime: { getText: (s: number, l: number) => string } } } } } };
    }).APP;
    const origGetDataLogic = app.data.doc.getDataLogic;
    let mutated = false;
    app.data.doc.getDataLogic = () => {
      const logic = origGetDataLogic();
      return {
        ...logic,
        specHidden: {
          ...logic.specHidden,
          prime: {
            getText: (s: number, l: number) => raw.slice(s, s + l),
          },
        },
      };
    };
    const doc = (globalThis as unknown as {
      WPSOpenApi: { Application: { ActiveDocument: { Range: (s: number, e: number) => { Text: string | Promise<string> } } } };
    }).WPSOpenApi.Application.ActiveDocument;
    const origRange = doc.Range;
    doc.Range = (start: number, end: number) => {
      const made = origRange(start, end);
      if (start === 8 && end === 9) {
        return {
          get Text(): string | Promise<string> {
            if (!mutated) {
              mutated = true;
              raw = raw.replace('及', '立');
            }
            return made.Text;
          },
          set Text(value: string) { made.Text = value; },
        };
      }
      return made;
    };
    const result = await executeOneShotWrite({
      phase: 'write',
      rawStart: 4,
      rawEnd: 15,
      originalText: '应当及时办理有关手续。',
      suggestedText: '应该及时处理有关手续。',
    });
    expect(mutated).toBe(true);
    expect(result).toEqual({ ok: false, errorCode: 'range-mismatch', stage: 'final-range' });
    expect(f.writes).toHaveLength(0);
  });
});

describe('editor read-only transitions', () => {
  const initial = '甲乙丙丁戊己庚';
  const replacement = '甲一丙丁戊二庚';
  it.each(['write', 'restore'] as const)('refuses %s before even accessing Range', async phase => {
    const Range = vi.fn();
    vi.stubGlobal('WPSOpenApi', { Application: { ActiveDocument: { ReadOnly: Promise.resolve(true), Range } } });
    expect(await executeOneShotWrite({ phase, rawStart: 0, rawEnd: initial.length,
      originalText: initial, suggestedText: replacement })).toEqual({ ok: false, errorCode: 'read-only' });
    expect(Range).not.toHaveBeenCalled();
  });
  it.each([0, 1])('keeps the uncertainty boundary after %i assignments', async count => {
    const f = tracked(initial, []);
    Object.assign((globalThis as unknown as { APP: object }).APP, { isReadOnly: () => f.writes.length >= count });
    expect(await write(initial, initial, replacement)).toEqual({ ok: false, errorCode: count ? 'verify-failed' : 'read-only' });
    expect(f.writes).toHaveLength(count);
  });
});

describe('native math in a verified document', () => {
  it.each(['\u001a', '\u001b'])('refuses a change inside the formula paragraph marked by %j', async mark => {
    const raw = '通报\r' + mark + '甲乙丙\r普通正文\r';
    const f = tracked(raw, []);
    expect(await write(raw, '甲乙丙', '甲丁丙')).toEqual({
      ok: false, errorCode: 'boundary-unsupported', reason: 'special-content',
    });
    expect(f.writes).toHaveLength(0);
    expect(await write(raw, '普通正文', '普通段落')).toMatchObject({ ok: true });
    expect(f.visible()).toBe(raw.replace('普通正文', '普通段落'));
  });
});
