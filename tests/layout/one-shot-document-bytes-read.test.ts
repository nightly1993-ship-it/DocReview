import { describe, expect, it, vi } from 'vitest';

import { executeOneShotDocumentBytesRead } from '../../src/wps/one-shot-document-bytes-read';

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  const output = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}

function storeZip(files: readonly { name: string; content: string }[]): ArrayBuffer {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let localOffset = 0;
  for (const file of files) {
    const name = encoder.encode(file.name);
    const content = encoder.encode(file.content);
    const local = new Uint8Array(30 + name.length + content.length);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(8, 0, true);
    localView.setUint32(18, content.length, true);
    localView.setUint32(22, content.length, true);
    localView.setUint16(26, name.length, true);
    local.set(name, 30);
    local.set(content, 30 + name.length);
    localParts.push(local);

    const central = new Uint8Array(46 + name.length);
    const centralView = new DataView(central.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint32(20, content.length, true);
    centralView.setUint32(24, content.length, true);
    centralView.setUint16(28, name.length, true);
    centralView.setUint32(42, localOffset, true);
    central.set(name, 46);
    centralParts.push(central);
    localOffset += local.length;
  }

  const local = concatBytes(...localParts);
  const central = concatBytes(...centralParts);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(8, files.length, true);
  endView.setUint16(10, files.length, true);
  endView.setUint32(12, central.length, true);
  endView.setUint32(16, local.length, true);
  return concatBytes(local, central, end).buffer as ArrayBuffer;
}

async function runWithRuntime(
  entries: readonly { name: string }[],
  responseBody: ArrayBuffer,
): Promise<{
  result: Awaited<ReturnType<typeof executeOneShotDocumentBytesRead>>;
  fetch: ReturnType<typeof vi.fn>;
}> {
  const runtime = globalThis as {
    location?: unknown;
    performance?: unknown;
    fetch?: unknown;
  };
  const previous = {
    location: runtime.location,
    performance: runtime.performance,
    fetch: runtime.fetch,
  };
  const fetchMock = vi.fn(async () => ({
    ok: true,
    arrayBuffer: async () => responseBody,
  }));
  runtime.location = {
    origin: 'http://192.168.1.7:8089',
    href: 'http://192.168.1.7:8089/editor',
  };
  runtime.performance = {
    getEntriesByType: (type: string) =>
      type === 'resource' ? entries : [],
  };
  runtime.fetch = fetchMock;
  try {
    const result = await executeOneShotDocumentBytesRead([
      {
        index: 0,
        start: 0,
        end: 6,
        prefix: '现将有关',
      },
    ]);
    return { result, fetch: fetchMock };
  } finally {
    if (previous.location === undefined) delete runtime.location;
    else runtime.location = previous.location;
    if (previous.performance === undefined) delete runtime.performance;
    else runtime.performance = previous.performance;
    if (previous.fetch === undefined) delete runtime.fetch;
    else runtime.fetch = previous.fetch;
  }
}

describe('executeOneShotDocumentBytesRead', () => {
  it('parses a same-origin store OOXML archive and matches by prefix', async () => {
    const documentXml =
      '<w:document><w:body><w:p><w:pPr><w:jc w:val="both"/><w:ind w:firstLineChars="200"/><w:spacing w:line="560" w:lineRule="exact"/></w:pPr><w:r><w:rPr><w:rFonts w:eastAsia="仿宋_GB2312" w:ascii="Times New Roman"/><w:sz w:val="32"/></w:rPr><w:t>现将有关</w:t></w:r></w:p></w:body></w:document>';
    const archive = storeZip([
      { name: 'word/document.xml', content: documentXml },
    ]);
    const { result, fetch } = await runWithRuntime(
      [{ name: 'http://192.168.1.7:8089/filecontent?id=1' }],
      archive,
    );

    expect(result).toMatchObject({
      ok: true,
      zipResolved: true,
      paragraphs: [
        {
          index: 0,
          start: 0,
          end: 6,
          fontName: '仿宋_GB2312',
          size: 16,
          alignment: 3,
          firstLineIndent: 2,
          lineSpacing: 28,
        },
      ],
    });
    expect(fetch).toHaveBeenCalledWith(
      'http://192.168.1.7:8089/filecontent?id=1',
      { credentials: 'include', redirect: 'error' },
    );
    expect(JSON.stringify(result)).not.toContain('现将有关');
  });

  it('keeps zip=0 for non-PK responses and never fetches cross-origin entries', async () => {
    const { result, fetch } = await runWithRuntime(
      [
        { name: 'http://192.168.1.8:8089/filecontent?id=cross-origin' },
        { name: 'http://192.168.1.7:8089/filecontent?id=not-a-zip' },
      ],
      new TextEncoder().encode('not a zip').buffer,
    );

    expect(result).toEqual({ ok: true, zipResolved: false, paragraphs: [] });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith(
      'http://192.168.1.7:8089/filecontent?id=not-a-zip',
      { credentials: 'include', redirect: 'error' },
    );
  });

  it('does not request static HTML, script, style, or image entries', async () => {
    const archive = storeZip([
      {
        name: 'word/document.xml',
        content:
          '<w:document><w:body><w:p><w:r><w:t>现将有关</w:t></w:r></w:p></w:body></w:document>',
      },
    ]);
    const { fetch } = await runWithRuntime(
      [
        { name: 'http://192.168.1.7:8089/office/editor.html' },
        { name: 'http://192.168.1.7:8089/office/editor.js' },
        { name: 'http://192.168.1.7:8089/office/editor.css' },
        { name: 'http://192.168.1.7:8089/office/editor.png' },
        { name: 'http://192.168.1.7:8089/office/filecontent?id=1' },
      ],
      archive,
    );
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith(
      'http://192.168.1.7:8089/office/filecontent?id=1',
      { credentials: 'include', redirect: 'error' },
    );
  });

  it('does not contain initialization or WPS write calls', () => {
    const source = executeOneShotDocumentBytesRead.toString();
    expect(source).not.toMatch(/\b(?:init|save|write|SetRange)\s*\(/iu);
  });
});
