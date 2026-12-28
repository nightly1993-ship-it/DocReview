import { executeOneShotLiveLayoutRead } from '../src/wps/one-shot-live-layout-read';
import { APPROVED_WPS_ORIGINS } from '../src/wps/origins';
import { executeOneShotNumberingRead } from '../src/wps/one-shot-numbering-read';
import {
  executeOneShotNumberingConvert,
  type OneShotNumberingConvertArgs,
} from '../src/wps/one-shot-numbering-convert';
import {
  isMatchingNumberingConvertPlan,
  parseNumberingConvertOutcome,
  parseNumberingReadOutcome,
  type NumberingConvertOutcome,
  type NumberingReadOutcome,
} from '../src/review/numbering-messages';
import { parseLayoutFinding } from '../src/review/messages';
/**
 * MV3 Background service worker. Jobs:
 * 1. resolve the active provider credential (API key or OAuth, auto-refreshing
 *    when a refresh token exists and the access token is known-expired);
 * 2. run one review or chat against the active model through the matching API
 *    adapter and validate the response as `unknown` → Schema;
 * 3. one-shot MAIN WPS text write.
 *
 * It never persists the document body, never follows redirects off the
 * requested origin, and never retries or replays a write. A worker restart
 * simply fails any in-flight request (MV3 default), which the page treats as
 * failed. Device Code pending may survive only in storage.session and advances
 * again solely after an explicit user poll; no network action is replayed.
 */

import { defineBackground } from 'wxt/utils/define-background';
import { browser } from 'wxt/browser';
import {
  handleBackgroundMessage,
  type ModelDiscoveryRuntime,
  type ProgressTarget,
} from '../src/review/background-handler';
import { isMessageAllowed, oaPageTarget } from '../src/review/sender-policy';
import { createStorageRestriction, restrictStorageToTrustedContexts } from '../src/review/provider/storage-access';
import {
  freshGrants,
  isExactOriginPattern,
  pruneUnusedOrigins,
} from '../src/review/provider/origin-pruning';
import {
  isLayoutReadMainOutcome,
  parseLayoutApplyOutcome,
  parseOneShotWriteOutcome,
  parseOneShotRevealOutcome,
} from '../src/review/messages';
import { createOpenAICompatibleReviewer } from '../src/review/provider/deepseek-adapter';
import { API_ADAPTERS, authHeadersFor } from '../src/review/provider/api-adapters';
import { type LocalStorageAdapter } from '../src/review/provider/key-store';
import type { GatewayTransport } from '../src/review/gateway/model-gateway-client';
import {
  ACTIVE_PROVIDER_ID_KEY,
  PROVIDER_PROFILES_KEY,
  authBindingOf,
  originPatternFromUrl,
} from '../src/review/provider/provider-profile';
import { DEEPSEEK_KEY_STORAGE_KEY } from '../src/review/provider/key-store';
import { createProviderStore } from '../src/review/provider/provider-store';
import { maybeRefreshOAuth } from '../src/review/auth/oauth-refresh';
import { createModelTasks } from '../src/review/model-tasks';
import {
  createRedirectLockedGetJson,
  createRedirectLockedPostJson,
} from '../src/review/auth/redirect-locked-fetch';
import {
  configuredModelsUrl,
  parseConfiguredModelsResponse,
  codexModelsUrl,
  XAI_MODELS_URL,
  parseCodexModelsResponse,
  parseXaiModelsResponse,
  runModelsDiscovery,
} from '../src/review/provider/model-discovery';
import { resolveDiscoveryCredential } from '../src/review/provider/discovery-credential';
import {
  createDeviceAuthCoordinator,
  type DeviceAuthStorage,
} from '../src/review/auth/device-auth';
import { createThinkingStore } from '../src/review/provider/thinking';
import { getProviderPreset } from '../src/review/provider/model-catalog';
import type { CredentialContext } from '../src/review/provider/deepseek-adapter';
import {
  executeOneShotWrite,
  type OneShotWriteArgs,
  type OneShotWriteOutcome,
} from '../src/wps/one-shot-write';
import {
  executeOneShotReveal,
  type OneShotRevealArgs,
  type OneShotRevealOutcome,
} from '../src/wps/one-shot-reveal';

