import { afterEach, describe, expect, it, vi } from 'vitest';
import { executeOneShotWrite } from '../../src/wps/one-shot-write';
import { plainBoundaryMetadata } from '../fixtures/boundary-host';

function host(initial: string, change?: (metadata: ReturnType<typeof plainBoundaryMetadata>, writes: number) => void) {
  let text = initial;
  let writes = 0;
  const document = {
    TrackRevisions: false, Shapes: { Count: 0 },
    Content: { get Text() { return text; } },
    Range: (start: number, end: number) => {
      const metadata = plainBoundaryMetadata(text.slice(start, end));
      change?.(metadata, writes);
      return { ...metadata,
        get Text() { return text.slice(start, end); },
        set Text(value: string) { writes++; text = text.slice(0, start) + value + text.slice(end); },
      };
    },
  };
  vi.stubGlobal('WPSOpenApi', { Application: { ActiveDocument: document } });
  return { document, get text() { return text; }, get writes() { return writes; } };
}
const write = (originalText: string, suggestedText: string) => executeOneShotWrite({
  phase: 'write', rawStart: 0, rawEnd: originalText.length, originalText, suggestedText,
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('bounded paragraph boundary assignments', () => {
  it.each([
    ['甲段\r乙段', '甲段乙段'],
    ['甲段\r\r乙段', '甲段\n乙段'],
    ['甲段\r乙段', '甲新段\n乙新段'],
    ['甲段乙段', '甲段\n乙段'],
    ['甲段\r\n乙段', '甲段\n\n乙段'],
    ['甲段\n乙段', '甲新段\n乙新段'],
  ])('writes and restores %j once per phase', async (original, suggestion) => {
    const eol = original.includes('\r\n') ? '\r\n' : original.includes('\n') ? '\n' : '\r';
    const originalFull = original + eol + '末段';
    const h = host(originalFull);
    const result = await write(original, suggestion);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.errorCode);
    expect(h.text).toBe(suggestion.replaceAll('\n', eol) + eol + '末段');
    expect(h.writes).toBe(1);
    const restored = await executeOneShotWrite({ phase: 'restore', rawStart: result.restoreRange!.start,
      rawEnd: result.restoreRange!.end, originalText: original, suggestedText: suggestion });
    expect(restored.ok).toBe(true);
    expect(h.text).toBe(originalFull);
    expect(h.writes).toBe(2);
  });

  it.each(['Tables', 'Fields', 'Revisions', 'InlineShapes', 'ContentControls', 'Hyperlinks', 'Bookmarks'] as const)(
    'does not cross %s', async (key) => {
      const h = host('甲段\r乙段', (m) => { m[key].Count = 1; });
      expect(await write('甲段\r乙段', '甲段乙段')).toEqual({ ok: false, errorCode: 'boundary-unsupported' });
      expect(h.writes).toBe(0);
    });

  it.each([
    (m: ReturnType<typeof plainBoundaryMetadata>) => { m.Information = () => true; },
    (m: ReturnType<typeof plainBoundaryMetadata>) => { m.ListFormat.ListType = 1; },
    (m: ReturnType<typeof plainBoundaryMetadata>) => { m.Font.Size = 9999999; },
    (m: ReturnType<typeof plainBoundaryMetadata>) => { m.Font.Name = ''; },
    (m: ReturnType<typeof plainBoundaryMetadata>) => { Object.defineProperty(m.Font, 'Size', { value: false }); },
    (m: ReturnType<typeof plainBoundaryMetadata>) => { m.ParagraphFormat.Alignment = 9999999; },
    (m: ReturnType<typeof plainBoundaryMetadata>) => { m.Paragraphs.Count = 99; },
    (m: ReturnType<typeof plainBoundaryMetadata>) => { Reflect.deleteProperty(m, 'Fields'); },
  ])('refuses numbered/mixed/unknown capabilities', async (change) => {
    const h = host('甲段\r乙段', change);
    expect(await write('甲段\r乙段', '甲段乙段')).toEqual({ ok: false, errorCode: 'boundary-unsupported' });
    expect(h.writes).toBe(0);
  });

  it('locks on formatting changes after the assignment without replay', async () => {
    const h = host('甲段\r乙段', (m, writes) => { if (writes > 0) m.Font.Size = 12; });
    expect(await write('甲段\r乙段', '甲段乙段')).toEqual({ ok: false, errorCode: 'verify-failed' });
    expect(h.writes).toBe(1);
  });

  it('accepts uniform automatic font color', async () => {
    const h = host('甲段\r乙段', (m) => { m.Font.Color = -16777216; });
    expect(await write('甲段\r乙段', '甲段乙段')).toMatchObject({ ok: true });
    expect(h.writes).toBe(1);
  });

  it('uses verified Range EOLs when Content.Text normalizes them differently', async () => {
    const h = host('甲段\r乙段');
    Object.defineProperty(h.document.Content, 'Text', { get: () => h.text.replaceAll('\r', '\n') });
    expect(await write('甲段\n乙段', '甲新段\n乙新段')).toMatchObject({ ok: true });
    expect(h.text).toBe('甲新段\r乙新段');
  });

  it.each(['甲\r乙\r丙\r丁\r戊', '甲\u0007\r乙', '\r甲\r乙', '甲\r乙\r', '甲'.repeat(2048) + '\r乙'])(
    'rejects unbounded or structural context %j', async (original) => {
      const h = host(original);
      expect(await write(original, original.replaceAll('\r', ''))).toEqual({ ok: false, errorCode: 'boundary-unsupported' });
      expect(h.writes).toBe(0);
    });

  it('refuses unknown paragraph encoding and mixed EOLs', async () => {
    for (const source of ['甲乙', '甲乙\r末段\n终段']) {
      const h = host(source);
      expect(await write('甲乙', '甲\n乙')).toEqual({ ok: false, errorCode: 'boundary-unsupported' });
      expect(h.writes).toBe(0);
    }
  });

  it('rejects tracked revisions and floating shapes', async () => {
    const h = host('甲\r乙');
    h.document.TrackRevisions = true;
    expect(await write('甲\r乙', '甲乙')).toMatchObject({ errorCode: 'boundary-unsupported' });
    h.document.TrackRevisions = false;
    h.document.Shapes.Count = 1;
    expect(await write('甲\r乙', '甲乙')).toMatchObject({ errorCode: 'boundary-unsupported' });
    expect(h.writes).toBe(0);
  });

  it('can restore the only paragraph boundary even after no separator remains', async () => {
    const h = host('甲段\r乙段');
    const result = await write('甲段\r乙段', '甲段乙段');
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.errorCode);
    expect(await executeOneShotWrite({ phase: 'restore', rawStart: result.restoreRange!.start,
      rawEnd: result.restoreRange!.end, originalText: '甲段\r乙段', suggestedText: '甲段乙段' })).toMatchObject({ ok: true });
    expect(h.text).toBe('甲段\r乙段');
  });

  it('a timed-out metadata read cannot trigger a late write', async () => {
    vi.useFakeTimers();
    let release!: (value: number) => void;
    const count = new Promise<number>((resolve) => { release = resolve; });
    const h = host('甲\r乙', (m) => { Object.defineProperty(m.Fields, 'Count', { value: count }); });
    const pending = write('甲\r乙', '甲乙');
    await vi.advanceTimersByTimeAsync(2501);
    expect(await pending).toEqual({ ok: false, errorCode: 'boundary-unsupported' });
    release(0);
    await vi.advanceTimersByTimeAsync(10000);
    expect(h.writes).toBe(0);
  });

  it('treats a setter that mutates then throws as an unknown write result', async () => {
    const h = host('甲\r乙');
    const createRange = h.document.Range;
    h.document.Range = (start, end) => {
      const range = createRange(start, end);
      const setter = Object.getOwnPropertyDescriptor(range, 'Text')!.set!;
      Object.defineProperty(range, 'Text', { ...Object.getOwnPropertyDescriptor(range, 'Text'),
        set(value: string) { setter.call(range, value); throw new Error('bridge disconnected'); } });
      return range;
    };
    expect(await write('甲\r乙', '甲乙')).toEqual({ ok: false, errorCode: 'verify-failed' });
    expect(h.writes).toBe(1);
    expect(h.text).toBe('甲乙');
  });
});
