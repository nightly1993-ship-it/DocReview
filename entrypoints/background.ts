/**
 * M3b MV3 Background service worker. Only two jobs:
 * 1. report whether a local API key exists (boolean, never the key);
 * 2. run one DeepSeek review: read the key from storage.local, POST the fixed
 *    four-field request to the fixed upstream, and return the validated
 *    response (as `unknown` → Schema) or a failure code.
 *
 * It never persists the document body, never follows redirects off the fixed
 * host, and never retries or replays. A worker restart simply fails any
 * in-flight review (MV3 default), which the page treats as failed.
 */

import { defineBackground } from 'wxt/utils/define-background';
import { browser } from 'wxt/browser';
import { handleBackgroundMessage } from '../src/review/background-handler';
import { createDeepSeekReviewer } from '../src/review/deepseek-adapter';
import { createKeyStore, type LocalStorageAdapter } from '../src/review/key-store';
import type { GatewayTransport } from '../src/review/model-gateway-client';
import { createThinkingStore } from '../src/review/thinking';
import {
  executeOneShotWrite,
  type OneShotWriteArgs,
  type OneShotWriteOutcome,
} from '../src/wps/one-shot-write';

const storageAdapter: LocalStorageAdapter = {
  get: (key) => browser.storage.local.get(key),
  set: (values) => browser.storage.local.set(values),
  remove: (key) => browser.storage.local.remove(key),
};

const keyStore = createKeyStore(storageAdapter);
const thinkingStore = createThinkingStore(storageAdapter);

const transport: GatewayTransport = {
  async postJson({ url, headers, body, timeoutMs }) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers,
        body,
        signal: controller.signal,
      });
      const finalHost = new URL(response.url).hostname;
      if (finalHost !== 'api.deepseek.com') {
        throw new Error('redirect-off-host');
      }
      const bodyText = await response.text();
      return { status: response.status, bodyText };
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        throw new Error('timeout', { cause: error });
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  },
};

/** The exact WPS editor origin; the write targets exactly one such frame. */
const WPS_ORIGIN = 'http://192.168.1.7:8089';

/**
 * Finds the single approved WPS frame in the sender tab. Returns the frameId
 * only when exactly one frame has the WPS origin; 0 or >1 is ambiguous and
 * fails closed. Never writes to all frames.
 */
async function findWpsFrameId(
  tabId: number,
): Promise<{ ok: true; frameId: number } | { ok: false }> {
  let frames: { frameId: number; url: string }[] | null;
  try {
    const all = await browser.webNavigation.getAllFrames({ tabId });
    frames = (all ?? []).map((frame) => ({
      frameId: frame.frameId,
      url: frame.url,
    }));
  } catch {
    return { ok: false };
  }
  const wpsFrames = (frames ?? []).filter((frame) => {
    try {
      return new URL(frame.url).origin === WPS_ORIGIN;
    } catch {
      return false;
    }
  });
  if (wpsFrames.length !== 1) return { ok: false };
  return { ok: true, frameId: wpsFrames[0]!.frameId };
}

const writer = {
  async write(
    request: OneShotWriteArgs,
    tabId?: number,
  ): Promise<OneShotWriteOutcome> {
    if (tabId === undefined) {
      return { ok: false, errorCode: 'write-failed' };
    }
    const target = await findWpsFrameId(tabId);
    if (!target.ok) {
      return { ok: false, errorCode: 'target-ambiguous' };
    }
    try {
      const results = await browser.scripting.executeScript<
        [OneShotWriteArgs],
        Promise<OneShotWriteOutcome>
      >({
        target: { tabId, frameIds: [target.frameId] },
        world: 'MAIN',
        func: executeOneShotWrite,
        args: [request],
      });
      const outcome = results[0]?.result;
      if (outcome === undefined) {
        return { ok: false, errorCode: 'inject-failed' };
      }
      return outcome;
    } catch {
      return { ok: false, errorCode: 'inject-failed' };
    }
  },
};

const deps = {
  keyStore,
  reviewer: createDeepSeekReviewer({
    transport,
    getKey: () => keyStore.getKey(),
    getThinkingLevel: () => thinkingStore.getLevel(),
  }),
  writer,
};

export default defineBackground(() => {
  browser.runtime.onMessage.addListener(
    (message: unknown, sender, sendResponse) => {
      void handleBackgroundMessage(deps, message, sender.tab?.id).then(
        (response) => sendResponse(response),
        () => sendResponse({ ok: false, error: 'internal-error' }),
      );
      return true;
    },
  );
});