import {
  executeOneShotLayoutRead,
  type OneShotLayoutReadOutcome,
  type LayoutReadOutcome,
} from '../src/wps/one-shot-layout-read';
import {
  executeOneShotLayoutApply,
  type LayoutApplyOutcome,
  type OneShotLayoutApplyOptions,
} from '../src/wps/one-shot-layout-apply';
import { wpsTargetOf } from '../src/wps/wps-target';

// Keys and OAuth tokens live in storage.local; keep it out of content
// scripts (they run in the OA page renderer). No write goes through while
// the restriction cannot be confirmed.
const ensureStorageRestricted = createStorageRestriction(
  browser.storage.local as unknown as Parameters<typeof createStorageRestriction>[0],
);
const storageAdapter: LocalStorageAdapter = {
  get: (key) => browser.storage.local.get(key),
  getMany: (keys) => browser.storage.local.get([...keys]),
  set: async (values) => {
    await ensureStorageRestricted();
    await browser.storage.local.set(values);
  },
  remove: (key) => browser.storage.local.remove(key),
};

const providerStore = createProviderStore(storageAdapter);
const thinkingStore = createThinkingStore(storageAdapter);
const sessionStorageAdapter: DeviceAuthStorage = {
  get: (key) => browser.storage.session.get(key),
  set: (values) => browser.storage.session.set(values),
  remove: (key) => browser.storage.session.remove(key),
};

// Shared redirect-locked POST transport: `redirect: 'error'` guarantees the
// API key / authorization code / PKCE verifier are never sent to a redirected
// origin. Aborts map to a `timeout` error; everything else fails closed.
const redirectLockedPostJson = createRedirectLockedPostJson();

// Shared redirect-locked GET transport for read-only model discovery; a
// normal `redirect: 'follow'` GET would forward the Bearer/account headers to
// a redirected origin, so discovery always uses `redirect: 'error'` too.
const redirectLockedGetJson = createRedirectLockedGetJson();

/** Defense in depth: every runtime network destination must have its exact origin. */
async function hasOriginPermission(url: string): Promise<boolean> {
  const origin = originPatternFromUrl(url);
  return origin !== null && browser.permissions.contains({ origins: [origin] });
}

async function permissionCheckedPost(
  input: Parameters<typeof redirectLockedPostJson>[0],
) {
  if (!(await hasOriginPermission(input.url))) {
    throw new Error('origin-permission-missing');
  }
  return redirectLockedPostJson(input);
}

const transport: GatewayTransport = { postJson: permissionCheckedPost };
const deviceAuth = createDeviceAuthCoordinator({
  session: sessionStorageAdapter,
  providers: providerStore,
  post: permissionCheckedPost,
});

/**
 * Connection-time model discovery for configured APIs and subscriptions.
 * Each branch only uses the stored, binding-checked credential for its
 * provider; the GET goes to the same origin as that provider's model API
 * (permission re-checked before each call, redirect-locked so a Bearer header
 * can never follow a redirect), and the raw payload is parsed strictly so the
 * Popup only ever sees a bounded id/label list. Nothing is persisted.
 */
const supergrokModelLabels = new Map(
  (getProviderPreset('preset-supergrok')?.models ?? []).map(
    (model) => [model.id, model.label] as const,
  ),
);

