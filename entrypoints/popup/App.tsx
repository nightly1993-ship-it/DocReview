import { modelCapabilities } from '../../src/review/provider/model-capabilities';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import { VendorCatalog, type DiscoveryState } from '../../src/ui/VendorCatalog';
import { modelOutputLimit, profileForSelection } from '../../src/review/provider/vendor-catalog';
import { createAsyncActionGate } from '../../src/ui/async-action';
import { createModelDiscoveryCache } from '../../src/review/provider/model-discovery-cache';

import type { LocalStorageAdapter } from '../../src/review/provider/key-store';
import {
  API_KEY_STYLES,
  API_TYPES,
  THINKING_FORMATS,
  authBindingOf,
  createDeepSeekPreset,
  DEEPSEEK_PRESET_ID,
  originPatternFromUrl,
  parseStoredProfile,
  validateProviderDraft,
  type ApiKeyStyle,
  type ApiType,
  type AuthDriver,
  type ProviderProfile,
  type ThinkingFormat,
} from '../../src/review/provider/provider-profile';
import {
  profileForModelId,
  type ProviderPreset,
} from '../../src/review/provider/model-catalog';
import type { DiscoveredModel } from '../../src/review/provider/model-discovery';
import { requiredUrlsForProfile } from '../../src/review/provider/origin-pruning';
import {
  applyDeviceStartResponse,
  applyDeviceStatusResponse,
  createDeviceOperationEpoch,
  isDeviceCodeProfile,
} from '../../src/review/auth/device-panel';
import { createProviderStore } from '../../src/review/provider/provider-store';
import {
  parseDeviceAuthResponse,
  type DeviceAuthResponse,
} from '../../src/review/messages';
import {
  THINKING_LEVEL_LABELS,
  createThinkingStore,
  isThinkingLevel,
  type ThinkingLevel,
} from '../../src/review/provider/thinking';
import {
  CODEX_SETTINGS_NOTE,
  POPUP_TABS,
  POPUP_TAB_LABELS,
  apiSecretLabelFor,
  settingsFieldsFor,
  type PopupTab,
  type SettingsField,
} from '../../src/review/provider/settings-fields';

const storageAdapter: LocalStorageAdapter = {
  get: (key) => browser.storage.local.get(key),
  getMany: (keys) => browser.storage.local.get([...keys]),
  set: (values) => browser.storage.local.set(values),
  remove: (key) => browser.storage.local.remove(key),
};

const providers = createProviderStore(storageAdapter);
const thinkingStore = createThinkingStore(storageAdapter);

const EMPTY_DRAFT: ProviderProfile = {
  id: '',
  name: '',
  api: 'openai-completions',
  baseUrl: 'https://',
  chatPath: '/chat/completions',
  model: '',
  authDriver: 'api-key',
  apiKeyStyle: 'bearer',
  thinkingFormat: 'none',
  maxTokens: 16384,
  authorizeUrl: '',
  tokenUrl: '',
  clientId: '',
  scopes: '',
};


const AUTH_FAILURE_TEXT: Readonly<Record<string, string>> = {
  'authorization-denied': '授权被拒绝或已过期',
  'transport-failed': '网络连接失败',
  'response-invalid': '服务返回的信息无法识别',
  'binding-changed': '登录过程中设置被修改',
  'profile-invalid': '该接入的设置无效',
  'no-pending': '没有进行中的登录',
  unauthorized: '登录凭据无效',
};

/** Plain-language login failure; unknown codes are shown only as a short reference. */
function authFailureText(code: string | undefined): string {
  if (code === undefined || code.length === 0) return '登录未完成';
  return AUTH_FAILURE_TEXT[code] ?? `登录未完成（错误代码：${code.slice(0, 40)}）`;
}

function deviceFailureText(parsed: DeviceAuthResponse | null): string {
  return authFailureText(parsed === null || parsed.kind !== 'error' ? 'response-invalid' : parsed.error);
}

/** Same URL set the Background uses to decide which grants are still needed. */
function urlsForProfile(profile: ProviderProfile): readonly string[] {
  return requiredUrlsForProfile(profile);
}

async function requestOrigins(urls: readonly string[]): Promise<boolean> {
  const origins = [...new Set(
    urls
      .map(originPatternFromUrl)
      .filter((item): item is string => item !== null),
  )];
  if (origins.length === 0) return false;
  // Call request directly from the click handler chain; an awaited contains()
  // first can consume the transient user activation required by Chromium.
  return browser.permissions.request({ origins });
}

interface DeviceInfo {
  providerId: string;
  userCode: string;
  verificationUri: string;
  expiresAt: number;
}

