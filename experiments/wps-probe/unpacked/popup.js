const probeButton = document.querySelector('#probe');
const fontCensusButton = document.querySelector('#fontCensus');
const commandApiButton = document.querySelector('#commandApi');
const stepApiButton = document.querySelector('#stepApi');
const spacingSigButton = document.querySelector('#spacingSig');
const netCaptureButton = document.querySelector('#netCapture');
const reversibleButton = document.querySelector('#reversible');
const copyButton = document.querySelector('#copy');
const status = document.querySelector('#status');
const output = document.querySelector('#output');

function probeFrame() {
  const limit = (value, size = 240) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, size);
  const describe = (element) => {
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    return {
      tag: element.tagName?.toLowerCase() || '',
      id: limit(element.id, 100),
      class: limit(typeof element.className === 'string' ? element.className : element.className?.baseVal, 180),
      role: element.getAttribute?.('role') || '',
      contenteditable: element.getAttribute?.('contenteditable'),
      ariaLabel: limit(element.getAttribute?.('aria-label'), 120),
      value: 'value' in element ? limit(element.value, 120) : '',
      text: limit(element.innerText || element.textContent, 180),
      rect: {
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.round(rect.width),
        height: Math.round(rect.height)
      }
    };
  };

  const body = document.body;
  const bodyText = body?.innerText || '';
  const bodyRawText = body?.textContent || '';
  const editableSelector = [
    'textarea',
    'input:not([type="hidden"])',
    '[contenteditable="true"]',
    '[contenteditable="plaintext-only"]',
    '[role="textbox"]'
  ].join(',');
  const editables = [...document.querySelectorAll(editableSelector)].slice(0, 30).map(describe);
  const canvases = [...document.querySelectorAll('canvas')].slice(0, 20).map((canvas) => ({
    ...describe(canvas),
    bitmapWidth: canvas.width,
    bitmapHeight: canvas.height
  }));
  const iframes = [...document.querySelectorAll('iframe')].slice(0, 30).map((frame) => ({
    ...describe(frame),
    src: limit(frame.src, 500),
    name: limit(frame.name, 120)
  }));

  const targetMatches = [];
  if (body) {
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode()) && targetMatches.length < 30) {
      const text = node.nodeValue || '';
      if (!text.toLowerCase().includes('test')) continue;
      const parent = node.parentElement;
      targetMatches.push({
        text: limit(text, 300),
        parent: describe(parent),
        parentHTML: limit(parent?.outerHTML, 600)
      });
    }
  }

  const signalPattern = /(editor|office|writer|wps|weboffice|webwriter|documenteditor|canvas|weaver|word|openapi)/i;
  const domSignals = [...document.querySelectorAll('[id], [class]')]
    .filter((element) => signalPattern.test(`${element.id} ${typeof element.className === 'string' ? element.className : ''}`))
    .slice(0, 40)
    .map(describe);
  const globals = Object.getOwnPropertyNames(window)
    .filter((name) => signalPattern.test(name))
    .slice(0, 80);
  const globalDetails = globals.map((name) => {
    try {
      const value = window[name];
      const valueType = typeof value;
      const ownProperties = value != null && (valueType === 'object' || valueType === 'function')
        ? Object.getOwnPropertyNames(value).slice(0, 120)
        : [];
      const prototype = value != null && (valueType === 'object' || valueType === 'function')
        ? Object.getPrototypeOf(value)
        : null;
      return {
        name,
        type: valueType,
        constructor: value?.constructor?.name || '',
        ownProperties,
        prototypeProperties: prototype ? Object.getOwnPropertyNames(prototype).slice(0, 120) : []
      };
    } catch (error) {
      return { name, error: String(error) };
    }
  });
  const targetedGlobalPaths = [
    'WPSOpenApi',
    'WPSOpenApi.Application',
    'WPSOpenApi.Application.ActiveDocument',
    'WPSOpenApi.Application.ActiveDocument.Content',
    'WPSOpenApi.Application.Selection',
    'WPSOpenApi.WpsApplication',
    '__WPSENV__.store',
    'WpsApi',
    'beforeWpsOnlineEdit'
  ];
  const targetedGlobalDetails = targetedGlobalPaths.map((path) => {
    try {
      const value = path.split('.').reduce((current, key) => current?.[key], window);
      const valueType = typeof value;
      const prototype = value != null && (valueType === 'object' || valueType === 'function')
        ? Object.getPrototypeOf(value)
        : null;
      return {
        path,
        type: valueType,
        constructor: value?.constructor?.name || '',
        ownProperties: value != null && (valueType === 'object' || valueType === 'function')
          ? Object.getOwnPropertyNames(value).slice(0, 200)
          : [],
        prototypeProperties: prototype ? Object.getOwnPropertyNames(prototype).slice(0, 200) : []
      };
    } catch (error) {
      return { path, error: String(error) };
    }
  });
  const scripts = [...document.scripts]
    .map((script) => script.src)
    .filter(Boolean)
    .filter((src) => signalPattern.test(src))
    .slice(0, 40)
    .map((src) => limit(src, 500));

  return {
    url: location.href,
    origin: location.origin,
    title: document.title,
    readyState: document.readyState,
    isTop: window === window.top,
    body: body ? {
      tag: body.tagName.toLowerCase(),
      id: limit(body.id, 100),
      class: limit(body.className, 180),
      innerTextLength: bodyText.length,
      rawTextLength: bodyRawText.length,
      textSample: limit(bodyText, 500)
    } : null,
    selection: limit(getSelection?.().toString(), 300),
    activeElement: describe(document.activeElement),
    counts: {
      frames: document.querySelectorAll('iframe').length,
      canvases: document.querySelectorAll('canvas').length,
      textareas: document.querySelectorAll('textarea').length,
      inputs: document.querySelectorAll('input').length,
      contenteditables: document.querySelectorAll('[contenteditable]').length,
      textboxes: document.querySelectorAll('[role="textbox"]').length,
      targetTextNodes: targetMatches.length
    },
    editables,
    canvases,
    iframes,
    targetMatches,
    domSignals,
    globalSignals: globals,
    globalDetails,
    targetedGlobalDetails,
    scriptSignals: scripts,
    capabilities: {
      queryCommandSupportedCopy: document.queryCommandSupported?.('copy') || false,
      queryCommandSupportedInsertText: document.queryCommandSupported?.('insertText') || false,
      hasSelectionApi: typeof getSelection === 'function'
    }
  };
}

async function readWpsTextFrame() {
  const api = window.WPSOpenApi;
  if (!api?.Application?.ActiveDocument) return null;

  const attempts = [];
  try {
    if (typeof api.ready === 'function') await api.ready();
  } catch (error) {
    attempts.push({ strategy: 'WPSOpenApi.ready', error: String(error) });
  }

  try {
    const documentProxy = await api.Application.ActiveDocument;
    const content = await documentProxy.Content;
    const text = await content.Text;
    const normalized = String(text ?? '');
    return {
      detected: true,
      strategy: 'ActiveDocument.Content.Text',
      textType: typeof text,
      textLength: normalized.length,
      textSample: normalized.slice(0, 1000),
      attempts
    };
  } catch (error) {
    attempts.push({ strategy: 'ActiveDocument.Content.Text', error: String(error) });
  }

  try {
    const documentProxy = await api.Application.ActiveDocument;
    const range = await documentProxy.GetDocumentRange();
    const text = await range.Text;
    const normalized = String(text ?? '');
    return {
      detected: true,
      strategy: 'ActiveDocument.GetDocumentRange().Text',
      textType: typeof text,
      textLength: normalized.length,
      textSample: normalized.slice(0, 1000),
      attempts
    };
  } catch (error) {
    attempts.push({ strategy: 'ActiveDocument.GetDocumentRange().Text', error: String(error) });
  }

  return { detected: true, strategy: null, attempts };
}

async function reversibleWpsReplaceFrame() {
  const api = window.WPSOpenApi;
  if (!api?.Application?.ActiveDocument) return null;

  const result = {
    detected: true,
    guardPassed: false,
    mutationObserved: false,
    undoCalled: false,
    fallbackUsed: false,
    restoredExact: false
  };
  const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
  const settle = async () => {
    try {
      if (typeof api.Application.WhenStacksEmpty === 'function') {
        await api.Application.WhenStacksEmpty();
      }
    } catch {
      // A short delay below remains the compatibility fallback.
    }
    await sleep(700);
  };
  const readText = async (documentProxy) => {
    const content = await documentProxy.Content;
    return String((await content.Text) ?? '');
  };
  const visibleText = (text) => text.replace(/[\r\n\u0007]+$/g, '');

  let documentProxy;
  let before = '';
  try {
    if (typeof api.ready === 'function') await api.ready();
    documentProxy = await api.Application.ActiveDocument;
    before = await readText(documentProxy);
    result.before = before;

    if (before === '\r') {
      result.recoveryOnly = true;
      const repairRange = await documentProxy.Range(0, 0);
      repairRange.Text = 'test';
      await settle();
      result.afterEmergencyRestore = await readText(documentProxy);
      result.restoredExact = result.afterEmergencyRestore === 'test\r';
      return result;
    }

    if (visibleText(before) !== 'test' || !/^[\r\n\u0007]*$/.test(before.slice(4))) {
      result.skipped = '正文并非严格的 test 加文档结束符';
      return result;
    }

    const range = await documentProxy.Range(0, 4);
    const selected = String((await range.Text) ?? '');
    result.selected = selected;
    if (selected !== 'test') {
      result.skipped = 'Range(0, 4) 校验未返回 test';
      return result;
    }
    result.guardPassed = true;

    range.Text = 'testX';
    await settle();
    result.afterReplace = await readText(documentProxy);
    result.mutationObserved = visibleText(result.afterReplace) === 'testX';
    if (!result.mutationObserved) {
      result.error = '写入后正文未变为 testX';
      return result;
    }

    result.rollbackStrategy = 'guarded Range.Text restore';
    const rollbackRange = await documentProxy.Range(0, 5);
    const rollbackText = String((await rollbackRange.Text) ?? '');
    result.rollbackSelected = rollbackText;
    if (rollbackText !== 'testX') {
      result.error = '回滚前 Range(0, 5) 校验未返回 testX';
      return result;
    }
    rollbackRange.Text = 'test';
    await settle();
    result.afterRollback = await readText(documentProxy);
    result.restoredExact = result.afterRollback === before;
    return result;
  } catch (error) {
    result.error = String(error);
    if (documentProxy && result.mutationObserved && !result.restoredExact) {
      try {
        const current = await readText(documentProxy);
        if (visibleText(current) === 'testX') {
          const recoveryRange = await documentProxy.Range(0, 5);
          const recoveryText = String((await recoveryRange.Text) ?? '');
          if (recoveryText === 'testX') {
            recoveryRange.Text = 'test';
            await settle();
          }
        }
        result.afterErrorRecovery = await readText(documentProxy);
        result.restoredExact = result.afterErrorRecovery === before;
      } catch (recoveryError) {
        result.recoveryError = String(recoveryError);
      }
    }
    return result;
  }
}