const modelDiscovery: ModelDiscoveryRuntime = {
  async list(profile) {
    const credential = await resolveDiscoveryCredential(providerStore, profile, (url, body) =>
      permissionCheckedPost({ url, body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeoutMs: 30_000 }));
    if (credential === null || credential.binding !== authBindingOf(profile)) return { ok: false, error: 'no-credential' };
    const isCurrent = async (): Promise<boolean> => {
      const current = await providerStore.getCredentialRecord(profile.id);
      return current !== null && current.binding === credential.binding
        && current.generation === credential.generation && current.value === credential.value;
    };
    let url: string | null;
    let parse: (body: string) => ReturnType<typeof parseCodexModelsResponse>;
    if (profile.authDriver === 'openai-codex-device') {
      if (!credential.accountId) return { ok: false, error: 'no-account' };
      url = codexModelsUrl(browser.runtime.getManifest().version); parse = parseCodexModelsResponse;
    } else if (profile.authDriver === 'xai-device') {
      url = XAI_MODELS_URL; parse = body => parseXaiModelsResponse(body, supergrokModelLabels);
    } else {
      url = configuredModelsUrl(profile);
      parse = body => parseConfiguredModelsResponse(body, profile);
    }
    if (!url) return { ok: false, error: 'profile-invalid' };
    const outcome = await runModelsDiscovery({ url,
      ...(profile.authDriver === 'openai-codex-device' || profile.authDriver === 'xai-device' ? {} : { pagination: profile.api === 'google-generative-ai' ? 'google' as const : profile.api === 'anthropic-messages' ? 'anthropic' as const : 'openai' as const }),
      headers: { ...API_ADAPTERS[profile.api].protocolHeaders(profile), ...authHeadersFor(profile, credential.value, credential.accountId) },
      parse, isCurrent, hasOriginPermission, getJson: redirectLockedGetJson,
    });
    return outcome.ok ? { ...outcome, credentialGeneration: credential.generation } : outcome;
  },
};

/**
 * Finds the single approved WPS frame in the sender tab. Returns the frameId
 * only when exactly one frame across all WPS origins matches. Zero or >1 is ambiguous and
 * fails closed. Never writes to all frames. `target` is the opaque identity of
 * the frame's current document (see wps-target.ts).
 */
async function findWpsFrameId(
  tabId: number,
): Promise<{ ok: true; frameId: number; documentId?: string; target?: string } | { ok: false }> {
  let frames: { frameId: number; url: string; documentId?: string }[] | null;
  try {
    const all = await browser.webNavigation.getAllFrames({ tabId });
    frames = (all ?? []).map((frame) => ({
      frameId: frame.frameId,
      url: frame.url,
      ...((frame as { documentId?: unknown }).documentId === undefined ? {}
        : { documentId: String((frame as { documentId?: unknown }).documentId) }),
    }));
  } catch {
    return { ok: false };
  }
  const wpsFrames = (frames ?? []).filter((frame) => {
    try {
      const url = new URL(frame.url);
      return url.protocol === 'http:' && APPROVED_WPS_ORIGINS.includes(url.origin);
    } catch {
      return false;
    }
  });
  if (wpsFrames.length !== 1) return { ok: false };
  const frame = wpsFrames[0]!;
  const target = wpsTargetOf(frame.documentId, frame.url);
  return { ok: true, frameId: frame.frameId,
    ...(frame.documentId === undefined || target === undefined ? {} : { documentId: frame.documentId, target }) };
}

/**
 * Where to inject a write, restore, locate or apply. The frame must still hold
 * the document the request was prepared on, and the injection is pinned to its
 * documentId: a navigation after this check makes executeScript fail instead
 * of reaching a new document. `target-changed` (another document is loaded)
 * and `target-ambiguous` (no unique, identifiable frame) both inject nothing.
 */
async function injectionTarget(
  tabId: number,
  expected: string,
): Promise<{ ok: true; target: { tabId: number; documentIds: string[] } } | { ok: false; errorCode: 'target-ambiguous' | 'target-changed' }> {
  const frame = await findWpsFrameId(tabId);
  if (!frame.ok || frame.target === undefined || frame.documentId === undefined) {
    return { ok: false, errorCode: 'target-ambiguous' };
  }
  if (frame.target !== expected) return { ok: false, errorCode: 'target-changed' };
  return { ok: true, target: { tabId, documentIds: [frame.documentId] } };
}

/**
 * Upper bound for one injected operation. A bridge promise that never settles
 * must not keep the page busy forever: the caller maps the rejection to its
 * own failure (a write or apply already dispatched becomes "result unknown",
 * which locks the page; nothing is retried). Apply stays below Chrome's
 * five-minute limit for a single extension event.
 */
