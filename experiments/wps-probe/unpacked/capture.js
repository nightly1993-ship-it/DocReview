const startButton = document.querySelector('#start');
const copyButton = document.querySelector('#copy');
const status = document.querySelector('#status');
const output = document.querySelector('#output');

const V3_PATTERN = '/weboffice/api/v3/';
const OA_TAB_PATTERN = /192\.168\.1\.2:8089\/(spa\/workflow|odoc|docs)/iu;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const limit = (value, size = 160) =>
  value === null || value === undefined
    ? ''
    : String(value).replace(/\s+/gu, ' ').trim().slice(0, size);

const stripHopHeaders = (headers) => {
  const skip = new Set([
    'host',
    'content-length',
    'cookie',
    'connection',
    'accept-encoding',
    'origin',
    'referer',
    'user-agent',
    'sec-fetch-site',
    'sec-fetch-mode',
    'sec-fetch-dest'
  ]);
  const out = {};
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (!skip.has(key.toLowerCase())) out[key] = value;
  }
  return out;
};

async function parseZipFonts(bytes) {
  const readEntries = () => {
    const entries = [];
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let offset = 0;
    while (offset + 30 <= bytes.byteLength && entries.length < 400) {
      if (view.getUint32(offset, true) !== 0x04034b50) {
        offset += 1;
        continue;
      }
      const method = view.getUint16(offset + 8, true);
      const compressedSize = view.getUint32(offset + 18, true);
      const nameLength = view.getUint16(offset + 26, true);
      const extraLength = view.getUint16(offset + 28, true);
      const dataOffset = offset + 30 + nameLength + extraLength;
      if (dataOffset > bytes.byteLength) break;
      const name = new TextDecoder().decode(bytes.subarray(offset + 30, offset + 30 + nameLength));
      entries.push({ name, method, compressedSize, dataOffset });
      offset = compressedSize === 0 ? dataOffset : dataOffset + compressedSize;
    }
    return entries;
  };
  const inflateEntry = async (entry) => {
    const sliced = bytes.subarray(entry.dataOffset, entry.dataOffset + entry.compressedSize);
    if (entry.method === 0) return sliced;
    if (entry.method !== 8) return null;
    const stream = new Blob([sliced]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  };
  const extractFonts = (xmlText) => {
    const fonts = [];
    const pattern = /<(?:[A-Za-z_][\w.-]*:)?rFonts\b[^>]*>/giu;
    let match;
    while ((match = pattern.exec(xmlText)) !== null && fonts.length < 16) {
      const tag = match[0];
      const eastAsia = /(?:[A-Za-z_][\w.-]*:)?eastAsia\s*=\s*"([^"]{1,64})"/iu.exec(tag)?.[1];
      const ascii = /(?:[A-Za-z_][\w.-]*:)?ascii\s*=\s*"([^"]{1,64})"/iu.exec(tag)?.[1];
      const sz =
        /<(?:[A-Za-z_][\w.-]*:)?sz\b[^>]*?(?:[A-Za-z_][\w.-]*:)?val\s*=\s*"([0-9]+(?:\.[0-9]+)?)"/iu.exec(
          xmlText.slice(match.index, match.index + 400)
        )?.[1];
      const entry = {
        ...(eastAsia !== undefined || ascii !== undefined ? { font: eastAsia ?? ascii } : {}),
        ...(sz !== undefined ? { sizeHalfPoint: Number(sz) } : {})
      };
      if (Object.keys(entry).length === 0) continue;
      if (!fonts.some((item) => item.font === entry.font && item.sizeHalfPoint === entry.sizeHalfPoint)) {
        fonts.push(entry);
      }
    }
    return fonts;
  };
  const entries = readEntries();
  const fonts = {};
  const documentEntry = entries.find((item) => item.name === 'word/document.xml');
  if (documentEntry) {
    const data = await inflateEntry(documentEntry);
    if (data) fonts.document = extractFonts(new TextDecoder().decode(data.subarray(0, 200_000)));
  }
  const stylesEntry = entries.find((item) => item.name === 'word/styles.xml');
  if (stylesEntry) {
    const data = await inflateEntry(stylesEntry);
    if (data) fonts.stylesHead = extractFonts(new TextDecoder().decode(data.subarray(0, 8_000)));
  }
  return { entryCount: entries.length, fonts };
}

