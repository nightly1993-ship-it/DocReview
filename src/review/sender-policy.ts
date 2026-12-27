/**
 * Background sender policy: which extension context may send which message.
 *
 * Content scripts run inside the OA page renderer and are a lower-trust
 * context; settings actions (OAuth launch, Device Code, model discovery) are
 * accepted only from the extension's own Popup/Options pages, and page actions
 * (review, chat, WPS read/write) only from the approved OA top frame with a
 * concrete `documentId`. Everything else fails closed before any handler runs.
 *
 * `sender.tab` alone is never treated as identity: the Options page is opened
 * in a tab, and a missing tab does not prove an extension page.
 */

/** OA top-page origin the Isolated sidebar coordinator runs in. */
export const OA_PAGE_ORIGIN = 'http://192.168.1.2:8089';

/** Extension pages allowed to send settings messages (WXT output paths). */
export const SETTINGS_PAGE_PATHS: readonly string[] = ['/popup.html', '/options.html'];

export type SenderContext = 'settings-page' | 'oa-page';

/** Structural subset of `chrome.runtime.MessageSender` used by the policy. */
export interface PolicySender {
  id?: string;
  url?: string;
  origin?: string;
  frameId?: number;
  documentId?: string;
  tab?: { id?: number };
}

const MESSAGE_CONTEXT: Readonly<Record<string, SenderContext>> = {
  'docreview-oauth': 'settings-page',
  'docreview-device-auth': 'settings-page',
  'docreview-list-models': 'settings-page',
  'docreview-has-key': 'oa-page',
  'docreview-review': 'oa-page',
  'docreview-chat': 'oa-page',
  'docreview-cancel-model': 'oa-page',
  'docreview-model-heartbeat': 'oa-page',
  'docreview-write': 'oa-page',
  'docreview-numbering-read': 'oa-page',
  'docreview-numbering-convert': 'oa-page',
  'docreview-reveal': 'oa-page',
  'docreview-wps-target': 'oa-page',
  'docreview-layout-read': 'oa-page',
  'docreview-layout-live-read': 'oa-page',
  'docreview-layout-apply': 'oa-page',
};

/** Every message type with a sender rule; anything else is refused. */
export const POLICY_MESSAGE_TYPES: readonly string[] = Object.keys(MESSAGE_CONTEXT);

/** The OA page identity (tab + document) of an approved page sender, else null. */
export function oaPageTarget(
  sender: PolicySender | undefined,
  extensionId: string,
): { tabId: number; documentId: string } | null {
  if (sender === undefined || sender.id !== extensionId) return null;
  const tabId = sender.tab?.id;
  if (typeof tabId !== 'number' || tabId < 0) return null;
  if (sender.frameId !== 0) return null;
  if (sender.origin !== OA_PAGE_ORIGIN) return null;
  if (typeof sender.documentId !== 'string' || sender.documentId.length === 0) return null;
  return { tabId, documentId: sender.documentId };
}

function isSettingsPage(sender: PolicySender, extensionId: string): boolean {
  if (typeof sender.url !== 'string') return false;
  let url: URL;
  try {
    url = new URL(sender.url);
  } catch {
    return false;
  }
  return (
    url.protocol === 'chrome-extension:' &&
    url.host === extensionId &&
    SETTINGS_PAGE_PATHS.includes(url.pathname)
  );
}

/** Classifies a runtime sender; null means no message is accepted from it. */
export function senderContext(
  sender: PolicySender | undefined,
  extensionId: string,
): SenderContext | null {
  if (sender === undefined || sender.id !== extensionId) return null;
  if (isSettingsPage(sender, extensionId)) return 'settings-page';
  if (oaPageTarget(sender, extensionId) !== null) return 'oa-page';
  return null;
}

/** True only when the message's declared type is allowed from this sender. */
export function isMessageAllowed(
  message: unknown,
  sender: PolicySender | undefined,
  extensionId: string,
): boolean {
  if (message === null || typeof message !== 'object') return false;
  const type = (message as { type?: unknown }).type;
  if (typeof type !== 'string' || !Object.hasOwn(MESSAGE_CONTEXT, type)) return false;
  const context = senderContext(sender, extensionId);
  return context !== null && MESSAGE_CONTEXT[type] === context;
}