const INJECTION_DEADLINE_MS = { read: 60_000, reveal: 30_000, write: 60_000, apply: 270_000 } as const;
// Leave headroom before the outer timeout fires so the injected MAIN function
// sees expiry and stops issuing new commands before Background reports timeout (W03).
const MAIN_DEADLINE_MARGIN_MS = 2_000;
const mainDeadlineFor = (outerMs: number): number =>
  Date.now() + Math.max(1, outerMs - MAIN_DEADLINE_MARGIN_MS);
function withDeadline<T>(work: Promise<T>, ms: number): Promise<T> {
  // Prevent unhandledrejection if the deadline expires before `work` settles.
  work.catch(() => undefined);
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    work,
    new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('injection-deadline')), ms); }),
  ]).finally(() => { if (timer !== undefined) clearTimeout(timer); });
}

const writer = {
  async write(
    request: OneShotWriteArgs,
    tabId: number | undefined,
    expected: string,
  ): Promise<OneShotWriteOutcome> {
    if (tabId === undefined) {
      return { ok: false, errorCode: 'write-failed' };
    }
    const resolved = await injectionTarget(tabId, expected);
    if (!resolved.ok) return { ok: false, errorCode: resolved.errorCode };
    try {
      const deadlineAt = mainDeadlineFor(INJECTION_DEADLINE_MS.write);
      const results = await withDeadline(browser.scripting.executeScript<
        [OneShotWriteArgs],
        Promise<OneShotWriteOutcome>
      >({
        target: resolved.target,
        world: 'MAIN',
        func: executeOneShotWrite,
        args: [{ ...request, deadlineAt }],
      }), INJECTION_DEADLINE_MS.write);
      const outcome = results[0]?.result;
      if (outcome === undefined) {
        return { ok: false, errorCode: 'verify-failed' };
      }
      // executeScript results cross a runtime trust boundary. A malformed
      // result cannot prove that no assignment occurred, so fail as
      // verify-failed and let the page enter its sticky uncertain lock.
      return (
        parseOneShotWriteOutcome(outcome, { fromMain: true }) ?? {
          ok: false,
          errorCode: 'verify-failed',
        }
      );
    } catch {
      // Dispatch has begun: a rejected/lost reply cannot prove no write occurred.
      return { ok: false, errorCode: 'verify-failed' };
    }
  },
};

/**
 * Live numbering read and automatic-number conversion, pinned to the document
 * the session read. A conversion result that is lost or malformed cannot
 * prove that nothing was written, so it reports verify-failed (page lock).
 */
const numbering = {
  async read(text: string, tabId: number | undefined, expected: string): Promise<NumberingReadOutcome> {
    if (tabId === undefined) return { ok: false, errorCode: 'target-ambiguous' };
    const resolved = await injectionTarget(tabId, expected);
    if (!resolved.ok) return { ok: false, errorCode: resolved.errorCode };
    try {
      const results = await withDeadline(browser.scripting.executeScript({
        target: resolved.target, world: 'MAIN', func: executeOneShotNumberingRead, args: [{ text }],
      }), INJECTION_DEADLINE_MS.read);
      return parseNumberingReadOutcome(results[0]?.result, { fromMain: true }) ?? { ok: false, errorCode: 'inject-failed' };
    } catch {
      return { ok: false, errorCode: 'inject-failed' };
    }
  },
  async convert(request: OneShotNumberingConvertArgs, tabId: number | undefined, expected: string): Promise<NumberingConvertOutcome> {
    if (tabId === undefined) return { ok: false, errorCode: 'target-ambiguous' };
    const resolved = await injectionTarget(tabId, expected);
    if (!resolved.ok) return { ok: false, errorCode: resolved.errorCode };
    try {
      // Up to 200 paragraphs, each two commands and two settle barriers.
      const deadlineAt = mainDeadlineFor(INJECTION_DEADLINE_MS.apply);
      const results = await withDeadline(browser.scripting.executeScript({
        target: resolved.target, world: 'MAIN', func: executeOneShotNumberingConvert, args: [{ ...request, deadlineAt }],
      }), INJECTION_DEADLINE_MS.apply);
      const parsed = parseNumberingConvertOutcome(results[0]?.result, { fromMain: true });
      if (parsed === null) return { ok: false, errorCode: 'verify-failed' };
      if (parsed.ok && !isMatchingNumberingConvertPlan(parsed.converted, request, request.text.split('\n').length)) {
        return { ok: false, errorCode: 'verify-failed' };
      }
      return parsed;
    } catch {
      return { ok: false, errorCode: 'verify-failed' };
    }
  },
};

