import { describe, expect, it, vi } from 'vitest';

import {
  discoverFileId,
  discoverSavedDocxUrl,
  fetchSavedDocx,
  SAVED_DOCX_LIMITS,
} from '../../src/layout/docx-format-source';

type FrameStub = {
  getAttribute: (name: string) => string | null;
  contentDocument?: Document | null;
};

function documentWithFrameObjects(
  frames: readonly FrameStub[],
  baseURI = 'http://192.168.1.2:8089/spa/index.html',
): Document {
  return {
    baseURI,
    querySelectorAll: () => frames as unknown as NodeListOf<HTMLIFrameElement>,
  } as unknown as Document;
}

function documentWithFrames(
  sources: readonly string[],
): Document {
  return documentWithFrameObjects(
    sources.map((src) => ({ getAttribute: () => src })),
  );
}

function iframe(
  source: string,
  childDocument?: Document | null,
): FrameStub {
  return {
    getAttribute: () => source,
    contentDocument: childDocument,
  };
}

function documentChain(depth: number, fileId = 'deep'): Document {
  let current = documentWithFrames([
    `/docs/e9/weboffice_wps.jsp?fileid=${fileId}`,
  ]);
  for (let index = 0; index < depth; index += 1) {
    current = documentWithFrameObjects([iframe('/frame', current)]);
  }
  return current;
}

function throwingIframe(source: string): FrameStub {
  const frame: FrameStub = {
    getAttribute: () => source,
  };
  Object.defineProperty(frame, 'contentDocument', {
    get: () => {
      throw new Error('cross-origin');
    },
  });
  return frame;
}

describe('discoverFileId', () => {
  it('prefers a WebOffice iframe and accepts a bounded alphanumeric id', () => {
    const doc = documentWithFrames([
      '/other?fileid=wrong',
      'http://192.168.1.7:8089/docs/e9/weboffice_wps.jsp?fileid=555851',
    ]);
    expect(discoverFileId(doc)).toBe('555851');
  });

  it('falls back to another iframe carrying fileid when the WebOffice path is absent', () => {
    const doc = documentWithFrames([
      '/form?x=1',
      'https://example.invalid/editor?fileid=abc123',
    ]);
    expect(discoverFileId(doc)).toBe('abc123');
  });

  it('skips invalid, missing, and non-WebOffice iframe sources', () => {
    const doc = documentWithFrames([
      '/form',
      '/docs/e9/weboffice_wps.jsp?fileid=bad%20id',
      '/docs/e9/weboffice_wps.jsp?fileid=bad-id',
      '/docs/e9/weboffice_wps.jsp?other=1',
    ]);
    expect(discoverFileId(doc)).toBeUndefined();
  });

  it('only scans the first twenty iframes', () => {
    const sources = Array.from({ length: 20 }, () => '/form');
    sources.push('/docs/e9/weboffice_wps.jsp?fileid=21');
    expect(discoverFileId(documentWithFrames(sources))).toBeUndefined();
  });

  it('finds a WebOffice fileid in a nested same-origin document', () => {
    const odoc = documentWithFrameObjects([
      iframe('/docs/e9/weboffice_wps.jsp?fileid=555851'),
    ]);
    const routerPage = documentWithFrameObjects([
      iframe('/odoc/odoc/index_odocNew.jsp', odoc),
    ]);
    const top = documentWithFrameObjects([
      iframe('/odoc/odoc/index_odoc_router.jsp', routerPage),
    ]);

    expect(discoverFileId(top)).toBe('555851');
  });

  it('uses docFieldId only as the lowest-priority fallback', () => {
    const doc = documentWithFrameObjects([
      iframe('/odoc/odoc/index_odoc_router.jsp?docFieldId=router123'),
    ]);
    expect(discoverFileId(doc)).toBe('router123');

    const fileIdDoc = documentWithFrames([
      '/odoc/odoc/index_odoc_router.jsp?docFieldId=router123',
      '/other?fileid=preferred',
    ]);
    expect(discoverFileId(fileIdDoc)).toBe('preferred');
  });

  it('stops at the maximum recursion depth', () => {
    expect(discoverFileId(documentChain(SAVED_DOCX_LIMITS.maxDepth))).toBe('deep');
    expect(discoverFileId(documentChain(SAVED_DOCX_LIMITS.maxDepth + 1))).toBeUndefined();
  });

  it('counts nested iframes toward the global iframe limit', () => {
    const nested = documentWithFrames([
      '/docs/e9/weboffice_wps.jsp?fileid=too-deep',
    ]);
    const frames = Array.from({ length: 19 }, () => iframe('/form'));
    frames.push(iframe('/nested', nested));

    expect(discoverFileId(documentWithFrameObjects(frames))).toBeUndefined();
  });

  it('skips inaccessible cross-origin child documents without throwing', () => {
    const doc = documentWithFrameObjects([
      throwingIframe('/cross-origin'),
      iframe('/sandbox', null),
    ]);

    expect(() => discoverFileId(doc)).not.toThrow();
    expect(discoverFileId(doc)).toBeUndefined();
  });

  it('does not revisit a cyclic child document', () => {
    const rootFrames: FrameStub[] = [];
    const root = documentWithFrameObjects(rootFrames);
    const child = documentWithFrameObjects([iframe('/back-to-root', root)]);
    rootFrames.push(iframe('/child', child));

    expect(() => discoverFileId(root)).not.toThrow();
    expect(discoverFileId(root)).toBeUndefined();
  });
});

