import { isWpsTarget } from '../wps/wps-target';
import type { ModelTasks } from './model-tasks';
/**
 * M6 Background message router, kept dependency-injected and side-effect free
 * enough to test without a browser. It never echoes credentials and never
 * persists the document text.
 */

import type { DeepSeekReviewer } from './provider/deepseek-adapter';
import { authBindingOf, type ProviderProfile } from './provider/provider-profile';
import type {
  DevicePollResult,
  DeviceStartResult,
  DeviceStatusResult,
} from './auth/device-auth';
import type { ProviderStore } from './provider/provider-store';
import {
  buildAuthorizeUrl,
  buildTokenBody,
  createPkcePair,
  parseRedirectCode,
  readOAuthTokenResponse,
} from './auth/oauth';
import {
  type BackgroundRequestMessage,
  type BackgroundResponse,
  parseChatRequest,
  parseReviewRequest,
  parseWriteRequest,
  parseRevealRequest,
} from './messages';
import { modelLabelForProfile } from './provider/model-catalog';
import type { OneShotWriteOutcome } from '../wps/one-shot-write';
import type { OneShotRevealOutcome } from '../wps/one-shot-reveal';
import type { LayoutReadOutcome } from '../wps/one-shot-layout-read';
import type { ListLabelsReadOutcome } from '../wps/one-shot-list-labels-read';
import type { LayoutApplyOutcome } from '../wps/one-shot-layout-apply';
import { buildLayoutReport } from '../layout/report';
import { sanitizeTablePrefixes } from '../layout/table-prefixes';
import type { ModelsDiscoveryOutcome } from './provider/model-discovery';

export interface OAuthRuntime {
  getRedirectUrl(): string;
  launch(url: string): Promise<string>;
  postToken(url: string, body: string): Promise<{ status: number; bodyText: string }>;
}

export interface DeviceAuthRuntime {
  start(profile: ProviderProfile): Promise<DeviceStartResult>;
  poll(profile: ProviderProfile): Promise<DevicePollResult>;
  status(profile: ProviderProfile): Promise<DeviceStatusResult>;
  cancel(profileId: string): Promise<void>;
}

export type ModelDiscoveryResult = ModelsDiscoveryOutcome;

export interface ModelDiscoveryRuntime {
  list(profile: ProviderProfile): Promise<ModelDiscoveryResult>;
}

/** Exact page document a review's progress belongs to. */
export interface ProgressTarget {
  tabId: number;
  documentId: string;
}

export interface BackgroundHandlerDeps {
  modelTasks?: ModelTasks;
  providers: ProviderStore;
  reviewer: DeepSeekReviewer;
  writer: {
    write(
      request: {
        transactionId: string;
        phase: 'write' | 'restore';
        rawStart: number;
        rawEnd: number;
        originalText: string;
        suggestedText: string;
      },
      tabId?: number,
      expected?: string,
    ): Promise<OneShotWriteOutcome>;
  };
  /** Read-only one-shot PageSetup probe for the single approved WPS frame. */
  layoutReader: {
    read(tabId?: number, liveOnly?: boolean): Promise<LayoutReadOutcome>;
  };
  listLabelsReader?: {
    read(tabId?: number): Promise<ListLabelsReadOutcome>;
  };
  /** User-triggered one-shot paragraph style applier for the single WPS frame. */
  layoutApplier?: {
    apply(
      tabId?: number,
      tablePrefixes?: readonly string[],
      tableScanComplete?: boolean,
      styleSpacingNames?: readonly string[],
      expected?: string,
    ): Promise<LayoutApplyOutcome>;
  };
  revealer?: {
    reveal(
      request: {
        rawStart: number;
        rawEnd: number;
        originalText: string;
      },
      tabId?: number,
      expected?: string,
    ): Promise<OneShotRevealOutcome>;
  };
  /** Opaque identity of the WPS editor document now loaded in the sender tab. */
  wpsTarget?: {
    resolve(tabId?: number): Promise<string | undefined>;
  };
  oauth?: OAuthRuntime;
  deviceAuth?: DeviceAuthRuntime;
  modelDiscovery?: ModelDiscoveryRuntime;
  /**
   * One-way progress notification to the exact OA document that sent the
   * request (tab + documentId); never include credentials. A navigated or
   * closed document must not receive it.
   */
  notifyTab?: (target: ProgressTarget, message: unknown) => Promise<void>;
}

/** Validates the optional bounded table-prefix list for layout apply. */
function parseTablePrefixes(value: unknown): string[] | null {
  return sanitizeTablePrefixes(value);
}