const revealer = {
  async reveal(
    request: OneShotRevealArgs,
    tabId: number | undefined,
    expected: string,
  ): Promise<OneShotRevealOutcome> {
    if (tabId === undefined) {
      return { ok: false, errorCode: 'inject-failed' };
    }
    const resolved = await injectionTarget(tabId, expected);
    if (!resolved.ok) return { ok: false, errorCode: resolved.errorCode };
    try {
      const results = await withDeadline(browser.scripting.executeScript<
        [OneShotRevealArgs],
        Promise<OneShotRevealOutcome>
      >({
        target: resolved.target,
        world: 'MAIN',
        func: executeOneShotReveal,
        args: [{ ...request, deadlineAt: mainDeadlineFor(INJECTION_DEADLINE_MS.reveal) }],
      }), INJECTION_DEADLINE_MS.reveal);
      const outcome = results[0]?.result;
      if (outcome === undefined) {
        return { ok: false, errorCode: 'inject-failed' };
      }
      return (
        parseOneShotRevealOutcome(outcome, { fromMain: true }) ?? {
          ok: false,
          errorCode: 'api-unsupported',
        }
      );
    } catch {
      return { ok: false, errorCode: 'inject-failed' };
    }
  },
};

const layoutReader = {
  async read(tabId?: number, liveOnly = false): Promise<LayoutReadOutcome> {
    if (tabId === undefined) {
      return { ok: false, errorCode: 'target-ambiguous' };
    }
    const target = await findWpsFrameId(tabId);
    if (!target.ok) {
      return { ok: false, errorCode: 'target-ambiguous' };
    }
    const scriptTarget = target.documentId !== undefined
      ? { tabId, documentIds: [target.documentId] }
      : { tabId, frameIds: [target.frameId] };
    try {
      const liveResults = await withDeadline(browser.scripting.executeScript({
        target: scriptTarget, world: 'MAIN', func: executeOneShotLiveLayoutRead,
      }), INJECTION_DEADLINE_MS.read);
      const candidates = liveResults[0]?.result?.items;
      const liveItems = Array.isArray(candidates) && candidates.length <= 32
        ? candidates.map(parseLayoutFinding) : [];
      const live = liveItems.length && liveItems.every((i): i is NonNullable<typeof i> => i !== null && i.source === 'live-editor')
        ? { items: liveItems } : undefined;
      const liveSectionsConclusive = live?.items.some(
        (item) => item.id === 'live-sections' && (item.status === 'match' || item.status === 'mismatch'),
      ) === true;
      if (liveOnly || liveSectionsConclusive) return { ok: true, values: {}, ...(live ? { live } : {}) };
      const results = await withDeadline(browser.scripting.executeScript<
        [],
        Promise<OneShotLayoutReadOutcome>
      >({
        target: scriptTarget,
        world: 'MAIN',
        func: executeOneShotLayoutRead,
      }), INJECTION_DEADLINE_MS.read);
      // Only values (checked again by the report builder) or a known MAIN code are forwarded.
      const outcome: unknown = results[0]?.result;
      if (!isLayoutReadMainOutcome(outcome)) {
        return live ? { ok: true, values: {}, live } : { ok: false, errorCode: 'inject-failed' };
      }
      return outcome.ok ? { ok: true, values: outcome.values, ...(live ? { live } : {}) }
        : live ? { ok: true, values: {}, live } : outcome;
    } catch {
      return { ok: false, errorCode: 'inject-failed' };
    }
  },
};