async function fontChannelCensusFrame() {
  const limit = (value, size = 160) => {
    if (value === null || value === undefined) return '';
    let text = '';
    try {
      text = typeof value === 'string' ? value : String(value);
    } catch {
      return '';
    }
    return text.replace(/\s+/gu, ' ').trim().slice(0, size);
  };
  const isObjectLike = (value) =>
    value !== null && (typeof value === 'object' || typeof value === 'function');
  const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
  const maybeAwait = async (value) => {
    if (
      value !== null &&
      (typeof value === 'object' || typeof value === 'function') &&
      typeof value.then === 'function'
    ) {
      return await value;
    }
    return value;
  };
  const safeLocation = () => {
    try {
      return {
        origin: typeof location.origin === 'string' ? location.origin : '',
        pathname: typeof location.pathname === 'string' ? location.pathname : ''
      };
    } catch {
      return { origin: '', pathname: '' };
    }
  };
  const locationInfo = safeLocation();
  const isTop = (() => {
    try {
      return window === window.top;
    } catch {
      return false;
    }
  })();
  let api = null;
  try {
    api = window.WPSOpenApi;
  } catch {
    api = null;
  }
  const hasWpsApi = typeof api === 'object' && api !== null;

  const parseUrlClue = (value) => {
    const empty = { srcOrigin: '', srcPathname: '', srcParamNames: [] };
    if (typeof value !== 'string' || value.length === 0) return empty;
    try {
      const url = new URL(value, location.href);
      const names = [];
      for (const name of url.searchParams.keys()) {
        const boundedName = limit(name, 80);
        if (boundedName.length > 0 && !names.includes(boundedName)) names.push(boundedName);
        if (names.length >= 10) break;
      }
      return {
        srcOrigin: limit(url.origin, 240),
        srcPathname: limit(url.pathname, 500),
        srcParamNames: names
      };
    } catch {
      return empty;
    }
  };
  const collectTopDocumentClues = () => {
    const iframeClues = [];
    const docUrlClues = [];
    const seenDocUrls = new Set();
    try {
      const iframes = document.querySelectorAll('iframe');
      for (const frame of [...iframes].slice(0, 10)) {
        let source = '';
        try {
          const attributeSource = frame.getAttribute('src');
          source = attributeSource === null ? frame.src || '' : attributeSource;
        } catch {
          source = '';
        }
        iframeClues.push(parseUrlClue(source));
      }
    } catch {
      // The top document may deny DOM access; keep bounded empty clues.
    }
    const pathPattern = /\.(?:docx|dotx|wps)$/iu;
    const namePattern = /document|download|filecontent|office/iu;
    try {
      const entries = performance.getEntriesByType('resource');
      for (const entry of [...entries].slice(0, 100)) {
        let resourceName = '';
        try {
          resourceName = typeof entry?.name === 'string' ? entry.name : '';
        } catch {
          resourceName = '';
        }
        if (resourceName.length === 0) continue;
        let parsed;
        try {
          parsed = new URL(resourceName, location.href);
        } catch {
          parsed = null;
        }
        if (!parsed || (!pathPattern.test(parsed.pathname) && !namePattern.test(parsed.pathname))) {
          continue;
        }
        const clue = parseUrlClue(resourceName);
        const key = JSON.stringify(clue);
        if (seenDocUrls.has(key)) continue;
        seenDocUrls.add(key);
        docUrlClues.push(clue);
        if (docUrlClues.length >= 20) break;
      }
    } catch {
      // Performance entries are optional.
    }
    return { iframeClues, docUrlClues };
  };

  const topClues = isTop ? collectTopDocumentClues() : { iframeClues: [], docUrlClues: [] };
  const base = {
    hasWpsApi,
    origin: locationInfo.origin,
    pathname: locationInfo.pathname,
    ...(isTop ? topClues : {})
  };
  if (!hasWpsApi) {
    return {
      ...base,
      summary: isTop ? `top=1 doc=${topClues.docUrlClues.length}` : 'wps=0'
    };
  }

  const refs = (live, resolved) => {
    const values = [];
    if (isObjectLike(live)) values.push(live);
    if (isObjectLike(resolved) && resolved !== live) values.push(resolved);
    return values;
  };
  const resolveRefs = async (live) => {
    if (!isObjectLike(live)) return undefined;
    try {
      return await maybeAwait(live);
    } catch {
      return undefined;
    }
  };
  const readProperty = async (holders, name) => {
    let lastError = '';
    for (const holder of holders) {
      try {
        const value = holder[name];
        if (value === undefined) continue;
        return { raw: value, value: await maybeAwait(value), owner: holder };
      } catch (error) {
        lastError = limit(error, 160);
      }
    }
    return { raw: undefined, value: undefined, owner: undefined, error: lastError };
  };
  const callMethod = async (holders, name, args = []) => {
    let lastError = '';
    for (const holder of holders) {
      try {
        const method = holder[name];
        if (typeof method !== 'function') continue;
        const raw = method.apply(holder, args);
        return { raw, value: await maybeAwait(raw), owner: holder };
      } catch (error) {
        lastError = limit(error, 160);
      }
    }
    return { raw: undefined, value: undefined, owner: undefined, error: lastError };
  };
  const callItem = (holders, index) => callMethod(holders, 'Item', [index]);
  const makeRange = (holders, start, end) => callMethod(holders, 'Range', [start, end]);
  const probe = (holder, name) => {
    try {
      if (!isObjectLike(holder)) return 'no';
      const value = holder[name];
      return typeof value === 'function'
        ? 'fn'
        : value !== null && typeof value === 'object'
          ? 'obj'
          : value === undefined
            ? 'no'
            : String(typeof value);
    } catch {
      return 'err';
    }
  };
  const chooseProbeStatus = (holders, name) => {
    let fallback = 'no';
    for (const holder of holders) {
      const status = probe(holder, name);
      if (status !== 'no' && status !== 'err') return status;
      if (status === 'err') fallback = 'err';
    }
    return fallback;
  };
  const familyNames = [
    'Find',
    'Styles',
    'Style',
    'Characters',
    'Words',
    'Information',
    'ExportAsFixedFormat',
    'BuiltInDocumentProperties',
    'Font',
    'ParagraphFormat',
    'Start',
    'End',
    'Text'
  ];
  const applicationFamilyNames = [
    'Selection',
    'ActiveWindow',
    'CommandBars',
    'Documents',
    'Windows',
    'OAAssist',
    'GetActiveDoc'
  ];
  const probeFamilies = (holders, names) => {
    const result = {};
    for (const name of names) result[name] = chooseProbeStatus(holders, name);
    return result;
  };

  let appLive;
  try {
    appLive = api.Application;
  } catch {
    appLive = undefined;
  }
  const appResolved = await resolveRefs(appLive);
  const appRefs = refs(appLive, appResolved);

  const docProperty = await readProperty(appRefs, 'ActiveDocument');
  const docLive = docProperty.raw;
  const docResolved = await resolveRefs(docLive);
  const docRefs = refs(docLive, docResolved);

  const contentProperty = await readProperty(docRefs, 'Content');
  const contentLive = contentProperty.raw;
  const contentResolved = await resolveRefs(contentLive);
  const contentRefs = refs(contentLive, contentResolved);

  const paragraphsProperty = await readProperty(contentRefs, 'Paragraphs');
  const paragraphsLive = paragraphsProperty.raw;
  const paragraphsResolved = await resolveRefs(paragraphsLive);
  const paragraphsRefs = refs(paragraphsLive, paragraphsResolved);
  const firstParagraphProperty = await callItem(paragraphsRefs, 1);
  const paraLive = firstParagraphProperty.raw;
  const paraResolved = firstParagraphProperty.value;
  const paraRefs = refs(paraLive, paraResolved);

  const docRangeProperty = await makeRange(docRefs, 0, 12);
  const docRangeLive = docRangeProperty.raw;
  const docRangeResolved = docRangeProperty.value;
  const docRangeRefs = refs(docRangeLive, docRangeResolved);

  const families = {
    doc: probeFamilies(docRefs, familyNames),
    content: probeFamilies(contentRefs, familyNames),
    docRange: probeFamilies(docRangeRefs, familyNames),
    para: probeFamilies(paraRefs, familyNames),
    app: probeFamilies(appRefs, applicationFamilyNames)
  };

  const resolveReadableValue = async (property) => {
    if (typeof property.value !== 'function') return property.value;
    try {
      return await maybeAwait(property.value.call(property.owner));
    } catch {
      return undefined;
    }
  };
  const readFiniteNumber = async (holders, name) => {
    const property = await readProperty(holders, name);
    const value = await resolveReadableValue(property);
    if (typeof value === 'number' && Number.isFinite(value)) {
      return { value, error: '' };
    }
    if (typeof value === 'string' && value.trim().length > 0 && value.length <= 32) {
      const number = Number(value.trim());
      if (Number.isFinite(number)) return { value: number, error: '' };
    }
    return { value: undefined, error: property.error || 'unavailable' };
  };
  const readBoundedString = async (holders, name) => {
    const property = await readProperty(holders, name);
    const readableValue = await resolveReadableValue(property);
    if (typeof readableValue !== 'string') {
      return { value: undefined, error: property.error || 'unavailable' };
    }
    const value = readableValue.trim();
    if (value.length === 0 || value.length > 64 || /[\r\n]/u.test(value)) {
      return { value: undefined, error: 'invalid' };
    }
    return { value, error: '' };
  };

  const stylesRead = { status: families.doc.Styles, errors: [] };
  if (families.doc.Styles === 'obj' || families.doc.Styles === 'fn') {
    const stylesProperty = await readProperty(docRefs, 'Styles');
    let stylesValue = stylesProperty.value;
    if (typeof stylesValue === 'function') {
      try {
        stylesValue = await maybeAwait(stylesValue.call(stylesProperty.owner));
      } catch (error) {
        stylesRead.errors.push(`styles:${limit(error, 120)}`);
      }
    }
    const stylesRefs = refs(stylesProperty.raw, stylesValue);
    if (stylesRefs.length > 0) {
      const count = await readFiniteNumber(stylesRefs, 'Count');
      if (count.value !== undefined) stylesRead.count = count.value;
      else if (stylesRead.errors.length < 4) stylesRead.errors.push(`count:${limit(count.error, 120)}`);
      const item = await callItem(stylesRefs, 1);
      const styleRefs = refs(item.raw, item.value);
      if (styleRefs.length === 0 && stylesRead.errors.length < 4) {
        stylesRead.errors.push(`item:${limit(item.error || 'unavailable', 120)}`);
      }
      const fontProperty = await readProperty(styleRefs, 'Font');
      const fontRefs = refs(fontProperty.raw, fontProperty.value);
      const fontName = await readBoundedString(fontRefs, 'Name');
      if (fontName.value !== undefined) stylesRead.firstFontName = fontName.value;
      else if (stylesRead.errors.length < 4) stylesRead.errors.push(`font:${limit(fontName.error, 120)}`);
    } else if (stylesRead.errors.length < 4) {
      stylesRead.errors.push(`styles:${limit(stylesProperty.error || 'unavailable', 120)}`);
    }
  }

  const informationPresent = families.docRange.Information === 'fn';

  const describeReturn = (value) => {
    const type = typeof value;
    let stringValue = '';
    if (value === null) stringValue = 'null';
    else if (type === 'string') stringValue = '<string>';
    else if (type === 'object') stringValue = '<object>';
    else if (type === 'function') stringValue = '<function>';
    else {
      try {
        stringValue = limit(value, 80);
      } catch {
        stringValue = '';
      }
    }
    return { type, string: stringValue };
  };
  const findProbe = {
    result: 'absent',
    steps: [],
    ownProperties: []
  };
  const findProperty = await readProperty(docRangeRefs, 'Find');
  const findRefs = refs(findProperty.raw, findProperty.value);
  let findObject = findRefs.find((candidate) => {
    const executeStatus = probe(candidate, 'Execute');
    const fontStatus = probe(candidate, 'Font');
    return (
      (executeStatus !== 'no' && executeStatus !== 'err') ||
      (fontStatus !== 'no' && fontStatus !== 'err')
    );
  }) || findRefs[0];
  if (typeof findObject === 'function') {
    try {
      findObject = await maybeAwait(findObject.call(findProperty.owner));
    } catch (error) {
      findProbe.result = `err:${limit(error, 120)}`;
      findProbe.steps.push({ name: 'resolve', status: `err:${limit(error, 120)}` });
    }
  }
  if (isObjectLike(findObject)) {
    try {
      findProbe.ownProperties = Object.getOwnPropertyNames(findObject)
        .slice(0, 40)
        .map((name) => limit(name, 80));
    } catch (error) {
      findProbe.steps.push({ name: 'ownProperties', status: `err:${limit(error, 120)}` });
    }
    let hadError = false;
    let executed = false;
    let found = false;
    const addFindStep = (name, status, extra = {}) => {
      if (findProbe.steps.length < 12) findProbe.steps.push({ name, status, ...extra });
    };
    try {
      const clearFormatting = findObject.ClearFormatting;
      if (typeof clearFormatting === 'function') {
        await maybeAwait(clearFormatting.call(findObject));
        addFindStep('ClearFormatting', 'ok');
      } else {
        addFindStep('ClearFormatting', 'absent');
      }
    } catch (error) {
      hadError = true;
      addFindStep('ClearFormatting', `err:${limit(error, 120)}`);
    }
    let findFont;
    try {
      findFont = await maybeAwait(findObject.Font);
      if (!isObjectLike(findFont)) throw new Error('Font unavailable');
      findFont.Name = '仿宋_GB2312';
      addFindStep('Font.Name', 'ok');
    } catch (error) {
      hadError = true;
      addFindStep('Font.Name', `err:${limit(error, 120)}`);
    }
    try {
      if (!isObjectLike(findFont)) {
        findFont = await maybeAwait(findObject.Font);
      }
      if (!isObjectLike(findFont)) throw new Error('Font unavailable');
      findFont.Size = 16;
      addFindStep('Font.Size', 'ok');
    } catch (error) {
      hadError = true;
      addFindStep('Font.Size', `err:${limit(error, 120)}`);
    }
    const executeFind = async (name) => {
      try {
        const execute = findObject.Execute;
        if (typeof execute !== 'function') throw new Error('Execute unavailable');
        const value = await maybeAwait(execute.call(findObject));
        executed = true;
        const described = describeReturn(value);
        addFindStep(name, 'ok', { returnType: described.type, returnString: described.string });
        if (Boolean(value)) found = true;
        return value;
      } catch (error) {
        hadError = true;
        addFindStep(name, `err:${limit(error, 120)}`);
        return undefined;
      }
    };
    const firstResult = await executeFind('Execute');
    if (!firstResult) {
      try {
        findObject.Text = '';
        addFindStep('Text', 'ok');
      } catch (error) {
        hadError = true;
        addFindStep('Text', `err:${limit(error, 120)}`);
      }
      if (firstResult !== undefined || executed) await executeFind('ExecuteAfterText');
    }
    if (found) findProbe.result = 'hit';
    else if (hadError) findProbe.result = `err:${limit(findProbe.steps.find((step) => String(step.status).startsWith('err:'))?.status || 'probe failed', 120)}`;
    else if (executed) findProbe.result = 'miss';
    else findProbe.result = 'err:Execute unavailable';
  } else if (findRefs.length > 0) {
    findProbe.result = 'err:Find object unavailable';
  } else if (findProperty.error) {
    findProbe.result = `err:${limit(findProperty.error, 120)}`;
  }

  const fontTokenPattern = /仿宋|宋体|黑体|楷体|标宋|方正|华文|Times New Roman|Arial/iu;
  const exactFontValuePattern = /^(?:仿宋(?:_GB2312)?|宋体|黑体|楷体(?:_GB2312)?|标宋|方正.{0,20}|华文.{0,20}|Times New Roman|Arial|初号|小初|一号|小一|二号|小二|三号|小三|四号|小四|五号|小五|六号|小六|七号|八号|\d{1,2}(?:\.\d+)?(?:\s*(?:磅|pt))?)$/iu;
  const controlMetadataPattern = /font|字体|字号|size/iu;
  const toolbarSelector = 'input:not([type="hidden"]), select, [role="combobox"], [contenteditable="true"]';
  const collectFontLikeDom = () => {
    const result = [];
    const visited = [];
    const collectDocument = (currentDocument, path, depth) => {
      if (!currentDocument || visited.length >= 5 || visited.includes(currentDocument)) return;
      visited.push(currentDocument);
      let elements = [];
      try {
        elements = [...currentDocument.querySelectorAll(toolbarSelector)];
      } catch {
        elements = [];
      }
      let elementsInFrame = 0;
      for (const element of elements) {
        if (elementsInFrame >= 30) break;
        let tag = '';
        let id = '';
        let cls = '';
        let aria = '';
        let title = '';
        let role = '';
        let value = '';
        let text = '';
        try {
          tag = String(element.tagName || '').toLowerCase();
          id = limit(element.id, 60);
          cls = limit(typeof element.className === 'string' ? element.className : element.className?.baseVal, 120);
          aria = limit(element.getAttribute?.('aria-label'), 80);
          title = limit(element.getAttribute?.('title'), 80);
          role = limit(element.getAttribute?.('role'), 40);
          if ('value' in element) value = limit(element.value, 60);
          if (value.length === 0 && (tag === 'select' || role === 'combobox')) {
            text = limit(element.textContent, 80);
            value = text;
          }
          if (value.length === 0 && element.getAttribute?.('contenteditable') === 'true' && controlMetadataPattern.test(`${aria} ${title} ${cls}`)) {
            text = limit(element.textContent, 80);
            if (exactFontValuePattern.test(text)) value = text;
          }
        } catch {
          continue;
        }
        const combined = `${value} ${text} ${aria} ${title}`;
        const numericValue = Number(value.trim());
        const isNumericFontValue =
          value.trim().length > 0 &&
          Number.isFinite(numericValue) &&
          numericValue >= 4 &&
          numericValue <= 72 &&
          controlMetadataPattern.test(`${aria} ${title} ${cls}`);
        const isControl = tag === 'input' || tag === 'select' || role === 'combobox' || controlMetadataPattern.test(`${aria} ${title} ${cls}`);
        if ((!fontTokenPattern.test(combined) && !isNumericFontValue) || !isControl) continue;
        result.push({ path, tag, id, cls, aria, value });
        elementsInFrame += 1;
        if (result.length >= 30 * 5) break;
      }
      if (depth >= 2 || visited.length >= 5) return;
      let frames = [];
      try {
        frames = [...currentDocument.querySelectorAll('iframe')];
      } catch {
        frames = [];
      }
      for (let index = 0; index < frames.length && visited.length < 5; index += 1) {
        let childDocument = null;
        try {
          childDocument = frames[index].contentDocument;
        } catch {
          childDocument = null;
        }
        if (childDocument) collectDocument(childDocument, `${path}>f${index + 1}`, depth + 1);
      }
    };
    try {
      collectDocument(document, 'f0', 0);
    } catch {
      // Return whatever bounded results were collected before a DOM failure.
    }
    return result.slice(0, 150);
  };
  const toolbarKey = (item) => `${item.path}|${item.tag}|${item.id}|${item.cls}`;
  const buildToolbarDiff = (before, after) => {
    const beforeByKey = new Map();
    for (const item of before) beforeByKey.set(toolbarKey(item), item);
    const diff = [];
    for (const item of after) {
      if (diff.length >= 10) break;
      const previous = beforeByKey.get(toolbarKey(item));
      if (!previous) {
        diff.push({ ...item, from: '', to: item.value });
      } else if (previous.value !== item.value) {
        diff.push({ ...item, from: previous.value, to: item.value });
      }
    }
    return diff;
  };

  const invokeSelect = async (rangeRefs) => {
    for (const holder of rangeRefs) {
      try {
        const select = holder.Select;
        if (typeof select === 'function') {
          await maybeAwait(select.call(holder));
          return true;
        }
        if (isObjectLike(select)) {
          await maybeAwait(select);
          return true;
        }
      } catch {
        // Try the awaited holder layer.
      }
    }
    return false;
  };
  const findNonEmptyParagraphRange = async () => {
    for (let index = 1; index <= 5; index += 1) {
      const item = await callItem(paragraphsRefs, index);
      const paragraphRefs = refs(item.raw, item.value);
      if (paragraphRefs.length === 0) continue;
      const rangeProperty = await readProperty(paragraphRefs, 'Range');
      const rangeRefs = refs(rangeProperty.raw, rangeProperty.value);
      if (rangeRefs.length === 0) continue;
      const textProperty = await readProperty(rangeRefs, 'Text');
      if (typeof textProperty.value !== 'string') continue;
      if (textProperty.value.replace(/[\r\n\u0007]/gu, '').trim().length === 0) continue;
      return { rangeRefs, strategy: `paragraph-${index}` };
    }
    return null;
  };

  const messageSample = [];
  let messageListener;
  let messageStopTimer;
  const startMessageSample = () => {
    try {
      messageListener = (event) => {
        if (messageSample.length >= 20) return;
        let origin = '';
        let dataType = '';
        let dataKeys = [];
        try {
          origin = limit(event.origin, 240);
          dataType = typeof event.data;
          if (event.data !== null && typeof event.data === 'object') {
            dataKeys = Object.keys(event.data)
              .slice(0, 10)
              .map((key) => limit(key, 80));
          }
        } catch {
          dataType = 'error';
        }
        messageSample.push({ origin, dataType, dataKeys });
      };
      window.addEventListener('message', messageListener);
      messageStopTimer = setTimeout(() => stopMessageSample(), 1500);
    } catch {
      messageListener = undefined;
    }
  };
  const stopMessageSample = () => {
    if (messageStopTimer !== undefined) {
      clearTimeout(messageStopTimer);
      messageStopTimer = undefined;
    }
    if (!messageListener) return;
    try {
      window.removeEventListener('message', messageListener);
    } catch {
      // Listener cleanup is best effort after the bounded sample.
    }
    messageListener = undefined;
  };
  const settleAfterSelection = async () => {
    let waitedForStacks = false;
    for (const holder of appRefs) {
      if (waitedForStacks) break;
      try {
        const whenStacksEmpty = holder.WhenStacksEmpty;
        if (typeof whenStacksEmpty !== 'function') continue;
        await Promise.race([
          Promise.resolve(whenStacksEmpty.call(holder)),
          sleep(800)
        ]);
        waitedForStacks = true;
      } catch {
        // Continue with the bounded delay.
      }
    }
    await sleep(700);
  };

  const toolbarBefore = collectFontLikeDom();
  let select = 'fail';
  let selectStrategy = '';
  startMessageSample();
  try {
    const paragraphTarget = await findNonEmptyParagraphRange();
    if (paragraphTarget && await invokeSelect(paragraphTarget.rangeRefs)) {
      select = 'ok';
      selectStrategy = paragraphTarget.strategy;
    } else {
      const contentRangeProperty = await makeRange(contentRefs, 0, 12);
      const contentRangeRefs = refs(contentRangeProperty.raw, contentRangeProperty.value);
      if (contentRangeRefs.length > 0 && await invokeSelect(contentRangeRefs)) {
        select = 'ok';
        selectStrategy = 'content-range';
      } else if (docRangeRefs.length > 0 && await invokeSelect(docRangeRefs)) {
        select = 'ok';
        selectStrategy = 'document-range';
      }
    }
    await settleAfterSelection();
  } catch {
    select = 'fail';
  } finally {
    stopMessageSample();
  }
  const toolbarAfter = collectFontLikeDom();
  const toolbarDiff = buildToolbarDiff(toolbarBefore, toolbarAfter);

  const compactStatus = (value) =>
    value === 'fn' || value === 'obj' || value === 'no' || value === 'err' ? value : 'err';
  const compactFindResult = String(findProbe.result).startsWith('err:') ? 'err' : findProbe.result;
  const summary = [
    'wps=1',
    `find=${compactStatus(families.docRange.Find)}`,
    `findProbe=${compactFindResult}`,
    `styles=${compactStatus(families.doc.Styles)}`,
    `tb=${toolbarAfter.length}Δ${toolbarDiff.length}`,
    `info=${compactStatus(families.docRange.Information)}`,
    `exp=${compactStatus(families.doc.ExportAsFixedFormat)}`,
    `oa=${compactStatus(families.app.OAAssist)}`,
    `cb=${compactStatus(families.app.CommandBars)}`,
    `msg=${messageSample.length}`,
    `doc=${topClues.docUrlClues.length}`
  ].join(' ');
  return {
    ...base,
    families,
    stylesRead,
    informationPresent,
    findProbe,
    toolbarBefore,
    toolbarAfter,
    toolbarCount: { before: toolbarBefore.length, after: toolbarAfter.length },
    toolbarDiff,
    select,
    ...(selectStrategy ? { selectStrategy } : {}),
    messageSample,
    summary
  };
}