/** Validates that `message` is a plain object with a known `type` field. */
function parseRequestMessage(message: unknown): BackgroundRequestMessage | null {
  if (message === null || typeof message !== 'object' || Array.isArray(message)) {
    return null;
  }

/** 样式段距目标名：≤8 个、每个 1–24 字符、无 CR/LF；非法即 null。 */
function parseStyleSpacingNames(value: unknown): string[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 8) return null;
  const names: string[] = [];
  for (const item of value) {
    if (
      typeof item !== 'string' ||
      item.length === 0 ||
      item.length > 24 ||
      /[\r\n\t]/u.test(item)
    ) {
      return null;
    }
    names.push(item);
  }
  return names;
}
  const record = message as Record<string, unknown>;
  const validRequestId = (id: unknown): id is string => typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/u.test(id);
  if ((record.type === 'docreview-cancel-model' || record.type === 'docreview-model-heartbeat') &&
      hasExactDataKeys(record, ['type', 'requestId']) && validRequestId(record.requestId)) {
    return { type: record.type, requestId: record.requestId };
  }
  if (
    record.type === 'docreview-has-key' &&
    hasExactDataKeys(record, ['type'])
  ) {
    return { type: 'docreview-has-key' };
  }
  if (
    record.type === 'docreview-review' &&
    hasExactDataKeys(record, ['type', 'request'])
  ) {
    const parsed = parseReviewRequest(record.request);
    if (!parsed.ok) return null;
    return { type: 'docreview-review', request: parsed.value };
  }
  if (
    record.type === 'docreview-write' &&
    (hasExactDataKeys(record, ['type', 'request']) ||
      (hasExactDataKeys(record, ['type', 'request', 'target']) && isWpsTarget(record.target)))
  ) {
    const parsed = parseWriteRequest(record.request);
    if (!parsed.ok) return null;
    return { type: 'docreview-write', request: parsed.value,
      ...(record.target === undefined ? {} : { target: record.target as string }) };
  }
  if (
    record.type === 'docreview-reveal' &&
    (hasExactDataKeys(record, ['type', 'request']) ||
      (hasExactDataKeys(record, ['type', 'request', 'target']) && isWpsTarget(record.target)))
  ) {
    const parsed = parseRevealRequest(record.request);
    if (!parsed.ok) return null;
    return { type: 'docreview-reveal', request: parsed.value,
      ...(record.target === undefined ? {} : { target: record.target as string }) };
  }
  if (record.type === 'docreview-wps-target' && hasExactDataKeys(record, ['type'])) {
    return { type: 'docreview-wps-target' };
  }
  if (
    record.type === 'docreview-chat' &&
    (hasExactDataKeys(record, ['type', 'messages']) ||
      (hasExactDataKeys(record, ['type', 'messages', 'requestId']) && validRequestId(record.requestId)))
  ) {
    const parsed = parseChatRequest(record.messages);
    if (!parsed.ok) return null;
    return { type: 'docreview-chat', messages: parsed.messages,
      ...(record.requestId === undefined ? {} : { requestId: record.requestId as string }) };
  }
  if (
    record.type === 'docreview-oauth' &&
    typeof record.providerId === 'string' &&
    record.providerId.length > 0 &&
    record.providerId.length <= 128 &&
    hasExactDataKeys(record, ['type', 'providerId'])
  ) {
    return { type: 'docreview-oauth', providerId: record.providerId };
  }
  if (
    record.type === 'docreview-device-auth' &&
    typeof record.providerId === 'string' &&
    record.providerId.length > 0 &&
    record.providerId.length <= 128 &&
    (record.action === 'start' ||
      record.action === 'poll' ||
      record.action === 'cancel' ||
      record.action === 'status') &&
    hasExactDataKeys(record, ['type', 'providerId', 'action'])
  ) {
    return {
      type: 'docreview-device-auth',
      providerId: record.providerId,
      action: record.action,
    };
  }
  if (
    (record.type === 'docreview-layout-read' || record.type === 'docreview-layout-live-read') &&
    hasExactDataKeys(record, ['type'])
  ) {
    return { type: record.type };
  }
  if (
    record.type === 'docreview-list-labels-read' &&
    hasExactDataKeys(record, ['type'])
  ) {
    return { type: 'docreview-list-labels-read' };
  }
  if (record.type === 'docreview-layout-apply') {
    const baseKeySets = [
      ['type'],
      ['type', 'tablePrefixes'],
      ['type', 'tableScanComplete'],
      ['type', 'tablePrefixes', 'tableScanComplete'],
    ];
    const withTarget = (keys: string[]) => 'target' in record ? [...keys, 'target'] : keys;
    const keysOk =
      baseKeySets.some((keys) => hasExactDataKeys(record, withTarget(keys))) ||
      baseKeySets.some((keys) =>
        hasExactDataKeys(record, withTarget([...keys, 'styleSpacingNames'])),
      );
    if (!keysOk) return null;
    if ('target' in record && !isWpsTarget(record.target)) return null;
    const prefixes =
      'tablePrefixes' in record
        ? parseTablePrefixes(record.tablePrefixes)
        : [];
    if (prefixes === null) return null;
    if (
      'tableScanComplete' in record &&
      typeof record.tableScanComplete !== 'boolean'
    ) {
      return null;
    }
    const styleNames = parseStyleSpacingNames(record.styleSpacingNames);
    if (styleNames === null) return null;
    return {
      type: 'docreview-layout-apply',
      ...(prefixes.length > 0 ? { tablePrefixes: prefixes } : {}),
      ...(record.tableScanComplete === true
        ? { tableScanComplete: true }
        : {}),
      ...(styleNames.length > 0 ? { styleSpacingNames: styleNames } : {}),
      ...(record.target === undefined ? {} : { target: record.target as string }),
    };
  }
  if (
    record.type === 'docreview-list-models' &&
    typeof record.providerId === 'string' &&
    record.providerId.length > 0 &&
    record.providerId.length <= 128 &&
    hasExactDataKeys(record, ['type', 'providerId'])
  ) {
    return { type: 'docreview-list-models', providerId: record.providerId };
  }
  return null;
}

