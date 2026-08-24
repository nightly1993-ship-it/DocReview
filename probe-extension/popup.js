const probeButton = document.querySelector('#probe');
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

async function findTargetTab() {
  const tabs = await chrome.tabs.query({ currentWindow: true });
  const activeTab = tabs.find((tab) => tab.active);
  const webTabs = tabs.filter((item) => /^https?:/i.test(item.url || ''));
  const preferredTestTab = webTabs.find((item) => item.title === 'test');
  return /^https?:/i.test(activeTab?.url || '')
    ? activeTab
    : preferredTestTab || webTabs.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0];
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
reversibleButton.addEventListener('click', runReversibleTest);
copyButton.addEventListener('click', async () => {
  await navigator.clipboard.writeText(output.textContent);
  status.textContent = '报告已复制到剪贴板。';
});