async function commandApiProbeFrame() {
  const limit = (value, size = 160) => {
    if (value === null || value === undefined) return '';
    let text = '';
    try {
      text = typeof value === 'string' ? value : String(value);
    } catch {
      return '';
    }
    return text.replace(/\s+/gu, ' ').trim().slice(0, size);
  };
  const isObjectLike = (value) =>
    value !== null && (typeof value === 'object' || typeof value === 'function');
  const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
  // P2 热修：WPS 桥的部分调用（如无参 Font()/Text()）可能返回永不 resolve 的
  // thenable。所有对桥值的 await 都经过 raceTimeout：超时抛错（被各探测步的
  // catch 记录），首个超时置 bridgeStalled，后续桥调用直接跳过。
  const CALL_TIMEOUT_MS = 3000;
  let bridgeStalled = false;
  const raceTimeout = (promise) => {
    let timer;
    return Promise.race([
      promise,
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(true), CALL_TIMEOUT_MS);
      })
    ]).then(
      (outcome) => {
        clearTimeout(timer);
        if (outcome === true) {
          bridgeStalled = true;
          throw new Error(`timeout after ${CALL_TIMEOUT_MS}ms (bridge call never settled)`);
        }
        return outcome;
      },
      (error) => {
        clearTimeout(timer);
        throw error;
      }
    );
  };
  const maybeAwait = async (value) => {
    if (
      value !== null &&
      typeof value === 'object' &&
      typeof value.then === 'function'
    ) {
      return await raceTimeout(value);
    }
    return value;
  };
  const locationInfo = (() => {
    try {
      return {
        origin: typeof location.origin === 'string' ? location.origin : '',
        pathname: typeof location.pathname === 'string' ? location.pathname : ''
      };
    } catch {
      return { origin: '', pathname: '' };
    }
  })();
  let api = null;
  try {
    api = window.WPSOpenApi;
  } catch {
    api = null;
  }
  const hasWpsApi = isObjectLike(api);

  const parseUrlClue = (value) => {
    if (typeof value !== 'string' || value.length === 0) return null;
    try {
      const url = new URL(value, location.href);
      const paramNames = [];
      for (const name of url.searchParams.keys()) {
        const boundedName = limit(name, 80);
        if (boundedName.length > 0 && !paramNames.includes(boundedName)) {
          paramNames.push(boundedName);
        }
        if (paramNames.length >= 10) break;
      }
      return {
        origin: limit(url.origin, 240),
        pathname: limit(url.pathname, 500),
        paramNames
      };
    } catch {
      return null;
    }
  };
  const collectDocumentUrlClues = () => {
    const clues = [];
    const seen = new Set();
    try {
      const entries = performance.getEntriesByType('resource');
      if (!Array.isArray(entries)) return clues;
      for (const entry of entries.slice(0, 100)) {
        let name = '';
        try {
          name = typeof entry?.name === 'string' ? entry.name : '';
        } catch {
          name = '';
        }
        if (name.length === 0) continue;
        let url;
        try {
          url = new URL(name, location.href);
        } catch {
          url = null;
        }
        if (!url) continue;
        if (
          !/\.(?:docx|dotx|wps)$/iu.test(url.pathname) &&
          !/document|download|filecontent|office/iu.test(url.pathname)
        ) {
          continue;
        }
        const clue = parseUrlClue(name);
        if (!clue) continue;
        const key = JSON.stringify(clue);
        if (seen.has(key)) continue;
        seen.add(key);
        clues.push(clue);
        if (clues.length >= 20) break;
      }
    } catch {
      // Performance entries are optional and must never abort the probe.
    }
    return clues;
  };
  const docUrlClues = collectDocumentUrlClues();
  const base = {
    hasWpsApi,
    origin: locationInfo.origin,
    pathname: locationInfo.pathname,
    docUrlClues
  };
  if (!hasWpsApi) {
    return { ...base, summary: `wps=0 doc=${docUrlClues.length}` };
  }
  await sleep(0);

  const refs = (live, resolved) => {
    const values = [];
    if (isObjectLike(live)) values.push(live);
    if (isObjectLike(resolved) && resolved !== live) values.push(resolved);
    return values;
  };
  const resolveRef = async (value) => {
    if (!isObjectLike(value)) return undefined;
    try {
      return await maybeAwait(value);
    } catch {
      return undefined;
    }
  };
  const readProperty = async (holders, name) => {
    let lastError = '';
    for (const holder of holders) {
      try {
        const raw = holder[name];
        if (raw === undefined) continue;
        return { status: 'ok', raw, value: await maybeAwait(raw), owner: holder };
      } catch (error) {
        lastError = limit(error, 200);
      }
    }
    return {
      status: lastError.length > 0 ? 'error' : 'absent',
      raw: undefined,
      value: undefined,
      owner: undefined,
      error: lastError || 'property unavailable'
    };
  };
  const callMethod = async (holders, name, args = []) => {
    let sawFunction = false;
    let lastError = '';
    for (const holder of holders) {
      try {
        const method = holder[name];
        if (typeof method !== 'function') continue;
        sawFunction = true;
        const raw = method.apply(holder, args);
        return { status: 'ok', raw, value: await maybeAwait(raw), owner: holder };
      } catch (error) {
        lastError = limit(error, 200);
      }
    }
    return {
      status: sawFunction || lastError.length > 0 ? 'error' : 'absent',
      raw: undefined,
      value: undefined,
      owner: undefined,
      error: lastError || 'method unavailable'
    };
  };
  const invokeNoArg = async (holders, name) => {
    if (bridgeStalled) {
      return { status: 'error', value: undefined, owner: undefined, error: 'skipped: bridge stalled', attempts: [] };
    }
    let sawFunction = false;
    let lastError = '';
    const attempts = [];
    for (const holder of holders) {
      let fn;
      try {
        fn = holder[name];
      } catch (error) {
        const message = limit(error, 200);
        lastError = message;
        attempts.push({ status: 'error', error: message });
        continue;
      }
      if (typeof fn !== 'function') {
        attempts.push({ status: 'absent' });
        continue;
      }
      sawFunction = true;
      try {
        const raw = fn.call(holder);
        const value = await maybeAwait(raw);
        attempts.push({ status: 'ok' });
        return { status: 'ok', raw, value, owner: holder, attempts };
      } catch (error) {
        const message = limit(error, 200);
        lastError = message;
        attempts.push({ status: 'error', error: message });
      }
    }
    return {
      status: sawFunction || lastError.length > 0 ? 'error' : 'absent',
      value: undefined,
      owner: undefined,
      error: lastError || 'function unavailable',
      attempts
    };
  };
  const invokeWithParams = async (holders, name, params) => {
    if (bridgeStalled) {
      return { status: 'error', value: undefined, owner: undefined, error: 'skipped: bridge stalled', attempts: [] };
    }
    let sawFunction = false;
    let lastError = '';
    const attempts = [];
    for (const holder of holders) {
      let fn;
      try {
        fn = holder[name];
      } catch (error) {
        const message = limit(error, 200);
        lastError = message;
        attempts.push({ status: 'error', error: message });
        continue;
      }
      if (typeof fn !== 'function') {
        attempts.push({ status: 'absent' });
        continue;
      }
      sawFunction = true;
      try {
        const raw = fn.call(holder, params);
        const value = await maybeAwait(raw);
        attempts.push({ status: 'ok' });
        return { status: 'ok', raw, value, owner: holder, attempts };
      } catch (error) {
        const message = limit(error, 200);
        lastError = message;
        attempts.push({ status: 'error', error: message });
      }
    }
    return {
      status: sawFunction || lastError.length > 0 ? 'error' : 'absent',
      value: undefined,
      owner: undefined,
      error: lastError || 'function unavailable',
      attempts
    };
  };
  const probe = (holder, name) => {
    if (!isObjectLike(holder)) return 'no';
    try {
      const value = holder[name];
      if (typeof value === 'function') return 'fn';
      if (value !== null && typeof value === 'object') return 'obj';
      if (value === undefined) return 'no';
      return typeof value;
    } catch {
      return 'err';
    }
  };
  const readFunctionMetadata = (holders, name) => {
    const result = { functionName: '', registeredName: '' };
    for (const holder of holders) {
      try {
        const fn = holder[name];
        if (typeof fn !== 'function') continue;
        try {
          result.functionName = limit(fn.name, 60);
        } catch {
          result.functionName = '';
        }
        try {
          result.registeredName = limit(fn.__name, 60);
        } catch {
          result.registeredName = '';
        }
        return result;
      } catch {
        // Try the resolved holder layer.
      }
    }
    return result;
  };
  const ownKeys = (value) => {
    if (!isObjectLike(value)) return [];
    try {
      return Object.getOwnPropertyNames(value)
        .slice(0, 20)
        .map((key) => limit(key, 80))
        .filter(Boolean);
    } catch {
      return [];
    }
  };
  const isSafeScalar = (value) => {
    if (typeof value === 'boolean') return true;
    if (typeof value === 'number') return Number.isFinite(value);
    if (typeof value !== 'string') return false;
    return value.length <= 64 && !/[\r\n]/u.test(value);
  };
  const readScalar = async (holder, key) => {
    try {
      return await maybeAwait(holder[key]);
    } catch {
      return undefined;
    }
  };
  const describeResult = async (value, options = {}) => {
    const allowScalars = options.allowScalars === true;
    const scalarKeys = options.scalarKeys || new Set();
    const nestedNames = options.nestedNames || new Set(['Font', 'ParagraphFormat', 'Value', 'value']);
    const depth = options.depth || 0;
    const type = typeof value;
    const result = { type, ctor: '', keys: ownKeys(value) };
    if (typeof value === 'string') result.length = value.length;
    if (Array.isArray(value)) result.length = value.length;
    if (isObjectLike(value)) {
      try {
        const constructor = value.constructor;
        result.ctor = limit(constructor?.name, 80);
      } catch {
        result.ctor = '';
      }
    }
    if (
      allowScalars &&
      (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') &&
      isSafeScalar(value)
    ) {
      result.scalar = value;
    }
    if (allowScalars && isObjectLike(value)) {
      const scalars = {};
      for (const key of result.keys) {
        if (!scalarKeys.has(key)) continue;
        const scalar = await readScalar(value, key);
        if (isSafeScalar(scalar)) scalars[key] = scalar;
        if (Object.keys(scalars).length >= 16) break;
      }
      if (Object.keys(scalars).length > 0) result.scalars = scalars;
    }
    if (depth < 1 && isObjectLike(value)) {
      for (const nestedName of nestedNames) {
        if (!result.keys.includes(nestedName)) continue;
        const nested = await readScalar(value, nestedName);
        if (!isObjectLike(nested)) continue;
        result[nestedName] = await describeResult(nested, {
          allowScalars,
          scalarKeys,
          nestedNames,
          depth: depth + 1
        });
      }
    }
    return result;
  };
  const describeInvocation = async (call, options = {}) => {
    const result = { status: call.status };
    if (call.status === 'ok') {
      result.result = await describeResult(call.value, options);
      if (call.raw !== call.value && isObjectLike(call.raw)) {
        const rawResult = await describeResult(call.raw, options);
        if (
          rawResult.keys.length > 0 ||
          rawResult.scalar !== undefined ||
          rawResult.scalars !== undefined
        ) {
          result.rawResult = rawResult;
        }
      }
    }
    if (call.error) result.error = limit(call.error, 200);
    return result;
  };
  const describeTextInvocation = (call) => {
    const result = { status: call.status };
    if (call.status === 'ok') {
      result.type = typeof call.value;
      if (typeof call.value === 'string') result.length = call.value.length;
    }
    if (call.error) result.error = limit(call.error, 200);
    return result;
  };

  const fontScalarKeys = new Set([
    'Name',
    'NameFarEast',
    'NameAscii',
    'NameOther',
    'Size',
    'SizeFarEast',
    'FontName',
    'FontSize',
    'EastAsian',
    'Latin',
    'Color',
    'Bold',
    'Italic',
    'Spacing',
    'Scaling',
    'Value',
    'value',
    '名称',
    '字体',
    '字体名称',
    '中文字体',
    '字号'
  ]);
  const paragraphScalarKeys = new Set([
    'CharacterUnitFirstLineIndent',
    'FirstLineIndent',
    'LineSpacingRule',
    'LineSpacing',
    'Alignment',
    'SpaceBefore',
    'SpaceAfter',
    'LineUnitBefore',
    'LineUnitAfter',
    'WidowControl',
    'KeepWithNext',
    'KeepTogether',
    'PageBreakBefore',
    'Value',
    'value',
    '首行缩进',
    '行距',
    '对齐方式'
  ]);
  const informationScalarKeys = new Set([
    'Value',
    'value',
    'Result',
    'result',
    'Number',
    'number',
    'Type',
    'type',
    'Status',
    'status',
    'Count',
    'count',
    'Found',
    'found'
  ]);
  const commandScalarKeys = new Set([
    'Count',
    'count',
    'Length',
    'length',
    'Found',
    'found',
    'Status',
    'status'
  ]);
  const formatOptions = {
    allowScalars: true,
    scalarKeys: fontScalarKeys
  };
  const paragraphOptions = {
    allowScalars: true,
    scalarKeys: paragraphScalarKeys
  };
  const informationOptions = {
    allowScalars: true,
    scalarKeys: informationScalarKeys
  };
  const commandOptions = {
    allowScalars: true,
    scalarKeys: commandScalarKeys,
    nestedNames: new Set(['Font', 'ParagraphFormat'])
  };

  let appLive;
  try {
    appLive = api.Application;
  } catch {
    appLive = undefined;
  }
  const appResolved = await resolveRef(appLive);
  const appRefs = refs(appLive, appResolved);
  const documentProperty = await readProperty(appRefs, 'ActiveDocument');
  const documentLive = documentProperty.raw;
  const documentResolved = await resolveRef(documentLive);
  const documentRefs = refs(documentLive, documentResolved);
  const rangeCall = await callMethod(documentRefs, 'Range', [0, 12]);
  const rangeRefs = refs(rangeCall.raw, rangeCall.value);
  const contentProperty = await readProperty(documentRefs, 'Content');
  const contentLive = contentProperty.raw;
  const contentResolved = await resolveRef(contentLive);
  const contentRefs = refs(contentLive, contentResolved);

  const apiSurface = {
    app: {},
    doc: {},
    content: {},
    docRange: {}
  };
  for (const name of ['ActiveDocument', 'CommandBars', 'Selection']) {
    apiSurface.app[name] = probe(appRefs[0], name);
  }
  for (const name of ['Range', 'Content', 'Words', 'Find', 'Font', 'ParagraphFormat', 'ExportAsFixedFormat']) {
    apiSurface.doc[name] = probe(documentRefs[0], name);
  }
  for (const name of ['Text', 'Start', 'End', 'Find', 'Font', 'ParagraphFormat', 'Information']) {
    apiSurface.content[name] = probe(contentRefs[0], name);
    apiSurface.docRange[name] = probe(rangeRefs[0], name);
  }
  apiSurface.docRange.Select = probe(rangeRefs[0], 'Select');

  const fontCall = await invokeNoArg(rangeRefs, 'Font');
  const fontReport = await describeInvocation(fontCall, formatOptions);
  const paragraphFormatCall = await invokeNoArg(rangeRefs, 'ParagraphFormat');
  const paragraphFormatReport = await describeInvocation(
    paragraphFormatCall,
    paragraphOptions
  );
  const functionMetadata = {
    Font: readFunctionMetadata(rangeRefs, 'Font'),
    ParagraphFormat: readFunctionMetadata(rangeRefs, 'ParagraphFormat'),
    Find: readFunctionMetadata(rangeRefs, 'Find'),
    Information: readFunctionMetadata(rangeRefs, 'Information')
  };

  const textCall = await invokeNoArg(rangeRefs, 'Text');
  const startCall = await invokeNoArg(rangeRefs, 'Start');
  const endCall = await invokeNoArg(rangeRefs, 'End');
  const textReport = describeTextInvocation(textCall);
  const startReport = describeTextInvocation(startCall);
  const endReport = describeTextInvocation(endCall);
  let textForNeedle = typeof textCall.value === 'string' ? textCall.value : '';
  if (textForNeedle.length === 0) {
    const textProperty = await readProperty(rangeRefs, 'Text');
    if (typeof textProperty.value === 'string') textForNeedle = textProperty.value;
  }
  if (textForNeedle.length === 0 && isObjectLike(textCall.value)) {
    for (const key of ['Text', 'Value', 'value']) {
      const nested = await readScalar(textCall.value, key);
      if (typeof nested === 'string') {
        textForNeedle = nested;
        break;
      }
    }
  }
  const needle = textForNeedle.replace(/[\r\n\u0007]/gu, '').slice(0, 4);
  const redactNeedle = (error) => {
    const message = limit(error, 200);
    return limit(
      needle.length > 0 ? message.split(needle).join('<needle>') : message,
      200
    );
  };

  const classifyFindResult = async (value) => {
    if (value === true) return 'hit';
    if (value === false || value === undefined || value === null) return 'miss';
    if (typeof value === 'number' && Number.isFinite(value)) return value > 0 ? 'hit' : 'miss';
    if (typeof value === 'string') return value.length > 0 ? 'hit' : 'miss';
    if (!isObjectLike(value)) return 'unknown';
    const keys = ownKeys(value);
    for (const key of ['Found', 'found', 'Hit', 'hit']) {
      if (!keys.includes(key)) continue;
      const field = await readScalar(value, key);
      if (field === true) return 'hit';
      if (field === false) return 'miss';
      if (typeof field === 'number' && Number.isFinite(field)) return field > 0 ? 'hit' : 'miss';
    }
    for (const key of ['Range', 'range', 'Match', 'match']) {
      if (keys.includes(key)) return 'hit';
    }
    if (keys.length === 0) return 'miss';
    const genericKeys = new Set(['length', 'name', 'prototype', 'then', 'done', 'catch', '__name']);
    return keys.some((key) => !genericKeys.has(key)) ? 'hit' : 'unknown';
  };
  const buildFindObservation = async (call) => {
    const observation = { status: call.status };
    if (call.status === 'ok') {
      observation.hit = await classifyFindResult(call.value);
      observation.result = await describeResult(call.value);
      if (call.raw !== call.value && isObjectLike(call.raw)) {
        const rawResult = await describeResult(call.raw);
        if (rawResult.keys.length > 0) observation.rawResult = rawResult;
      }
    }
    if (call.error) observation.error = redactNeedle(call.error);
    return observation;
  };
  const findCall =
    needle.length > 0
      ? await invokeWithParams(rangeRefs, 'Find', { Text: needle })
      : { status: 'error', error: 'needle unavailable', attempts: [] };
  const findReport = await buildFindObservation(findCall);

  const isUnknownParameterError = (error) =>
    /unknown|unexpected|unsupported|unrecognized|not\s+(?:a\s+)?(?:valid|recognized|allowed|supported|defined)|invalid\s+(?:parameter|argument|option)|未知参数|未知|不支持|无法识别|未识别|不存在|非法参数|无效参数/iu.test(
      String(error || '')
    );
  const fontFilterAttempts = [];
  let fontDiffStatus = 'err';
  let selectedFontAlias = '';
  if (needle.length > 0) {
    for (const alias of ['FontName', 'Font', 'Name']) {
      const positiveCall = await invokeWithParams(rangeRefs, 'Find', {
        Text: needle,
        [alias]: '仿宋_GB2312'
      });
      const positiveReport = await buildFindObservation(positiveCall);
      const positiveUnknown =
        positiveCall.status === 'error' && isUnknownParameterError(positiveCall.error);
      if (positiveUnknown) {
        fontFilterAttempts.push({
          alias,
          positive: positiveReport,
          fallback: 'unknown-parameter'
        });
        continue;
      }
      const negativeCall = await invokeWithParams(rangeRefs, 'Find', {
        Text: needle,
        [alias]: '__no_such_font__'
      });
      const negativeReport = await buildFindObservation(negativeCall);
      const negativeUnknown =
        negativeCall.status === 'error' && isUnknownParameterError(negativeCall.error);
      fontFilterAttempts.push({
        alias,
        positive: positiveReport,
        negative: negativeReport
      });
      if (negativeUnknown) continue;
      if (
        positiveCall.status !== 'ok' ||
        negativeCall.status !== 'ok' ||
        positiveReport.hit === 'unknown' ||
        negativeReport.hit === 'unknown'
      ) {
        fontDiffStatus = 'err';
        break;
      }
      selectedFontAlias = alias;
      fontDiffStatus = positiveReport.hit === negativeReport.hit ? 'same' : 'diff';
      break;
    }
  }
  const fontDiffReport = {
    status: fontDiffStatus,
    ...(selectedFontAlias ? { alias: selectedFontAlias } : {}),
    attempts: fontFilterAttempts
  };

  const extractRequiredParameter = (error) => {
    const text = String(error || '');
    const patterns = [
      /[`'"]([A-Za-z_$][\w$]*)[`'"]\s+(?:is\s+)?marked\s+as\s+required/iu,
      /(?:parameter|argument)\s+[`'"]?([A-Za-z_$][\w$]*)[`'"]?[^.]{0,80}required/iu
    ];
    for (const pattern of patterns) {
      const match = pattern.exec(text);
      if (match?.[1]) return match[1];
    }
    return '';
  };
  const informationNoArg = await invokeNoArg(rangeRefs, 'Information');
  const informationReport = {
    noArg: await describeInvocation(informationNoArg, informationOptions),
    parameter: '',
    parameterCalls: []
  };
  const requiredParameter =
    informationNoArg.status === 'error'
      ? extractRequiredParameter(informationNoArg.error)
      : '';
  if (requiredParameter.length > 0) {
    informationReport.parameter = requiredParameter;
    for (const argument of [1, 3]) {
      const call = await invokeWithParams(rangeRefs, 'Information', {
        [requiredParameter]: argument
      });
      informationReport.parameterCalls.push({
        argument,
        report: await describeInvocation(call, informationOptions)
      });
    }
  }
  const informationEffective =
    informationNoArg.status === 'ok'
      ? informationReport.noArg
      : informationReport.parameterCalls.find((entry) => entry.report.status === 'ok')?.report;

  const wordsCall = await invokeNoArg(documentRefs, 'Words');
  const wordsReport = await describeInvocation(wordsCall, commandOptions);
  const commandBarsCall = await invokeNoArg(appRefs, 'CommandBars');
  const commandBarsReport = await describeInvocation(commandBarsCall, commandOptions);
  const selectCall = await invokeNoArg(rangeRefs, 'Select');
  const selectReport = {
    status: selectCall.status,
    ...(selectCall.error ? { error: limit(selectCall.error, 200) } : {})
  };

  const summaryError = (error) =>
    limit(error || 'unavailable', 42).replace(/[\s;]+/gu, '_');
  const summaryFor = (call, report) => {
    if (report?.status === 'ok') {
      const type = report.result?.type;
      return type === 'object' ? 'obj' : type || 'ok';
    }
    return `err:${summaryError(call?.error || report?.error)}`;
  };
  const findSummary =
    findReport.hit === 'hit' || findReport.hit === 'miss'
      ? findReport.hit
      : `err:${summaryError(findReport.error || 'unresolved')}`;
  const infoSummary = informationEffective
    ? summaryFor(
        informationEffective.status === 'ok' ? { status: 'ok' } : informationNoArg,
        informationEffective
      )
    : `err:${summaryError(informationNoArg.error)}`;
  const summary = [
    'wps=1',
    `font=${summaryFor(fontCall, fontReport)}`,
    `pf=${summaryFor(paragraphFormatCall, paragraphFormatReport)}`,
    `find=${findSummary}`,
    `fontDiff=${fontDiffStatus}`,
    `info=${infoSummary}`,
    `words=${summaryFor(wordsCall, wordsReport)}`,
    `cb=${summaryFor(commandBarsCall, commandBarsReport)}`,
    `sel=${selectCall.status === 'ok' ? 'ok' : `err:${summaryError(selectCall.error)}`}`,
    `doc=${docUrlClues.length}`
  ].join(' ');
  return {
    ...base,
    holderStatus: {
      app: appRefs.length > 0,
      document: documentRefs.length > 0,
      range: rangeRefs.length > 0,
      content: contentRefs.length > 0
    },
    rangeCall: {
      status: rangeCall.status,
      ...(rangeCall.error ? { error: limit(rangeCall.error, 200) } : {})
    },
    apiSurface,
    functionMetadata,
    font: fontReport,
    paragraphFormat: paragraphFormatReport,
    text: textReport,
    start: startReport,
    end: endReport,
    find: findReport,
    fontDiff: fontDiffReport,
    information: informationReport,
    words: wordsReport,
    commandBars: commandBarsReport,
    select: selectReport,
    needleAvailable: needle.length > 0,
    summary
  };
}

async function findTargetTab() {
  const tabs = await chrome.tabs.query({ currentWindow: true });
  const activeTab = tabs.find((tab) => tab.active);
  const webTabs = tabs.filter((item) => /^https?:/i.test(item.url || ''));
  const preferredTestTab = webTabs.find((item) => item.title === 'test');
  return /^https?:/i.test(activeTab?.url || '')
    ? activeTab
    : preferredTestTab || webTabs.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0];
}

async function runFontCensus() {
  if (!fontCensusButton) return;
  fontCensusButton.disabled = true;
  status.textContent = '正在普查工具栏、WPS API、Find 和文档资源线索…';
  output.textContent = '普查中…';
  try {
    const tab = await findTargetTab();
    if (!tab?.id) throw new Error('当前窗口中没有可探测的网页标签页');
    const executionResults = await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      world: 'MAIN',
      func: fontChannelCensusFrame
    });
    const frames = executionResults
      .filter((item) => item.result)
      .map((item) => ({
        frameId: item.frameId,
        documentId: item.documentId,
        ...item.result
      }))
      .sort((a, b) => a.frameId - b.frameId);
    let safeTabUrl = '';
    try {
      const parsed = new URL(tab.url || '');
      safeTabUrl = `${parsed.origin}${parsed.pathname}`;
    } catch {
      safeTabUrl = '';
    }
    const report = {
      generatedAt: new Date().toISOString(),
      tab: { id: tab.id, title: tab.title, url: safeTabUrl },
      accessibleFrameCount: executionResults.length,
      frames
    };
    output.textContent = JSON.stringify(report, null, 2);
    const wpsFrame = frames.find((frame) => frame.hasWpsApi === true);
    const topFrames = frames.filter((frame) => Array.isArray(frame.iframeClues));
    const topDocCount = topFrames.reduce(
      (total, frame) => total + (Array.isArray(frame.docUrlClues) ? frame.docUrlClues.length : 0),
      0
    );
    if (!wpsFrame) {
      status.textContent = `未发现 WPSOpenApi frame（共 ${report.accessibleFrameCount} 个可访问 frame）`;
    } else {
      status.textContent = `完成：${wpsFrame.summary}；顶层 doc=${topDocCount}`;
    }
  } catch (error) {
    status.textContent = `普查失败：${error.message}`;
    output.textContent = error.stack || String(error);
  } finally {
    fontCensusButton.disabled = false;
  }
}