function hasExactDataKeys(record: Record<string, unknown>, expected: readonly string[]): boolean {
  const keys = Reflect.ownKeys(record);
  if (keys.length !== expected.length) return false;
  return keys.every((key) => {
    if (typeof key !== 'string' || !expected.includes(key)) return false;
    const descriptor = Object.getOwnPropertyDescriptor(record, key);
    return descriptor !== undefined && Object.hasOwn(descriptor, 'value');
  });
}

export async function handleBackgroundMessage(
  deps: BackgroundHandlerDeps,
  message: unknown,
  senderTabId?: number,
  senderDocumentId?: string,
): Promise<BackgroundResponse> {
  const parsed = parseRequestMessage(message);
  if (parsed === null) {
    return { ok: false, error: 'payload-invalid' };
  }
  const owner = JSON.stringify([senderTabId ?? null, senderDocumentId ?? null]);
  if (parsed.type === 'docreview-cancel-model' || parsed.type === 'docreview-model-heartbeat') {
    if (parsed.type === 'docreview-cancel-model') deps.modelTasks?.cancel(owner, parsed.requestId);
    return { ok: true, modelRequestActive: deps.modelTasks?.touch(owner, parsed.requestId) ?? false };
  }

  const runModel = (kind: 'review' | 'chat', id: string, job: (signal?: AbortSignal) => Promise<BackgroundResponse>) =>
    deps.modelTasks === undefined ? job() : deps.modelTasks.run(owner, kind, id, job)
      .catch((): BackgroundResponse => ({ ok: false, error: 'transport-failed' }));

  if (parsed.type === 'docreview-has-key') {
    return hasKeyResult(deps.providers);
  }

  if (parsed.type === 'docreview-oauth') {
    return runOAuth(deps, parsed.providerId);
  }

  if (parsed.type === 'docreview-device-auth') {
    return runDeviceAuth(deps, parsed.providerId, parsed.action);
  }

  if (parsed.type === 'docreview-list-models') {
    return runListModels(deps, parsed.providerId);
  }

  if (parsed.type === 'docreview-write') {
    const outcome = parsed.target === undefined
      ? await deps.writer.write(parsed.request, senderTabId)
      : await deps.writer.write(parsed.request, senderTabId, parsed.target);
    return { ok: true, outcome };
  }

  if (parsed.type === 'docreview-reveal') {
    if (deps.revealer === undefined) {
      return { ok: false, error: 'internal-error' };
    }
    const reveal = parsed.target === undefined
      ? await deps.revealer.reveal(parsed.request, senderTabId)
      : await deps.revealer.reveal(parsed.request, senderTabId, parsed.target);
    return { ok: true, reveal };
  }

  if (parsed.type === 'docreview-wps-target') {
    const target = await deps.wpsTarget?.resolve(senderTabId);
    return isWpsTarget(target) ? { ok: true, target } : { ok: false, error: 'target-ambiguous' };
  }

  if (parsed.type === 'docreview-layout-read' || parsed.type === 'docreview-layout-live-read') {
    const outcome = parsed.type === 'docreview-layout-live-read'
      ? await deps.layoutReader.read(senderTabId, true) : await deps.layoutReader.read(senderTabId);
    if (!outcome.ok) {
      return { ok: false, error: outcome.errorCode };
    }
    const report = buildLayoutReport(outcome.values);
    return { ok: true, layout: { ...report, items: [...report.items, ...(outcome.live?.items ?? [])] } };
  }

  if (parsed.type === 'docreview-list-labels-read') {
    if (deps.listLabelsReader === undefined) {
      return { ok: false, error: 'internal-error' };
    }
    const outcome = await deps.listLabelsReader.read(senderTabId);
    if (!outcome.ok) {
      return { ok: false, error: outcome.errorCode };
    }
    return {
      ok: true,
      listLabels: {
        scanned: outcome.scanned,
        labeled: outcome.labeled,
        samples: outcome.samples,
      },
    };
  }

  if (parsed.type === 'docreview-layout-apply') {
    if (deps.layoutApplier === undefined) {
      return { ok: false, error: 'internal-error' };
    }
    // 旧请求不带 tableScanComplete 时保持两参调用（不改变既有 mock 的
    // 调用断言）；带字段时严格校验后作为第三参传入 one-shot。
    const styleNames =
      parsed.styleSpacingNames === undefined
        ? []
        : parsed.styleSpacingNames;
    // 保持既有调用形状：无样式目标时沿用两参/三参调用（不改变既有 mock
    // 断言）；带样式目标才作为第四参传入。
    const outcome =
      parsed.target !== undefined
        ? await deps.layoutApplier.apply(senderTabId, parsed.tablePrefixes, parsed.tableScanComplete,
          styleNames, parsed.target)
        : styleNames.length === 0
        ? parsed.tableScanComplete === undefined
          ? await deps.layoutApplier.apply(senderTabId, parsed.tablePrefixes)
          : await deps.layoutApplier.apply(
              senderTabId,
              parsed.tablePrefixes,
              parsed.tableScanComplete,
            )
        : await deps.layoutApplier.apply(
            senderTabId,
            parsed.tablePrefixes,
            parsed.tableScanComplete,
            styleNames,
          );
    if (!outcome.ok) {
      return { ok: false, error: outcome.errorCode };
    }
    return {
      ok: true,
      applied: outcome.applied,
      ...(outcome.counts === undefined ? {} : { counts: outcome.counts }),
      ...(outcome.summary === undefined ? {} : { summary: outcome.summary }),
      ...(outcome.performance === undefined
        ? {}
        : { performance: outcome.performance }),
    };
  }

  if (parsed.type === 'docreview-chat') {
    return runModel('chat', parsed.requestId ?? crypto.randomUUID(), signal =>
      signal === undefined ? deps.reviewer.chat(parsed.messages) : deps.reviewer.chat(parsed.messages, { signal }));
  }

  const notifyTab = deps.notifyTab;
  const progressTarget: ProgressTarget | undefined =
    senderTabId !== undefined && senderDocumentId !== undefined
      ? { tabId: senderTabId, documentId: senderDocumentId }
      : undefined;
  const onThinking =
    parsed.type === 'docreview-review' &&
    progressTarget !== undefined &&
    notifyTab !== undefined
      ? (text: string, answerStarted: boolean) => {
          void notifyTab(progressTarget, {
            type: 'docreview-review-thinking',
            requestId: parsed.request.requestId,
            text,
            answer: answerStarted,
          });
        }
      : undefined;
  return runModel('review', parsed.request.requestId, signal => deps.reviewer.review(
    parsed.request,
    onThinking === undefined ? (signal ? { signal } : undefined) : { signal, onThinking,
      onUsage: usage => { void notifyTab!(progressTarget!, { type: 'docreview-review-usage', requestId: parsed.request.requestId, usage }).catch(() => undefined); },
      onPhase: (phase, elapsedMs) => {
        void notifyTab!(progressTarget!, { type: 'docreview-review-phase', requestId: parsed.request.requestId, phase, elapsedMs }).catch(() => undefined);
      },
    },
  ));
}

