const MAX_IFRAMES = 20;
const MAX_DISCOVERY_DEPTH = 4;
const MAX_FILE_ID_LENGTH = 64;
const MAX_ARCHIVE_BYTES = 2_000_000;
const FETCH_TIMEOUT_MS = 10_000;
/** Bounded length for a page-provided download URL (fileid + auth params). */
const MAX_DOWNLOAD_URL_LENGTH = 512;
/** Exact OA download path a page-provided link must use (no prefix games). */
const OA_DOWNLOAD_PATH = '/weaver/weaver.file.FileDownload';

export type SavedDocxFetchError =
  | 'timeout'
  | 'too-large'
  | 'not-docx'
  | `http-${number}`
  | 'network';

export type FetchLike = (
  input: string | URL,
  init?: RequestInit,
) => Promise<Response>;

function validFileId(value: string | null): string | undefined {
  if (
    value === null ||
    value.length === 0 ||
    value.length > MAX_FILE_ID_LENGTH ||
    !/^[A-Za-z0-9]+$/u.test(value)
  ) {
    return undefined;
  }
  return value;
}

/**
 * Finds the bounded OA file id by scanning iframe URLs and same-origin child
 * documents. A specific WebOffice URL wins over a generic fileid, and either
 * wins over the router's docFieldId fallback.
 */
export function discoverFileId(doc: Document): string | undefined {
  let fallbackFileId: string | undefined;
  let fallbackDocFieldId: string | undefined;
  let inspectedIframes = 0;
  const visitedDocuments = new Set<Document>();

  const visit = (current: Document, depth: number): string | undefined => {
    if (depth > MAX_DISCOVERY_DEPTH || visitedDocuments.has(current)) {
      return undefined;
    }
    visitedDocuments.add(current);

    const baseUrl =
      typeof current.baseURI === 'string' && current.baseURI.length > 0
        ? current.baseURI
        : 'http://localhost/';
    const frames = current.querySelectorAll('iframe');
    const framesToInspect = Math.min(
      frames.length,
      MAX_IFRAMES - inspectedIframes,
    );
    const inspectedFrames: HTMLIFrameElement[] = [];

    for (let index = 0; index < framesToInspect; index += 1) {
      const frame = frames[index];
      if (frame === undefined) continue;
      inspectedIframes += 1;
      inspectedFrames.push(frame);
      const source = frame.getAttribute('src');
      if (source === null || source.length === 0) continue;

      let parsed: URL;
      try {
        parsed = new URL(source, baseUrl);
      } catch {
        continue;
      }

      const fileId = validFileId(parsed.searchParams.get('fileid'));
      if (fileId !== undefined) {
        if (parsed.pathname.startsWith('/docs/e9/weboffice_wps')) {
          return fileId;
        }
        fallbackFileId ??= fileId;
      }
      fallbackDocFieldId ??= validFileId(
        parsed.searchParams.get('docFieldId'),
      );
    }

    if (
      depth >= MAX_DISCOVERY_DEPTH ||
      inspectedIframes >= MAX_IFRAMES
    ) {
      return undefined;
    }
    for (const frame of inspectedFrames) {
      let childDocument: Document | null | undefined;
      try {
        childDocument = frame.contentDocument;
      } catch {
        continue;
      }
      if (
        childDocument === null ||
        childDocument === undefined ||
        visitedDocuments.has(childDocument)
      ) {
        continue;
      }
      const found = visit(childDocument, depth + 1);
      if (found !== undefined) return found;
    }
    return undefined;
  };

  const preferred = visit(doc, 0);
  return preferred ?? fallbackFileId ?? fallbackDocFieldId;
}

function timeoutError(): Error {
  const error = new Error('timeout');
  error.name = 'DocReviewTimeout';
  return error;
}

/**
 * Validates a page-provided FileDownload href: same origin, the exact OA
 * download path, a well-formed fileid, and a bounded total length. Anything
 * else (cross-origin, rewritten path, oversized) is rejected — the link is
 * only reused when it is byte-for-byte the endpoint the page itself uses.
 */
function validDownloadUrl(rawHref: string, origin: string): string | undefined {
  if (rawHref.length === 0 || rawHref.length > MAX_DOWNLOAD_URL_LENGTH) {
    return undefined;
  }
  let parsed: URL;
  try {
    parsed = new URL(rawHref, origin);
  } catch {
    return undefined;
  }
  if (parsed.origin !== new URL(origin).origin) return undefined;
  if (parsed.pathname !== OA_DOWNLOAD_PATH) return undefined;
  if (validFileId(parsed.searchParams.get('fileid')) === undefined) return undefined;
  return parsed.href;
}

