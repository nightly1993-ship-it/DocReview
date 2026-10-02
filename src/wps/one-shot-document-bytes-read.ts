import type { ParagraphMetrics } from '../layout/values';

/** A bounded paragraph identity supplied by the WPS paragraph probe. */
export interface DocumentBytesParagraphSpan {
  index: number;
  start?: number;
  end?: number;
  /** Existing WPS prefix; it is never returned by the injected probe. */
  prefix: string;
}

/** Formatting extracted in MAIN from one matched OOXML paragraph. */
export type DocumentBytesParagraphMetrics = Pick<
  ParagraphMetrics,
  | 'fontName'
  | 'size'
  | 'alignment'
  | 'firstLineIndent'
  | 'lineSpacing'
> & {
  index: number;
  start?: number;
  end?: number;
};

export interface OneShotDocumentBytesReadOutcome {
  ok: true;
  /** True only when a PK archive yielded at least one font field. */
  zipResolved: boolean;
  paragraphs: readonly DocumentBytesParagraphMetrics[];
}

/**
 * Read bounded formatting from same-origin document resources already visible
 * to the WPS frame. The function is serialized into MAIN, so every helper is
 * intentionally local and no module binding is referenced at runtime.
 *
 * It never returns document XML/text. Only fields parsed from an OOXML
 * paragraph that starts with a caller-supplied bounded prefix are returned.
 */
