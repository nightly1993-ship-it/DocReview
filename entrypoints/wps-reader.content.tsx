/**
 * M2 top-frame coordinator (isolated world, top frame only). It:
 *
 * 1. mounts the Shadow DOM sidebar (with isolated events);
 * 2. owns the page-lifetime DocumentSession (a fresh session id per read);
 * 3. sends a validated `read-request` to the top-frame MAIN orchestrator;
 * 4. receives the single aggregated final `read-result` (self-posted by MAIN)
 *    and `document-invalidated` signals, and applies them to the session.
 *
 * This script performs no writes, no network, no storage, and no logging. All
 * messages are validated by the protocol module, origin-checked, and accepted
 * only when self-posted by the top-frame MAIN world (event.source === window).
 * Requests are posted with an exact targetOrigin, never `*`.
 */

import { defineContentScript } from 'wxt/utils/define-content-script';
import { createShadowRootUi } from 'wxt/utils/content-script-ui/shadow-root';
import ReactDOM from 'react-dom/client';
import { DocumentSession } from '../src/document/document-session';
import {
  MAX_TEXT_LENGTH,
  WPS_READ_READY_EVENT,
  createReadRequest,
  parseDocumentInvalidated,
  parseFinalReadResult,
} from '../src/wps/read-protocol';
import { createSecureRandomId } from '../src/wps/secure-id';
import { SIDEBAR_MAX_Z_INDEX } from '../src/ui/sidebar-layout';
import { Sidebar } from '../src/ui/Sidebar';
import sidebarCss from '../src/ui/sidebar.css?inline';

const MAIN_READY_TIMEOUT_MS = 1500;

export default defineContentScript({
  matches: ['http://192.168.1.2:8089/*'],
  runAt: 'document_idle',
  allFrames: false,
  async main(ctx) {
    if (window !== window.top) return;

    const ownOrigin = window.location.origin;
    let session = new DocumentSession();
    let activeRequestId: string | null = null;
    let readGeneration = 0;
    let mainWorldReady =
      document.documentElement.getAttribute('data-docreview-wps-ready') === '1';
    let reactRoot: ReactDOM.Root | null = null;

    function render(): void {
      if (reactRoot === null) return;
      reactRoot.render(
        <Sidebar
          snapshot={session.snapshot()}
          onRetry={startRead}
          onClose={closeSidebar}
        />,
      );
    }

    function postReadRequest(requestId: string, generation: number): void {
      if (generation !== readGeneration) return;
      window.postMessage(createReadRequest(requestId, MAX_TEXT_LENGTH), ownOrigin);
    }

    function startRead(): void {
      readGeneration += 1;
      const generation = readGeneration;
      activeRequestId = createSecureRandomId();
      // A fresh DocumentSession (new id) per read; old sessions are discarded.
      session = new DocumentSession();
      render();

      if (mainWorldReady) {
        postReadRequest(activeRequestId, generation);
        return;
      }

      let posted = false;
      const sendWhenReady = (): void => {
        if (posted || generation !== readGeneration) return;
        posted = true;
        postReadRequest(activeRequestId as string, generation);
      };
      ctx.addEventListener(window, WPS_READ_READY_EVENT, sendWhenReady, {
        once: true,
      });
      ctx.setTimeout(sendWhenReady, MAIN_READY_TIMEOUT_MS);
    }

    function invalidateSession(errorCode: 'document-changed' | 'unknown'): void {
      readGeneration += 1;
      activeRequestId = null;
      session.invalidate(errorCode);
      render();
    }

    function closeSidebar(): void {
      readGeneration += 1;
      activeRequestId = null;
      session.invalidate('unknown');
      ui.remove();
    }

    const ui = await createShadowRootUi(ctx, {
      name: 'docreview-sidebar',
      position: 'overlay',
      alignment: 'top-right',
      zIndex: SIDEBAR_MAX_Z_INDEX,
      isolateEvents: true,
      css: sidebarCss,
      onMount(container) {
        const app = document.createElement('div');
        container.append(app);
        reactRoot = ReactDOM.createRoot(app);
        return reactRoot;
      },
      onRemove(root) {
        root?.unmount();
        reactRoot = null;
      },
    });

    // Keep `mainWorldReady` current for subsequent re-reads.
    ctx.addEventListener(window, WPS_READ_READY_EVENT, () => {
      mainWorldReady = true;
    });

    ctx.addEventListener(window, 'message', (event: MessageEvent) => {
      if (event.origin !== ownOrigin) return;
      if (event.source !== window) return;

      const invalidated = parseDocumentInvalidated(event.data);
      if (invalidated !== null) {
        invalidateSession('document-changed');
        return;
      }

      const finalResult = parseFinalReadResult(event.data);
      if (finalResult === null) return;
      if (activeRequestId === null || finalResult.requestId !== activeRequestId) {
        return;
      }
      activeRequestId = null;
      if (finalResult.ok) {
        // acceptRawText is generation-guarded: a retry, close, or invalidation
        // that happened while the fingerprint was pending makes this commit a
        // no-op, so an older read can never overwrite a newer one.
        void session.acceptRawText(finalResult.text).then(
          () => render(),
          () => {
            session.markFailed('unknown');
            render();
          },
        );
      } else {
        session.markFailed(finalResult.errorCode);
        render();
      }
    });

    ctx.onInvalidated(() => {
      readGeneration += 1;
      activeRequestId = null;
      session.invalidate('unknown');
      ui.remove();
    });

    ui.mount();
    render();
    startRead();
  },
});