/**
 * Finds the OA page's own FileDownload link (with its server-signed auth
 * params: authStr/authSignatureStr/requestid/moudleFrom…). A bare
 * `?fileid=` request resolves to the version at document-open time; only the
 * page's authenticated link returns the CURRENT saved version (2026-09-15
 * A29: fresh documents also stayed stale until the auth context was used).
 * Scans anchors in the page and same-origin child documents, bounded by the
 * same iframe/depth caps as fileid discovery. Returns undefined when no
 * qualifying link exists; callers fall back to the legacy fileid request.
 */
export function discoverSavedDocxUrl(doc: Document): string | undefined {
  const origin =
    typeof doc.defaultView?.location?.origin === 'string' &&
    doc.defaultView.location.origin.length > 0
      ? doc.defaultView.location.origin
      : 'http://localhost/';
  let inspectedIframes = 0;
  const visitedDocuments = new Set<Document>();
  const candidates: string[] = [];
  const visit = (current: Document, depth: number): void => {
    if (depth > MAX_DISCOVERY_DEPTH || visitedDocuments.has(current)) {
      return;
    }
    visitedDocuments.add(current);
    for (const anchor of current.querySelectorAll('a[href]')) {
      const href = anchor.getAttribute('href');
      if (href === null || href.length === 0) continue;
      const validated = validDownloadUrl(href, origin);
      if (validated !== undefined && !candidates.includes(validated)) {
        candidates.push(validated);
      }
    }
    if (depth >= MAX_DISCOVERY_DEPTH) return;
    const frames = current.querySelectorAll('iframe');
    const framesToInspect = Math.min(
      frames.length,
      MAX_IFRAMES - inspectedIframes,
    );
    for (let index = 0; index < framesToInspect; index += 1) {
      const frame = frames[index];
      if (frame === undefined) continue;
      inspectedIframes += 1;
      let childDocument: Document | null | undefined;
      try {
        childDocument = frame.contentDocument;
      } catch {
        continue;
      }
      if (childDocument === null || childDocument === undefined) continue;
      visit(childDocument, depth + 1);
    }
  };
  visit(doc, 0);
  if (candidates.length === 0) return undefined;
  // 页面上可能同时存在附件等其他文件的下载链接：取 fileid 与编辑器 iframe
  // 一致的候选。已知编辑器 fileid 却没有一致的候选时一律回退旧通道（读旧
  // 版本比读错文件安全），唯一候选也不例外——它可能是附件；A29 记录只证实
  // 页面链接带鉴权参数能取到当前版本，没有“保存后换号”的证据。只有取不到
  // 编辑器 fileid 时才沿用唯一候选。
  const editorFileId = discoverFileId(doc);
  if (editorFileId !== undefined) {
    for (const candidate of candidates) {
      try {
        if (
          new URL(candidate, origin).searchParams.get('fileid') === editorFileId
        ) {
          return candidate;
        }
      } catch {
        continue;
      }
    }
    return undefined;
  }
  if (candidates.length === 1) return candidates[0];
  return undefined;
}

type CappedBodyRead =
  | { ok: true; bytes: Uint8Array }
  | { ok: false; overflow: true };

/**
 * Streams the response body incrementally and never buffers more than `cap`
 * bytes. Overflow cancels the reader and reports overflow without retaining
 * the excess. Without a usable body stream the read fails closed: the
 * Content-Length pre-check alone cannot bound a lying or absent length.
 */
async function readBodyUpToCap(
  response: { body: ReadableStream<Uint8Array> | null },
  cap: number,
): Promise<CappedBodyRead> {
  const stream = response.body;
  if (stream === null || typeof stream.getReader !== 'function') {
    return { ok: false, overflow: true };
  }
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > cap) return { ok: false, overflow: true };
      chunks.push(value);
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // Stream already closed.
    }
  }
  const bytes = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes };
}

/**
 * Downloads the already-saved OA file using the page's cookie-bearing fetch.
 * Accepts either the page's own authenticated FileDownload URL (preferred;
 * resolves the current saved version) or a bare fileid (legacy fallback that
 * resolves the version at document-open time). The function never logs or
 * returns the file id, cookie, URL, or response body; callers receive only
 * bounded bytes or a small machine error code.
 */