/**
 * `docreview-has-key` result: bounded active-model identity when connected,
 * plain disconnected otherwise. Never includes the credential.
 */
async function hasKeyResult(
  providers: ProviderStore,
): Promise<BackgroundResponse> {
  const record = await providers.getActiveCredentialRecord();
  if (record === null) return { ok: true, hasKey: false };
  const { profile } = record;
  return {
    ok: true,
    hasKey: true,
    modelId: profile.model,
    modelLabel: modelLabelForProfile(profile),
  };
}

async function runOAuth(
  deps: BackgroundHandlerDeps,
  providerId: string,
): Promise<BackgroundResponse> {
  if (deps.oauth === undefined) return { ok: false, error: 'internal-error' };
  const profiles = await deps.providers.list();
  const profile = profiles.find((item) => item.id === providerId);
  if (profile === undefined || profile.authDriver !== 'oauth-pkce') {
    return { ok: false, error: 'payload-invalid' };
  }
  const initialBinding = authBindingOf(profile);
  const generation = await deps.providers.beginCredentialFlow(
    providerId,
    initialBinding,
  );
  if (generation === null) {
    return { ok: false, error: 'unauthorized', detail: 'provider-binding-changed' };
  }
  const pkce = await createPkcePair();
  const redirectUri = deps.oauth.getRedirectUrl();
  const authorize = buildAuthorizeUrl({
    authorizeUrl: profile.authorizeUrl,
    clientId: profile.clientId,
    redirectUri,
    scopes: profile.scopes,
    state: pkce.state,
    challenge: pkce.challenge,
  });
  let redirected: string;
  try {
    redirected = await deps.oauth.launch(authorize);
  } catch {
    return { ok: false, error: 'transport-failed', detail: 'oauth-launch' };
  }
  const code = parseRedirectCode(redirected, pkce.state);
  if (!code.ok) return { ok: false, error: 'unauthorized', detail: code.error };
  let tokenResponse: { status: number; bodyText: string };
  try {
    tokenResponse = await deps.oauth.postToken(
      profile.tokenUrl,
      buildTokenBody({
        code: code.code,
        redirectUri,
        clientId: profile.clientId,
        verifier: pkce.verifier,
      }),
    );
  } catch {
    return { ok: false, error: 'transport-failed', detail: 'oauth-token' };
  }
  if (tokenResponse.status !== 200) {
    return { ok: false, error: 'unauthorized', detail: `HTTP ${tokenResponse.status}` };
  }
  const tokens = readOAuthTokenResponse(tokenResponse.bodyText, Date.now());
  if (tokens === null) {
    return { ok: false, error: 'unauthorized', detail: 'no-access-token' };
  }
  const saved = await deps.providers.completeOAuthCredential(
    providerId,
    tokens,
    initialBinding,
    generation,
  );
  if (!saved) {
    return { ok: false, error: 'unauthorized', detail: 'provider-binding-changed' };
  }
  return hasKeyResult(deps.providers);
}