async function runCommandApiProbe() {
  if (!commandApiButton) return;
  commandApiButton.disabled = true;
  status.textContent = '正在探测命令式 Font/PF/Find/Information API…';
  output.textContent = '探测中…';
  try {
    const tab = await findTargetTab();
    if (!tab?.id) throw new Error('当前窗口中没有可探测的网页标签页');
    const overallTimeoutMs = 60_000;
    const executionResults = await Promise.race([
      chrome.scripting.executeScript({
        target: { tabId: tab.id, allFrames: true },
        world: 'MAIN',
        func: commandApiProbeFrame
      }),
      new Promise((_, reject) => {
        setTimeout(
          () => reject(new Error(`整体超时（${overallTimeoutMs / 1000}s）：WPS frame 调用未返回，请反馈此情况`)),
          overallTimeoutMs
        );
      })
    ]);
    const frames = executionResults
      .filter((item) => item.result)
      .map((item) => ({
        frameId: item.frameId,
        documentId: item.documentId,
        ...item.result
      }))
      .sort((a, b) => a.frameId - b.frameId);
    let safeTabUrl = '';
    try {
      const parsed = new URL(tab.url || '');
      safeTabUrl = `${parsed.origin}${parsed.pathname}`;
    } catch {
      safeTabUrl = '';
    }
    const report = {
      generatedAt: new Date().toISOString(),
      tab: { id: tab.id, title: tab.title, url: safeTabUrl },
      accessibleFrameCount: executionResults.length,
      frames
    };
    output.textContent = JSON.stringify(report, null, 2);
    const wpsFrame = frames.find((frame) => frame.hasWpsApi === true);
    if (!wpsFrame) {
      status.textContent = `未发现 WPSOpenApi frame（共 ${report.accessibleFrameCount} 个可访问 frame）`;
    } else {
      status.textContent = `完成：${wpsFrame.summary}`;
    }
  } catch (error) {
    status.textContent = `命令式 API 探测失败：${error.message}`;
    output.textContent = error.stack || String(error);
  } finally {
    commandApiButton.disabled = false;
  }
}

async function runProbe() {
  probeButton.disabled = true;
  status.textContent = '正在检查当前标签页及所有可访问 iframe…';
  output.textContent = '探测中…';
  try {
    const tab = await findTargetTab();
    if (!tab?.id) throw new Error('当前窗口中没有可探测的网页标签页');
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      world: 'MAIN',
      func: probeFrame
    });
    const wpsReadResults = await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      world: 'MAIN',
      func: readWpsTextFrame
    });
    const report = {
      generatedAt: new Date().toISOString(),
      tab: { id: tab.id, title: tab.title, url: tab.url },
      accessibleFrameCount: results.length,
      frames: results
        .map((item) => ({ frameId: item.frameId, documentId: item.documentId, ...item.result }))
        .sort((a, b) => a.frameId - b.frameId),
      wpsReadResults: wpsReadResults
        .filter((item) => item.result)
        .map((item) => ({ frameId: item.frameId, documentId: item.documentId, ...item.result }))
    };
    output.textContent = JSON.stringify(report, null, 2);
    const textFrames = report.frames.filter((frame) => frame.body?.innerTextLength > 0).length;
    const targetFrames = report.frames.filter((frame) => frame.counts?.targetTextNodes > 0).length;
    const wpsTextLength = report.wpsReadResults.find((item) => item.textLength > 0)?.textLength || 0;
    status.textContent = `完成：可访问 ${report.accessibleFrameCount} 个 frame；${textFrames} 个有文本；${targetFrames} 个包含 test；WPS 正文 ${wpsTextLength} 字符。`;
  } catch (error) {
    status.textContent = `探测失败：${error.message}`;
    output.textContent = error.stack || String(error);
  } finally {
    probeButton.disabled = false;
  }
}

async function runReversibleTest() {
  reversibleButton.disabled = true;
  status.textContent = '正在执行受保护的 test → testX → test 回滚测试…';
  output.textContent = '测试中…';
  try {
    const tab = await findTargetTab();
    if (!tab?.id) throw new Error('当前窗口中没有可测试的网页标签页');
    const executionResults = await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      world: 'MAIN',
      func: reversibleWpsReplaceFrame
    });
    const results = executionResults
      .filter((item) => item.result)
      .map((item) => ({ frameId: item.frameId, documentId: item.documentId, ...item.result }));
    output.textContent = JSON.stringify({
      generatedAt: new Date().toISOString(),
      tab: { id: tab.id, title: tab.title, url: tab.url },
      results
    }, null, 2);
    const tested = results.find((item) => item.guardPassed);
    if (!tested) {
      status.textContent = '未执行替换：没有 WPS frame 通过严格的 test 校验。';
    } else if (tested.mutationObserved && tested.restoredExact) {
      status.textContent = '测试通过：API 已写入 testX，并通过受保护的 Range 回滚精确恢复为 test。';
    } else {
      status.textContent = `测试未完全通过：${tested.error || '正文未能精确恢复'}`;
    }
  } catch (error) {
    status.textContent = `测试失败：${error.message}`;
    output.textContent = error.stack || String(error);
  } finally {
    reversibleButton.disabled = false;
  }
}

probeButton.addEventListener('click', runProbe);
fontCensusButton?.addEventListener('click', runFontCensus);
// P3 分步探测：弹窗逐步驱动，单步挂死不影响其余步骤。
// 每步一次独立注入（allFrames+MAIN），弹窗侧 10s 超时；首步 sanity 用
// 生产已验证的属性读法（doc.Content.Text），若它都超时则判定引擎卡死。
const STEP_LIST = ['sanity', 'setAlignJustify4', 'jcReadback'];