/** Current identity of the single WPS editor document in the sender tab. */
const wpsTarget = {
  async resolve(tabId?: number): Promise<string | undefined> {
    if (tabId === undefined) return undefined;
    const frame = await findWpsFrameId(tabId);
    return frame.ok ? frame.target : undefined;
  },
};

const layoutApplier = {
  async apply(tabId: number | undefined, expected: string): Promise<LayoutApplyOutcome> {
    if (tabId === undefined) {
      return { ok: false, errorCode: 'target-ambiguous' };
    }
    const resolved = await injectionTarget(tabId, expected);
    if (!resolved.ok) return { ok: false, errorCode: resolved.errorCode };
    try {
      const deadlineAt = mainDeadlineFor(INJECTION_DEADLINE_MS.apply);
      const results = await withDeadline(browser.scripting.executeScript<[OneShotLayoutApplyOptions], Promise<LayoutApplyOutcome>>({
        target: resolved.target,
        world: 'MAIN',
        func: executeOneShotLayoutApply,
        args: [{ deadlineAt }],
      }), INJECTION_DEADLINE_MS.apply);
      // Dispatched: a missing or malformed result is unconfirmed and locks the page.
      return parseLayoutApplyOutcome(results[0]?.result) ?? { ok: false, errorCode: 'inject-failed' };
    } catch {
      return { ok: false, errorCode: 'inject-failed' };
    }
  },
};

async function resolveActiveCredential(): Promise<CredentialContext | null> {
  const record = await providerStore.getActiveCredentialRecord();
  if (record === null) return null;
  const { profile, credential } = record;
  let secret = credential.value;
  let accountId = credential.accountId;
  let refreshed = false;
  if (
    profile.authDriver === 'oauth-pkce' ||
    profile.authDriver === 'openai-codex-device' ||
    profile.authDriver === 'xai-device'
  ) {
    refreshed = true;
    const resolved = await maybeRefreshOAuth(
      providerStore,
      profile,
      credential,
      Date.now(),
      (url, body) =>
        permissionCheckedPost({
          url,
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body,
          timeoutMs: 60_000,
        }),
    );
    if (resolved === null) return null;
    secret = resolved.secret;
    accountId = resolved.accountId;
  }
  if (profile.authDriver === 'openai-codex-device' && accountId === undefined) {
    return null;
  }
  // Re-check after any async refresh: the active provider must be unchanged.
  if (refreshed) {
    const after = await providerStore.getActiveCredentialRecord();
    if (
      after === null ||
      after.profile.id !== profile.id ||
      authBindingOf(after.profile) !== authBindingOf(profile) ||
      after.credential.value !== secret
    ) {
      return null;
    }
  }
  return {
    profile,
    secret,
    ...(accountId !== undefined ? { accountId } : {}),
  };
}

/**
 * Progress ports per OA document (`documentId`), never per tab: after the tab
 * navigates, the old document's progress must not reach the new page. Opening
 * a port alone does not keep MV3 alive; active model requests also send
 * finite, request-scoped lifecycle messages.
 */
type ReviewProgressPort = ReturnType<typeof browser.runtime.connect>;
const reviewProgressPorts = new Map<string, ReviewProgressPort>();