export async function fetchSavedDocx(
  fileIdOrUrl: string,
  fetchImpl: FetchLike,
  origin: string,
): Promise<Uint8Array | { error: SavedDocxFetchError }> {
  const validatedUrl = validDownloadUrl(fileIdOrUrl, origin);
  const validated =
    validatedUrl !== undefined ? validatedUrl : validFileId(fileIdOrUrl);
  if (validated === undefined) return { error: 'network' };
  let url: string;
  try {
    const base = new URL(origin);
    url =
      validatedUrl !== undefined
        ? validatedUrl
        : new URL(
            `/weaver/weaver.file.FileDownload?fileid=${encodeURIComponent(validated)}`,
            base.origin,
          ).href;
  } catch {
    return { error: 'network' };
  }

  // 页面提供的鉴权链接可能被同 URL 代理/服务端缓存命中旧版本：首次请求附
  // 一个惰性参数改变缓存键（服务端通常忽略未知参数）；仅当该请求失败
  // （网络/HTTP/非 docx）时才用原始链接重试一次。裸 fileid 回退路径不变。
  const withBustParam = (url: string): string => {
    try {
      const busted = new URL(url);
      busted.searchParams.set('drfresh', Date.now().toString(36));
      return busted.href;
    } catch {
      return url;
    }
  };
  const requestOnce = async (
    target: string,
  ): Promise<Uint8Array | { error: SavedDocxFetchError }> => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const waitFor = <T>(promise: Promise<T>): Promise<T> =>
      new Promise<T>((resolve, reject) => {
        const timeout = setTimeout(() => {
          controller.abort();
          reject(timeoutError());
        }, FETCH_TIMEOUT_MS);
        timer = timeout;
        promise.then(
          (value) => {
            clearTimeout(timeout);
            if (timer === timeout) timer = undefined;
            resolve(value);
          },
          (error: unknown) => {
            clearTimeout(timeout);
            if (timer === timeout) timer = undefined;
            reject(error);
          },
        );
      });
    try {
      let response: Response;
      try {
        response = await waitFor(
          Promise.resolve(
            fetchImpl(target, {
              credentials: 'include',
              redirect: 'error',
              signal: controller.signal,
              // 同一 fileid 的 URL 固定不变：不禁用缓存时浏览器可能按启发式
              // 缓存返回旧文件，编号回退就会读到保存前的副本
              // （2026-09-15 用户清除格式后检查结果不变的真实反馈）。
              // no-store 不改变 URL 与参数面。
              cache: 'no-store',
            }),
          ),
        );
      } catch (error) {
        if (error instanceof Error && error.name === 'DocReviewTimeout') {
          return { error: 'timeout' };
        }
        return { error: 'network' };
      }
      if (
        !Number.isInteger(response.status) ||
        response.status < 100 ||
        response.status >= 600
      ) {
        return { error: 'network' };
      }
      if (response.status < 200 || response.status >= 300) {
        return { error: `http-${response.status}` };
      }
      let declaredLength: string | null;
      try {
        declaredLength = response.headers?.get('content-length') ?? null;
      } catch {
        return { error: 'network' };
      }
      if (declaredLength !== null) {
        const parsedLength = Number(declaredLength);
        if (Number.isFinite(parsedLength) && parsedLength > MAX_ARCHIVE_BYTES) {
          return { error: 'too-large' };
        }
      }
      // 流式读取，越界立即中止：不在内存里先完整缓冲再检查。
      let capped: CappedBodyRead;
      try {
        capped = await waitFor(readBodyUpToCap(response, MAX_ARCHIVE_BYTES));
      } catch (error) {
        if (error instanceof Error && error.name === 'DocReviewTimeout') {
          return { error: 'timeout' };
        }
        return { error: 'network' };
      }
      if (!capped.ok) return { error: 'too-large' };
      const bytes = capped.bytes;
      if (
        bytes.length < 4 ||
        bytes[0] !== 0x50 ||
        bytes[1] !== 0x4b ||
        bytes[2] === 0x07
      ) {
        return { error: 'not-docx' };
      }
      return bytes;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      controller.abort();
    }
  };
  if (validatedUrl !== undefined) {
    const primary = await requestOnce(withBustParam(validatedUrl));
    if (!('error' in primary)) return primary;
    if (primary.error === 'too-large') return primary;
    const fallback = await requestOnce(validatedUrl);
    if (!('error' in fallback)) return fallback;
    return primary;
  }
  return await requestOnce(url);
}

export const SAVED_DOCX_LIMITS = {
  maxArchiveBytes: MAX_ARCHIVE_BYTES,
  maxDepth: MAX_DISCOVERY_DEPTH,
  maxIframes: MAX_IFRAMES,
  timeoutMs: FETCH_TIMEOUT_MS,
} as const;