describe('fetchSavedDocx', () => {
  const origin = 'http://192.168.1.2:8089';
  const goodBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04]);

  function response(
    body: Uint8Array,
    status = 200,
    headers: Record<string, string> = {},
  ): Response {
    return new Response(body.slice().buffer as ArrayBuffer, { status, headers });
  }

  it('uses the same-origin fileid endpoint with cookie credentials and redirect lock', async () => {
    const fetchImpl = vi.fn(async (_url: string | URL, init?: RequestInit) => {
      expect(init?.credentials).toBe('include');
      expect(init?.redirect).toBe('error');
      expect(init?.cache).toBe('no-store');
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      return response(goodBytes);
    });
    await expect(fetchSavedDocx('555851', fetchImpl, origin)).resolves.toEqual(goodBytes);
    expect(fetchImpl).toHaveBeenCalledWith(
      `${origin}/weaver/weaver.file.FileDownload?fileid=555851`,
      expect.objectContaining({
        credentials: 'include',
        redirect: 'error',
        cache: 'no-store',
      }),
    );
  });

  it('rejects HTTP errors, oversized responses, non-PK bytes, and encrypted PK headers', async () => {
    const fetchImpl = vi.fn(async () => response(new Uint8Array([1, 2, 3, 4]), 403));
    await expect(fetchSavedDocx('1', fetchImpl, origin)).resolves.toEqual({ error: 'http-403' });

    const oversized = new Uint8Array(2_000_001);
    oversized[0] = 0x50;
    oversized[1] = 0x4b;
    await expect(
      fetchSavedDocx('1', vi.fn(async () => response(oversized)), origin),
    ).resolves.toEqual({ error: 'too-large' });
    await expect(
      fetchSavedDocx('1', vi.fn(async () => response(new Uint8Array([1, 2, 3, 4]))), origin),
    ).resolves.toEqual({ error: 'not-docx' });
    await expect(
      fetchSavedDocx('1', vi.fn(async () => response(new Uint8Array([0x50, 0x4b, 0x07, 0x08]))), origin),
    ).resolves.toEqual({ error: 'not-docx' });
  });

  it('rejects an oversized streamed body when Content-Length is missing', async () => {
    const oversized = new Uint8Array(2_000_001);
    oversized[0] = 0x50;
    oversized[1] = 0x4b;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(oversized);
        controller.close();
      },
    });
    const fetchImpl = vi.fn(async () => new Response(stream, { status: 200 }));
    await expect(fetchSavedDocx('1', fetchImpl, origin)).resolves.toEqual({
      error: 'too-large',
    });
  });

  it('caps a streamed body whose Content-Length under-declares the real size', async () => {
    const first = new Uint8Array(1_500_000);
    first[0] = 0x50;
    first[1] = 0x4b;
    const second = new Uint8Array(600_000);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(first);
        controller.enqueue(second);
        controller.close();
      },
    });
    const fetchImpl = vi.fn(async () =>
      new Response(stream, {
        status: 200,
        headers: { 'content-length': '16' },
      }),
    );
    await expect(fetchSavedDocx('1', fetchImpl, origin)).resolves.toEqual({
      error: 'too-large',
    });
  });

  it('fails closed when the response exposes no body stream', async () => {
    const fetchImpl = vi.fn(async () =>
      ({
        status: 200,
        headers: { get: () => null },
        body: null,
        arrayBuffer: async () => new Uint8Array([0x50, 0x4b, 0x03, 0x04]).buffer,
      }) as unknown as Response,
    );
    await expect(fetchSavedDocx('1', fetchImpl, origin)).resolves.toEqual({
      error: 'too-large',
    });
  });

  it('rejects an invalid id and maps network failures without exposing values', async () => {
    const fetchImpl = vi.fn();
    await expect(fetchSavedDocx('bad-id', fetchImpl, origin)).resolves.toEqual({ error: 'network' });
    expect(fetchImpl).not.toHaveBeenCalled();
    await expect(
      fetchSavedDocx('1', vi.fn(async () => { throw new Error('cookie-secret'); }), origin),
    ).resolves.toEqual({ error: 'network' });
  });

  it('times out a fetch implementation that never settles', async () => {
    vi.useFakeTimers();
    try {
      const pending = fetchSavedDocx(
        '1',
        vi.fn(() => new Promise<Response>(() => undefined)),
        origin,
      );
      await vi.advanceTimersByTimeAsync(10_000);
      await expect(pending).resolves.toEqual({ error: 'timeout' });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('discoverSavedDocxUrl（A29：优先页面自身鉴权下载链接）', () => {
  const origin = 'http://oa.example:8089';
  const goodBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04]);
  const response = (body: Uint8Array, status = 200): Response =>
    new Response(body.slice().buffer as ArrayBuffer, { status });
  const authLink = (fileId: string): string =>
    `${origin}/weaver/weaver.file.FileDownload?fileid=${fileId}&download=1&authStr=abc&authSignatureStr=def&requestid=254476&moudleFrom=workflow`;

  type AnchorStub = { getAttribute: (name: string) => string | null };
  const anchor = (href: string | null): AnchorStub => ({
    getAttribute: (name: string) => (name === 'href' ? href : null),
  });
  const docWithAnchors = (
    anchors: readonly AnchorStub[],
    frames: readonly FrameStub[] = [],
    docOrigin = origin,
  ): Document =>
    ({
      querySelectorAll: (selector: string) =>
        (selector === 'a[href]' ? anchors : frames) as unknown as NodeListOf<
          HTMLIFrameElement
        >,
      defaultView: { location: { origin: docOrigin } },
    }) as unknown as Document;

  it('取页面第一个合格链接并保留鉴权参数', () => {
    const doc = docWithAnchors([anchor(authLink('559825'))]);
    expect(discoverSavedDocxUrl(doc)).toBe(authLink('559825'));
  });

  it('拒绝跨源、错误路径与无 fileid 的链接', () => {
    const doc = docWithAnchors([
      anchor('http://evil.example/weaver/weaver.file.FileDownload?fileid=1'),
      anchor(`${origin}/weaver/other.FileDownload?fileid=1`),
      anchor(`${origin}/weaver/weaver.file.FileDownload?download=1`),
      anchor(null),
    ]);
    expect(discoverSavedDocxUrl(doc)).toBeUndefined();
  });

  it('多候选时优先 fileid 与编辑器 iframe 一致者；无匹配且不唯一则回退 undefined', () => {
    const doc = docWithAnchors(
      [anchor(authLink('111')), anchor(authLink('559825'))],
      [iframe(`${origin}/docs/e9/weboffice_wps.jsp?fileid=559825`)],
    );
    expect(discoverSavedDocxUrl(doc)).toBe(authLink('559825'));
    const single = docWithAnchors([anchor(authLink('222'))]);
    expect(discoverSavedDocxUrl(single)).toBe(authLink('222'));
    const noEditor = docWithAnchors([
      anchor(authLink('111')),
      anchor(authLink('222')),
    ]);
    expect(discoverSavedDocxUrl(noEditor)).toBeUndefined();
  });

  it('不采用 fileid 与编辑器不一致的唯一链接（可能是附件）', () => {
    const mismatched = docWithAnchors(
      [anchor(authLink('222'))],
      [iframe(`${origin}/docs/e9/weboffice_wps.jsp?fileid=111`)],
    );
    expect(discoverSavedDocxUrl(mismatched)).toBeUndefined();
  });

  it('fetchSavedDocx 使用页面链接加击穿参数请求，鉴权参数原样保留', async () => {
    const fetchImpl = vi.fn(async () => response(goodBytes));
    await expect(
      fetchSavedDocx(authLink('559825'), fetchImpl, origin),
    ).resolves.toEqual(goodBytes);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [calledUrl, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(calledUrl.startsWith(authLink('559825'))).toBe(true);
    expect(calledUrl).toContain('drfresh=');
    expect(calledUrl).toContain('authSignatureStr=def');
    expect(init.cache).toBe('no-store');
  });

  it('击穿参数请求失败时回退原始链接重试一次', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(response(new Uint8Array([1]), 500))
      .mockResolvedValueOnce(response(goodBytes));
    await expect(
      fetchSavedDocx(authLink('559825'), fetchImpl, origin),
    ).resolves.toEqual(goodBytes);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const [secondUrl] = fetchImpl.mock.calls[1] as unknown as [string, RequestInit];
    expect(secondUrl).toBe(authLink('559825'));
  });
});