const deps = {
  modelTasks: createModelTasks(),
  providers: providerStore,
  reviewer: createOpenAICompatibleReviewer({
    transport,
    getCredentialContext: resolveActiveCredential,
    getThinkingLevel: () => thinkingStore.getLevel(),
  }),
  writer,
  numbering,
  revealer,
  layoutReader,
  layoutApplier,
  wpsTarget,
  oauth: {
    getRedirectUrl: () => browser.identity.getRedirectURL(),
    launch: async (url: string) => {
      if (!(await hasOriginPermission(url))) {
        throw new Error('origin-permission-missing');
      }
      oauthLaunchesInFlight += 1;
      try {
        const redirected = await browser.identity.launchWebAuthFlow({
          url,
          interactive: true,
        });
        if (redirected === undefined) throw new Error('oauth-no-redirect');
        return redirected;
      } finally {
        oauthLaunchesInFlight -= 1;
      }
    },
    postToken: (url: string, body: string) =>
      permissionCheckedPost({
        url,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
        timeoutMs: 60_000,
      }),
  },
  deviceAuth,
  modelDiscovery,
  notifyTab: async ({ tabId, documentId }: ProgressTarget, message: unknown) => {
    const port = reviewProgressPorts.get(documentId);
    if (port !== undefined) {
      try {
        port.postMessage(message);
        return;
      } catch {
        reviewProgressPorts.delete(documentId);
      }
    }
    try {
      // Bound to the original document: a navigated/closed document rejects
      // and the progress is dropped rather than delivered to a new page.
      await browser.tabs.sendMessage(tabId, message, { documentId });
    } catch {
      // Document gone or the content script is not listening yet: drop.
    }
  },
};

/**
 * ⑦ Revoke optional host grants no saved profile needs any more (deleted
 * profile, changed base URL). Debounced after profile changes; skipped while a
 * Device Code / OAuth authorization is pending or profile storage is
 * unreliable; fresh grants (permission requested before the profile save) are
 * protected for ORIGIN_GRANT_GRACE_MS (10 min). See src/review/provider/origin-pruning.ts.
 */
const ORIGIN_GRANTS_KEY = 'recentOriginGrants';
const DEVICE_PENDING_PREFIX = 'deviceAuthPending:';
const ORIGIN_PRUNE_DEBOUNCE_MS = 2_000;
let oauthLaunchesInFlight = 0;
let originPruneTimer: ReturnType<typeof setTimeout> | undefined;

// Grants are recorded one at a time: two close onAdded events must not
// overwrite each other's read-modify-write (audit A-17).
let originGrantWrites: Promise<void> = Promise.resolve();

function recordOriginGrants(origins: readonly string[] | undefined): Promise<void> {
  const exact = (origins ?? []).filter(isExactOriginPattern);
  if (exact.length === 0) return Promise.resolve();
  const write = originGrantWrites.then(async () => {
    const now = Date.now();
    const stored = freshGrants((await browser.storage.session.get(ORIGIN_GRANTS_KEY))[ORIGIN_GRANTS_KEY], now);
    for (const origin of exact) stored[origin] = now;
    await browser.storage.session.set({ [ORIGIN_GRANTS_KEY]: stored });
  });
  originGrantWrites = write.catch(() => undefined);
  return write;
}

let originPruneRuns: Promise<void> = Promise.resolve();

function runOriginPrune(): Promise<void> {
  const run = originPruneRuns.then(async () => {
    const fixedOrigins = browser.runtime.getManifest().host_permissions ?? [];
    await pruneUnusedOrigins({
      fixedOrigins,
      async readProfiles() {
        // Fail closed: a missing, non-list or partly unparsable stored list is
        // unreliable (audit A-03: a non-list used to read as "no profiles").
        const raw = (await browser.storage.local.get(PROVIDER_PROFILES_KEY))[PROVIDER_PROFILES_KEY];
        if (!Array.isArray(raw)) return null;
        const profiles = await providerStore.list();
        if (raw.length !== profiles.length) return null;
        return profiles;
      },
      async getGrantedOrigins() {
        return (await browser.permissions.getAll()).origins ?? [];
      },
      async recentGrants() {
        // Wait for any in-flight onAdded write before reading recent grants.
        await originGrantWrites;
        const raw = (await browser.storage.session.get(ORIGIN_GRANTS_KEY))[ORIGIN_GRANTS_KEY];
        return new Set(Object.keys(freshGrants(raw, Date.now())));
      },
      async hasPendingAuthorization() {
        if (oauthLaunchesInFlight > 0) return true;
        const session = await browser.storage.session.get(null);
        return Object.keys(session).some((key) => key.startsWith(DEVICE_PENDING_PREFIX));
      },
      async removeOrigins(origins) {
        return browser.permissions.remove({ origins: [...origins] });
      },
    });
  });
  originPruneRuns = run.catch(() => undefined);
  return run;
}