async function runCapture() {
  startButton.disabled = true;
  const report = { generatedAt: new Date().toISOString(), steps: [] };
  let attached = false;
  const debuggee = { tabId: 0 };
  const wpsRequests = [];
  const docBodies = {};
  const pendingDocRequests = new Set();
  const listener = async (source, method, params) => {
    if (source.tabId !== debuggee.tabId) return;
    try {
      if (method === 'Network.requestWillBeSent') {
        const request = params?.request;
        const url = typeof request?.url === 'string' ? request.url : '';
        if (url.length === 0) return;
        if (url.includes('weboffice') && wpsRequests.length < 30) {
          wpsRequests.push({
            url,
            method: request.method,
            headers: request.headers ?? {},
            hasPostData: request.hasPostData === true
          });
        }
        if (
          url.includes('/api/doc/detail/htmlContent') ||
          url.includes('/api/doc/save/getParams') ||
          url.includes('/api/wps/doccenter/inner/file/getToken') ||
          url.includes('/odoc/docs/odocCommonAjax.jsp')
        ) {
          pendingDocRequests.add(params.requestId);
        }
        return;
      }
      if (method === 'Network.loadingFinished' && pendingDocRequests.has(params.requestId)) {
        pendingDocRequests.delete(params.requestId);
        try {
          const body = await chrome.debugger.sendCommand(debuggee, 'Network.getResponseBody', {
            requestId: params.requestId
          });
          if (typeof body?.body === 'string' && body.body.length <= 500_000) {
            docBodies[params.requestId] = body.body;
          }
        } catch {
          // 响应体不可用则跳过
        }
      }
    } catch {
      // 监听器内错误不中断捕获
    }
  };
  try {
    status.textContent = '寻找 OA 标签页…';
    const tabs = await chrome.tabs.query({});
    const oaTab = tabs.find((item) => OA_TAB_PATTERN.test(item.url ?? ''));
    if (!oaTab?.id) throw new Error('未找到 OA 公文标签页（请保持公文页所在标签页打开）');
    debuggee.tabId = oaTab.id;
    chrome.debugger.onEvent.addListener(listener);
    await chrome.debugger.attach(debuggee, '1.3');
    attached = true;
    await chrome.debugger.sendCommand(debuggee, 'Network.enable');
    status.textContent =
      '已附加调试器。请切到 OA 页面，重新打开公文正文编辑（若已打开，先返回再重新进入）。最长等待 120 秒…';
    const deadline = Date.now() + 120_000;
    const sawV3 = () => wpsRequests.some((item) => item.url.includes('/weboffice/api/v3/'));
    while (Date.now() < deadline && !sawV3() && Object.keys(docBodies).length === 0) {
      await sleep(800);
    }
    // 收尾再等 4 秒拿同批请求
    await sleep(4000);
    // 深挖已捕获响应体：URL 字段 / base64 内嵌 zip / token 字段，并对 download 类 URL 自动 fetch。
    const fetchCandidates = [];
    for (const [requestId, body] of Object.entries(docBodies)) {
      const entry = { requestId, length: body.length };
      const harvested = { urls: [], tokens: [], base64Zip: [], tokenValues: [] };
      if (body.trimStart().startsWith('{')) {
        try {
          const walk = (node, path, depth) => {
            if (node === null || typeof node !== 'object' || depth > 5) return;
            if (Array.isArray(node)) {
              node.slice(0, 20).forEach((item, index) => walk(item, `${path}[${index}]`, depth + 1));
              return;
            }
            for (const key of Object.getOwnPropertyNames(node).slice(0, 30)) {
              const value = node[key];
              if (typeof value === 'string') {
                if (/^https?:\/\//iu.test(value) || (value.startsWith('/') && value.length > 5)) {
                  if (/download|file|attach|docx|\.wps|content|open/iu.test(value)) {
                    harvested.urls.push({ path: `${path}.${key}`, url: value.slice(0, 600) });
                  }
                } else if (/token|ticket|sign|secret|authstr|signature/iu.test(key)) {
                  harvested.tokens.push({ path: `${path}.${key}`, length: value.length });
                  if (value.length >= 16 && value.length <= 512) harvested.tokenValues.push(value);
                } else if (value.startsWith('UEsDB') && value.length > 1000) {
                  harvested.base64Zip.push({ path: `${path}.${key}`, length: value.length });
                }
              } else if (value !== null && typeof value === 'object') {
                walk(value, `${path}.${key}`, depth + 1);
              }
            }
          };
          walk(JSON.parse(body), '$', 0);
        } catch {
          // 解析尽力而为
        }
      } else if (/<[a-z!]/iu.test(body.slice(0, 200))) {
        entry.html = true;
        const fonts = [];
        const pattern = /font-family\s*:\s*["']?([^;"'}]{1,80})["']?/giu;
        let match;
        while ((match = pattern.exec(body)) !== null && fonts.length < 16) {
          const family = limit(match[1].split(',')[0]?.trim(), 64);
          if (family.length > 0 && !fonts.includes(family)) fonts.push(family);
        }
        if (fonts.length > 0) entry.fontFamilies = fonts;
      }
      if (harvested.urls.length > 0) {
        entry.urls = harvested.urls.slice(0, 12).map((item) => {
          try {
            const parsed = new URL(item.url, 'http://192.168.1.2:8089');
            return { path: item.path, origin: parsed.origin, pathname: parsed.pathname.slice(0, 160) };
          } catch {
            return { path: item.path, nonUrl: limit(item.url, 80) };
          }
        });
      }
      if (harvested.tokens.length > 0) entry.tokenFields = harvested.tokens.slice(0, 12);
      if (harvested.base64Zip.length > 0) entry.base64Zip = harvested.base64Zip;
      report.steps.push({ step: 'docBody', api: 'htmlContent/getParams/getToken', ...entry });
      for (const item of harvested.urls.slice(0, 6)) {
        fetchCandidates.push(item);
      }
      for (const item of harvested.base64Zip.slice(0, 2)) {
        fetchCandidates.push({ path: item.path, base64: body, jsonPath: item.path });
      }
    }
    // 自动 fetch 收获的候选 URL（download 类，GET，10s 超时）
    const fetchResults = [];
    const seenFetch = new Set();
    for (const candidate of fetchCandidates) {
      if (fetchResults.length >= 6) break;
      if (candidate.url !== undefined) {
        let absolute;
        try {
          absolute = new URL(candidate.url, 'http://192.168.1.2:8089');
        } catch {
          continue;
        }
        const key = absolute.href;
        if (seenFetch.has(key)) continue;
        seenFetch.add(key);
        const record = { source: candidate.path, origin: absolute.origin, pathname: absolute.pathname.slice(0, 160) };
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 10_000);
          try {
            const response = await fetch(absolute.href, { credentials: 'include', signal: controller.signal });
            const buffer = new Uint8Array(await response.arrayBuffer());
            record.httpStatus = response.status;
            record.byteLength = buffer.byteLength;
            record.zip = buffer.byteLength > 4 && buffer[0] === 0x50 && buffer[1] === 0x4b;
            if (record.zip) {
              const parsedZip = await parseZipFonts(buffer);
              record.entryCount = parsedZip.entryCount;
              record.fonts = parsedZip.fonts;
            } else if (buffer.byteLength <= 2048 && new TextDecoder().decode(buffer).trimStart().startsWith('{')) {
              try {
                const parsed = JSON.parse(new TextDecoder().decode(buffer));
                if (parsed?.status !== undefined) record.apiStatus = limit(String(parsed.status), 40);
              } catch {
                // 忽略
              }
            }
          } finally {
            clearTimeout(timer);
          }
        } catch (error) {
          record.error = limit(String(error?.message ?? error), 120);
        }
        fetchResults.push(record);
      } else if (candidate.base64 !== undefined) {
        const record = { source: candidate.path, kind: 'base64' };
        try {
          const binary = atob(candidate.base64.length > 2_800_000 ? candidate.base64.slice(0, 2_800_000) : candidate.base64);
          const buffer = new Uint8Array(binary.length);
          for (let index = 0; index < binary.length; index += 1) buffer[index] = binary.charCodeAt(index);
          record.byteLength = buffer.byteLength;
          record.zip = buffer.byteLength > 4 && buffer[0] === 0x50 && buffer[1] === 0x4b;
          if (record.zip) {
            const parsedZip = await parseZipFonts(buffer);
            record.entryCount = parsedZip.entryCount;
            record.fonts = parsedZip.fonts;
          }
        } catch (error) {
          record.error = limit(String(error?.message ?? error), 120);
        }
        fetchResults.push(record);
      }
    }
    if (fetchResults.length > 0) report.steps.push({ step: 'harvestFetch', results: fetchResults });

    // P18：转储 getParams 结构 + 拉取 weboffice_wps.jsp 收割 OA 侧下载 URL。
    const safeScalar = (key, value) => {
      if (/token|ticket|sign|secret|auth|signature|password/iu.test(key)) return `<len:${value.length}>`;
      if (typeof value === 'boolean' || typeof value === 'number') return value;
      if (typeof value === 'string') {
        if (value.length > 120) return `<len:${value.length}>`;
        if (/[一-鿿]/u.test(value) || /[\r\n]/u.test(value)) return `<len:${value.length}>`;
        return limit(value, 80);
      }
      return undefined;
    };
    const structureDump = (bodyText) => {
      const nodes = [];
      try {
        const walk = (node, path, depth) => {
          if (nodes.length >= 40 || node === null || typeof node !== 'object' || depth > 4) return;
          if (Array.isArray(node)) {
            nodes.push({ path, type: 'array', length: node.length });
            if (node.length > 0 && typeof node[0] !== 'object') {
              const scalar = safeScalar(path.split('.').pop() ?? '', node[0]);
              if (scalar !== undefined) nodes.push({ path: `${path}[0]`, value: scalar });
            } else if (node.length > 0) {
              walk(node[0], `${path}[0]`, depth + 1);
            }
            return;
          }
          const keys = Object.getOwnPropertyNames(node);
          const scalars = {};
          for (const key of keys.slice(0, 24)) {
            const value = node[key];
            if (value === null || typeof value !== 'object') {
              const scalar = value === null ? null : safeScalar(key, value);
              if (scalar !== undefined) scalars[key] = scalar;
            }
          }
          nodes.push({ path, type: 'object', ...(Object.keys(scalars).length > 0 ? { fields: scalars } : {}) });
          for (const key of keys.slice(0, 24)) {
            const value = node[key];
            if (value !== null && typeof value === 'object') walk(value, `${path}.${key}`, depth + 1);
          }
        };
        walk(JSON.parse(bodyText), '$', 0);
      } catch {
        // 尽力而为
      }
      return nodes;
    };
    for (const [requestId, body] of Object.entries(docBodies)) {
      if (body.length > 2000 && body.trimStart().startsWith('{')) {
        report.steps.push({ step: 'getParamsStructure', requestId, nodes: structureDump(body) });
      }
      if (body.length <= 300 && body.trimStart().startsWith('{')) {
        report.steps.push({ step: 'smallBody', requestId, nodes: structureDump(body) });
      }
    }
    // weboffice_wps.jsp 页面收割
    const jspRequest = wpsRequests.find((item) => item.url.includes('/docs/e9/weboffice_wps.jsp'));
    if (jspRequest) {
      status.textContent = '拉取 weboffice_wps.jsp 收割下载 URL…';
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 10_000);
        let jspHtml = '';
        try {
          const response = await fetch(jspRequest.url, { credentials: 'include', signal: controller.signal });
          jspHtml = await response.text();
        } finally {
          clearTimeout(timer);
        }
        const harvestedPaths = [];
        const pathPattern = /["']([^"']*?(?:download|Download|fileContent|getFile|docx|\.wps)[^"']{0,80})["']/gu;
        let match;
        while ((match = pathPattern.exec(jspHtml.slice(0, 400_000))) !== null && harvestedPaths.length < 12) {
          const candidate = limit(match[1], 160);
          if (candidate.length > 0 && !harvestedPaths.some((item) => item.path === candidate)) {
            let origin = 'http://192.168.1.2:8089';
            let pathname = candidate;
            try {
              if (/^https?:\/\//iu.test(candidate)) {
                const parsed = new URL(candidate);
                origin = parsed.origin;
                pathname = parsed.pathname + parsed.search;
              } else if (candidate.startsWith('/')) {
                pathname = candidate;
              } else {
                continue;
              }
            } catch {
              continue;
            }
            harvestedPaths.push({ path: candidate.slice(0, 160), origin, pathname: pathname.slice(0, 160) });
          }
        }
        report.steps.push({ step: 'jspHarvest', htmlLength: jspHtml.length, paths: harvestedPaths });
        // 自动试探 OA 侧候选（GET + cookie）
        const oaCandidates = harvestedPaths.filter((item) => item.origin === 'http://192.168.1.2:8089').slice(0, 6);
        const fileidMatch = /[?&]fileid=([^&#]+)/u.exec(jspRequest.url);
        const fileid = fileidMatch?.[1] ?? '';
        if (fileid.length > 0) {
          oaCandidates.push(
            { origin: 'http://192.168.1.2:8089', pathname: `/api/wps/doccenter/inner/file/download?fileid=${fileid}` },
            { origin: 'http://192.168.1.2:8089', pathname: `/weaver/weaver.file.FileDownload?f=${fileid}` }
          );
        }
        const oaResults = [];
        for (const candidate of oaCandidates) {
          if (oaResults.length >= 8) break;
          const record = { pathname: limit(candidate.pathname.split('?')[0], 120), hasQuery: candidate.pathname.includes('?') };
          try {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 10_000);
            try {
              const response = await fetch(`${candidate.origin}${candidate.pathname}`, {
                credentials: 'include',
                signal: controller.signal
              });
              const buffer = new Uint8Array(await response.arrayBuffer());
              record.httpStatus = response.status;
              record.byteLength = buffer.byteLength;
              record.zip = buffer.byteLength > 4 && buffer[0] === 0x50 && buffer[1] === 0x4b;
              if (record.zip) {
                const parsedZip = await parseZipFonts(buffer);
                record.entryCount = parsedZip.entryCount;
                record.fonts = parsedZip.fonts;
                oaResults.push(record);
                break;
              }
              if (buffer.byteLength <= 512) {
                const text = new TextDecoder().decode(buffer);
                if (text.trimStart().startsWith('{')) {
                  try {
                    const parsed = JSON.parse(text);
                    if (parsed?.status !== undefined) record.apiStatus = limit(String(parsed.status), 40);
                  } catch {
                    // 忽略
                  }
                }
              }
            } finally {
              clearTimeout(timer);
            }
          } catch (error) {
            record.error = limit(String(error?.message ?? error), 100);
          }
          oaResults.push(record);
        }
        report.steps.push({ step: 'oaDownloadProbe', fileidLength: fileid.length, results: oaResults });
        const oaZip = oaResults.find((item) => item.zip === true);
        if (oaZip) {
          status.textContent = `完成：OA 侧直读成功 zip ${oaZip.byteLength}B，字体表已提取！`;
          output.textContent = JSON.stringify(report, null, 2);
          return;
        }
      } catch (error) {
        report.steps.push({ step: 'jspHarvest', error: limit(String(error?.message ?? error), 120) });
      }
    }

    // P19：FileDownload 变体鉴型 + OLE2 字体名扫描 + doccenter JSP 深挖。
    const classifyBytes = (buffer) => {
      const hex = Array.from(buffer.subarray(0, 16))
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join(' ');
      if (buffer.byteLength > 4 && buffer[0] === 0x50 && buffer[1] === 0x4b) return { kind: 'zip', hex };
      if (buffer.byteLength > 8 && buffer[0] === 0xd0 && buffer[1] === 0xcf && buffer[2] === 0x11 && buffer[3] === 0xe0) {
        return { kind: 'ole2-doc', hex };
      }
      const text = buffer.byteLength <= 64_000 ? new TextDecoder().decode(buffer.subarray(0, 64_000)) : '';
      if (text.trimStart().startsWith('<')) return { kind: 'html', hex };
      if (text.trimStart().startsWith('{')) return { kind: 'json', hex };
      return { kind: 'binary', hex };
    };
    const scanOle2FontNames = (buffer) => {
      const dictionary = [
        '仿宋_GB2312', '仿宋', '方正小标宋简体', '方正小标宋_GBK', '小标宋',
        '黑体', '楷体_GB2312', '楷体', '宋体', '微软雅黑', '华文中宋', '华文仿宋',
        '华文楷体', '华文黑体', 'Times New Roman', 'Arial', 'Calibri', 'SimSun', 'SimHei', 'FangSong'
      ];
      const found = [];
      const decoder = new TextDecoder('utf-16le');
      const stride = 2;
      for (let offset = 0; offset + 2 * 32 <= buffer.byteLength && found.length < 16; offset += stride) {
        const chunk = decoder.decode(buffer.subarray(offset, offset + 2 * 24));
        if (/[\u4e00-\u9fffA-Za-z]/u.test(chunk)) {
          for (const name of dictionary) {
            if (found.includes(name)) continue;
            if (chunk.includes(name.slice(0, 4)) || chunk.includes(name)) {
              if (chunk.includes(name)) found.push(name);
            }
          }
        }
      }
      return found;
    };
    const jspFileidMatch = /[?&]fileid=([^&#]+)/u.exec(jspRequest?.url ?? '');
    const oaFileid = jspFileidMatch?.[1] ?? '';
    if (oaFileid.length > 0) {
      const variants = [
        { label: 'f', url: `/weaver/weaver.file.FileDownload?f=${oaFileid}` },
        { label: 'fileid', url: `/weaver/weaver.file.FileDownload?fileid=${oaFileid}` },
        { label: 'download+fileid', url: `/weaver/weaver.file.FileDownload?download=1&fileid=${oaFileid}` }
      ];
      const fdResults = [];
      for (const variant of variants) {
        const record = { variant: variant.label };
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 10_000);
          try {
            const response = await fetch(`http://192.168.1.2:8089${variant.url}`, {
              credentials: 'include',
              signal: controller.signal
            });
            const buffer = new Uint8Array(await response.arrayBuffer());
            record.httpStatus = response.status;
            record.byteLength = buffer.byteLength;
            record.contentType = limit(response.headers.get('content-type') ?? '', 80);
            const classified = classifyBytes(buffer);
            record.kind = classified.kind;
            record.firstBytes = classified.hex;
            if (classified.kind === 'zip') {
              const parsedZip = await parseZipFonts(buffer);
              record.entryCount = parsedZip.entryCount;
              record.fonts = parsedZip.fonts;
            } else if (classified.kind === 'ole2-doc') {
              record.fontNames = scanOle2FontNames(buffer);
            } else if (classified.kind === 'html' && buffer.byteLength <= 64_000) {
              const html = new TextDecoder().decode(buffer);
              record.htmlTitle = limit(/<title>([^<]{0,80})<\/title>/iu.exec(html)?.[1] ?? '', 80);
            }
          } finally {
            clearTimeout(timer);
          }
        } catch (error) {
          record.error = limit(String(error?.message ?? error), 100);
        }
        fdResults.push(record);
        if (record.kind === 'zip' || (record.fontNames ?? []).length > 0) break;
      }
      report.steps.push({ step: 'fileDownloadProbe', fileidLength: oaFileid.length, results: fdResults });
      const zipHit = fdResults.find((item) => item.kind === 'zip');
      const oleHit = fdResults.find((item) => (item.fontNames ?? []).length > 0);
      if (zipHit || oleHit) {
        status.textContent = zipHit
          ? `完成：FileDownload 返回 docx（${zipHit.byteLength}B），字体表已提取！`
          : `完成：FileDownload 返回 .doc（OLE2），扫描到字体：${oleHit.fontNames.join('、')}！`;
        output.textContent = JSON.stringify(report, null, 2);
        return;
      }
    }
    // doccenter JSP 深挖（交接配置）
    const doccenterRequest = wpsRequests.find((item) => item.url.includes('/docs/e9/weboffice_wps_doccenter.jsp'));
    if (doccenterRequest) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 10_000);
        let html = '';
        try {
          const response = await fetch(doccenterRequest.url, { credentials: 'include', signal: controller.signal });
          html = await response.text();
        } finally {
          clearTimeout(timer);
        }
        const wNames = [...new Set(html.match(/_w_[A-Za-z_]{2,30}/gu) ?? [])].slice(0, 20);
        const urlPaths = [];
        const urlPattern = /["']([^"']{4,200}?(?:weboffice|download|open|api\/v3)[^"']{0,120})["']/gu;
        let match;
        while ((match = urlPattern.exec(html.slice(0, 300_000))) !== null && urlPaths.length < 12) {
          const value = limit(match[1], 160);
          if (!urlPaths.some((item) => item.path === value)) urlPaths.push({ path: value });
        }
        report.steps.push({ step: 'doccenterHarvest', htmlLength: html.length, wParamNames: wNames, urlPaths });
      } catch (error) {
        report.steps.push({ step: 'doccenterHarvest', error: limit(String(error?.message ?? error), 120) });
      }
    }

    // P17：getToken 的真 token 打 WPS v3（值只在内存，不进报告）。
    const allTokenValues = [];
    for (const body of Object.values(docBodies)) {
      if (!body.trimStart().startsWith('{')) continue;
      try {
        const walkTokens = (node, depth) => {
          if (node === null || typeof node !== 'object' || depth > 4) return;
          for (const key of Object.getOwnPropertyNames(node).slice(0, 24)) {
            const value = node[key];
            if (typeof value === 'string' && /token/iu.test(key) && value.length >= 16 && value.length <= 512) {
              if (!allTokenValues.includes(value)) allTokenValues.push(value);
            } else if (value !== null && typeof value === 'object') {
              walkTokens(value, depth + 1);
            }
          }
        };
        walkTokens(JSON.parse(body), 0);
      } catch {
        // 尽力而为
      }
    }
    let wpsEditorOrigin = '';
    let wpsEditorFileId = '';
    for (const item of wpsRequests) {
      const match = /^(https?:\/\/[^/]+)\/weboffice\/office\/w\/([^/?#]+)/u.exec(item.url);
      if (match?.[1] && match?.[2]) {
        wpsEditorOrigin = match[1];
        wpsEditorFileId = match[2];
      }
    }
    if (allTokenValues.length > 0 && wpsEditorOrigin.length > 0 && wpsEditorFileId.length > 0) {
      const downloadUrl = `${wpsEditorOrigin}/weboffice/api/v3/office/file/${wpsEditorFileId}/download`;
      const openUrl = `${wpsEditorOrigin}/weboffice/api/v3/office/file/${wpsEditorFileId}/open/word`;
      const matrix = [];
      const tryRequest = async (label, url, init) => {
        const record = { variant: label };
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 10_000);
          try {
            const response = await fetch(url, { credentials: 'include', signal: controller.signal, ...init });
            const buffer = new Uint8Array(await response.arrayBuffer());
            record.httpStatus = response.status;
            record.byteLength = buffer.byteLength;
            record.zip = buffer.byteLength > 4 && buffer[0] === 0x50 && buffer[1] === 0x4b;
            if (record.zip) {
              record.zipBytes = buffer;
            } else if (buffer.byteLength <= 2048) {
              try {
                const parsed = JSON.parse(new TextDecoder().decode(buffer));
                if (parsed?.errno !== undefined) record.errno = String(parsed.errno);
                const message = parsed?.msg ?? parsed?.reason;
                if (typeof message === 'string' && message.length > 0) record.msg = limit(message, 80);
              } catch {
                // 非 JSON
              }
            }
          } finally {
            clearTimeout(timer);
          }
        } catch (error) {
          record.error = limit(String(error?.message ?? error), 120);
        }
        return record;
      };
      const token = allTokenValues[0];
      let zipBytes = null;
      for (const variant of [
        { label: 'header.Authorization', headers: { Authorization: token } },
        { label: 'header.AuthorizationBearer', headers: { Authorization: `Bearer ${token}` } },
        { label: 'header.wps-token', headers: { 'wps-token': token } },
        { label: 'header.X-Wps-Token', headers: { 'X-Wps-Token': token } },
        { label: 'header.token', headers: { token: token } },
        { label: 'query.token', url: `${downloadUrl}?token=${encodeURIComponent(token)}` }
      ]) {
        const record = await tryRequest(
          variant.label,
          variant.url ?? downloadUrl,
          variant.headers ? { headers: variant.headers } : {}
        );
        matrix.push(record);
        if (record.zip) {
          zipBytes = record.zipBytes;
          break;
        }
      }
      if (!zipBytes) {
        // POST open/word 兜底：拿 download_url
        const openRecord = await tryRequest('open.POST+Authorization', openUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json', Authorization: token },
          body: '{}'
        });
        matrix.push(openRecord);
      }
      const tokenStep = { step: 'tokenMatrix', tokenCount: allTokenValues.length, fileId: wpsEditorFileId, matrix };
      report.steps.push(tokenStep);
      if (zipBytes) {
        const parsedZip = await parseZipFonts(zipBytes);
        report.steps.push({ step: 'tokenDownload', zip: true, byteLength: zipBytes.byteLength, entryCount: parsedZip.entryCount, fonts: parsedZip.fonts });
        status.textContent = `完成：token 直读成功 zip ${zipBytes.byteLength}B，字体表已提取！`;
        output.textContent = JSON.stringify(report, null, 2);
        return;
      }
    }
    const anyZipFonts = fetchResults.find((item) => item.zip === true && item.fonts);
    if (anyZipFonts) {
      status.textContent = `完成：收获 URL 直读成功 zip ${anyZipFonts.byteLength}B，字体表已提取！`;
      output.textContent = JSON.stringify(report, null, 2);
      return;
    }
    report.steps.push({
      step: 'captured',
      count: wpsRequests.length,
      requests: wpsRequests.map((item) => {
        let path = '';
        try {
          path = new URL(item.url).pathname;
        } catch {
          path = '';
        }
        return {
          method: item.method,
          path: path.slice(0, 160),
          headerNames: Object.keys(item.headers).slice(0, 24)
        };
      })
    });
    // v3 重放：找 open 请求做头模板
    const v3Items = wpsRequests.filter((item) => item.url.includes('/weboffice/api/v3/'));
    if (v3Items.length === 0) {
      status.textContent = `完成：weboffice 请求 ${wpsRequests.length} 个，但无 v3；docBody ${Object.keys(docBodies).length} 份。`;
      output.textContent = JSON.stringify(report, null, 2);
      return;
    }
    const wpsOrigin = new URL(v3Items[0].url).origin;
    let fileId = '';
    for (const item of v3Items) {
      const match = /\/file\/([^/?#]+)\//u.exec(item.url);
      if (match?.[1]) {
        fileId = match[1];
        break;
      }
    }
    if (fileId.length === 0) {
      status.textContent = '完成：捕获到 v3 请求但无 fileId。';
      output.textContent = JSON.stringify(report, null, 2);
      return;
    }
    status.textContent = '带捕获头重放 download…';
    const template = v3Items.find((item) => item.method === 'POST') ?? v3Items[0];
    const replayHeaders = stripHopHeaders(template.headers);
    const controller = new AbortController();
    const abortTimer = setTimeout(() => controller.abort(), 10_000);
    try {
      const response = await fetch(`${wpsOrigin}/weboffice/api/v3/office/file/${fileId}/download`, {
        credentials: 'include',
        headers: replayHeaders,
        signal: controller.signal
      });
      const buffer = new Uint8Array(await response.arrayBuffer());
      const zip = buffer.byteLength > 4 && buffer[0] === 0x50 && buffer[1] === 0x4b;
      const replay = { httpStatus: response.status, byteLength: buffer.byteLength, zip };
      if (!zip && buffer.byteLength <= 2048) {
        try {
          const parsed = JSON.parse(new TextDecoder().decode(buffer));
          if (parsed?.errno !== undefined) replay.errno = String(parsed.errno);
          const message = parsed?.msg ?? parsed?.reason;
          if (typeof message === 'string' && message.length > 0) replay.msg = limit(message, 80);
        } catch {
          // 非 JSON
        }
      }
      if (zip) {
        const parsedZip = await parseZipFonts(buffer);
        replay.entryCount = parsedZip.entryCount;
        replay.fonts = parsedZip.fonts;
      }
      report.steps.push({ step: 'replay', ...replay });
      const fontCount = (replay.fonts?.document ?? []).length + (replay.fonts?.stylesHead ?? []).length;
      status.textContent = zip
        ? `完成：zip ${buffer.byteLength}B，字体表 ${fontCount} 项！`
        : `完成：重放 ${response.status}${replay.errno ? ` errno ${replay.errno}` : ''}（非 zip）`;
    } finally {
      clearTimeout(abortTimer);
    }
  } catch (error) {
    status.textContent = `捕获失败：${String(error?.message ?? error).slice(0, 160)}`;
    report.steps.push({ step: 'error', error: String(error?.message ?? error).slice(0, 200) });
  } finally {
    try {
      chrome.debugger.onEvent.removeListener(listener);
      if (attached) await chrome.debugger.detach(debuggee);
    } catch {
      // 分离尽力而为
    }
    output.textContent = JSON.stringify(report, null, 2);
    startButton.disabled = false;
  }
}

startButton.addEventListener('click', runCapture);
copyButton.addEventListener('click', async () => {
  await navigator.clipboard.writeText(output.textContent);
  status.textContent = '报告已复制到剪贴板。';
});