async function stepProbeFrame(stepName) {
  const limit = (value, size = 160) => {
    if (value === null || value === undefined) return '';
    try {
      return (typeof value === 'string' ? value : String(value)).replace(/\s+/gu, ' ').trim().slice(0, size);
    } catch {
      return '';
    }
  };
  const isObjectLike = (value) => value !== null && (typeof value === 'object' || typeof value === 'function');
  const CALL_TIMEOUT_MS = 3000;
  const raceTimeout = (promise) => {
    let timer;
    return Promise.race([
      promise,
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(true), CALL_TIMEOUT_MS);
      })
    ]).then(
      (outcome) => {
        clearTimeout(timer);
        if (outcome === true) throw new Error(`timeout after ${CALL_TIMEOUT_MS}ms`);
        return outcome;
      },
      (error) => {
        clearTimeout(timer);
        throw error;
      }
    );
  };
  const maybeAwait = async (value) => {
    if (value !== null && typeof value === 'object' && typeof value.then === 'function') {
      return await raceTimeout(value);
    }
    return value;
  };
  const ownKeys = (value) => {
    if (!isObjectLike(value)) return [];
    try {
      return Object.getOwnPropertyNames(value).slice(0, 12).map((key) => limit(key, 60)).filter(Boolean);
    } catch {
      return [];
    }
  };
  const isSafeScalar = (value) => {
    if (typeof value === 'boolean') return true;
    if (typeof value === 'number') return Number.isFinite(value);
    if (typeof value !== 'string') return false;
    return value.length <= 64 && !/[\r\n]/u.test(value);
  };
  const readScalar = async (holder, key) => {
    try {
      const value = await maybeAwait(holder[key]);
      return value;
    } catch {
      return undefined;
    }
  };
  const FONT_KEYS = new Set(['Name', 'NameFarEast', 'NameAscii', 'NameOther', 'EastAsian', 'FontSize', 'Size', 'SizeFarEast', 'Bold', 'Italic', 'Color', 'Spacing', 'Scaling', 'Underline', 'Strikethrough', 'SuperScript', 'SubScript']);
  const PF_KEYS = new Set(['Alignment', 'LineSpacing', 'LineSpacingRule', 'CharacterUnitFirstLineIndent', 'FirstLineIndent', 'LeftIndent', 'RightIndent', 'SpaceBefore', 'SpaceAfter', 'LineUnitBefore', 'LineUnitAfter', 'WidowControl']);
  const describeResult = async (value, scalarKeys) => {
    const result = { type: typeof value, keys: ownKeys(value) };
    if (typeof value === 'string') result.length = value.length;
    if (Array.isArray(value)) result.length = value.length;
    if (scalarKeys && isObjectLike(value)) {
      const scalars = {};
      for (const key of result.keys) {
        if (!scalarKeys.has(key)) continue;
        const scalar = await readScalar(value, key);
        if (isSafeScalar(scalar)) scalars[key] = scalar;
        if (Object.keys(scalars).length >= 12) break;
      }
      if (Object.keys(scalars).length > 0) result.scalars = scalars;
    }
    if (scalarKeys && typeof value !== 'object' && typeof value !== 'function' && isSafeScalar(value)) {
      result.scalar = value;
    }
    return result;
  };

  let api = null;
  try {
    api = window.WPSOpenApi;
  } catch {
    api = null;
  }
  const hasWpsApi = typeof api === 'object' && api !== null;
  const base = { step: stepName, hasWpsApi };
  // P7：全 frame 网络资源测绘（只枚举，不 fetch）。在早退之前，任何 frame 都跑。
  if (stepName === 'netMap') {
    const STATIC = /\.(?:js|mjs|css|png|jpe?g|gif|svg|ico|webp|woff2?|ttf|otf|eot|map|wasm|html?)$/iu;
    const resources = [];
    const seen = new Set();
    let entries = [];
    try {
      entries = performance.getEntriesByType('resource');
    } catch {
      entries = [];
    }
    for (const entry of entries.slice(-120)) {
      if (resources.length >= 40) break;
      let name = '';
      let initiator = '';
      try {
        name = typeof entry?.name === 'string' ? entry.name : '';
        initiator = limit(entry?.initiatorType, 24);
      } catch {
        continue;
      }
      if (name.length === 0) continue;
      let parsed;
      try {
        parsed = new URL(name, location.href);
      } catch {
        continue;
      }
      if (STATIC.test(parsed.pathname)) continue;
      const paramNames = [];
      try {
        for (const key of parsed.searchParams.keys()) {
          const bounded = limit(key, 60);
          if (bounded.length > 0 && !paramNames.includes(bounded)) paramNames.push(bounded);
          if (paramNames.length >= 8) break;
        }
      } catch {
        // params optional
      }
      const record = {
        origin: limit(parsed.origin, 120),
        pathname: limit(parsed.pathname, 200),
        ...(paramNames.length > 0 ? { params: paramNames } : {}),
        ...(initiator.length > 0 ? { initiator } : {})
      };
      const dedupeKey = `${record.origin}${record.pathname}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      resources.push(record);
    }
    return { ...base, status: 'ok', ...(resources.length > 0 ? { resources } : {}) };
  }
    if (stepName === 'jcReadback') {
      const jcTimeout = (promise, ms) => {
        let timer;
        return Promise.race([
          promise,
          new Promise((resolve) => {
            timer = setTimeout(() => resolve(true), ms);
          })
        ]).then(
          (outcome) => {
            clearTimeout(timer);
            if (outcome === true) throw new Error(`timeout after ${ms}ms`);
            return outcome;
          },
          (error) => {
            clearTimeout(timer);
            throw error;
          }
        );
      };
      let isTop = false;
      try {
        isTop = window === window.top;
      } catch {
        isTop = false;
      }
      if (!isTop || location.origin !== 'http://192.168.1.2:8089') {
        return { ...base, status: 'ok', note: 'skip-non-top' };
      }
      // 顶层递归同源下钻找 fileid（与正式扩展 discoverFileId 同款且已验证）。
      let fileId = '';
      const seenDocuments = new Set();
      let scanned = 0;
      const visit = (doc, depth) => {
        if (fileId.length > 0 || depth > 4 || seenDocuments.has(doc)) return;
        seenDocuments.add(doc);
        let frames = [];
        try {
          frames = [...doc.querySelectorAll('iframe')];
        } catch {
          return;
        }
        for (const frame of frames) {
          if (fileId.length > 0 || scanned >= 20) break;
          scanned += 1;
          const source = frame.getAttribute?.('src') ?? '';
          if (source.length === 0) continue;
          try {
            const url = new URL(source, doc.baseURI || location.href);
            if (url.origin === location.origin) {
              const candidate = url.searchParams.get('fileid');
              if (candidate !== null && /^[A-Za-z0-9]{1,64}$/u.test(candidate)) {
                fileId = candidate;
                return;
              }
            }
          } catch {
            // 无效 src 跳过
          }
        }
        for (const frame of frames) {
          if (fileId.length > 0 || scanned >= 20) break;
          let childDocument = null;
          try {
            childDocument = frame.contentDocument;
          } catch {
            continue;
          }
          if (childDocument !== null && childDocument !== undefined) visit(childDocument, depth + 1);
        }
      };
      visit(document, 0);
      if (fileId.length === 0) return { ...base, status: 'ok', note: `no-fileid-after-walk(${scanned})` };
      let bytes;
      try {
        const response = await jcTimeout(
          fetch(`/weaver/weaver.file.FileDownload?fileid=${encodeURIComponent(fileId)}`, {
            credentials: 'include'
          }).then((item) => item.arrayBuffer()),
          10_000
        );
        bytes = new Uint8Array(response);
      } catch (error) {
        return { ...base, status: 'error', error: `download: ${limit(error, 120)}` };
      }
      if (bytes.byteLength > 2_000_000 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
        return { ...base, status: 'error', error: 'not-docx' };
      }
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      let documentEntry = null;
      let offset = 0;
      while (offset + 30 <= bytes.byteLength) {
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
        if (name === 'word/document.xml') {
          documentEntry = { method, compressedSize, dataOffset };
          break;
        }
        offset = compressedSize === 0 ? dataOffset : dataOffset + compressedSize;
      }
      if (documentEntry === null) return { ...base, status: 'error', error: 'document.xml missing' };
      let xml = '';
      const sliced = bytes.subarray(documentEntry.dataOffset, documentEntry.dataOffset + documentEntry.compressedSize);
      if (documentEntry.method === 0) {
        xml = new TextDecoder().decode(sliced);
      } else if (documentEntry.method === 8) {
        try {
          const stream = new Blob([sliced]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
          xml = new TextDecoder().decode(new Uint8Array(await jcTimeout(new Response(stream).arrayBuffer(), 8000)));
        } catch (error) {
          return { ...base, status: 'error', error: `inflate: ${limit(error, 120)}` };
        }
      } else {
        return { ...base, status: 'error', error: 'unsupported-compression' };
      }
      const bodyMatch = /<(?:[A-Za-z_][\w.-]*:)?body[^>]*>([\s\S]*)<\/(?:[A-Za-z_][\w.-]*:)?body>/iu.exec(xml);
      const bodyXml = bodyMatch?.[1] ?? xml;
      const jcs = [];
      const pPattern = /<(?:[A-Za-z_][\w.-]*:)?p[\s>][\s\S]*?<\/(?:[A-Za-z_][\w.-]*:)?p>/gu;
      let match;
      while ((match = pPattern.exec(bodyXml)) !== null && jcs.length < 14) {
        const jc = /<(?:[A-Za-z_][\w.-]*:)?jc\b[^>]*?(?:[A-Za-z_][\w.-]*:)?val\s*=\s*"([^"]{1,20})"/iu.exec(match[0])?.[1];
        jcs.push(jc ?? 'none');
      }
      return { ...base, status: 'ok', fileIdLength: fileId.length, paragraphs: jcs.length, jc: jcs };
    }


  if (!hasWpsApi) return base;

  const holders = async (parent, name) => {
    const list = [];
    try {
      const live = parent[name];
      if (isObjectLike(live)) list.push(live);
    } catch {
      // property access failed on this layer
    }
    return list;
  };
  const callNoArg = async (rangeHolder, name) => {
    try {
      const fn = rangeHolder[name];
      if (typeof fn !== 'function') return { status: 'absent' };
      const value = await maybeAwait(fn.call(rangeHolder));
      return { status: 'ok', value };
    } catch (error) {
      return { status: 'error', error: limit(error, 200) };
    }
  };
  const callWithParams = async (rangeHolder, name, params) => {
    try {
      const fn = rangeHolder[name];
      if (typeof fn !== 'function') return { status: 'absent' };
      const value = await maybeAwait(fn.call(rangeHolder, params));
      return { status: 'ok', value };
    } catch (error) {
      return { status: 'error', error: limit(error, 200) };
    }
  };

  try {
    const appRef = await maybeAwait(api.Application);
    if (!isObjectLike(appRef)) return { ...base, status: 'error', error: 'Application unavailable' };
    const docRef = await maybeAwait(appRef.ActiveDocument);
    if (!isObjectLike(docRef)) return { ...base, status: 'error', error: 'ActiveDocument unavailable' };

    if (stepName === 'sanity') {
      const content = await maybeAwait(docRef.Content);
      if (!isObjectLike(content)) return { ...base, status: 'error', error: 'Content unavailable' };
      const text = await maybeAwait(content.Text);
      return { ...base, status: 'ok', textLength: typeof text === 'string' ? text.length : -1 };
    }

    const rangeRef = await maybeAwait(docRef.Range(0, 12));
    if (!isObjectLike(rangeRef)) return { ...base, status: 'error', error: 'Range(0,12) unavailable' };

    // 属性式成员形状探测：live stub 与 await 后对象都无偏描述。
    const describeProperty = async (holder, propName, scalarKeys) => {
      const out = {};
      let stub;
      try {
        stub = holder[propName];
      } catch (error) {
        return { status: 'error', error: `get ${propName}: ${limit(error, 160)}` };
      }
      out.stubType = typeof stub;
      if (isObjectLike(stub)) out.stubKeys = ownKeys(stub);
      let resolved;
      try {
        resolved = await maybeAwait(stub);
      } catch (error) {
        out.awaitError = limit(error, 200);
      }
      if (resolved !== stub && resolved !== undefined) {
        out.result = await describeResult(resolved, scalarKeys);
        // await 后对象上再试叶子级字段（每字段独立 await）
        if (scalarKeys && isObjectLike(resolved)) {
          const resolvedKeys = ownKeys(resolved);
          const leaves = {};
          let described = 0;
          for (const key of [...scalarKeys].slice(0, 12)) {
            if (described >= 8) break;
            if (!resolvedKeys.includes(key)) continue;
            described += 1;
            const leaf = await readScalar(resolved, key);
            if (leaf === undefined) {
              leaves[key] = '<undefined>';
            } else if (typeof leaf === 'object' || typeof leaf === 'function') {
              leaves[key] = `<${typeof leaf}>`;
            } else if (isSafeScalar(leaf)) {
              leaves[key] = leaf;
            } else {
              leaves[key] = `<${typeof leaf}>`;
            }
          }
          if (Object.keys(leaves).length > 0) out.leaves = leaves;
        }
      }
      return { status: 'ok', ...out };
    };

    if (stepName === 'fontProp') {
      const described = await describeProperty(rangeRef, 'Font', FONT_KEYS);
      return { ...base, ...described };
    }
    if (stepName === 'pfProp') {
      const described = await describeProperty(rangeRef, 'ParagraphFormat', PF_KEYS);
      return { ...base, ...described };
    }
    if (stepName === 'contentFontProp') {
      const content = await maybeAwait(docRef.Content);
      if (!isObjectLike(content)) return { ...base, status: 'error', error: 'Content unavailable' };
      const described = await describeProperty(content, 'Font', FONT_KEYS);
      return { ...base, ...described };
    }
    if (stepName === 'paraFont') {
      const content = await maybeAwait(docRef.Content);
      if (!isObjectLike(content)) return { ...base, status: 'error', error: 'Content unavailable' };
      let paragraphs;
      try {
        paragraphs = await maybeAwait(content.Paragraphs);
      } catch (error) {
        return { ...base, status: 'error', error: `Paragraphs: ${limit(error, 160)}` };
      }
      if (!isObjectLike(paragraphs)) return { ...base, status: 'error', error: 'Paragraphs unavailable' };
      let item;
      try {
        item = await maybeAwait(paragraphs.Item(1));
      } catch (error) {
        return { ...base, status: 'error', error: `Item(1): ${limit(error, 160)}` };
      }
      if (!isObjectLike(item)) return { ...base, status: 'error', error: 'Paragraph item unavailable' };
      let paragraphRange;
      try {
        paragraphRange = await maybeAwait(item.Range);
      } catch (error) {
        return { ...base, status: 'error', error: `Range: ${limit(error, 160)}` };
      }
      if (!isObjectLike(paragraphRange)) return { ...base, status: 'error', error: 'Paragraph range unavailable' };
      const described = await describeProperty(paragraphRange, 'Font', FONT_KEYS);
      return { ...base, ...described };
    }

    const needle = async () => {
      let value = '';
      try {
        const text = await maybeAwait(rangeRef.Text);
        if (typeof text === 'string') value = text;
      } catch {
        value = '';
      }
      return value.replace(/[\r\n\u0007]/gu, '').slice(0, 4);
    };
    // Find 返回数组形结果：length>=1 视为命中。
    const matchCount = async (value) => {
      if (value === true) return 1;
      if (value === false || value === undefined || value === null) return 0;
      if (typeof value === 'number' && Number.isFinite(value)) return value > 0 ? 1 : 0;
      if (typeof value === 'string') return value.length > 0 ? 1 : 0;
      if (!isObjectLike(value)) return -1;
      const lengthField = await readScalar(value, 'length');
      if (typeof lengthField === 'number' && Number.isFinite(lengthField)) return lengthField;
      return -1;
    };
    const describeFindResult = async (value) => {
      const out = { type: typeof value, keys: ownKeys(value) };
      if (isObjectLike(value)) {
        const lengthField = await readScalar(value, 'length');
        if (typeof lengthField === 'number') out.length = lengthField;
        let first;
        try {
          first = value[0];
        } catch {
          first = undefined;
        }
        if (isObjectLike(first)) {
          out.elementKeys = ownKeys(first);
          let fontStub;
          try {
            fontStub = first.Font;
          } catch {
            fontStub = undefined;
          }
          out.elementFontType = typeof fontStub;
          if (isObjectLike(fontStub)) {
            try {
              const resolvedFont = await maybeAwait(fontStub);
              out.elementFont = await describeResult(resolvedFont, FONT_KEYS);
            } catch (error) {
              out.elementFontError = limit(error, 160);
            }
          }
        }
      }
      return out;
    };

    if (stepName === 'findClassify') {
      const word = await needle();
      if (word.length === 0) return { ...base, status: 'error', error: 'needle unavailable' };
      const call = await callWithParams(rangeRef, 'Find', { Text: word });
      return {
        ...base,
        status: call.status,
        ...(call.error ? { error: call.error.split(word).join('<needle>').slice(0, 200) } : {}),
        ...(call.status === 'ok'
          ? { matchCount: await matchCount(call.value), result: await describeFindResult(call.value) }
          : {})
      };
    }

    const findDiffStep = async (aliases, makeParams) => {
      const word = await needle();
      if (word.length === 0) return { ...base, status: 'error', error: 'needle unavailable' };
      const redact = (message) => limit(message.split(word).join('<needle>'), 200);
      for (const alias of aliases) {
        const positive = await callWithParams(rangeRef, 'Find', makeParams(alias, 'positive'));
        const negative = await callWithParams(rangeRef, 'Find', makeParams(alias, 'negative'));
        const positiveCount = positive.status === 'ok' ? await matchCount(positive.value) : -1;
        const negativeCount = negative.status === 'ok' ? await matchCount(negative.value) : -1;
        const record = {
          alias,
          positive: { status: positive.status, ...(positive.error ? { error: redact(positive.error) } : {}), count: positiveCount },
          negative: { status: negative.status, ...(negative.error ? { error: redact(negative.error) } : {}), count: negativeCount }
        };
        if (positiveCount >= 0 && negativeCount >= 0) {
          return { ...base, status: 'ok', ...record, diff: positiveCount === negativeCount ? 'same' : 'diff' };
        }
        if (
          positive.status === 'error' &&
          /unknown|unexpected|unsupported|unrecognized|invalid|不支持|未知/iu.test(positive.error || '')
        ) {
          continue;
        }
        return { ...base, status: 'partial', ...record };
      }
      return { ...base, status: 'error', error: 'no usable filter alias' };
    };

    if (stepName === 'findFontDiff') {
      const word = await needle();
      return await findDiffStep(['FontName', 'Font', 'Name'], (alias, kind) => ({
        Text: word,
        [alias]: kind === 'positive' ? '仿宋_GB2312' : '__no_such_font__'
      }));
    }
    if (stepName === 'findSizeDiff') {
      const word = await needle();
      return await findDiffStep(['Size', 'FontSize'], (alias, kind) => ({
        Text: word,
        [alias]: kind === 'positive' ? 16 : 0.5
      }));
    }

    // P5：分辨 live stub 与 await 快照上 Name/Size 的读行为（8s 宽限 + 计时）。
    const ownKeys24 = (value) => {
      if (!isObjectLike(value)) return [];
      try {
        return Object.getOwnPropertyNames(value).slice(0, 24).map((key) => limit(key, 60)).filter(Boolean);
      } catch {
        return [];
      }
    };
    const raceTimeoutMs = (promise, ms) => {
      let timer;
      return Promise.race([
        promise,
        new Promise((resolve) => {
          timer = setTimeout(() => resolve(true), ms);
        })
      ]).then(
        (outcome) => {
          clearTimeout(timer);
          if (outcome === true) throw new Error(`timeout after ${ms}ms`);
          return outcome;
        },
        (error) => {
          clearTimeout(timer);
          throw error;
        }
      );
    };
    const getFontHolders = async () => {
      const stub = rangeRef.Font;
      let snapshot;
      try {
        snapshot = await maybeAwait(stub);
      } catch {
        snapshot = undefined;
      }
      return { stub, snapshot };
    };
    const probeLeaf = async (holder, field, ms) => {
      const out = { field };
      const startedAt = Date.now();
      let leaf;
      try {
        leaf = holder[field];
      } catch (error) {
        return { ...out, getError: limit(error, 160) };
      }
      out.leafType = typeof leaf;
      if (leaf === undefined) {
        out.elapsedMs = Date.now() - startedAt;
        return out;
      }
      if (leaf !== null && typeof leaf === 'object' && typeof leaf.then === 'function') {
        out.thenable = true;
        try {
          const resolved = await raceTimeoutMs(leaf, ms);
          out.resolvedType = typeof resolved;
          if (typeof resolved === 'string') {
            out.value = limit(resolved, 64);
          } else if (typeof resolved === 'number' && Number.isFinite(resolved)) {
            out.value = resolved;
          } else if (typeof resolved === 'boolean') {
            out.value = resolved;
          } else if (isObjectLike(resolved)) {
            out.resolvedKeys = ownKeys(resolved);
          }
        } catch (error) {
          out.awaitError = limit(error, 160);
        }
      } else if (typeof leaf === 'string') {
        out.value = limit(leaf, 64);
      } else if (typeof leaf === 'number' && Number.isFinite(leaf)) {
        out.value = leaf;
      } else if (typeof leaf === 'boolean') {
        out.value = leaf;
      }
      out.elapsedMs = Date.now() - startedAt;
      return out;
    };

    if (stepName === 'fontKeys') {
      const { stub, snapshot } = await getFontHolders();
      return {
        ...base,
        status: 'ok',
        stubType: typeof stub,
        stubKeys: ownKeys24(stub),
        snapshotType: typeof snapshot,
        snapshotKeys: ownKeys24(snapshot)
      };
    }
    if (stepName === 'nameLive' || stepName === 'sizeLive' || stepName === 'nameSnap' || stepName === 'sizeSnap') {
      const { stub, snapshot } = await getFontHolders();
      const field = stepName.startsWith('name') ? 'Name' : 'Size';
      const holder = stepName.endsWith('Live') ? stub : snapshot;
      if (!isObjectLike(holder)) return { ...base, status: 'error', error: 'font holder unavailable' };
      const probed = await probeLeaf(holder, field, 8000);
      return { ...base, status: 'ok', holder: stepName.endsWith('Live') ? 'live' : 'snapshot', ...probed };
    }

    // P6：Name/Size/PF 字段是函数——直接调用它们取值。
    const callField = async (holder, field) => {
      const out = { field };
      const startedAt = Date.now();
      let leaf;
      try {
        leaf = holder[field];
      } catch (error) {
        return { ...out, getError: limit(error, 160) };
      }
      out.leafType = typeof leaf;
      if (typeof leaf !== 'function') {
        if (leaf === undefined) out.value = '<undefined>';
        else if (isSafeScalar(leaf)) out.value = leaf;
        else out.value = `<${typeof leaf}>`;
        out.elapsedMs = Date.now() - startedAt;
        return out;
      }
      out.hasThen = typeof leaf.then === 'function';
      // 首选：调用取值
      try {
        const raw = leaf.call(holder);
        const resolved = await raceTimeoutMs(maybeAwait(raw), 8000);
        out.callResolvedType = typeof resolved;
        if (typeof resolved === 'string') out.callValue = limit(resolved, 64);
        else if (typeof resolved === 'number' && Number.isFinite(resolved)) out.callValue = resolved;
        else if (typeof resolved === 'boolean') out.callValue = resolved;
        else if (isObjectLike(resolved)) out.callResolvedKeys = ownKeys(resolved);
      } catch (error) {
        out.callError = limit(error, 160);
      }
      // 次选：函数本身带 then，直接 await
      if (out.callValue === undefined && out.hasThen) {
        try {
          const resolved = await raceTimeoutMs(leaf, 8000);
          out.awaitResolvedType = typeof resolved;
          if (typeof resolved === 'string') out.awaitValue = limit(resolved, 64);
          else if (typeof resolved === 'number' && Number.isFinite(resolved)) out.awaitValue = resolved;
          else if (typeof resolved === 'boolean') out.awaitValue = resolved;
          else if (isObjectLike(resolved)) out.awaitResolvedKeys = ownKeys(resolved);
        } catch (error) {
          out.awaitError = limit(error, 160);
        }
      }
      out.elapsedMs = Date.now() - startedAt;
      return out;
    };

    if (stepName === 'nameCall' || stepName === 'sizeCall') {
      const field = stepName === 'nameCall' ? 'Name' : 'Size';
      const stub = rangeRef.Font;
      let snapshot;
      try {
        snapshot = await maybeAwait(stub);
      } catch {
        snapshot = undefined;
      }
      const results = [];
      if (isObjectLike(stub)) results.push({ holder: 'live', ...(await callField(stub, field)) });
      if (isObjectLike(snapshot) && snapshot !== stub) {
        results.push({ holder: 'snapshot', ...(await callField(snapshot, field)) });
      }
      return { ...base, status: 'ok', field, results };
    }
    if (stepName === 'pfCall') {
      const stub = rangeRef.ParagraphFormat;
      let snapshot;
      try {
        snapshot = await maybeAwait(stub);
      } catch {
        snapshot = undefined;
      }
      const holders = [];
      if (isObjectLike(stub)) holders.push({ holder: 'live', ref: stub });
      if (isObjectLike(snapshot) && snapshot !== stub) holders.push({ holder: 'snapshot', ref: snapshot });
      const results = [];
      for (const entry of holders) {
        for (const field of ['LineSpacingRule', 'CharacterUnitFirstLineIndent']) {
          results.push({ holder: entry.holder, ...(await callField(entry.ref, field)) });
          if (results.length >= 6) break;
        }
      }
      return { ...base, status: 'ok', results };
    }

    // P8：同源重放 WPS v3 open 接口，追踪 download_url 并解析 docx 字体表。
    // 只重放页面自己已发出的 GET；报告只含字体名/字号与 URL，不含正文。
    const WPS_FILE_ID = (() => {
      const match = /\/weboffice\/office\/w\/([^/?#]+)/u.exec(location.pathname);
      return match?.[1] ?? '';
    })();
    const fetchOpenWord = async () => {
      if (WPS_FILE_ID.length === 0) return { status: 'error', error: 'file id unavailable in this frame' };
      const url = `/weboffice/api/v3/office/file/${WPS_FILE_ID}/open/word`;
      try {
        const response = await raceTimeoutMs(
          fetch(url, { credentials: 'include' }).then((item) => item.text().then((text) => ({ status: item.status, type: item.headers.get('content-type') ?? '', text }))),
          8000
        );
        return { status: 'ok', httpStatus: response.status, contentType: limit(response.type, 60), body: response.text };
      } catch (error) {
        return { status: 'error', error: limit(error, 160) };
      }
    };
    const describeOpenBody = (text) => {
      const out = {};
      if (text.length > 400_000) {
        out.tooLarge = true;
        return out;
      }
      const trimmed = text.trimStart();
      if (trimmed.startsWith('{')) {
        out.json = true;
        try {
          const parsed = JSON.parse(text);
          const keys = Object.getOwnPropertyNames(parsed).slice(0, 16);
          out.keys = keys;
          const urls = {};
          const walk = (node, depth) => {
            if (node === null || typeof node !== 'object' || depth > 3) return;
            for (const key of Object.getOwnPropertyNames(node).slice(0, 24)) {
              const value = node[key];
              if (typeof value === 'string' && value.length > 0 && value.length <= 300) {
                if (/url|link|download/iu.test(key)) urls[key] = limit(value, 240);
                else if (/name|version|size|id$/iu.test(key) && Object.keys(urls).length < 10) {
                  urls[key] = limit(value, 120);
                }
              } else if (value !== null && typeof value === 'object') {
                walk(value, depth + 1);
              }
            }
          };
          walk(parsed, 0);
          if (Object.keys(urls).length > 0) out.fields = urls;
        } catch (error) {
          out.parseError = limit(error, 120);
        }
      } else if (trimmed.startsWith('PK')) {
        out.zip = true;
      } else {
        out.other = limit(text.slice(0, 120), 120);
      }
      return out;
    };

    if (stepName === 'openWord') {
      const call = await fetchOpenWord();
      return {
        ...base,
        fileId: limit(WPS_FILE_ID, 60),
        status: call.status,
        ...(call.error ? { error: call.error } : {}),
        ...(call.httpStatus !== undefined ? { httpStatus: call.httpStatus, contentType: call.contentType } : {}),
        ...(call.body !== undefined ? { body: describeOpenBody(call.body) } : {})
      };
    }
    if (stepName === 'docDownload') {
      if (WPS_FILE_ID.length === 0) return { ...base, status: 'error', error: 'file id unavailable' };
      const opened = await fetchOpenWord();
      if (opened.status !== 'ok') {
        return { ...base, status: 'error', error: `open: ${opened.error ?? opened.httpStatus}` };
      }
      let downloadUrl = '';
      if (opened.body.trimStart().startsWith('{')) {
        const findUrl = (node, depth) => {
          if (node === null || typeof node !== 'object' || depth > 4 || downloadUrl.length > 0) return;
          for (const key of Object.getOwnPropertyNames(node).slice(0, 24)) {
            const value = node[key];
            if (typeof value === 'string' && /url/iu.test(key) && value.length > 0 && value.length <= 600) {
              downloadUrl = value;
              return;
            }
            if (value !== null && typeof value === 'object') findUrl(value, depth + 1);
          }
        };
        try {
          findUrl(JSON.parse(opened.body), 0);
        } catch {
          downloadUrl = '';
        }
      } else if (opened.body.trimStart().startsWith('PK')) {
        downloadUrl = `/weboffice/api/v3/office/file/${WPS_FILE_ID}/open/word`;
      }
      if (downloadUrl.length === 0) {
        return { ...base, status: 'error', error: 'no download url in open response' };
      }
      let absolute;
      try {
        absolute = new URL(downloadUrl, location.origin);
      } catch {
        return { ...base, status: 'error', error: 'invalid download url' };
      }
      if (absolute.origin !== location.origin) {
        return { ...base, status: 'error', error: `cross-origin download url: ${limit(absolute.origin, 80)}` };
      }
      const out = { downloadPathname: limit(absolute.pathname, 200) };
      let bytes;
      try {
        const response = await raceTimeoutMs(
          fetch(absolute.href, { credentials: 'include' }).then((item) => item.arrayBuffer()),
          8000
        );
        if (response.byteLength > 2_000_000) {
          return { ...base, status: 'error', ...out, error: `file too large: ${response.byteLength}` };
        }
        bytes = new Uint8Array(response);
      } catch (error) {
        return { ...base, status: 'error', ...out, error: `download: ${limit(error, 120)}` };
      }
      out.byteLength = bytes.byteLength;
      const isZip = bytes.byteLength > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
      out.zip = isZip;
      if (!isZip) return { ...base, status: 'ok', ...out, note: 'not a zip; first bytes may reveal format' };
      // 最小 PK 读取器：遍历 local file header，取 document.xml / styles.xml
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
          if (compressedSize === 0) {
            offset = dataOffset;
          } else {
            offset = dataOffset + compressedSize;
          }
        }
        return entries;
      };
      const inflateEntry = async (entry) => {
        const sliced = bytes.subarray(entry.dataOffset, entry.dataOffset + entry.compressedSize);
        if (entry.method === 0) return sliced;
        if (entry.method !== 8) return null;
        try {
          const stream = new Blob([sliced]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
          return new Uint8Array(await raceTimeoutMs(new Response(stream).arrayBuffer(), 8000));
        } catch {
          return null;
        }
      };
      const extractFonts = (xmlText) => {
        const fonts = [];
        const push = (name, size) => {
          if (fonts.length >= 16) return;
          const entry = { ...(name !== undefined ? { font: name } : {}), ...(size !== undefined ? { sizeHalfPoint: size } : {}) };
          if (Object.keys(entry).length === 0) return;
          if (!fonts.some((item) => item.font === entry.font && item.sizeHalfPoint === entry.sizeHalfPoint)) {
            fonts.push(entry);
          }
        };
        const rfonts = /<(?:[A-Za-z_][\w.-]*:)?rFonts\b[^>]*>/giu;
        let match;
        while ((match = rfonts.exec(xmlText)) !== null && fonts.length < 16) {
          const tag = match[0];
          const eastAsia = /(?:[A-Za-z_][\w.-]*:)?eastAsia\s*=\s*"([^"]{1,64})"/iu.exec(tag)?.[1];
          const ascii = /(?:[A-Za-z_][\w.-]*:)?ascii\s*=\s*"([^"]{1,64})"/iu.exec(tag)?.[1];
          const sz = /<(?:[A-Za-z_][\w.-]*:)?sz\b[^>]*?(?:[A-Za-z_][\w.-]*:)?val\s*=\s*"([0-9]+(?:\.[0-9]+)?)"/iu.exec(
            xmlText.slice(match.index, match.index + 400)
          )?.[1];
          push(eastAsia ?? ascii, sz !== undefined ? Number(sz) : undefined);
        }
        return fonts;
      };
      try {
        const entries = readEntries();
        out.entryCount = entries.length;
        const documentEntry = entries.find((item) => item.name === 'word/document.xml');
        const stylesEntry = entries.find((item) => item.name === 'word/styles.xml');
        const fonts = {};
        if (documentEntry) {
          const data = await inflateEntry(documentEntry);
          if (data) {
            const text = new TextDecoder().decode(data.subarray(0, 200_000));
            fonts.document = extractFonts(text);
          }
        }
        if (stylesEntry) {
          const data = await inflateEntry(stylesEntry);
          if (data) {
            const text = new TextDecoder().decode(data.subarray(0, 120_000));
            const normalBlock = /<(?:[A-Za-z_][\w.-]*:)?style\b[^>]*>(?:[\s\S](?!<\/(?:[A-Za-z_][\w.-]*:)?style))*?<\/(?:[A-Za-z_][\w.-]*:)?style>/giu.exec(
              text.slice(0, 60_000)
            );
            if (normalBlock) fonts.stylesHead = extractFonts(normalBlock[0]);
            else fonts.stylesHead = extractFonts(text.slice(0, 8_000));
          }
        }
        if (Object.keys(fonts).length > 0) out.fonts = fonts;
        return { ...base, status: 'ok', ...out };
      } catch (error) {
        return { ...base, status: 'error', ...out, error: `zip parse: ${limit(error, 120)}` };
      }
    }

    // P9：重放 performance 里带参数值的同源 GET（参数值只在 frame 内使用，不进报告）。
    const replayDocApiStep = async () => {
      const CANDIDATES = ['/api/doc/save/getParams', '/api/doc/detail/htmlContent'];
      const results = [];
      let entries = [];
      try {
        entries = performance.getEntriesByType('resource');
      } catch {
        entries = [];
      }
      for (const candidate of CANDIDATES) {
        const entry = entries.find((item) => {
          if (typeof item?.name !== 'string') return false;
          try {
            const url = new URL(item.name, location.href);
            return url.origin === location.origin && url.pathname === candidate;
          } catch {
            return false;
          }
        });
        if (!entry) continue;
        const record = { api: candidate, replayed: true };
        try {
          const response = await raceTimeoutMs(
            fetch(entry.name, { credentials: 'include' }).then((item) =>
              item.text().then((text) => ({ status: item.status, type: item.headers.get('content-type') ?? '', text }))
            ),
            8000
          );
          record.httpStatus = response.status;
          record.contentType = limit(response.type, 60);
          const text = response.text;
          if (text.length > 300_000) {
            record.tooLarge = true;
          } else if (text.trimStart().startsWith('{')) {
            record.jsonKeys = (() => {
              try {
                return Object.getOwnPropertyNames(JSON.parse(text)).slice(0, 16);
              } catch {
                return undefined;
              }
            })();
            const urls = [];
            try {
              const walk = (node, depth) => {
                if (node === null || typeof node !== 'object' || depth > 4 || urls.length >= 8) return;
                for (const key of Object.getOwnPropertyNames(node).slice(0, 24)) {
                  const value = node[key];
                  if (typeof value === 'string' && value.length > 0 && value.length <= 600) {
                    if (/url|link|download|file/iu.test(key)) {
                      try {
                        const parsed = new URL(value, location.origin);
                        urls.push({ key, origin: limit(parsed.origin, 120), pathname: limit(parsed.pathname, 200) });
                      } catch {
                        urls.push({ key, nonUrl: limit(value, 80) });
                      }
                    }
                  } else if (value !== null && typeof value === 'object') {
                    walk(value, depth + 1);
                  }
                }
              };
              walk(JSON.parse(text), 0);
            } catch {
              // json walk optional
            }
            if (urls.length > 0) record.urlFields = urls;
          } else if (/<[a-z!]/iu.test(text.slice(0, 200))) {
            record.html = true;
            record.htmlLength = text.length;
            const fonts = [];
            const pattern = /font-family\s*:\s*["']?([^;"'}]{1,80})["']?/giu;
            let match;
            while ((match = pattern.exec(text)) !== null && fonts.length < 16) {
              const family = limit(match[1].split(',')[0]?.trim(), 64);
              if (family.length > 0 && !fonts.includes(family)) fonts.push(family);
            }
            if (fonts.length > 0) record.fontFamilies = fonts;
            const sizes = [];
            const sizePattern = /font-size\s*:\s*([\d.]+)\s*(pt|px)/giu;
            while ((match = sizePattern.exec(text)) !== null && sizes.length < 8) {
              const size = `${match[1]}${match[2]}`;
              if (!sizes.includes(size)) sizes.push(size);
            }
            if (sizes.length > 0) record.fontSizes = sizes;
          } else {
            record.preview = limit(text.slice(0, 100), 100);
          }
        } catch (error) {
          record.error = limit(error, 160);
        }
        results.push(record);
      }
      return { ...base, status: 'ok', ...(results.length > 0 ? { replays: results } : {}) };
    };

    const wpsAuthProbeStep = async () => {
      if (WPS_FILE_ID.length === 0) return { ...base, status: 'error', error: 'file id unavailable' };
      const describeResponse = async (path, url) => {
        const record = { path };
        try {
          const response = await raceTimeoutMs(
            fetch(url, { credentials: 'include' }).then((item) =>
              item.arrayBuffer().then((buffer) => {
                const bytes = new Uint8Array(buffer);
                let text = '';
                if (bytes.byteLength <= 4096) text = new TextDecoder().decode(bytes);
                return { status: item.status, type: item.headers.get('content-type') ?? '', text, byteLength: bytes.byteLength, bytes };
              })
            ),
            8000
          );
          record.httpStatus = response.status;
          record.byteLength = response.byteLength;
          record.zip = response.byteLength > 4 && response.bytes[0] === 0x50 && response.bytes[1] === 0x4b;
          if (!record.zip && response.text.trimStart().startsWith('{')) {
            try {
              const parsed = JSON.parse(response.text);
              const msg = parsed?.msg ?? parsed?.reason ?? parsed?.message;
              if (typeof msg === 'string') record.errorBody = limit(msg, 120);
              if (parsed?.errno !== undefined) record.errno = limit(String(parsed.errno), 40);
            } catch {
              record.errorBody = limit(response.text, 120);
            }
          } else if (!record.zip && response.text.length > 0) {
            record.preview = limit(response.text, 80);
          }
        } catch (error) {
          record.error = limit(error, 160);
        }
        return record;
      };
      const plain = `/weboffice/api/v3/office/file/${WPS_FILE_ID}/download`;
      const results = [];
      results.push(await describeResponse('download', plain));
      const search = location.search;
      if (search.length > 0) {
        results.push(await describeResponse('download+iframeParams', `${plain}${search}`));
        const infoUrl = `/weboffice/api/v3/office/file/${WPS_FILE_ID}${search}`;
        results.push(await describeResponse('fileInfo+iframeParams', infoUrl));
      }
      return { ...base, status: 'ok', probes: results };
    };

    const wpsOpenPostStep = async () => {
      if (WPS_FILE_ID.length === 0) return { ...base, status: 'error', error: 'file id unavailable' };
      const path = `/weboffice/api/v3/office/file/${WPS_FILE_ID}/open/word`;
      const record = { path: 'open/word POST' };
      try {
        const response = await raceTimeoutMs(
          fetch(path, {
            method: 'POST',
            credentials: 'include',
            headers: { 'content-type': 'application/json' },
            body: '{}'
          }).then((item) =>
            item.text().then((text) => ({ status: item.status, type: item.headers.get('content-type') ?? '', text }))
          ),
          8000
        );
        record.httpStatus = response.status;
        record.contentType = limit(response.type, 60);
        const text = response.text;
        if (text.length <= 300_000 && text.trimStart().startsWith('{')) {
          try {
            record.jsonKeys = Object.getOwnPropertyNames(JSON.parse(text)).slice(0, 16);
            const urls = [];
            const walk = (node, depth) => {
              if (node === null || typeof node !== 'object' || depth > 4 || urls.length >= 8) return;
              for (const key of Object.getOwnPropertyNames(node).slice(0, 24)) {
                const value = node[key];
                if (typeof value === 'string' && value.length > 0 && value.length <= 600 && /url/iu.test(key)) {
                  try {
                    const parsed = new URL(value, location.origin);
                    urls.push({ key, origin: limit(parsed.origin, 120), pathname: limit(parsed.pathname, 200) });
                  } catch {
                    urls.push({ key, nonUrl: limit(value, 80) });
                  }
                } else if (value !== null && typeof value === 'object') {
                  walk(value, depth + 1);
                }
              }
            };
            walk(JSON.parse(text), 0);
            if (urls.length > 0) record.urlFields = urls;
          } catch {
            record.jsonPreview = 'unparseable';
          }
        } else if (text.length > 0) {
          record.preview = limit(text.slice(0, 80), 80);
        }
      } catch (error) {
        record.error = limit(error, 160);
      }
      return { ...base, status: 'ok', post: record };
    };

    if (stepName === 'replayDocApi') {
      return await replayDocApiStep();
    }
    if (stepName === 'wpsAuthProbe') {
      return await wpsAuthProbeStep();
    }

    // P11：getToken GET 重放（token 值只报字段名与长度，绝不外泄）。
    if (stepName === 'getTokenReplay') {
      const target = '/api/wps/doccenter/inner/file/getToken';
      let entries = [];
      try {
        entries = performance.getEntriesByType('resource');
      } catch {
        entries = [];
      }
      const entry = entries.find((item) => {
        if (typeof item?.name !== 'string') return false;
        try {
          const url = new URL(item.name, location.href);
          return url.origin === location.origin && url.pathname === target;
        } catch {
          return false;
        }
      });
      if (!entry) return { ...base, status: 'ok', replayed: false };
      const out = { replayed: true };
      try {
        const response = await raceTimeoutMs(
          fetch(entry.name, { credentials: 'include' }).then((item) =>
            item.text().then((text) => ({ status: item.status, text }))
          ),
          8000
        );
        out.httpStatus = response.status;
        const text = response.text;
        if (text.length <= 200_000 && text.trimStart().startsWith('{')) {
          try {
            const parsed = JSON.parse(text);
            out.jsonKeys = Object.getOwnPropertyNames(parsed).slice(0, 16);
            const tokenFields = [];
            const walk = (node, depth) => {
              if (node === null || typeof node !== 'object' || depth > 4 || tokenFields.length >= 8) return;
              for (const key of Object.getOwnPropertyNames(node).slice(0, 24)) {
                const value = node[key];
                if (typeof value === 'string') {
                  if (/token|ticket|sign|secret|key/iu.test(key)) {
                    tokenFields.push({ key, length: value.length });
                  } else if (value.length > 0 && value.length <= 300 && /url/iu.test(key)) {
                    try {
                      const parsedUrl = new URL(value, location.origin);
                      tokenFields.push({ key, urlPathname: limit(parsedUrl.pathname, 160) });
                    } catch {
                      // 非 URL 跳过
                    }
                  }
                } else if (value !== null && typeof value === 'object') {
                  walk(value, depth + 1);
                }
              }
            };
            walk(parsed, 0);
            if (tokenFields.length > 0) out.tokenFields = tokenFields;
          } catch {
            out.jsonPreview = 'unparseable';
          }
        } else {
          out.preview = limit(text.slice(0, 80), 80);
        }
      } catch (error) {
        out.error = limit(error, 160);
      }
      return { ...base, status: 'ok', ...out };
    }
    // P11：WPS frame 存储 token 扫描 + 带鉴权头重试 download（token 值不外泄）。
    if (stepName === 'storageAuthRetry') {
      if (WPS_FILE_ID.length === 0) return { ...base, status: 'error', error: 'file id unavailable' };
      const storageKeys = [];
      const candidates = [];
      const scanStorage = (storage, label) => {
        let length = 0;
        try {
          length = storage?.length ?? 0;
        } catch {
          return;
        }
        for (let index = 0; index < length && index < 40; index += 1) {
          let key = '';
          try {
            key = storage.key(index);
          } catch {
            continue;
          }
          if (typeof key !== 'string' || key.length === 0) continue;
          let value = '';
          try {
            value = storage.getItem(key) ?? '';
          } catch {
            continue;
          }
          const record = { storage: label, key: limit(key, 80), valueLength: value.length };
          if (/token|session|auth|ticket|sign/iu.test(key) && typeof value === 'string' && value.length > 8 && value.length <= 512 && candidates.length < 3) {
            candidates.push(value);
            record.tokenCandidate = true;
          }
          storageKeys.push(record);
        }
      };
      scanStorage(globalThis.localStorage, 'local');
      scanStorage(globalThis.sessionStorage, 'session');
      const downloadUrl = `/weboffice/api/v3/office/file/${WPS_FILE_ID}/download`;
      const attempts = [];
      const tryWithToken = async (tokenIndex, headerName) => {
        const headers = { [headerName]: candidates[tokenIndex] };
        const record = { tokenIndex, header: headerName };
        try {
          const response = await raceTimeoutMs(
            fetch(downloadUrl, { credentials: 'include', headers }).then((item) =>
              item.arrayBuffer().then((buffer) => {
                const bytes = new Uint8Array(buffer);
                return {
                  status: item.status,
                  byteLength: bytes.byteLength,
                  zip: bytes.byteLength > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b,
                  text: bytes.byteLength <= 2048 ? new TextDecoder().decode(bytes) : ''
                };
              })
            ),
            8000
          );
          record.httpStatus = response.status;
          record.byteLength = response.byteLength;
          record.zip = response.zip;
          if (!response.zip && response.text.trimStart().startsWith('{')) {
            try {
              const parsed = JSON.parse(response.text);
              if (parsed?.errno !== undefined) record.errno = limit(String(parsed.errno), 40);
            } catch {
              // 错误体可选
            }
          }
        } catch (error) {
          record.error = limit(error, 160);
        }
        return record;
      };
      if (candidates.length > 0) {
        attempts.push(await tryWithToken(0, 'Authorization'));
        if (!attempts[attempts.length - 1]?.zip) {
          attempts.push(await tryWithToken(0, 'wps-token'));
        }
        if (!attempts[attempts.length - 1]?.zip && candidates.length > 1) {
          attempts.push(await tryWithToken(1, 'Authorization'));
        }
      }
      return {
        ...base,
        status: 'ok',
        ...(storageKeys.length > 0 ? { storageKeys } : {}),
        ...(attempts.length > 0 ? { attempts } : { note: 'no token candidates found in storage' })
      };
    }

    // P12：精确取本文档 sessionId，多变体重试 download；成功即解压提字体。
    if (stepName === 'sessionRetry') {
      if (WPS_FILE_ID.length === 0) return { ...base, status: 'error', error: 'file id unavailable' };
      const sessionId = (() => {
        const read = (storage) => {
          let length = 0;
          try {
            length = storage?.length ?? 0;
          } catch {
            return '';
          }
          for (let index = 0; index < length; index += 1) {
            let key = '';
            try {
              key = storage.key(index) ?? '';
            } catch {
              continue;
            }
            if (key.includes(WPS_FILE_ID) && key.endsWith('_sessionId')) {
              try {
                const value = storage.getItem(key);
                if (typeof value === 'string' && value.length > 8 && value.length <= 512) return value;
              } catch {
                continue;
              }
            }
          }
          return '';
        };
        return read(globalThis.sessionStorage) || read(globalThis.localStorage);
      })();
      if (sessionId.length === 0) {
        return { ...base, status: 'error', error: 'no sessionId for this file in storage' };
      }
      const downloadUrl = `/weboffice/api/v3/office/file/${WPS_FILE_ID}/download`;
      const variants = [
        { name: 'header.Authorization', headers: { Authorization: sessionId } },
        { name: 'header.AuthorizationBearer', headers: { Authorization: `Bearer ${sessionId}` } },
        { name: 'header.wps-token', headers: { 'wps-token': sessionId } },
        { name: 'header.wps-sessionid', headers: { 'wps-sessionid': sessionId } },
        { name: 'header.X-Wps-SessionId', headers: { 'X-Wps-SessionId': sessionId } },
        { name: 'header.sessionid', headers: { sessionid: sessionId } },
        { name: 'query.sessionId', url: `${downloadUrl}?sessionId=${encodeURIComponent(sessionId)}` },
        { name: 'query._w_sessionid', url: `${downloadUrl}?_w_sessionid=${encodeURIComponent(sessionId)}` }
      ];
      const fetchVariant = async (variant) => {
        const record = { variant: variant.name };
        try {
          const response = await raceTimeoutMs(
            fetch(variant.url ?? downloadUrl, {
              credentials: 'include',
              ...(variant.headers ? { headers: variant.headers } : {})
            }).then((item) =>
              item.arrayBuffer().then((buffer) => {
                const bytes = new Uint8Array(buffer);
                return {
                  status: item.status,
                  bytes,
                  text: bytes.byteLength <= 2048 ? new TextDecoder().decode(bytes) : ''
                };
              })
            ),
            8000
          );
          record.httpStatus = response.status;
          record.byteLength = response.bytes.byteLength;
          record.zip = response.bytes.byteLength > 4 && response.bytes[0] === 0x50 && response.bytes[1] === 0x4b;
          if (record.zip) {
            record.bytes = response.bytes;
          } else if (response.text.trimStart().startsWith('{')) {
            try {
              const parsed = JSON.parse(response.text);
              if (parsed?.errno !== undefined) record.errno = limit(String(parsed.errno), 40);
            } catch {
              // 错误体可选
            }
          }
        } catch (error) {
          record.error = limit(error, 160);
        }
        return record;
      };
      const attempts = [];
      let zipBytes = null;
      for (const variant of variants) {
        const record = await fetchVariant(variant);
        attempts.push({ variant: record.variant, httpStatus: record.httpStatus, byteLength: record.byteLength, zip: record.zip, ...(record.errno !== undefined ? { errno: record.errno } : {}), ...(record.error ? { error: record.error } : {}) });
        if (record.zip) {
          zipBytes = record.bytes;
          break;
        }
      }
      if (!zipBytes) {
        return { ...base, status: 'ok', sessionIdLength: sessionId.length, attempts };
      }
      // zip 到手：就地解压提取字体表（复用 P8 的解析逻辑形状）。
      const bytes = zipBytes;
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
        try {
          const stream = new Blob([sliced]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
          return new Uint8Array(await raceTimeoutMs(new Response(stream).arrayBuffer(), 8000));
        } catch {
          return null;
        }
      };
      const extractFonts = (xmlText) => {
        const fonts = [];
        const pattern = /<(?:[A-Za-z_][\w.-]*:)?rFonts\b[^>]*>/giu;
        let match;
        while ((match = pattern.exec(xmlText)) !== null && fonts.length < 16) {
          const tag = match[0];
          const eastAsia = /(?:[A-Za-z_][\w.-]*:)?eastAsia\s*=\s*"([^"]{1,64})"/iu.exec(tag)?.[1];
          const ascii = /(?:[A-Za-z_][\w.-]*:)?ascii\s*=\s*"([^"]{1,64})"/iu.exec(tag)?.[1];
          const sz = /<(?:[A-Za-z_][\w.-]*:)?sz\b[^>]*?(?:[A-Za-z_][\w.-]*:)?val\s*=\s*"([0-9]+(?:\.[0-9]+)?)"/iu.exec(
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
      try {
        const entries = readEntries();
        const documentEntry = entries.find((item) => item.name === 'word/document.xml');
        const stylesEntry = entries.find((item) => item.name === 'word/styles.xml');
        const fonts = {};
        if (documentEntry) {
          const data = await inflateEntry(documentEntry);
          if (data) fonts.document = extractFonts(new TextDecoder().decode(data.subarray(0, 200_000)));
        }
        if (stylesEntry) {
          const data = await inflateEntry(stylesEntry);
          if (data) fonts.stylesHead = extractFonts(new TextDecoder().decode(data.subarray(0, 8_000)));
        }
        return { ...base, status: 'ok', zip: true, byteLength: bytes.byteLength, entryCount: entries.length, fonts };
      } catch (error) {
        return { ...base, status: 'ok', zip: true, byteLength: bytes.byteLength, error: `zip parse: ${limit(error, 120)}` };
      }
    }

    // P20：无参调用写入方法，让桥自报必填参数签名（验证在先，缺参不写入）。
    if (stepName === 'pfSignature') {
      const content = await maybeAwait(docRef.Content);
      if (!isObjectLike(content)) return { ...base, status: 'error', error: 'Content unavailable' };
      let paragraphs;
      try {
        paragraphs = await maybeAwait(content.Paragraphs);
      } catch (error) {
        return { ...base, status: 'error', error: `Paragraphs: ${limit(error, 120)}` };
      }
      let item;
      try {
        item = await maybeAwait(paragraphs.Item(1));
      } catch (error) {
        return { ...base, status: 'error', error: `Item(1): ${limit(error, 120)}` };
      }
      let range;
      try {
        range = await maybeAwait(item.Range);
      } catch (error) {
        return { ...base, status: 'error', error: `Range: ${limit(error, 120)}` };
      }
      let pfLive;
      try {
        pfLive = range.ParagraphFormat;
      } catch (error) {
        return { ...base, status: 'error', error: `ParagraphFormat: ${limit(error, 120)}` };
      }
      const out = { stubType: typeof pfLive };
      if (isObjectLike(pfLive)) {
        try {
          out.stubKeys = Object.getOwnPropertyNames(pfLive).slice(0, 24).map((key) => limit(key, 60));
        } catch {
          out.stubKeys = [];
        }
      }
      const callNoArg = async (holder, name) => {
        const record = { method: name };
        try {
          const fn = holder[name];
          if (typeof fn !== 'function') {
            record.status = 'absent';
            return record;
          }
          const value = await maybeAwait(fn.call(holder));
          record.status = 'ok';
          record.returnType = typeof value;
          return record;
        } catch (error) {
          record.status = 'error';
          record.error = limit(error, 200);
          return record;
        }
      };
      let pfSnapshot;
      try {
        pfSnapshot = await maybeAwait(pfLive);
      } catch {
        pfSnapshot = undefined;
      }
      const results = [];
      const holders = [pfLive, ...(isObjectLike(pfSnapshot) && pfSnapshot !== pfLive ? [pfSnapshot] : [])];
      for (const holder of holders) {
        if (!isObjectLike(holder)) continue;
        results.push(await callNoArg(holder, 'SetAlignment'));
        results.push(await callNoArg(holder, 'SetFixedLineSpacing'));
      }
      out.calls = results;
      return { ...base, status: 'ok', ...out };
    }

    // P24c：CommandBars 普查（只读，B①）。Index 必填且要 string；首个成功的 bar 才下钻 Controls。
    if (stepName === 'cbCensus') {
      const out = { probes: [] };
      const probeFn = async (holder, name) => {
        const record = { target: name };
        try {
          const fn = holder[name];
          record.type = typeof fn;
          if (typeof fn !== 'function') return record;
          const value = await maybeAwait(fn.call(holder));
          record.returnType = typeof value;
          if (value !== null && typeof value === 'object') {
            record.keys = Object.getOwnPropertyNames(value).slice(0, 20).map((key) => limit(key, 60));
            const count = await maybeAwait(value.Count);
            if (typeof count === 'number') record.count = count;
          }
          return record;
        } catch (error) {
          record.error = limit(error, 160);
          return record;
        }
      };
      out.probes.push(await probeFn(appRef, 'CommandBars'));
      let listed = false;
      const describeBar = async (record, value) => {
        record.returnType = typeof value;
        if (value === null || typeof value !== 'object') {
          if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
            record.scalar = value;
          }
          return;
        }
        record.keys = Object.getOwnPropertyNames(value).slice(0, 20).map((key) => limit(key, 60));
        try {
          const count = await maybeAwait(value.Count);
          if (typeof count === 'number') record.count = count;
        } catch {
          // Count optional
        }
        try {
          const barName = await maybeAwait(value.Name);
          if (typeof barName === 'string') record.name = limit(barName, 80);
        } catch {
          // Name optional
        }
        if (listed) return;
        listed = true;
        let controlsObj = value.Controls;
        if (typeof controlsObj === 'function') {
          try {
            controlsObj = await maybeAwait(controlsObj.call(value));
          } catch (error) {
            record.controlsError = limit(error, 120);
            return;
          }
        }
        if (controlsObj === null || typeof controlsObj !== 'object') return;
        let controlCount;
        try {
          controlCount = await maybeAwait(controlsObj.Count);
        } catch {
          controlCount = undefined;
        }
        if (typeof controlCount === 'number') record.controlCount = controlCount;
        const rows = [];
        const max = Math.min(typeof controlCount === 'number' ? controlCount : 6, 6);
        const itemFn = controlsObj.Item;
        for (let i = 1; i <= max; i += 1) {
          try {
            let control;
            if (typeof itemFn === 'function') {
              try {
                control = await maybeAwait(itemFn.call(controlsObj, { Index: String(i) }));
              } catch {
                try {
                  control = await maybeAwait(itemFn.call(controlsObj, { Index: i }));
                } catch {
                  control = await maybeAwait(itemFn.call(controlsObj, String(i)));
                }
              }
            }
            if (control === null || typeof control !== 'object') {
              rows.push({ i, status: 'empty' });
              continue;
            }
            const row = { i, keys: Object.getOwnPropertyNames(control).slice(0, 10).map((key) => limit(key, 40)) };
            try {
              const caption = await maybeAwait(control.Caption);
              if (typeof caption === 'string') row.caption = limit(caption, 40);
            } catch {
              // optional
            }
            try {
              const id = await maybeAwait(control.Id);
              if (typeof id === 'number' || typeof id === 'string') row.id = id;
            } catch {
              // optional
            }
            rows.push(row);
          } catch (error) {
            rows.push({ i, error: limit(error, 80) });
          }
        }
        if (rows.length > 0) record.controls = rows;
      };
      const tryIndexed = async (label, invoke) => {
        const record = { target: label };
        try {
          const fn = appRef.CommandBars;
          if (typeof fn !== 'function') {
            record.type = 'absent';
            return record;
          }
          await describeBar(record, await invoke(fn));
          return record;
        } catch (error) {
          record.error = limit(error, 160);
          return record;
        }
      };
      out.probes.push(await tryIndexed('CommandBars({Index:1})', (fn) => maybeAwait(fn.call(appRef, { Index: 1 }))));
      out.probes.push(await tryIndexed('CommandBars({Index:"1"})', (fn) => maybeAwait(fn.call(appRef, { Index: '1' }))));
      out.probes.push(await tryIndexed('CommandBars({Index:"Standard"})', (fn) => maybeAwait(fn.call(appRef, { Index: 'Standard' }))));
      out.probes.push(await tryIndexed('CommandBars({Index:"Formatting"})', (fn) => maybeAwait(fn.call(appRef, { Index: 'Formatting' }))));
      out.probes.push(await tryIndexed('CommandBars({Index:"Menu Bar"})', (fn) => maybeAwait(fn.call(appRef, { Index: 'Menu Bar' }))));
      out.probes.push(await tryIndexed('CommandBars("1")', (fn) => maybeAwait(fn.call(appRef, '1'))));
      // ExecuteMso / FindControl 存在性（不执行）
      for (const name of ['ExecuteMso', 'FindControl']) {
        try {
          out.probes.push({ target: `app.${name}`, type: typeof appRef[name] });
        } catch {
          out.probes.push({ target: `app.${name}`, type: 'err' });
        }
      }
      return { ...base, status: 'ok', ...out };
    }

    // P24：逐写逐沉降 A/B——2/3 段快照层、5/6 段 live 层，每次 Alignment=3 后立即 WhenStacksEmpty。
    if (stepName === 'pfSeqAB') {
      const contentRef = await maybeAwait(docRef.Content);
      if (!isObjectLike(contentRef)) return { ...base, status: 'error', error: 'Content unavailable' };
      let paragraphs;
      try {
        paragraphs = await maybeAwait(contentRef.Paragraphs);
      } catch (error) {
        return { ...base, status: 'error', error: `Paragraphs: ${limit(error, 120)}` };
      }
      const sleepLocal = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const settle = async () => {
        for (const holder of [appRef]) {
          try {
            const fn = holder.WhenStacksEmpty;
            if (typeof fn === 'function') {
              await Promise.race([Promise.resolve(fn.call(holder)), sleepLocal(2000)]);
              return;
            }
          } catch {
            continue;
          }
        }
        await sleepLocal(300);
      };
      const results = [];
      for (const paragraphIndex of [2, 3, 5, 6]) {
        const record = { paragraph: paragraphIndex, layer: paragraphIndex <= 3 ? 'snapshot' : 'live' };
        try {
          const item = await maybeAwait(paragraphs.Item(paragraphIndex));
          const range = await maybeAwait(item.Range);
          const pfLive = range.ParagraphFormat;
          let target = pfLive;
          if (paragraphIndex <= 3) {
            target = await maybeAwait(pfLive);
          }
          if (!isObjectLike(target)) {
            record.status = 'pf-unavailable';
            results.push(record);
            continue;
          }
          try {
            target.Alignment = 3;
            record.assign = 'ok';
          } catch (error) {
            record.assign = 'error';
            record.error = limit(error, 120);
          }
          await settle();
          record.settled = true;
          try {
            const alignment = await maybeAwait(target.Alignment);
            record.readback = alignment === undefined ? 'undefined' : alignment;
          } catch (error) {
            record.readback = `err:${limit(error, 60)}`;
          }
        } catch (error) {
          record.status = 'path-error';
          record.error = limit(error, 120);
        }
        results.push(record);
      }
      return { ...base, status: 'ok', writes: results };
    }

    // P24c：合成 Ctrl+J（B②）——先用 Select/SetRange/赋值选中第 4 段，再派发非 trusted 键盘。
    if (stepName === 'keyJustify') {
      const contentRef = await maybeAwait(docRef.Content);
      if (!isObjectLike(contentRef)) return { ...base, status: 'error', error: 'Content unavailable' };
      let paragraphs;
      try {
        paragraphs = await maybeAwait(contentRef.Paragraphs);
      } catch (error) {
        return { ...base, status: 'error', error: `Paragraphs: ${limit(error, 120)}` };
      }
      const record = { attempts: [] };
      const readPos = async (holder, name) => {
        try {
          const value = holder[name];
          if (typeof value === 'function') return await maybeAwait(value.call(holder));
          return await maybeAwait(value);
        } catch {
          return undefined;
        }
      };
      const attempt = async (label, runner) => {
        const row = { target: label };
        try {
          await runner();
          row.status = 'ok';
        } catch (error) {
          row.status = 'error';
          row.error = limit(error, 100);
        }
        record.attempts.push(row);
        return row.status === 'ok';
      };
      try {
        const item = await maybeAwait(paragraphs.Item(4));
        const range = await maybeAwait(item.Range);
        record.selectType = typeof range.Select;
        const start = await readPos(range, 'Start');
        const end = await readPos(range, 'End');
        record.startType = typeof start;
        record.endType = typeof end;
        if (typeof start === 'number') record.start = start;
        if (typeof end === 'number') record.end = end;
        if (typeof range.Select === 'function') {
          if (await attempt('range.Select()', () => maybeAwait(range.Select.call(range)))) {
            record.select = 'ok';
          } else {
            await attempt('range.Select({})', () => maybeAwait(range.Select.call(range, {})));
          }
        } else if (range.Select !== undefined && range.Select !== null) {
          await attempt('await range.Select', () => maybeAwait(range.Select));
        }
        if (record.select !== 'ok' && typeof item.Select === 'function') {
          if (await attempt('item.Select()', () => maybeAwait(item.Select.call(item)))) {
            record.select = 'ok';
          }
        }
        if (record.select !== 'ok') {
          let selection;
          try {
            selection = await maybeAwait(appRef.Selection);
          } catch (error) {
            record.attempts.push({ target: 'app.Selection', status: 'error', error: limit(error, 80) });
          }
          if (isObjectLike(selection)) {
            record.selectionKeys = Object.getOwnPropertyNames(selection).slice(0, 16).map((key) => limit(key, 40));
            if (typeof selection.SetRange === 'function' && typeof start === 'number' && typeof end === 'number') {
              if (await attempt('Selection.SetRange({Start,End})', () => maybeAwait(selection.SetRange.call(selection, { Start: start, End: end })))) {
                record.select = 'ok';
              } else {
                await attempt('Selection.SetRange(start,end)', () => maybeAwait(selection.SetRange.call(selection, start, end)));
              }
            }
            if (record.select !== 'ok' && typeof start === 'number' && typeof end === 'number') {
              if (await attempt('Selection.Start/End assign', () => {
                selection.Start = start;
                selection.End = end;
              })) {
                record.select = 'ok';
              }
            }
          }
        }
        if (record.select !== 'ok') record.select = 'absent';
      } catch (error) {
        record.select = 'error';
        record.error = limit(error, 120);
      }
      const sleepLocal = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      await sleepLocal(300);
      // 找焦点目标：canvas / activeElement / body
      let target = null;
      try {
        target = document.querySelector('canvas') ?? document.activeElement ?? document.body;
      } catch {
        target = document.body;
      }
      record.targetTag = target?.tagName?.toLowerCase?.() ?? '';
      const dispatch = (type, keyCode) => {
        try {
          const event = new KeyboardEvent(type, {
            key: 'j',
            code: 'KeyJ',
            ctrlKey: true,
            bubbles: true,
            cancelable: true,
            keyCode,
            which: keyCode
          });
          return target.dispatchEvent(event);
        } catch (error) {
          return `err:${limit(error, 80)}`;
        }
      };
      try {
        target.focus?.();
      } catch {
        // focus 可选
      }
      const down = dispatch('keydown', 74);
      const press = dispatch('keypress', 106);
      const up = dispatch('keyup', 74);
      record.dispatch = { down: String(down), press: String(press), up: String(up), isTrusted: false };
      await sleepLocal(500);
      return { ...base, status: 'ok', ...record };
    }

    // P25：无参 SetAlignment 抓签名（对照行距 SetFixedLineSpacing 的突破方式）。
    if (stepName === 'setAlignSig') {
      const contentRef = await maybeAwait(docRef.Content);
      if (!isObjectLike(contentRef)) return { ...base, status: 'error', error: 'Content unavailable' };
      let paragraphs;
      try {
        paragraphs = await maybeAwait(contentRef.Paragraphs);
      } catch (error) {
        return { ...base, status: 'error', error: `Paragraphs: ${limit(error, 120)}` };
      }
      const item = await maybeAwait(paragraphs.Item(7));
      const range = await maybeAwait(item.Range);
      const pfLive = range.ParagraphFormat;
      const holders = [];
      if (isObjectLike(pfLive)) holders.push({ layer: 'live', holder: pfLive });
      try {
        const snapshot = await maybeAwait(pfLive);
        if (isObjectLike(snapshot) && snapshot !== pfLive) {
          holders.push({ layer: 'snapshot', holder: snapshot });
        }
      } catch {
        // snapshot optional
      }
      const probes = [];
      for (const { layer, holder } of holders) {
        const record = { layer };
        try {
          const fn = holder.SetAlignment;
          record.type = typeof fn;
          if (typeof fn !== 'function') {
            probes.push(record);
            continue;
          }
          await maybeAwait(fn.call(holder));
          record.noArg = 'ok';
        } catch (error) {
          record.noArg = 'error';
          record.error = limit(error, 160);
        }
        probes.push(record);
      }
      return { ...base, status: 'ok', paragraph: 7, probes };
    }

    // P25：只改第 7 段（当前已保存 jc 为 right）。先位置参数，再对象参数；成功一种即停。
    if (stepName === 'setAlignOne') {
      const contentRef = await maybeAwait(docRef.Content);
      if (!isObjectLike(contentRef)) return { ...base, status: 'error', error: 'Content unavailable' };
      let paragraphs;
      try {
        paragraphs = await maybeAwait(contentRef.Paragraphs);
      } catch (error) {
        return { ...base, status: 'error', error: `Paragraphs: ${limit(error, 120)}` };
      }
      const sleepLocal = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const settle = async () => {
        try {
          const fn = appRef.WhenStacksEmpty;
          if (typeof fn === 'function') {
            await Promise.race([Promise.resolve(fn.call(appRef)), sleepLocal(2000)]);
            return;
          }
        } catch {
          // fall through
        }
        await sleepLocal(300);
      };
      const item = await maybeAwait(paragraphs.Item(7));
      const range = await maybeAwait(item.Range);
      const pfLive = range.ParagraphFormat;
      const holders = [];
      if (isObjectLike(pfLive)) holders.push({ layer: 'live', holder: pfLive });
      try {
        const snapshot = await maybeAwait(pfLive);
        if (isObjectLike(snapshot) && snapshot !== pfLive) {
          holders.push({ layer: 'snapshot', holder: snapshot });
        }
      } catch {
        // snapshot optional
      }
      const variants = [
        { name: 'positional', args: [3] },
        { name: 'alignmentObj', args: [{ Alignment: 3 }] },
        { name: 'valueObj', args: [{ Value: 3 }] }
      ];
      const attempts = [];
      let applied;
      outer: for (const { layer, holder } of holders) {
        let fn;
        try {
          fn = holder.SetAlignment;
        } catch {
          fn = undefined;
        }
        if (typeof fn !== 'function') {
          attempts.push({ layer, type: typeof fn });
          continue;
        }
        for (const variant of variants) {
          const row = { layer, variant: variant.name };
          try {
            await maybeAwait(fn.call(holder, ...variant.args));
            row.status = 'ok';
            attempts.push(row);
            applied = row;
            break outer;
          } catch (error) {
            row.status = 'error';
            row.error = limit(error, 120);
            attempts.push(row);
          }
        }
      }
      await settle();
      let readback = 'unread';
      const readTarget = holders[holders.length - 1]?.holder ?? pfLive;
      try {
        const alignment = await maybeAwait(readTarget?.Alignment);
        readback = alignment === undefined ? 'undefined' : alignment;
      } catch (error) {
        readback = `err:${limit(error, 60)}`;
      }
      return {
        ...base,
        status: 'ok',
        paragraph: 7,
        applied: applied ?? null,
        attempts,
        readback,
        settled: true
      };
    }

    // P26：只改第 7 段 Alignment 属性（P25 的 SetAlignment 空参/位置参数都“成功”但不回读、不落盘）。
    if (stepName === 'alignPropOne') {
      const contentRef = await maybeAwait(docRef.Content);
      if (!isObjectLike(contentRef)) return { ...base, status: 'error', error: 'Content unavailable' };
      let paragraphs;
      try {
        paragraphs = await maybeAwait(contentRef.Paragraphs);
      } catch (error) {
        return { ...base, status: 'error', error: `Paragraphs: ${limit(error, 120)}` };
      }
      const sleepLocal = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const settle = async () => {
        try {
          const fn = appRef.WhenStacksEmpty;
          if (typeof fn === 'function') {
            await Promise.race([Promise.resolve(fn.call(appRef)), sleepLocal(2000)]);
            return;
          }
        } catch {
          // fall through
        }
        await sleepLocal(300);
      };
      const item = await maybeAwait(paragraphs.Item(7));
      const range = await maybeAwait(item.Range);
      const pfLive = range.ParagraphFormat;
      const holders = [];
      if (isObjectLike(pfLive)) holders.push({ layer: 'live', holder: pfLive });
      try {
        const snapshot = await maybeAwait(pfLive);
        if (isObjectLike(snapshot) && snapshot !== pfLive) {
          holders.push({ layer: 'snapshot', holder: snapshot });
        }
      } catch {
        // snapshot optional
      }
      const writes = [];
      for (const { layer, holder } of holders) {
        const row = { layer };
        try {
          holder.Alignment = 3;
          row.assign = 'ok';
        } catch (error) {
          row.assign = 'error';
          row.error = limit(error, 120);
        }
        try {
          const alignment = await maybeAwait(holder.Alignment);
          row.readback = alignment === undefined ? 'undefined' : alignment;
        } catch (error) {
          row.readback = `err:${limit(error, 60)}`;
        }
        writes.push(row);
      }
      await settle();
      return { ...base, status: 'ok', paragraph: 7, writes, settled: true };
    }

    // P32：只查询两端/居中命令名，不 Execute，避免改文档、避免卡死。
    if (stepName === 'cbJustify') {
      const out = { probes: [] };
      const fn = appRef.CommandBars;
      out.commandBarsType = typeof fn;
      try {
        out.checkAvailableType = typeof fn?.CheckAvailable;
      } catch {
        out.checkAvailableType = 'err';
      }
      const tryOne = async (label, invoke) => {
        const record = { target: label };
        try {
          const value = await invoke();
          record.returnType = value === null ? 'null' : typeof value;
          if (value !== null && typeof value === 'object') {
            record.keys = Object.getOwnPropertyNames(value).slice(0, 16).map((key) => limit(key, 40));
            try {
              const name = await maybeAwait(value.Name);
              if (typeof name === 'string') record.name = limit(name, 40);
            } catch {
              // optional
            }
            try {
              record.executeType = typeof value.Execute;
            } catch {
              record.executeType = 'err';
            }
          } else if (typeof value === 'boolean' || typeof value === 'string' || typeof value === 'number') {
            record.scalar = value;
          }
          return record;
        } catch (error) {
          record.error = limit(error, 140);
          return record;
        }
      };
      if (typeof fn !== 'function') {
        return { ...base, status: 'ok', ...out };
      }
      out.probes.push(
        await tryOne('CommandBars(StartTab)', () => maybeAwait(fn.call(appRef, { Index: 'StartTab' })))
      );
      let bar;
      try {
        bar = await maybeAwait(fn.call(appRef, { Index: 'StartTab' }));
      } catch (error) {
        out.barError = limit(error, 120);
      }
      if (isObjectLike(bar)) {
        const controlsFn = bar.Controls;
        out.controlsType = typeof controlsFn;
        const rows = [];
        if (typeof controlsFn === 'function') {
          for (let i = 1; i <= 12; i += 1) {
            const row = { i };
            try {
              const control = await maybeAwait(controlsFn.call(bar, { Index: i }));
              row.returnType = control === null ? 'null' : typeof control;
              if (isObjectLike(control)) {
                row.keys = Object.getOwnPropertyNames(control).slice(0, 14).map((key) => limit(key, 40));
                try {
                  const caption = await maybeAwait(control.Caption);
                  if (typeof caption === 'string') row.caption = limit(caption, 40);
                } catch {
                  // optional
                }
                try {
                  const tooltip = await maybeAwait(control.TooltipText);
                  if (typeof tooltip === 'string') row.tooltip = limit(tooltip, 40);
                } catch {
                  // optional
                }
                try {
                  const id = await maybeAwait(control.Id);
                  if (typeof id === 'number' || typeof id === 'string') row.id = id;
                } catch {
                  // optional
                }
                try {
                  row.executeType = typeof control.Execute;
                } catch {
                  row.executeType = 'err';
                }
              }
            } catch (error) {
              row.error = limit(error, 120);
              if (/不存在|不正确/u.test(row.error)) break;
            }
            rows.push(row);
          }
        }
        out.controls = rows;
      }
      return { ...base, status: 'ok', ...out };
    }

    // P31 保留：await Content 后写 Alignment=3。
    if (stepName === 'alignPropText') {
      const sleepLocal = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const contentRef = await maybeAwait(docRef.Content);
      if (!isObjectLike(contentRef)) return { ...base, status: 'error', error: 'Content unavailable' };
      const out = { attempts: [] };
      const pfLive = contentRef.ParagraphFormat;
      const holders = [];
      if (isObjectLike(pfLive)) holders.push({ layer: 'live', holder: pfLive });
      try {
        const snapshot = await maybeAwait(pfLive);
        if (isObjectLike(snapshot) && snapshot !== pfLive) {
          holders.push({ layer: 'snapshot', holder: snapshot });
        }
      } catch {
        // snapshot optional
      }
      for (const { layer, holder } of holders) {
        const row = { layer };
        try {
          holder.Alignment = 3;
          row.assign = 'ok';
        } catch (error) {
          row.assign = 'error';
          row.error = limit(error, 120);
        }
        try {
          const alignment = await maybeAwait(holder.Alignment);
          row.readback = alignment === undefined ? 'undefined' : alignment;
        } catch (error) {
          row.readback = `err:${limit(error, 60)}`;
        }
        out.attempts.push(row);
      }
      await sleepLocal(300);
      return { ...base, status: 'ok', ...out, settled: true };
    }

    // P37：只测官方 SetAlignment(wdAdjustify=4)，不写 Alignment 属性。避开第 7 段（原为 right）。
    if (stepName === 'setAlignJustify4') {
      const out = { enum: {}, attempts: [] };
      try {
        const enumerated = await maybeAwait(appRef.Enum);
        const mode = enumerated ? await maybeAwait(enumerated.WdAlignmentMode) : undefined;
        if (mode !== null && typeof mode === 'object') {
          for (const key of ['wdLeft', 'wdCenter', 'wdRight', 'wdAdjustify', 'wdFullAdjustify']) {
            try {
              const value = await maybeAwait(mode[key]);
              if (typeof value === 'number' || typeof value === 'string') out.enum[key] = value;
            } catch {
              // skip missing field
            }
          }
        } else {
          out.enumType = mode === null ? 'null' : typeof mode;
        }
      } catch (error) {
        out.enumError = limit(error, 120);
      }
      const justify = typeof out.enum.wdAdjustify === 'number' ? out.enum.wdAdjustify : 4;
      out.justifyValue = justify;
      const contentRef = await maybeAwait(docRef.Content);
      if (!isObjectLike(contentRef)) return { ...base, status: 'error', error: 'Content unavailable', ...out };
      let paragraphs;
      try {
        paragraphs = await maybeAwait(contentRef.Paragraphs);
      } catch (error) {
        return { ...base, status: 'error', error: `Paragraphs: ${limit(error, 80)}`, ...out };
      }
      const itemFn = paragraphs.Item;
      if (typeof itemFn !== 'function') {
        return { ...base, status: 'error', error: 'Item absent', ...out };
      }
      let skippedTitle = false;
      for (let paragraphIndex = 1; paragraphIndex <= 14; paragraphIndex += 1) {
        const row = { paragraph: paragraphIndex };
        try {
          const para = await maybeAwait(itemFn.call(paragraphs, paragraphIndex));
          const range = await maybeAwait(para.Range);
          let raw = await maybeAwait(range.Text);
          if (typeof raw !== 'string') raw = '';
          const compact = raw.replace(/[\r\n\u0007]/gu, '').trim();
          row.textLength = compact.length;
          if (compact.length < 12) {
            row.status = 'skip-short';
            out.attempts.push(row);
            continue;
          }
          if (/[:：]$/u.test(compact)) {
            row.status = 'skip-recipient';
            out.attempts.push(row);
            continue;
          }
          if (!skippedTitle) {
            skippedTitle = true;
            row.status = 'skip-title';
            out.attempts.push(row);
            continue;
          }
          const pf = range.ParagraphFormat;
          const fn = pf && pf.SetAlignment;
          row.fnType = typeof fn;
          if (typeof fn !== 'function') {
            row.status = 'no-SetAlignment';
            out.attempts.push(row);
            continue;
          }
          await maybeAwait(fn.call(pf, justify));
          row.status = 'ok';
          out.paragraph = paragraphIndex;
          out.attempts.push(row);
          break;
        } catch (error) {
          row.status = 'error';
          row.error = limit(error, 120);
          out.attempts.push(row);
        }
      }
      return { ...base, status: 'ok', ...out };
    }

    // 段距签名：只枚举 ParagraphFormat 键/类型，并对白名单 Set* 做无参调用抓签名。
    // 禁止 CloseUp/OpenUp/Space1/Reset（无参即写入）。
    if (stepName === 'pfSpacingSig') {
      const content = await maybeAwait(docRef.Content);
      if (!isObjectLike(content)) return { ...base, status: 'error', error: 'Content unavailable' };
      let paragraphs;
      try {
        paragraphs = await maybeAwait(content.Paragraphs);
      } catch (error) {
        return { ...base, status: 'error', error: `Paragraphs: ${limit(error, 120)}` };
      }
      let item;
      try {
        item = await maybeAwait(paragraphs.Item(1));
      } catch (error) {
        return { ...base, status: 'error', error: `Item(1): ${limit(error, 120)}` };
      }
      let range;
      try {
        range = await maybeAwait(item.Range);
      } catch (error) {
        return { ...base, status: 'error', error: `Range: ${limit(error, 120)}` };
      }
      let pfLive;
      try {
        pfLive = range.ParagraphFormat;
      } catch (error) {
        return { ...base, status: 'error', error: `ParagraphFormat: ${limit(error, 120)}` };
      }
      const listKeys = (value) => {
        const names = [];
        const seen = new Set();
        const add = (key) => {
          if (typeof key !== 'string' || key.length === 0 || key.length > 60 || seen.has(key)) return;
          seen.add(key);
          names.push(key);
        };
        try {
          Object.getOwnPropertyNames(value).forEach(add);
        } catch {
          // proxy may throw
        }
        try {
          Object.keys(value).forEach(add);
        } catch {
          // proxy may throw
        }
        try {
          for (const key in value) add(key);
        } catch {
          // proxy may throw
        }
        return names.slice(0, 48);
      };
      const describeHolder = (holder, layer) => {
        const record = { layer, holderType: typeof holder };
        if (!isObjectLike(holder)) return record;
        record.keys = listKeys(holder);
        const candidates = [
          'SetSpaceBefore',
          'SetSpaceAfter',
          'SpaceBefore',
          'SpaceAfter',
          'SpaceBeforeAuto',
          'SpaceAfterAuto',
          'LineUnitBefore',
          'LineUnitAfter',
          'SetParagraphSpacing',
          'SetParaSpacing',
          'SetBeforeSpacing',
          'SetAfterSpacing',
          'SetSpacingBefore',
          'SetSpacingAfter',
          'SetFixedLineSpacing',
          'SetAlignment',
          'CloseUp',
          'OpenUp'
        ];
        const types = {};
        for (const name of candidates) {
          try {
            types[name] = typeof holder[name];
          } catch (error) {
            types[name] = `throw:${limit(error, 40)}`;
          }
        }
        record.types = types;
        return record;
      };
      const NO_ARG_METHODS = [
        'SetSpaceBefore',
        'SetSpaceAfter',
        'SetParagraphSpacing',
        'SetParaSpacing',
        'SetBeforeSpacing',
        'SetAfterSpacing',
        'SetSpacingBefore',
        'SetSpacingAfter',
        'SpaceBefore',
        'SpaceAfter',
        'SetFixedLineSpacing',
        'SetAlignment'
      ];
      const callNoArg = async (holder, name) => {
        const record = { method: name };
        try {
          const fn = holder[name];
          if (typeof fn !== 'function') {
            record.status = 'absent';
            record.type = typeof fn;
            return record;
          }
          const value = await maybeAwait(fn.call(holder));
          record.status = 'ok';
          record.returnType = typeof value;
          if (typeof value === 'number' && Number.isFinite(value)) record.returnNumber = value;
          return record;
        } catch (error) {
          record.status = 'error';
          record.error = limit(error, 200);
          return record;
        }
      };
      const layers = [];
      layers.push(describeHolder(pfLive, 'live'));
      let pfSnapshot;
      try {
        pfSnapshot = await maybeAwait(pfLive);
      } catch {
        pfSnapshot = undefined;
      }
      if (isObjectLike(pfSnapshot) && pfSnapshot !== pfLive) {
        layers.push(describeHolder(pfSnapshot, 'snapshot'));
      }
      const calls = [];
      const holders = [
        { layer: 'live', holder: pfLive },
        ...(isObjectLike(pfSnapshot) && pfSnapshot !== pfLive
          ? [{ layer: 'snapshot', holder: pfSnapshot }]
          : [])
      ];
      for (const { layer, holder } of holders) {
        if (!isObjectLike(holder)) continue;
        for (const name of NO_ARG_METHODS) {
          const row = await callNoArg(holder, name);
          row.layer = layer;
          calls.push(row);
        }
      }
      return { ...base, status: 'ok', layers, calls };
    }

    return { ...base, status: 'unknown-step' };



  } catch (error) {
    return { ...base, status: 'error', error: limit(error, 200) };
  }
}

async function runStepApiProbe() {
  if (!stepApiButton) return;
  stepApiButton.disabled = true;
  output.textContent = '分步探测中…';
  try {
    const tab = await findTargetTab();
    if (!tab?.id) throw new Error('当前窗口中没有可探测的网页标签页');
    const stepResults = [];
    let consecutiveTimeouts = 0;
    let wedged = false;
    for (let index = 0; index < STEP_LIST.length; index += 1) {
      const stepName = STEP_LIST[index];
      status.textContent = `分步探测 ${index + 1}/${STEP_LIST.length}：${stepName}…`;
      if (wedged) {
        stepResults.push({ step: stepName, status: 'skipped-wedged' });
        continue;
      }

      let results;
      try {
        results = await Promise.race([
          chrome.scripting.executeScript({
            target: { tabId: tab.id, allFrames: true },
            world: 'MAIN',
            func: stepProbeFrame,
            args: [stepName]
          }),
          new Promise((_, reject) => {
            setTimeout(() => reject(new Error('step-timeout')), 10_000);
          })
        ]);
        consecutiveTimeouts = 0;
      } catch (error) {
        const message = String(error?.message || error);
        stepResults.push({ step: stepName, status: message === 'step-timeout' ? 'timeout' : `inject-error:${message.slice(0, 120)}` });
        if (message === 'step-timeout') {
          consecutiveTimeouts += 1;
          if (stepName === 'sanity') {
            wedged = true;
            status.textContent = '基线读超时：WPS 引擎疑似卡死——请强制刷新公文页（Ctrl+Shift+R）或关闭重开文档后再试。';
          } else if (consecutiveTimeouts >= 3) {
            wedged = true;
          }
        }
        continue;
      }
      if (stepName === 'netMap' || stepName === 'replayDocApi' || stepName === 'getTokenReplay' || stepName === 'jcReadback') {
        const frameResults = results
          .map((item) => ({ frameId: item.frameId, ...(item.result ?? {}) }))
          .filter(
            (item) =>
              (Array.isArray(item.resources) && item.resources.length > 0) ||
              (Array.isArray(item.replays) && item.replays.length > 0) ||
              (Array.isArray(item.jc) && item.jc.length > 0) ||
              (stepName === 'jcReadback' && (item.note !== undefined || item.error !== undefined))
          )
          .slice(0, stepName === 'jcReadback' ? 3 : 60);
        stepResults.push({ step: stepName, status: 'ok', frames: frameResults });
      } else {
        const wpsFrame = results
          .map((item) => ({ frameId: item.frameId, ...item.result }))
          .find((item) => item.hasWpsApi === true);
        stepResults.push(
          wpsFrame
            ? { frameId: wpsFrame.frameId, ...results.find((item) => item.frameId === wpsFrame.frameId)?.result }
            : { step: stepName, status: 'no-wps-frame' }
        );
      }
    }
    let safeTabUrl = '';
    try {
      const parsed = new URL(tab.url || '');
      safeTabUrl = `${parsed.origin}${parsed.pathname}`;
    } catch {
      safeTabUrl = '';
    }
    output.textContent = JSON.stringify(
      { generatedAt: new Date().toISOString(), tab: { id: tab.id, title: tab.title, url: safeTabUrl }, steps: stepResults },
      null,
      2
    );
    const jcStep = stepResults.find((item) => item.step === 'jcReadback' && Array.isArray(item.jc));
    const alignStep = stepResults.find((item) => item.step === 'alignAB');
    status.textContent = `完成：sanity=${stepResults[0]?.status ?? '?'} alignAB=${alignStep ? `${alignStep.status}（${(alignStep.writes ?? []).map((item) => `${item.paragraph}:${item.status}${item.error ? '!' : ''}`).join(' ')}` : '?'}${jcStep ? ` jc=[${jcStep.jc.join(',')}]` : ''}${wedged ? '（已跳过）' : ''}`;
  } catch (error) {
    status.textContent = `分步探测失败：${error.message}`;
    output.textContent = error.stack || String(error);
  } finally {
    stepApiButton.disabled = false;
  }
}

async function runPfSpacingSig() {
  if (!spacingSigButton) return;
  spacingSigButton.disabled = true;
  status.textContent = '正在抓取 ParagraphFormat 段距签名（无参，不写文档）…';
  output.textContent = '探测中…';
  try {
    const tab = await findTargetTab();
    if (!tab?.id) throw new Error('当前窗口中没有可探测的网页标签页');
    const executionResults = await Promise.race([
      chrome.scripting.executeScript({
        target: { tabId: tab.id, allFrames: true },
        world: 'MAIN',
        func: stepProbeFrame,
        args: ['pfSpacingSig']
      }),
      new Promise((_, reject) => {
        setTimeout(() => reject(new Error('step-timeout')), 10_000);
      })
    ]);
    const frames = executionResults
      .filter((item) => item.result)
      .map((item) => ({
        frameId: item.frameId,
        hasWpsApi: item.result.hasWpsApi,
        status: item.result.status,
        layers: item.result.layers,
        calls: item.result.calls,
        error: item.result.error
      }))
      .sort((a, b) => a.frameId - b.frameId);
    const report = {
      generatedAt: new Date().toISOString(),
      step: 'pfSpacingSig',
      frames: frames.filter((frame) => frame.hasWpsApi === true || frame.status === 'ok').slice(0, 4)
    };
    if (report.frames.length === 0) {
      report.frames = frames.slice(0, 4);
    }
    output.textContent = JSON.stringify(report, null, 2);
    const hit = report.frames.find((frame) => frame.status === 'ok');
    status.textContent = hit
      ? '完成：请复制报告（keys/types/calls.error）'
      : `未拿到签名（${frames.length} frame）`;
  } catch (error) {
    status.textContent = `段距签名失败：${error.message}`;
    output.textContent = error.stack || String(error);
  } finally {
    spacingSigButton.disabled = false;
  }
}

stepApiButton?.addEventListener('click', runStepApiProbe);
spacingSigButton?.addEventListener('click', runPfSpacingSig);
netCaptureButton?.addEventListener('click', async () => {
  await chrome.tabs.create({ url: chrome.runtime.getURL('capture.html') });
  window.close();
});
reversibleButton.addEventListener('click', runReversibleTest);
copyButton.addEventListener('click', async () => {
  await navigator.clipboard.writeText(output.textContent);
  status.textContent = '报告已复制到剪贴板。';
});