function scheduleOriginPrune(): void {
  if (originPruneTimer !== undefined) clearTimeout(originPruneTimer);
  originPruneTimer = setTimeout(() => {
    originPruneTimer = undefined;
    void runOriginPrune();
  }, ORIGIN_PRUNE_DEBOUNCE_MS);
}

/** Keys whose change invalidates a Content Script's credential presence. */
function isCredentialRelatedChange(changes: Record<string, unknown>): boolean {
  return Object.keys(changes).some(
    (key) =>
      key === PROVIDER_PROFILES_KEY ||
      key === ACTIVE_PROVIDER_ID_KEY ||
      key === DEEPSEEK_KEY_STORAGE_KEY ||
      key.startsWith('providerSecret:'),
  );
}

/** OA top-page origin the Isolated sidebar coordinator runs in. */
const OA_TAB_MATCH = 'http://192.168.1.2:8089/*';

/** Tell matching OA tabs their credential state changed (boolean only). */
async function notifyOaTabsCredentialsChanged(): Promise<void> {
  let tabs: { id?: number }[];
  try {
    tabs = await browser.tabs.query({ url: OA_TAB_MATCH });
  } catch {
    return;
  }
  await Promise.allSettled(
    tabs
      .filter((tab): tab is { id: number } => tab.id !== undefined)
      .map((tab) =>
        browser.tabs.sendMessage(
          tab.id,
          { type: 'docreview-credentials-changed' },
          { frameId: 0 },
        ),
      ),
  );
}

export default defineBackground(() => {
  // Re-applied on every start; writes also wait for it (ensureStorageRestricted).
  void restrictStorageToTrustedContexts(
    browser.storage.local as unknown as Parameters<typeof restrictStorageToTrustedContexts>[0],
  );

  browser.runtime.onConnect.addListener((port) => {
    // The only port is review progress, and only from the OA top document.
    const page = port.name === 'docreview-review-progress'
      ? oaPageTarget(port.sender, browser.runtime.id)
      : null;
    if (page === null) {
      port.disconnect();
      return;
    }
    const { documentId } = page;
    reviewProgressPorts.set(documentId, port);
    port.onDisconnect.addListener(() => {
      if (reviewProgressPorts.get(documentId) === port) {
        reviewProgressPorts.delete(documentId);
      }
    });
  });

  browser.runtime.onMessage.addListener(
    (message: unknown, sender, sendResponse) => {
      // Fail closed before any handler: settings actions only from the
      // Popup/Options pages, page actions only from the approved OA top frame.
      if (!isMessageAllowed(message, sender, browser.runtime.id)) {
        sendResponse({ ok: false, error: 'payload-invalid' });
        return false;
      }
      void handleBackgroundMessage(deps, message, sender.tab?.id, sender.documentId).then(
        (response) => sendResponse(response),
        () => sendResponse({ ok: false, error: 'internal-error' }),
      );
      return true;
    },
  );

  // Also clean up grants left over from before this version (idempotent).
  browser.runtime.onInstalled.addListener(({ reason }) => {
    if (reason === 'update') scheduleOriginPrune();
  });

  browser.permissions.onAdded.addListener((permissions) => {
    void recordOriginGrants(permissions.origins).catch(() => undefined);
  });

  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (
      PROVIDER_PROFILES_KEY in changes ||
      DEEPSEEK_KEY_STORAGE_KEY in changes ||
      'modelOutputBudgetUpgradeV239' in changes ||
      'claudeProxyThinkingUpgradeV258' in changes ||
      'bailianThinkingUpgradeV269' in changes ||
      'modelOutputLimitClampV269' in changes
    ) {
      providerStore.invalidateInitialization();
    }
    if (PROVIDER_PROFILES_KEY in changes) scheduleOriginPrune();
    if (!isCredentialRelatedChange(changes)) return;
    void notifyOaTabsCredentialsChanged();
  });
});