export async function executeOneShotDocumentBytesRead(
  spans: readonly DocumentBytesParagraphSpan[],
): Promise<OneShotDocumentBytesReadOutcome> {
  const runtime = globalThis as {
    location?: { origin?: unknown; href?: unknown };
    performance?: {
      getEntriesByType?: (type: string) => unknown;
    };
    fetch?: (
      input: string,
      init?: {
        credentials?: 'include';
        redirect?: 'error';
      },
    ) => Promise<unknown>;
    DecompressionStream?: new (format: string) => {
      readable: unknown;
      writable: unknown;
    };
    Blob?: new (parts?: readonly unknown[]) => {
      stream: () => unknown;
    };
    Response?: new (body?: unknown) => {
      arrayBuffer: () => Promise<ArrayBuffer>;
    };
    TextDecoder?: new () => { decode: (input?: ArrayBuffer | Uint8Array) => string };
  };

  const maxSpans = 8;
  const maxResourceEntries = 20;
  const maxFetches = 3;
  const maxArchiveBytes = 2_000_000;
  const maxMarkupCharacters = 16_000;
  const origin =
    typeof runtime.location?.origin === 'string'
      ? runtime.location.origin
      : '';
  const href =
    typeof runtime.location?.href === 'string'
      ? runtime.location.href
      : undefined;

  const isObjectLike = (value: unknown): boolean =>
    value !== null && (typeof value === 'object' || typeof value === 'function');

  const validSpans: DocumentBytesParagraphSpan[] = [];
  if (Array.isArray(spans)) {
    for (const candidate of spans) {
      if (validSpans.length >= maxSpans) break;
      if (candidate === null || typeof candidate !== 'object') continue;
      const index = (candidate as { index?: unknown }).index;
      const prefix = (candidate as { prefix?: unknown }).prefix;
      const start = (candidate as { start?: unknown }).start;
      const end = (candidate as { end?: unknown }).end;
      if (
        !Number.isSafeInteger(index) ||
        (index as number) < 0 ||
        typeof prefix !== 'string' ||
        prefix.length === 0 ||
        prefix.length > 24 ||
        /[\r\n]/u.test(prefix)
      ) {
        continue;
      }
      if (
        start !== undefined &&
        (!Number.isSafeInteger(start) || (start as number) < 0)
      ) {
        continue;
      }
      if (
        end !== undefined &&
        (!Number.isSafeInteger(end) || (end as number) < 0)
      ) {
        continue;
      }
      validSpans.push({
        index: index as number,
        prefix,
        ...(start !== undefined ? { start: start as number } : {}),
        ...(end !== undefined ? { end: end as number } : {}),
      });
    }
  }

  const parseUrl = (value: unknown): URL | null => {
    if (typeof value !== 'string' || value.length === 0 || origin.length === 0) {
      return null;
    }
    try {
      const url = new URL(value, href);
      return url.origin === origin ? url : null;
    } catch {
      return null;
    }
  };

  const shouldConsiderPath = (url: URL): boolean => {
    const pathname = url.pathname;
    // Do not turn the probe into a static asset crawler. Query strings do not
    // affect this path test because pathname excludes them.
    if (
      /\.(?:html?|js|mjs|css|png|jpe?g|gif|svg|ico|webp|woff2?|ttf|map|wasm|json|bin|br|gz)$/iu.test(
        pathname,
      )
    ) {
      return false;
    }
    return (
      /\.(?:docx|dotx|wps)$/iu.test(pathname) ||
      /document|download|filecontent|office/iu.test(pathname)
    );
  };

  const resourceUrls: string[] = [];
  const seenUrls = new Set<string>();
  let inspectedResourceEntries = 0;
  const addResourceEntries = (entries: unknown): void => {
    if (!Array.isArray(entries)) return;
    for (const entry of entries) {
      if (inspectedResourceEntries >= maxResourceEntries) break;
      inspectedResourceEntries += 1;
      if (!isObjectLike(entry)) continue;
      let name: unknown;
      try {
        const performanceEntry = entry as { name?: unknown; url?: unknown };
        name = performanceEntry.name ?? performanceEntry.url;
      } catch {
        name = undefined;
      }
      const url = parseUrl(name);
      if (url === null || !shouldConsiderPath(url)) continue;
      if (seenUrls.has(url.href)) continue;
      seenUrls.add(url.href);
      resourceUrls.push(url.href);
    }
  };

  try {
    const performanceObject = runtime.performance;
    if (
      performanceObject !== undefined &&
      performanceObject !== null &&
      typeof performanceObject === 'object'
    ) {
      let resources: unknown;
      try {
        resources = performanceObject.getEntriesByType?.('resource');
      } catch {
        resources = undefined;
      }
      addResourceEntries(resources);
      if (inspectedResourceEntries < maxResourceEntries) {
        let navigation: unknown;
        try {
          navigation = performanceObject.getEntriesByType?.('navigation');
        } catch {
          navigation = undefined;
        }
        addResourceEntries(navigation);
      }
    }
  } catch {
    // Performance is optional; an unavailable list simply yields zip=0.
  }

  const readUint16 = (bytes: Uint8Array, offset: number): number =>
    offset + 2 <= bytes.length
      ? bytes[offset]! | (bytes[offset + 1]! << 8)
      : -1;
  const readUint32 = (bytes: Uint8Array, offset: number): number => {
    if (offset + 4 > bytes.length) return -1;
    return (
      bytes[offset]! |
      (bytes[offset + 1]! << 8) |
      (bytes[offset + 2]! << 16) |
      (bytes[offset + 3]! * 0x1000000)
    );
  };

  const decodeBytes = (bytes: Uint8Array): string => {
    const Decoder = runtime.TextDecoder;
    if (typeof Decoder !== 'function') return '';
    try {
      // UTF-8 needs at most four bytes per code point. The slice keeps the
      // untrusted XML bounded before decoding while retaining 16k characters.
      return new Decoder().decode(bytes.slice(0, maxMarkupCharacters * 4)).slice(
        0,
        maxMarkupCharacters,
      );
    } catch {
      return '';
    }
  };

  const inflateRaw = async (bytes: Uint8Array): Promise<Uint8Array | null> => {
    const Decompressor = runtime.DecompressionStream;
    const BlobConstructor = runtime.Blob;
    const ResponseConstructor = runtime.Response;
    if (
      typeof Decompressor !== 'function' ||
      typeof BlobConstructor !== 'function' ||
      typeof ResponseConstructor !== 'function'
    ) {
      return null;
    }
    try {
      const compressed = new BlobConstructor([bytes]);
      const stream = compressed.stream();
      if (!isObjectLike(stream)) return null;
      const decompressedStream = (
        stream as {
          pipeThrough?: (transform: unknown) => unknown;
        }
      ).pipeThrough?.(new Decompressor('deflate-raw'));
      if (!isObjectLike(decompressedStream)) return null;
      const output = await new ResponseConstructor(decompressedStream).arrayBuffer();
      if (output.byteLength > maxArchiveBytes) return null;
      return new Uint8Array(output);
    } catch {
      return null;
    }
  };

  const readZipFiles = async (
    archive: Uint8Array,
  ): Promise<{ document: string; styles: string } | null> => {
    if (
      archive.length < 4 ||
      archive[0] !== 0x50 ||
      archive[1] !== 0x4b ||
      archive[2] !== 0x03 ||
      archive[3] !== 0x04
    ) {
      return null;
    }
    let offset = 0;
    let document = '';
    let styles = '';
    const Decoder = runtime.TextDecoder;
    if (typeof Decoder !== 'function') return null;
    let entries = 0;
    while (offset + 30 <= archive.length && entries < 64) {
      const signature = readUint32(archive, offset);
      if (signature !== 0x04034b50) break;
      const flags = readUint16(archive, offset + 6);
      const method = readUint16(archive, offset + 8);
      const compressedSize = readUint32(archive, offset + 18);
      const uncompressedSize = readUint32(archive, offset + 22);
      const nameLength = readUint16(archive, offset + 26);
      const extraLength = readUint16(archive, offset + 28);
      if (
        flags < 0 ||
        method < 0 ||
        compressedSize < 0 ||
        uncompressedSize < 0 ||
        nameLength < 0 ||
        extraLength < 0
      ) {
        break;
      }
      const dataOffset = offset + 30 + nameLength + extraLength;
      if (
        dataOffset < offset ||
        dataOffset > archive.length ||
        compressedSize > archive.length - dataOffset
      ) {
        break;
      }
      let name = '';
      try {
        name = new Decoder().decode(
          archive.slice(offset + 30, offset + 30 + nameLength),
        );
      } catch {
        // Keep the empty name when decoding a malformed entry name.
      }
      const isWanted = name === 'word/document.xml' || name === 'word/styles.xml';
      if (isWanted && (flags & 0x08) === 0) {
        const compressed = archive.slice(
          dataOffset,
          dataOffset + compressedSize,
        );
        let content: Uint8Array | null = null;
        if (method === 0) {
          content = compressed;
        } else if (method === 8) {
          content = await inflateRaw(compressed);
        }
        if (content !== null) {
          // A corrupt header must not make the probe consume an unbounded
          // result. The archive itself is already capped at 2 MB.
          if (uncompressedSize === 0 || content.length <= Math.max(uncompressedSize, maxArchiveBytes)) {
            const markup = decodeBytes(content);
            if (name === 'word/document.xml') document = markup;
            else styles = markup;
          }
        }
      }
      offset = dataOffset + compressedSize;
      entries += 1;
    }
    if (document.length === 0) return null;
    return { document, styles };
  };

  const decodeXmlEntities = (value: string): string =>
    value
      .replace(/&lt;/gu, '<')
      .replace(/&gt;/gu, '>')
      .replace(/&quot;/gu, '"')
      .replace(/&apos;/gu, "'")
      .replace(/&amp;/gu, '&')
      .replace(/&#x([0-9a-f]{1,6});/giu, (_all, hex: string) => {
        const code = Number.parseInt(hex, 16);
        return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
      })
      .replace(/&#([0-9]{1,7});/gu, (_all, digits: string) => {
        const code = Number.parseInt(digits, 10);
        return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
      });

  const readAttribute = (markup: string, localName: string): string | undefined => {
    const escaped = localName.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
    const match = new RegExp(
      `\\b(?:[A-Za-z_][\\w.-]*:)?${escaped}\\s*=\\s*["']([^"']{1,128})["']`,
      'iu',
    ).exec(markup);
    return match?.[1];
  };

  type FormatFields = {
    fontName?: string;
    size?: number;
    alignment?: number;
    firstLineIndent?: number;
    lineSpacing?: number;
  };
  const parseNumber = (value: string | undefined): number | undefined => {
    if (value === undefined || value.length > 32) return undefined;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  };
  const parseFormatFields = (markup: string): FormatFields => {
    const fields: FormatFields = {};
    const eastAsia = readAttribute(markup, 'eastAsia');
    const ascii = readAttribute(markup, 'ascii');
    const fontName = (eastAsia ?? ascii)?.trim();
    if (fontName !== undefined && fontName.length > 0 && fontName.length <= 64) {
      fields.fontName = fontName;
    }

    const sizeElement =
      /<(?:[A-Za-z_][\w.-]*:)?sz\b[^>]*>/iu.exec(markup)?.[0];
    const sizeCsElement =
      /<(?:[A-Za-z_][\w.-]*:)?szCs\b[^>]*>/iu.exec(markup)?.[0];
    const halfPoints =
      readAttribute(sizeElement ?? '', 'val') ??
      readAttribute(sizeCsElement ?? '', 'val');
    const parsedHalfPoints = parseNumber(halfPoints);
    if (parsedHalfPoints !== undefined && parsedHalfPoints >= 0) {
      fields.size = parsedHalfPoints / 2;
    }

    const justificationElement =
      /<(?:[A-Za-z_][\w.-]*:)?jc\b[^>]*>/iu.exec(markup)?.[0];
    const justification = readAttribute(
      justificationElement ?? '',
      'val',
    )?.toLowerCase();
    const alignmentValues: Record<string, number> = {
      left: 0,
      center: 1,
      right: 2,
      both: 3,
      distribute: 3,
    };
    if (justification !== undefined) {
      const value = alignmentValues[justification];
      if (value !== undefined) fields.alignment = value;
    }

    const firstLineChars = readAttribute(markup, 'firstLineChars');
    const parsedChars = parseNumber(firstLineChars);
    if (parsedChars !== undefined) fields.firstLineIndent = parsedChars / 100;

    const line = readAttribute(markup, 'line');
    const parsedLine = parseNumber(line);
    if (parsedLine !== undefined) fields.lineSpacing = parsedLine / 20;
    return fields;
  };

  const mergeFields = (base: FormatFields, fallback: FormatFields): FormatFields => ({
    fontName: base.fontName ?? fallback.fontName,
    size: base.size ?? fallback.size,
    alignment: base.alignment ?? fallback.alignment,
    firstLineIndent: base.firstLineIndent ?? fallback.firstLineIndent,
    lineSpacing: base.lineSpacing ?? fallback.lineSpacing,
  });

  const readStyleFields = (stylesMarkup: string): Map<string, FormatFields> => {
    const styles = new Map<string, FormatFields>();
    const stylePattern = /<(?:[A-Za-z_][\w.-]*:)?style\b[^>]*>[\s\S]*?<\/(?:[A-Za-z_][\w.-]*:)?style\s*>/giu;
    let match: RegExpExecArray | null;
    while ((match = stylePattern.exec(stylesMarkup)) !== null && styles.size < 64) {
      const block = match[0];
      const styleId = readAttribute(block, 'styleId');
      if (styleId === undefined || styleId.length === 0 || styleId.length > 64) continue;
      styles.set(styleId, parseFormatFields(block));
    }
    return styles;
  };

  const readParagraphs = (
    documentMarkup: string,
    stylesMarkup: string,
  ): { paragraphs: Array<FormatFields & { text: string }>; fontFieldsExtracted: boolean } => {
    const styleFields = readStyleFields(stylesMarkup);
    const paragraphPattern = /<(?:[A-Za-z_][\w.-]*:)?p\b[^>]*>[\s\S]*?<\/(?:[A-Za-z_][\w.-]*:)?p\s*>/giu;
    const paragraphs: Array<FormatFields & { text: string }> = [];
    let fontFieldsExtracted = false;
    let match: RegExpExecArray | null;
    while (
      paragraphs.length < maxSpans &&
      (match = paragraphPattern.exec(documentMarkup)) !== null
    ) {
      const block = match[0];
      const text = decodeXmlEntities(
        block
          .replace(/<!--[\s\S]*?-->/gu, '')
          .replace(/<[^>]*>/gu, '')
          .replace(/[\r\n]/gu, '')
          .trim(),
      ).slice(0, maxMarkupCharacters);
      if (text.length === 0) continue;
      const direct = parseFormatFields(block);
      const styleId = readAttribute(
        /<(?:[A-Za-z_][\w.-]*:)?pStyle\b[^>]*>/iu.exec(block)?.[0] ?? '',
        'val',
      );
      const fields =
        styleId === undefined
          ? direct
          : mergeFields(direct, styleFields.get(styleId) ?? {});
      if (fields.fontName !== undefined || fields.size !== undefined) {
        fontFieldsExtracted = true;
      }
      paragraphs.push({ text, ...fields });
    }
    return { paragraphs, fontFieldsExtracted };
  };

  const matches: DocumentBytesParagraphMetrics[] = [];
  const usedXmlParagraphs = new Set<number>();
  let zipResolved = false;
  const fetchFunction = runtime.fetch;
  if (validSpans.length === 0 || typeof fetchFunction !== 'function') {
    return { ok: true, zipResolved: false, paragraphs: [] };
  }

  let fetches = 0;
  for (const resourceUrl of resourceUrls) {
    if (fetches >= maxFetches) break;
    fetches += 1;
    let response: unknown;
    try {
      response = await fetchFunction(resourceUrl, {
        credentials: 'include',
        redirect: 'error',
      });
    } catch {
      continue;
    }
    if (!isObjectLike(response)) continue;
    let responseOk = true;
    try {
      if ((response as { ok?: unknown }).ok === false) responseOk = false;
    } catch {
      responseOk = false;
    }
    if (!responseOk) continue;
    let contentLength: unknown;
    try {
      contentLength = (response as { headers?: { get?: (key: string) => unknown } }).headers?.get?.(
        'content-length',
      );
    } catch {
      contentLength = undefined;
    }
    const declaredLength =
      typeof contentLength === 'string' ? Number(contentLength) : undefined;
    if (
      declaredLength !== undefined &&
      Number.isFinite(declaredLength) &&
      declaredLength > maxArchiveBytes
    ) {
      continue;
    }
    let body: ArrayBuffer;
    try {
      const arrayBuffer = (response as { arrayBuffer?: unknown }).arrayBuffer;
      if (typeof arrayBuffer !== 'function') continue;
      body = await (arrayBuffer as () => Promise<ArrayBuffer>).call(response);
    } catch {
      continue;
    }
    if (!(body instanceof ArrayBuffer) || body.byteLength > maxArchiveBytes) {
      continue;
    }
    const archive = new Uint8Array(body);
    const files = await readZipFiles(archive);
    if (files === null) continue;
    const parsed = readParagraphs(files.document, files.styles);
    if (parsed.fontFieldsExtracted) zipResolved = true;
    for (let spanIndex = 0; spanIndex < validSpans.length; spanIndex += 1) {
      const span = validSpans[spanIndex]!;
      if (matches.some((item) => item.index === span.index)) continue;
      let xmlIndex = -1;
      for (let candidateIndex = 0; candidateIndex < parsed.paragraphs.length; candidateIndex += 1) {
        const candidate = parsed.paragraphs[candidateIndex]!;
        if (
          !usedXmlParagraphs.has(candidateIndex) &&
          candidate.text.startsWith(span.prefix)
        ) {
          xmlIndex = candidateIndex;
          break;
        }
      }
      if (xmlIndex < 0) continue;
      usedXmlParagraphs.add(xmlIndex);
      const candidate = parsed.paragraphs[xmlIndex]!;
      matches.push({
        index: span.index,
        ...(span.start !== undefined ? { start: span.start } : {}),
        ...(span.end !== undefined ? { end: span.end } : {}),
        ...(candidate.fontName !== undefined
          ? { fontName: candidate.fontName }
          : {}),
        ...(candidate.size !== undefined ? { size: candidate.size } : {}),
        ...(candidate.alignment !== undefined
          ? { alignment: candidate.alignment }
          : {}),
        ...(candidate.firstLineIndent !== undefined
          ? { firstLineIndent: candidate.firstLineIndent }
          : {}),
        ...(candidate.lineSpacing !== undefined
          ? { lineSpacing: candidate.lineSpacing }
          : {}),
      });
    }
    if (matches.length >= validSpans.length) break;
  }

  return { ok: true, zipResolved, paragraphs: matches };
}