async function runDeviceAuth(
  deps: BackgroundHandlerDeps,
  providerId: string,
  action: 'start' | 'poll' | 'cancel' | 'status',
): Promise<BackgroundResponse> {
  if (deps.deviceAuth === undefined) return { ok: false, error: 'internal-error' };
  if (action === 'cancel') {
    await deps.deviceAuth.cancel(providerId);
    return { ok: true, deviceStatus: 'cancelled' };
  }
  const profile = (await deps.providers.list()).find((item) => item.id === providerId);
  if (profile === undefined) return { ok: false, error: 'payload-invalid' };
  const result =
    action === 'start'
      ? await deps.deviceAuth.start(profile)
      : action === 'status'
        ? await deps.deviceAuth.status(profile)
        : await deps.deviceAuth.poll(profile);
  if (!result.ok) {
    return { ok: false, error: 'unauthorized', detail: result.error };
  }
  if (result.status === 'connected') {
    return { ok: true, deviceStatus: 'connected' };
  }
  return {
    ok: true,
    deviceStatus: 'pending',
    ...('userCode' in result ? { userCode: result.userCode } : {}),
    ...('verificationUri' in result
      ? { verificationUri: result.verificationUri }
      : {}),
    ...('expiresAt' in result ? { expiresAt: result.expiresAt } : {}),
    ...('retryAfterMs' in result ? { retryAfterMs: result.retryAfterMs } : {}),
  };
}

async function runListModels(
  deps: BackgroundHandlerDeps,
  providerId: string,
): Promise<BackgroundResponse> {
  if (deps.modelDiscovery === undefined) {
    return { ok: false, error: 'internal-error' };
  }
  const profile = (await deps.providers.list()).find(
    (item) => item.id === providerId,
  );
  if (profile === undefined) {
    return { ok: false, error: 'payload-invalid' };
  }
  const result = await deps.modelDiscovery.list(profile);
  if (!result.ok) {
    // Never echo upstream detail; the Popup falls back to the static catalog.
    return result.error === 'profile-invalid'
      ? { ok: false, error: 'payload-invalid' }
      : { ok: false, error: 'unauthorized', detail: result.error };
  }
  return { ok: true, models: result.models, ...(result.pageCount === undefined ? {} : { pageCount: result.pageCount }), ...(result.truncated === undefined ? {} : { truncated: result.truncated }) };
}