export function App({ fullPage = false }: { fullPage?: boolean }) {
  const [list, setList] = useState<readonly ProviderProfile[]>([]);
  const [activeId, setActiveId] = useState('');
  const [connectedIds, setConnectedIds] = useState<ReadonlySet<string>>(new Set());
  // Connection-time model discovery, Popup memory only: providerId → bounded
  // id/label list. Never persisted and never used to change the active
  // provider; the card dropdown falls back to the static catalog when absent.
  const [discoveredModels, setDiscoveredModels] = useState<
    Readonly<Record<string, readonly DiscoveredModel[]>>
  >({});
  const [draft, setDraft] = useState<ProviderProfile>(createDeepSeekPreset());
  const [secretInput, setSecretInput] = useState('');
  const [thinkingLevel, setThinkingLevel] = useState<ThinkingLevel>('none');
  const [status, setStatus] = useState('');
  const [operationBusy, setOperationBusy] = useState(false);
  const runAction = useRef(createAsyncActionGate(setOperationBusy, () => {
    setStatus('操作未完成，请稍后重试。');
  })).current;
  const [deviceInfo, setDeviceInfo] = useState<DeviceInfo | null>(null);
  // Pure-UI tab switch: never changes storage keys or permissions.
  const [tab, setTab] = useState<PopupTab>('select');
  // Unified operation epoch: every provider switch / Device start / reload
  // advances it synchronously so a late status or start response can never
  // overwrite the current (possibly non-Device) panel (see device-panel.ts).
  const deviceEpoch = useRef(createDeviceOperationEpoch()).current;

  const [discovery, setDiscovery] = useState<Readonly<Record<string, DiscoveryState>>>({});
  const [refreshed, setRefreshed] = useState<Readonly<Record<string, { at: number; truncated: boolean; pages: number }>>>({});
  const discoveryEpoch = useRef(0);
  const discoverySequence = useRef(new Map<string, number>());
  const modelCache = useRef(createModelDiscoveryCache(providerId =>
    browser.runtime.sendMessage({ type: 'docreview-list-models', providerId }))).current;

  async function reload(selectId?: string): Promise<void> {
    // Synchronously invalidate any in-flight device operation before the first
    // await, so a late status/start cannot slip in while this reload reads.
    const previousId = activeId ?? '';
    const reloadEpoch = deviceEpoch.mark(previousId);
    const { profiles, active, connections } = await providers.getSettingsSnapshot();
    const level = await thinkingStore.getLevel();
    if (!deviceEpoch.canApply(reloadEpoch, previousId)) return;
    const keys = new Map(profiles.filter(p => Object.hasOwn(connections, p.id)).map(p =>
      [p.id, JSON.stringify([authBindingOf(p), p.chatPath, connections[p.id]])]));
    const invalidated = modelCache.sync(keys);
    for (const id of invalidated) {
      discoverySequence.current.set(id, (discoverySequence.current.get(id) ?? 0) + 1);
      setDiscoveredModels(current => { const next = { ...current }; delete next[id]; return next; });
      setRefreshed(current => { const next = { ...current }; delete next[id]; return next; });
      setDiscovery(current => { const next = { ...current }; delete next[id]; return next; });
    }
    setList(profiles);
    setConnectedIds(
      new Set(Object.keys(connections)),
    );
    setActiveId(active?.id ?? '');
    const selected =
      profiles.find((item) => item.id === selectId) ?? active ?? profiles[0];
    if (selected !== undefined) setDraft(selected);
    setThinkingLevel(level);
    // Restore the device code panel whenever the active profile is a built-in
    // Device Code provider: a start already set it active, so returning from
    // the provider page and reopening the Popup shows the same code. The
    // post-await mark binds this reload's own status result.
    const epochId = deviceEpoch.mark(active?.id ?? '');
    if (active != null && isDeviceCodeProfile(active)) {
      void restoreDevicePanel(active, epochId).catch(() => {
        if (!deviceEpoch.canApply(epochId, active.id)) return;
        setDeviceInfo(null);
        setStatus('无法读取登录状态，请重新点击「登录订阅」。');
      });
    } else {
      setDeviceInfo(null);
    }
  }

  async function restoreDevicePanel(
    profile: ProviderProfile,
    epochId: number,
  ): Promise<void> {
    const raw = await browser.runtime.sendMessage({
      type: 'docreview-device-auth',
      providerId: profile.id,
      action: 'status',
    });
    const parsed = parseDeviceAuthResponse(raw, 'panel');
    // Only the latest operation for this active provider may apply its result.
    if (!deviceEpoch.canApply(epochId, profile.id)) return;
    setDeviceInfo(
      parsed !== null && parsed.kind === 'panel'
        ? applyDeviceStatusResponse(profile.id, parsed)
        : null,
    );
  }

  useEffect(() => {
    void runAction(() => reload());
    const changed = (changes: Record<string, unknown>, area: string) => {
      if (area !== 'local') return;
      if ('providerProfiles' in changes || 'deepseekApiKey' in changes || 'modelOutputBudgetUpgradeV239' in changes) {
        providers.invalidateInitialization();
      }
      const ids = new Set<string>();
      const profileChange = changes.providerProfiles as { oldValue?: unknown; newValue?: unknown } | undefined;
      if (profileChange) {
        const bindings = (value: unknown) => new Map((Array.isArray(value) ? value : []).flatMap(raw => {
          const p = parseStoredProfile(raw);
          return p ? [[p.id, JSON.stringify([authBindingOf(p), p.chatPath])]] : [];
        }));
        const before = bindings(profileChange.oldValue), after = bindings(profileChange.newValue);
        for (const [id, key] of before) if (after.get(id) !== key) ids.add(id);
      }
      for (const key of Object.keys(changes)) {
        const id = key.startsWith('providerSecret:') ? key.slice('providerSecret:'.length)
          : key.startsWith('providerSecretGen:') ? key.slice('providerSecretGen:'.length) : null;
        if (id !== null) ids.add(id);
      }
      for (const id of ids) {
        modelCache.invalidate(id);
        discoverySequence.current.set(id, (discoverySequence.current.get(id) ?? 0) + 1);
        setDiscoveredModels(current => { const next = { ...current }; delete next[id]; return next; });
        setRefreshed(current => { const next = { ...current }; delete next[id]; return next; });
        setDiscovery(current => { const next = { ...current }; delete next[id]; return next; });
      }
    };
    browser.storage.onChanged.addListener(changed);
    return () => { browser.storage.onChanged.removeListener(changed); modelCache.clear(); discoveryEpoch.current++; };
  }, []);

  // When a configured account is connected, refresh its
  // same-origin model list on open/connection/profile changes. On any
  // failure the cached result stays empty and the card renders the static
  // catalog; this never changes the active provider or any stored profile.
  const refreshModelList = useCallback(async (providerId: string, force = true): Promise<void> => {
    if (!connectedIds.has(providerId) || !list.some(p => p.id === providerId)) return;
    const epoch = discoveryEpoch.current;
    const sequence = (discoverySequence.current.get(providerId) ?? 0) + 1;
    discoverySequence.current.set(providerId, sequence);
    const isCurrent = () => discoveryEpoch.current === epoch && discoverySequence.current.get(providerId) === sequence;
    setDiscovery(current => !force && current[providerId] === 'ready' ? current : ({ ...current, [providerId]: 'loading' }));
    try {
      const cached = await modelCache.load(providerId, force);
      if (!isCurrent() || cached === undefined) return;
      const parsed = cached.value;
      if (parsed) {
        setDiscoveredModels(current => ({ ...current, [providerId]: parsed.models }));
        setRefreshed(current => ({ ...current, [providerId]: { at: cached.at, truncated: parsed.truncated ?? false, pages: parsed.pageCount ?? 1 } }));
      } else {
        setDiscoveredModels(current => { const next = { ...current }; delete next[providerId]; return next; });
        setRefreshed(current => { const next = { ...current }; delete next[providerId]; return next; });
      }
      setDiscovery(current => ({ ...current, [providerId]: parsed ? 'ready' : 'failed' }));
    } catch {
      if (isCurrent()) setDiscovery(current => ({ ...current, [providerId]: 'failed' }));
    }
  }, [connectedIds, list, modelCache]);

  useEffect(() => {
    discoveryEpoch.current += 1;
    if (fullPage) for (const { id } of list) void refreshModelList(id, false);
    return () => { discoveryEpoch.current += 1; };
  }, [list, refreshModelList, fullPage]);

  function edit<K extends keyof ProviderProfile>(key: K, value: ProviderProfile[K]): void {
    setDraft((current) => {
      const next = { ...current, [key]: value };
      if (key === 'api' && value !== 'openai-completions') delete next.compat;
      return next;
    });
  }

  async function setPresetModel(preset: ProviderPreset, modelId: string): Promise<void> {
    // Discovered (or hand-typed) ids reuse the preset protocol/auth fields;
    // only catalog ids carry per-model overrides. A dead stored slug is never
    // auto-switched here — the user explicitly picks from the dropdown.
    const next = profileForSelection(preset, modelId, list.find(item => item.id === preset.id));
    if (next === null) return;
    // Synchronous: invalidate in-flight device operations and hide any old code
    // before the first await of this provider switch.
    deviceEpoch.mark(next.id);
    setDeviceInfo(null);
    const saved = await providers.upsert(next);
    await providers.setActive(saved.id);
    setSecretInput('');
    await reload(saved.id);
    setStatus('已切换模型。该模型请求失败时，插件不会自动换用其他模型。');
  }

  async function preparePreset(preset: ProviderPreset): Promise<ProviderProfile> {
    const existing = list.find((item) => item.id === preset.id);
    const selectedModel = existing?.model ?? preset.profile.model;
    // Rebuild every built-in from catalog data so edited/tampered auth or API
    // destinations cannot receive a subscription token. A discovered model id
    // keeps the preset protocol/auth fields with its own model id.
    const selected = profileForModelId(preset, selectedModel) ?? preset.profile;
    const saved = await providers.upsert(selected);
    await providers.setActive(saved.id);
    setDraft(saved);
    setSecretInput('');
    await reload(saved.id);
    return saved;
  }

  async function saveProfile(): Promise<void> {
    const limit = modelOutputLimit(draft);
    if (limit !== undefined && draft.maxTokens > limit) { setStatus(`该型号的输出上限最多为 ${limit} tokens，请调低后再保存。`); return; }
    const parsed = validateProviderDraft(draft);
    if (!parsed.ok) {
      setStatus(parsed.error);
      return;
    }
    if (parsed.value.authDriver === 'openai-codex-device' || parsed.value.authDriver === 'xai-device') {
      setStatus('此订阅请在「模型选择」页点击卡片上的「登录订阅」。');
      return;
    }
    // Synchronous: invalidate in-flight device operations before saving/switching.
    deviceEpoch.mark(parsed.value.id);
    setDeviceInfo(null);
    const granted = await requestOrigins(urlsForProfile(parsed.value));
    if (!granted) {
      setStatus('未获得访问该服务网址的权限，设置未保存。请在浏览器提示中点击“允许”。');
      return;
    }
    const saved = await providers.upsert(parsed.value);
    if (secretInput.trim().length > 0) {
      const secretSaved = await providers.setSecret(
        saved.id,
        secretInput,
        authBindingOf(saved),
      );
      if (!secretSaved) {
        setStatus('保存失败：设置在保存过程中被修改，请重试。');
        return;
      }
      setSecretInput('');
    }
    await providers.setActive(saved.id);
    await reload(saved.id);
    setStatus(
      saved.id === 'preset-glm-coding-plan'
        ? '已保存 GLM Coding Plan 套餐专属 Key（智谱开放平台的普通 API Key 不能用于此套餐）。'
        : saved.authDriver === 'agent-plan-key'
        ? '已保存 Agent Plan 套餐专属 Key（普通方舟 Key 不能用于此套餐）。'
        : '已保存。Key 只保存在本机浏览器中。',
    );
  }

  async function startOAuth(): Promise<void> {
    const parsed = validateProviderDraft({ ...draft, authDriver: 'oauth-pkce' });
    if (!parsed.ok) {
      setStatus(parsed.error);
      return;
    }
    // Synchronous: invalidate in-flight device operations before the OAuth launch.
    deviceEpoch.mark(parsed.value.id);
    setDeviceInfo(null);
    if (!(await requestOrigins(urlsForProfile(parsed.value)))) {
      setStatus('未获得登录所需网址的访问权限，请在浏览器提示中点击“允许”。');
      return;
    }
    const saved = await providers.upsert(parsed.value);
    const response = (await browser.runtime.sendMessage({
      type: 'docreview-oauth',
      providerId: saved.id,
    })) as { ok?: boolean; error?: string; detail?: string };
    if (!response.ok) {
      setStatus(`登录失败：${authFailureText(response.error)}，请重试。`);
      return;
    }
    await providers.setActive(saved.id);
    await reload(saved.id);
    setStatus('登录成功。登录凭据只保存在本机浏览器中。');
  }

  async function startDevice(preset: ProviderPreset): Promise<void> {
    // Synchronous: invalidate any in-flight status/start and hide the old code
    // before the first await of this Device start.
    deviceEpoch.mark(preset.id);
    setDeviceInfo(null);
    // permissions.request must stay directly under the card's user gesture;
    // do not put storage awaits before it.
    const existing = list.find((item) => item.id === preset.id);
    const candidate =
      profileForModelId(preset, existing?.model ?? preset.profile.model) ??
      preset.profile;
    if (!(await requestOrigins(urlsForProfile(candidate)))) {
      setStatus('未获得登录所需网址的访问权限，请在浏览器提示中点击“允许”。');
      return;
    }
    const saved = await preparePreset(preset);
    // Bind this start's own result to the current epoch right before the
    // start message: only this start may apply, never a stale status/start.
    const startEpochId = deviceEpoch.mark(saved.id);
    const raw = await browser.runtime.sendMessage({
      type: 'docreview-device-auth',
      providerId: saved.id,
      action: 'start',
    });
    const parsed = parseDeviceAuthResponse(raw, 'panel');
    if (parsed === null || parsed.kind !== 'panel') {
      setStatus(`无法开始登录：${deviceFailureText(parsed)}，请重试。`);
      return;
    }
    const flow = applyDeviceStartResponse(saved.id, parsed);
    if (flow.panel === null || !deviceEpoch.canApply(startEpochId, saved.id)) {
      setStatus('无法开始登录，请重试。');
      return;
    }
    // Never auto-open the verification page: the user must copy/note the code
    // first, then open the page from the panel button.
    setDeviceInfo(flow.panel);
    setStatus('已生成设备码。请先复制设备码，再点击「打开验证页」完成授权，完成后点击「检查登录」。');
  }

  async function pollDevice(): Promise<void> {
    if (deviceInfo === null) return;
    const raw = await browser.runtime.sendMessage({
      type: 'docreview-device-auth',
      providerId: deviceInfo.providerId,
      action: 'poll',
    });
    const parsed = parseDeviceAuthResponse(raw, 'poll');
    if (parsed === null || parsed.kind === 'error') {
      deviceEpoch.mark(deviceInfo.providerId);
      setDeviceInfo(null);
      setStatus(`登录未完成：${deviceFailureText(parsed)}。请重新点击「登录订阅」。`);
      return;
    }
    if (parsed.kind === 'poll') {
      setStatus(`尚未完成授权，请在验证页完成后${parsed.retryAfterMs === undefined ? '' : `约 ${Math.ceil(parsed.retryAfterMs / 1000)} 秒`}再点「检查登录」。`);
      return;
    }
    // connected or cancelled: hide the panel and invalidate in-flight status.
    deviceEpoch.mark(deviceInfo.providerId);
    setDeviceInfo(null);
    if (parsed.kind === 'cancelled') {
      setStatus('已取消。');
      return;
    }
    await reload(deviceInfo.providerId);
    setStatus('订阅已连接。登录凭据只保存在本机浏览器中。');
  }

  async function cancelDevice(): Promise<void> {
    if (deviceInfo === null) return;
    const providerId = deviceInfo.providerId;
    await browser.runtime.sendMessage({
      type: 'docreview-device-auth',
      providerId,
      action: 'cancel',
    });
    deviceEpoch.mark(providerId);
    setDeviceInfo(null);
    setStatus('已取消登录。');
  }

  async function copyDeviceCode(): Promise<void> {
    if (deviceInfo === null) return;
    try {
      await navigator.clipboard.writeText(deviceInfo.userCode);
      setStatus('设备码已复制到剪贴板。');
    } catch {
      setStatus('复制失败，请手动记下设备码后点击「打开验证页」。');
    }
  }

  function configurePreset(preset: ProviderPreset): void {
    const existing = list.find((item) => item.id === preset.id);
    setDraft(existing ?? preset.profile);
    setSecretInput('');
    setTab('settings');
    setStatus(
      preset.id === 'preset-glm-coding-plan'
        ? '请输入 GLM Coding Plan 套餐专属 Key（智谱开放平台的普通 API Key 不能用于此套餐）。'
        : preset.id === 'preset-ark-agent-plan'
        ? '请输入 Agent Plan 套餐专属 Key（普通方舟 Key 不能用于此套餐）。'
        : '请输入 API Key 并保存。',
    );
  }

  function renderSettingsField(field: SettingsField) {
    switch (field) {
      case 'name':
        return (
          <>
            <label className="field-label" htmlFor="provider-name">名称</label>
            <input id="provider-name" className="field-input" value={draft.name} onChange={(event) => edit('name', event.target.value)} />
          </>
        );
      case 'protocol':
        return (
          <>
            <label className="field-label" htmlFor="api-type">接口协议</label>
            <select id="api-type" className="field-input" value={draft.api} onChange={(event) => edit('api', event.target.value as ApiType)}>
              {API_TYPES.map((api) => <option key={api} value={api}>{api}</option>)}
            </select>
          </>
        );
      case 'auth-driver':
        return (
          <>
            <label className="field-label" htmlFor="auth-driver">认证方式</label>
            <select
              id="auth-driver"
              className="field-input"
              value={draft.authDriver}
              disabled={draft.authDriver === 'openai-codex-device' || draft.authDriver === 'xai-device'}
              onChange={(event) => {
                edit('authDriver', event.target.value as AuthDriver);
                setSecretInput('');
              }}
            >
              <option value="api-key">API Key</option>
              <option value="oauth-pkce">OAuth 2.0 (PKCE)</option>
              <option value="agent-plan-key">Agent Plan 专属 Key</option>
              {(draft.authDriver === 'openai-codex-device' || draft.authDriver === 'xai-device') && <option value={draft.authDriver}>设备码登录</option>}
            </select>
          </>
        );
      case 'api-key-style':
        return (
          <>
            <label className="field-label" htmlFor="api-key-style">Key 传递方式</label>
            <select id="api-key-style" className="field-input" value={draft.apiKeyStyle} onChange={(event) => edit('apiKeyStyle', event.target.value as ApiKeyStyle)}>
              {API_KEY_STYLES.map((style) => <option key={style} value={style}>{style}</option>)}
            </select>
          </>
        );
      case 'base-url':
        return (
          <>
            <label className="field-label" htmlFor="base-url">接口地址（Base URL）</label>
            <input id="base-url" className="field-input" value={draft.baseUrl} onChange={(event) => edit('baseUrl', event.target.value)} />
          </>
        );
      case 'chat-path':
        return (
          <>
            <label className="field-label" htmlFor="chat-path">接口路径</label>
            <input id="chat-path" className="field-input" value={draft.chatPath} onChange={(event) => edit('chatPath', event.target.value)} />
          </>
        );
      case 'model':
        return (
          <>
            <label className="field-label" htmlFor="model-name">模型 ID</label>
            <input list="discovered-model-ids" id="model-name" className="field-input" value={draft.model} onChange={(event) => edit('model', event.target.value)} />
            <datalist id="discovered-model-ids">{(discoveredModels[draft.id] ?? []).map(m => <option key={m.id} value={m.id}>{m.label}</option>)}</datalist>
          </>
        );
      case 'protocol-compat':
        return (
          <fieldset>
            <legend>兼容选项（服务商报参数错误时再调整）</legend>
            <label className="field-label" htmlFor="token-field">输出长度参数</label>
            <select id="token-field" className="field-input" value={draft.compat?.maxTokensField ?? ''}
              onChange={e => {
                const compat = { ...draft.compat };
                if (e.target.value === '') delete compat.maxTokensField;
                else compat.maxTokensField = e.target.value as 'max_tokens' | 'max_completion_tokens';
                edit('compat', compat);
              }}>
              <option value="">按思考格式选择</option>
              <option value="max_tokens">max_tokens</option>
              <option value="max_completion_tokens">max_completion_tokens</option>
            </select>
            {([['jsonMode', 'JSON 输出模式'], ['temperature', '温度参数'], ['stream', '流式接收']] as const).map(([key, label]) => (
              <div key={key}>
                <label className="field-label" htmlFor={`compat-${key}`}>{label}</label>
                <select id={`compat-${key}`} className="field-input" value={draft.compat?.[key] === undefined ? '' : String(draft.compat[key])}
                  onChange={e => {
                    const compat = { ...draft.compat };
                    if (e.target.value === '') delete compat[key]; else compat[key] = e.target.value === 'true';
                    edit('compat', compat);
                  }}>
                  <option value="">默认</option><option value="true">开启</option><option value="false">关闭</option>
                </select>
              </div>
            ))}
            <p className="field-note">保持“默认”即可；仅在服务商提示不支持某个参数时，按其文档调整。</p>
          </fieldset>
        );
      case 'max-tokens':
        return (
          <>
            <label className="field-label" htmlFor="max-tokens">输出上限（tokens，含思考）</label>
            <input id="max-tokens" className="field-input" type="number" min={1} max={Math.min(modelOutputLimit(draft) ?? 1000000, 1000000)} value={draft.maxTokens} onChange={(event) => edit('maxTokens', Number(event.target.value))} />
            <p className="field-note">思考和回答共用这个上限。{modelOutputLimit(draft) ? `该型号最多 ${modelOutputLimit(draft)}。` : '请以服务商公布的上限为准。'}调高可能增加耗时和费用。</p>
          </>
        );
      case 'thinking-format':
        return (
          <>
            <label className="field-label" htmlFor="thinking-format">思考参数格式</label>
            <select id="thinking-format" className="field-input" value={draft.thinkingFormat} onChange={(event) => edit('thinkingFormat', event.target.value as ThinkingFormat)}>
              {THINKING_FORMATS.map((format) => <option key={format} value={format}>{format}</option>)}
            </select>
            {draft.thinkingFormat === 'anthropic-adaptive' && <p className="field-note">自适应思考无法完全关闭思考。</p>}
          </>
        );
      case 'api-secret':
        return (
          <>
            <label className="field-label" htmlFor="api-secret">{apiSecretLabelFor(draft)}</label>
            <input id="api-secret" className="field-input" type="password" autoComplete="off" value={secretInput} placeholder={connectedIds.has(draft.id) ? '已保存，留空则不修改' : '尚未填写'} onChange={(event) => setSecretInput(event.target.value)} />
          </>
        );
      case 'authorize-url':
        return (
          <>
            <label className="field-label" htmlFor="authorize-url">授权地址</label>
            <input id="authorize-url" className="field-input" value={draft.authorizeUrl} onChange={(event) => edit('authorizeUrl', event.target.value)} />
          </>
        );
      case 'token-url':
        return (
          <>
            <label className="field-label" htmlFor="token-url">令牌地址（Token URL）</label>
            <input id="token-url" className="field-input" value={draft.tokenUrl} onChange={(event) => edit('tokenUrl', event.target.value)} />
          </>
        );
      case 'client-id':
        return (
          <>
            <label className="field-label" htmlFor="client-id">Client ID</label>
            <input id="client-id" className="field-input" value={draft.clientId} onChange={(event) => edit('clientId', event.target.value)} />
          </>
        );
      case 'scopes':
        return (
          <>
            <label className="field-label" htmlFor="scopes">Scopes</label>
            <input id="scopes" className="field-input" value={draft.scopes} onChange={(event) => edit('scopes', event.target.value)} />
          </>
        );
      case 'thinking-level':
        return null; // rendered once below the action row.
    }
  }

  const capabilities = modelCapabilities(draft);

  return (
    <main className="app">
      <p className="eyebrow">DocReview</p>
      <h1>{fullPage ? '模型与接入设置' : '核稿模型'}</h1>
      <p className="status">
        {fullPage ? '选择用于核稿和对话的模型：先在下方连接厂商，再点击「使用此模型」。' : '切换已连接的模型；添加厂商或调整参数请打开完整设置。'}
      </p>

      {operationBusy && <p className="status" role="status">处理中，请稍候…</p>}
      <fieldset className="popup-controls" disabled={operationBusy} aria-label="模型设置">
      {!fullPage && <button className="btn primary open-settings" type="button" onClick={() => void browser.runtime.openOptionsPage()}>打开完整设置 ↗</button>}
      {fullPage && <nav className="popup-tabs" role="tablist" aria-label="模型页面">
        {POPUP_TABS.map((item) => (
          <button
            key={item}
            type="button"
            role="tab"
            aria-selected={tab === item}
            className={tab === item ? 'popup-tab active' : 'popup-tab'}
            onClick={() => setTab(item)}
          >
            {POPUP_TAB_LABELS[item]}
          </button>
        ))}
      </nav>}

      {tab === 'select' && (
        <section className="select-tab">
          {deviceInfo !== null && (
            <section className="device-panel" aria-live="polite">
              <strong>设备码：<code>{deviceInfo.userCode}</code></strong>
              {deviceInfo.expiresAt !== undefined && (
                <p>设备码约 {Math.max(0, Math.round((deviceInfo.expiresAt - Date.now()) / 60000))} 分钟后过期。</p>
              )}
              <p>请先复制设备码，再点击「打开验证页」完成授权，完成后点击「检查登录」。</p>
              <div className="field-actions">
                <button type="button" className="btn primary" onClick={() => void runAction(copyDeviceCode)}>复制设备码</button>
                <button type="button" className="btn" onClick={() => void runAction(() => browser.tabs.create({ url: deviceInfo.verificationUri }))}>打开验证页</button>
                <button type="button" className="btn" onClick={() => void runAction(pollDevice)}>检查登录</button>
                <button type="button" className="btn" onClick={() => void runAction(cancelDevice)}>取消</button>
              </div>
            </section>
          )}

          <section className="settings">
            <h2>当前使用</h2>
            <label className="field-label" htmlFor="active-provider">当前模型</label>
            <select
              id="active-provider"
              className="field-input"
              value={activeId}
              onChange={(event) => {
                const id = event.target.value;
                // Synchronous: invalidate in-flight device operations and hide any
                // old code before switching the active provider.
                deviceEpoch.mark(id);
                setDeviceInfo(null);
                void runAction(async () => { await providers.setActive(id); await reload(id); });
              }}
            >
              <option value="">请选择</option>
              {list.filter(item => fullPage || connectedIds.has(item.id) || item.id === activeId).map((item) => <option key={item.id} value={item.id}>{item.name} · {item.model}</option>)}
            </select>
            {!fullPage && <p className="field-note">这里只列出已连接的模型。</p>}
          </section>

          {!fullPage && <p className="field-note">输出上限：{draft.api === 'openai-codex-responses' ? '由服务管理' : `${draft.maxTokens.toLocaleString()} tokens`} · 已连接 {connectedIds.size} 个服务</p>}
          {fullPage && <VendorCatalog profiles={list} activeId={activeId} connectedIds={connectedIds} models={discoveredModels} discovery={discovery} refreshed={refreshed}
            iconUrl={path => browser.runtime.getURL(path as Parameters<typeof browser.runtime.getURL>[0])}
            onRefresh={id => void refreshModelList(id)}
            onChoose={(preset, model) => void runAction(() => setPresetModel(preset, model))}
            onConfigure={configurePreset} onLogin={preset => void runAction(() => startDevice(preset))} />}

        </section>
      )}

      {tab === 'settings' && (
        <section className="settings">
          <h2>当前模型设置</h2>
          <p className="status">
            设置「{draft.name || '未命名'}」的 Key、输出上限和思考强度。
          </p>

          {(draft.authDriver === 'openai-codex-device' || draft.authDriver === 'xai-device') && (
            <p className="field-note">
              {connectedIds.has(draft.id) ? '已连接。' : '未连接。'}请在「模型选择」页点击该服务的「登录订阅」完成登录。
            </p>
          )}

          {settingsFieldsFor(draft)
            .filter((field) => field !== 'thinking-level')
            .map((field) => (
              <Fragment key={field}>{renderSettingsField(field)}</Fragment>
            ))}

          <div className="field-actions">
            {(draft.authDriver === 'api-key' || draft.authDriver === 'agent-plan-key') && (
              <button type="button" className="btn primary" onClick={() => void runAction(saveProfile)}>保存</button>
            )}
            {draft.authDriver === 'oauth-pkce' && (
              <button type="button" className="btn primary" onClick={() => void runAction(startOAuth)}>登录</button>
            )}
            {(draft.authDriver === 'openai-codex-device' || draft.authDriver === 'xai-device') && (
              <button type="button" className="btn primary" onClick={() => { setTab('select'); setStatus('请回到模型选择，点击对应卡片的「登录」重新开始设备码流程。'); }}>重新登录</button>
            )}
            {draft.authDriver === 'xai-device' && <button type="button" className="btn" onClick={() => void runAction(async () => {
              const saved = (await providers.list()).find(p => p.id === draft.id);
              if (!saved) return;
              const parsed = validateProviderDraft({ ...saved, maxTokens: draft.maxTokens });
              if (!parsed.ok) { setStatus(parsed.error); return; }
              await providers.upsert(parsed.value);
              await reload(saved.id);
              setStatus('已保存输出上限，原登录状态保留。');
            })}>保存输出上限</button>}
            <button type="button" className="btn" onClick={() => { setDraft(EMPTY_DRAFT); setSecretInput(''); setTab('settings'); setStatus('请填写自定义接口的地址、模型 ID 和 Key。'); }}>添加自定义接口</button>
            <button type="button" className="btn" disabled={draft.id.length === 0} onClick={() => void runAction(() => providers.clearSecret(draft.id).then(() => reload(draft.id)))}>清除凭据</button>
            <button type="button" className="btn" disabled={draft.id.length === 0 || draft.id === DEEPSEEK_PRESET_ID} onClick={() => void runAction(() => providers.remove(draft.id).then(() => reload()))}>删除此配置</button>
          </div>

          <label className="field-label" htmlFor="thinking-level">思考强度</label>
          <select id="thinking-level" className="field-input" value={capabilities.effective(thinkingLevel)} disabled={capabilities.levels.length === 1} onChange={(event) => {
            const next = event.target.value;
            if (!isThinkingLevel(next)) return;
            void runAction(async () => { await thinkingStore.setLevel(next); setThinkingLevel(next); });
          }}>
            {capabilities.levels.map((level) => <option key={level} value={level}>{level === 'none' && !['deepseek', 'anthropic', 'openrouter'].includes(draft.thinkingFormat) ? '服务默认' : THINKING_LEVEL_LABELS[level]}</option>)}
          </select>
          <p className="field-note">{capabilities.thinkingNote}</p>
          {thinkingLevel !== capabilities.effective(thinkingLevel) && <p className="field-note">已选的“{THINKING_LEVEL_LABELS[thinkingLevel]}”在此模型上按“{THINKING_LEVEL_LABELS[capabilities.effective(thinkingLevel)]}”处理。</p>}
          {!capabilities.knownModel && <p className="field-note">此型号不在内置列表中，能否正常核稿取决于服务商接口。</p>}
          {draft.authDriver === 'openai-codex-device' && (
            <p className="field-note">{CODEX_SETTINGS_NOTE}</p>
          )}
        </section>
      )}

      </fieldset>
      {status.length > 0 && <p className="field-status" aria-live="polite">{status}</p>}
    </main>
  );
}
