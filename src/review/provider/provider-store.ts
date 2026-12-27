/**
 * Provider registry in chrome.storage.local. Secrets are stored under
 * providerSecret:{id}, never inside the profile list. A profile edit that
 * changes its authentication binding (api/origin/OAuth endpoints/client)
 * always clears the prior secret first, so a credential is never reused at a
 * different endpoint.
 *
 * OAuth credentials carry access + refresh + expiry, all bound to the same
 * auth fingerprint. A monotonic per-provider generation counter guards async
 * races: every setSecret/login/clear bumps it, and an OAuth refresh must pass
 * the exact generation it captured or it is rejected (a stale refresh can
 * never resurrect after clear nor overwrite a newer same-binding login).
 */

import { getProviderPreset } from './model-catalog';
import { modelOutputLimit } from './vendor-catalog';
import { DEEPSEEK_KEY_STORAGE_KEY, type LocalStorageAdapter } from './key-store';
import {
  ACTIVE_PROVIDER_ID_KEY,
  DEEPSEEK_PRESET_ID,
  GLM_CODING_PLAN_CURRENT_BASE_URL,
  GLM_CODING_PLAN_CURRENT_CHAT_PATH,
  GLM_CODING_PLAN_MAX_TOKENS,
  GLM_CODING_PLAN_PRESET_ID,
  PROVIDER_PROFILES_KEY,
  authBindingOf,
  createDeepSeekPreset,
  glmCodingPlanLegacyAuthBinding,
  parseStoredProfile,
  secretStorageKey,
  type ProviderProfile,
} from './provider-profile';
import {
  createWebLocksProviderLock,
  type ProviderMutationLock,
} from './provider-lock';

export interface StoredCredential {
  value: string;
  binding: string;
  refresh?: string;
  expires?: number;
  /** OpenAI Codex account binding extracted from the access-token JWT. */
  accountId?: string;
  generation: number;
}

export interface ActiveCredentialRecord {
  profile: ProviderProfile;
  credential: StoredCredential;
}

export interface OAuthTokens {
  access: string;
  refresh?: string;
  expires?: number;
  accountId?: string;
}

export interface ActiveCredentialContext {
  profile: ProviderProfile;
  secret: string;
  accountId?: string;
}

export class ProviderProfileChangedError extends Error {
  constructor() { super('provider-profile-changed'); }
}

export interface ProviderStore {
  /** UI metadata only; never exposes credentials or authorizes a request. */
  getSettingsSnapshot(): Promise<{
    profiles: readonly ProviderProfile[];
    active: ProviderProfile | null;
    connections: Readonly<Record<string, number>>;
  }>;
  invalidateInitialization(): void;
  list(): Promise<readonly ProviderProfile[]>;
  getActive(): Promise<ProviderProfile | null>;
  getActiveCredentialRecord(): Promise<ActiveCredentialRecord | null>;
  getActiveCredentialContext(): Promise<ActiveCredentialContext | null>;
  setActive(id: string): Promise<void>;
  /** Optional snapshot checked under the registry lock. null requires a new profile. */
  upsert(profile: ProviderProfile, expected?: ProviderProfile | null): Promise<ProviderProfile>;
  remove(id: string): Promise<void>;
  getSecret(id: string): Promise<string | null>;
  /** Full bound credential (with optional accountId) for a stored profile. */
  getCredentialRecord(id: string): Promise<StoredCredential | null>;
  hasCredential(id: string): Promise<boolean>;
  getCredentialGeneration(id: string): Promise<number>;
  setSecret(id: string, secret: string, expectedBinding?: string): Promise<boolean>;
  setOAuthCredential(
    id: string,
    tokens: OAuthTokens,
    expectedBinding?: string,
  ): Promise<boolean>;
  /** Invalidates prior credentials and reserves one generation for an auth flow. */
  beginCredentialFlow(id: string, expectedBinding: string): Promise<number | null>;
  /** Invalidates only the exact generation reserved by beginCredentialFlow. */
  invalidateCredentialFlow(
    id: string,
    expectedBinding: string,
    expectedGeneration: number,
  ): Promise<boolean>;
  /** Completes only the exact generation reserved by beginCredentialFlow. */
  completeOAuthCredential(
    id: string,
    tokens: OAuthTokens,
    expectedBinding: string,
    expectedGeneration: number,
  ): Promise<boolean>;
  updateOAuthAccess(
    id: string,
    access: string,
    expires: number | undefined,
    expectedBinding: string,
    expectedGeneration: number,
    refresh?: string,
    accountId?: string,
  ): Promise<boolean>;
  clearSecret(id: string): Promise<void>;
  hasActiveCredential(): Promise<boolean>;
}

function secretGenKey(id: string): string {
  return `providerSecretGen:${id}`;
}

/**
 * Strict all-or-nothing parse. ANY malformed element invalidates the whole
 * stored list (returns []); a partial salvage could silently hide a tampered
 * profile next to a trusted one.
 */
function parseStoredProfiles(value: unknown): ProviderProfile[] {
  if (!Array.isArray(value)) return [];
  const out: ProviderProfile[] = [];
  for (const item of value) {
    const parsed = parseStoredProfile(item);
    if (parsed === null) return [];
    out.push(parsed);
  }
  return out;
}

function isStoredCredential(raw: unknown): raw is StoredCredential {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const record = raw as Record<string, unknown>;
  return (
    typeof record.value === 'string' &&
    record.value.trim().length > 0 &&
    typeof record.binding === 'string' &&
    (record.refresh === undefined || typeof record.refresh === 'string') &&
    (record.expires === undefined ||
      (typeof record.expires === 'number' &&
        Number.isFinite(record.expires) &&
        record.expires > 0)) &&
    (record.accountId === undefined ||
      (typeof record.accountId === 'string' && record.accountId.trim().length > 0)) &&
    (record.generation === undefined ||
      (typeof record.generation === 'number' &&
        Number.isInteger(record.generation) &&
        record.generation >= 0))
  );
}

export function createProviderStore(
  storage: LocalStorageAdapter,
  lock: ProviderMutationLock = createWebLocksProviderLock(),
): ProviderStore {
  const REGISTRY_LOCK_ID = 'registry';
  const credentialLockId = (id: string): string => `credential:${id}`;
  let initialization: Promise<void> | undefined;

  const OUTPUT_BUDGET_MARKER = 'modelOutputBudgetUpgradeV239';
  const CLAUDE_PROXY_MARKER = 'claudeProxyThinkingUpgradeV258';
  const BAILIAN_THINKING_MARKER = 'bailianThinkingUpgradeV269';
  const OUTPUT_LIMIT_CLAMP_MARKER = 'modelOutputLimitClampV269';

  function initialize(): Promise<void> {
    if (initialization) return initialization;
    const pending = (async () => {
      // Lock-free fast path: one batched read proves whether any migration needs a lock.
      const probe = await readMany([
        PROVIDER_PROFILES_KEY,
        DEEPSEEK_KEY_STORAGE_KEY,
        OUTPUT_BUDGET_MARKER,
        CLAUDE_PROXY_MARKER,
        BAILIAN_THINKING_MARKER,
        OUTPUT_LIMIT_CLAMP_MARKER,
      ]);
      const hasProfiles = Object.hasOwn(probe, PROVIDER_PROFILES_KEY);
      if (!hasProfiles) {
        await ensureInitialized();
      }
      const legacyKey = probe[DEEPSEEK_KEY_STORAGE_KEY];
      if (typeof legacyKey === 'string' && legacyKey.trim().length > 0) {
        await maybeMigrateLegacy();
      }
      if (hasProfiles && rawNeedsGlmMigration(probe[PROVIDER_PROFILES_KEY])) {
        await maybeMigrateGlmCodingPlan();
      }
      if (probe[OUTPUT_BUDGET_MARKER] !== true) {
        await maybeUpgradeOutputBudgets();
      }
      if (probe[CLAUDE_PROXY_MARKER] !== true) {
        await maybeUpgradeClaudeProxyThinking();
      }
      if (probe[BAILIAN_THINKING_MARKER] !== true) {
        await maybeUpgradeBailianThinking();
      }
      if (probe[OUTPUT_LIMIT_CLAMP_MARKER] !== true) {
        await maybeClampKnownOutputLimits();
      }
    })().catch(error => {
      if (initialization === pending) initialization = undefined;
      throw error;
    });
    initialization = pending;
    return pending;
  }

  function rawNeedsGlmMigration(rawList: unknown): boolean {
    if (!Array.isArray(rawList)) return false;
    return rawList.some(
      (item) =>
        item !== null &&
        typeof item === 'object' &&
        !Array.isArray(item) &&
        (item as { id?: unknown }).id === GLM_CODING_PLAN_PRESET_ID &&
        ((item as { maxTokens?: unknown }).maxTokens === 16384 ||
          (item as { baseUrl?: unknown }).baseUrl !== GLM_CODING_PLAN_CURRENT_BASE_URL ||
          (item as { chatPath?: unknown }).chatPath !== GLM_CODING_PLAN_CURRENT_CHAT_PATH ||
          (item as { api?: unknown }).api !== 'openai-completions'),
    );
  }

  async function readMany(keys: readonly string[]): Promise<Record<string, unknown>> {
    if (storage.getMany) return storage.getMany(keys);
    return Object.assign({}, ...await Promise.all(keys.map(key => storage.get(key))));
  }

  async function readGen(id: string): Promise<number> {
    const bag = await storage.get(secretGenKey(id));
    const value = bag[secretGenKey(id)];
    return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : 0;
  }

  async function nextGen(id: string): Promise<number> {
    const next = (await readGen(id)) + 1;
    await storage.set({ [secretGenKey(id)]: next });
    return next;
  }

  async function readProfilesNoMutation(): Promise<ProviderProfile[]> {
    const bag = await storage.get(PROVIDER_PROFILES_KEY);
    if (!Object.hasOwn(bag, PROVIDER_PROFILES_KEY)) return [];
    return parseStoredProfiles(bag[PROVIDER_PROFILES_KEY]);
  }

  async function ensureInitialized(): Promise<void> {
    const bag = await storage.get(PROVIDER_PROFILES_KEY);
    if (Object.hasOwn(bag, PROVIDER_PROFILES_KEY)) return;
    await lock.withLock(REGISTRY_LOCK_ID, async () => {
      const current = await storage.get(PROVIDER_PROFILES_KEY);
      if (Object.hasOwn(current, PROVIDER_PROFILES_KEY)) return;
      const preset = createDeepSeekPreset();
      await storage.set({
        [PROVIDER_PROFILES_KEY]: [preset],
        [ACTIVE_PROVIDER_ID_KEY]: preset.id,
      });
    });
  }

  async function readAll(): Promise<ProviderProfile[]> {
    await initialize();
    return readProfilesNoMutation();
  }

  /** One-time upgrade of known built-in 16K defaults. Never alters model or credentials. */
  async function maybeUpgradeOutputBudgets(): Promise<void> {
    const marker = 'modelOutputBudgetUpgradeV239';
    if ((await storage.get(marker))[marker] === true) return;
    await lock.withLock(REGISTRY_LOCK_ID, async () => {
      if ((await storage.get(marker))[marker] === true) return;
      const profiles = await readProfilesNoMutation();
      if (profiles.length === 0) return;
      const updated = profiles.map(p => {
        const preset = getProviderPreset(p.id);
        if (!preset || authBindingOf(preset.profile) !== authBindingOf(p) || p.maxTokens !== 16384) return p;
        const model = preset.models.find(m => m.id === p.model);
        const deepseekAlias = p.id === DEEPSEEK_PRESET_ID && ['deepseek-v4-flash', 'deepseek-v4-flash-vision-exp'].includes(p.model);
        const budget = model?.maxTokens ?? (deepseekAlias ? 131072 : p.maxTokens);
        return budget > p.maxTokens ? { ...p, maxTokens: budget } : p;
      });
      await storage.set({ [PROVIDER_PROFILES_KEY]: updated, [marker]: true });
    });
  }

  /** Parameter-only repair of the original local preset; auth binding is unchanged. */
  async function maybeUpgradeClaudeProxyThinking(): Promise<void> {
    const marker = 'claudeProxyThinkingUpgradeV258';
    if ((await storage.get(marker))[marker] === true) return;
    await lock.withLock(REGISTRY_LOCK_ID, async () => {
      if ((await storage.get(marker))[marker] === true) return;
      const profiles = await readProfilesNoMutation();
      if (profiles.length === 0) return;
      // Strict profile parsing already enforces this preset's loopback/API/Bearer boundary.
      const updated = profiles.map(p => p.id === 'preset-claude-local' && p.thinkingFormat === 'none'
        ? { ...p, thinkingFormat: 'claude-proxy' as const } : p);
      await storage.set({ [PROVIDER_PROFILES_KEY]: updated, [marker]: true });
    });
  }

  /** One-time upgrade for saved Bailian Token Plan profiles from none to bailian; preserves Key, budget and model. */
  async function maybeUpgradeBailianThinking(): Promise<void> {
    const marker = BAILIAN_THINKING_MARKER;
    if ((await storage.get(marker))[marker] === true) return;
    await lock.withLock(REGISTRY_LOCK_ID, async () => {
      if ((await storage.get(marker))[marker] === true) return;
      const profiles = await readProfilesNoMutation();
      if (profiles.length === 0) return;
      const updated = profiles.map(p => p.id === 'preset-bailian-token-plan' && p.thinkingFormat === 'none'
        ? { ...p, thinkingFormat: 'bailian' as const } : p);
      await storage.set({ [PROVIDER_PROFILES_KEY]: updated, [marker]: true });
    });
  }

  /** One-time clamp for saved profiles whose budget exceeds a newly recorded model output cap (2026-12-17). */
  async function maybeClampKnownOutputLimits(): Promise<void> {
    const marker = OUTPUT_LIMIT_CLAMP_MARKER;
    if ((await storage.get(marker))[marker] === true) return;
    await lock.withLock(REGISTRY_LOCK_ID, async () => {
      if ((await storage.get(marker))[marker] === true) return;
      const profiles = await readProfilesNoMutation();
      if (profiles.length === 0) return;
      const updated = profiles.map(p => {
        const limit = modelOutputLimit(p);
        return limit !== undefined && p.maxTokens > limit ? { ...p, maxTokens: limit } : p;
      });
      await storage.set({ [PROVIDER_PROFILES_KEY]: updated, [marker]: true });
    });
  }

  /** Legacy migration is a credential mutation and uses the same provider lock. */
  async function maybeMigrateLegacy(): Promise<void> {
    await lock.withLock(credentialLockId(DEEPSEEK_PRESET_ID), async () => {
      const legacy = await storage.get(DEEPSEEK_KEY_STORAGE_KEY);
      const legacyKey = legacy[DEEPSEEK_KEY_STORAGE_KEY];
      if (typeof legacyKey !== 'string' || legacyKey.trim().length === 0) return;
      const profiles = await readProfilesNoMutation();
      const preset = profiles.find((item) => item.id === DEEPSEEK_PRESET_ID);
      if (preset === undefined) return;
      const existing = await readCredential(DEEPSEEK_PRESET_ID);
      if (existing === null) {
        const gen = await nextGen(DEEPSEEK_PRESET_ID);
        await storage.set({
          [secretStorageKey(DEEPSEEK_PRESET_ID)]: {
            value: legacyKey.trim(),
            binding: authBindingOf(preset),
            generation: gen,
          } satisfies StoredCredential,
        });
      }
      await storage.remove(DEEPSEEK_KEY_STORAGE_KEY);
    });
  }

  /**
   * Persist the exact built-in Coding Plan endpoint upgrade and rewrite the
   * matching legacy auth binding so the already-saved Key stays usable.
   * Near-match or custom profiles are left untouched.
   */
  async function maybeMigrateGlmCodingPlan(): Promise<void> {
    const id = GLM_CODING_PLAN_PRESET_ID;
    await lock.withLock(REGISTRY_LOCK_ID, () =>
      lock.withLock(credentialLockId(id), async () => {
        const bag = await storage.get(PROVIDER_PROFILES_KEY);
        if (!Object.hasOwn(bag, PROVIDER_PROFILES_KEY)) return;
        const profiles = parseStoredProfiles(bag[PROVIDER_PROFILES_KEY]);
        if (profiles.length === 0) return;
        const parsed = profiles.find((item) => item.id === id);
        if (parsed === undefined) return;
        const rawList = bag[PROVIDER_PROFILES_KEY];
        if (!Array.isArray(rawList)) return;
        const raw = rawList.find(
          (item) =>
            item !== null &&
            typeof item === 'object' &&
            !Array.isArray(item) &&
            (item as { id?: unknown }).id === id,
        ) as Record<string, unknown> | undefined;
        // Same built-in preset, current endpoint, but the pre-fix 16K output
        // budget: reasoning tokens count toward completion, so `max` thinking
        // starved the answer on real documents. maxTokens is not part of the
        // auth binding, so the stored Key stays valid.
        const needsTokenBump =
          parsed.api === 'openai-completions' &&
          parsed.baseUrl === GLM_CODING_PLAN_CURRENT_BASE_URL &&
          parsed.chatPath === GLM_CODING_PLAN_CURRENT_CHAT_PATH &&
          parsed.maxTokens !== GLM_CODING_PLAN_MAX_TOKENS &&
          raw !== undefined &&
          raw.maxTokens === 16384;
        const needsProfileWrite =
          needsTokenBump ||
          (raw !== undefined &&
            (raw.api !== parsed.api ||
              raw.baseUrl !== parsed.baseUrl ||
              raw.chatPath !== parsed.chatPath ||
              raw.thinkingFormat !== parsed.thinkingFormat));
        if (needsTokenBump) {
          parsed.maxTokens = GLM_CODING_PLAN_MAX_TOKENS;
        }
        if (needsProfileWrite) {
          await storage.set({ [PROVIDER_PROFILES_KEY]: profiles });
        }
        const credential = await readCredential(id);
        if (credential === null) return;
        const currentBinding = authBindingOf(parsed);
        if (credential.binding === currentBinding) return;
        if (credential.binding !== glmCodingPlanLegacyAuthBinding(parsed)) return;
        await storage.set({
          [secretStorageKey(id)]: { ...credential, binding: currentBinding },
        });
      }),
    );
  }

  async function checkCredentialStillValid(
    id: string,
    binding: string,
  ): Promise<boolean> {
    const latest = (await readProfilesNoMutation()).find((item) => item.id === id);
    if (latest === undefined || authBindingOf(latest) !== binding) {
      await storage.remove(secretStorageKey(id));
      return false;
    }
    return true;
  }

  async function readCredential(id: string): Promise<StoredCredential | null> {
    const bag = await storage.get(secretStorageKey(id));
    return parseCredential(id, bag[secretStorageKey(id)]);
  }

  function parseCredential(id: string, raw: unknown): StoredCredential | null {
    if (typeof raw === 'string' && id === DEEPSEEK_PRESET_ID) {
      const trimmed = raw.trim();
      if (trimmed.length === 0) return null;
      const profile = createDeepSeekPreset();
      return { value: trimmed, binding: authBindingOf(profile), generation: 0 };
    }
    if (!isStoredCredential(raw)) return null;
    return {
      ...raw,
      generation: typeof raw.generation === 'number' ? raw.generation : 0,
    };
  }

  return {
    invalidateInitialization() { initialization = undefined; },

    async getSettingsSnapshot() {
      await initialize();
      const bag = await readMany([PROVIDER_PROFILES_KEY, ACTIVE_PROVIDER_ID_KEY]);
      const profiles = parseStoredProfiles(bag[PROVIDER_PROFILES_KEY]);
      const credentials = await readMany(profiles.flatMap(p => [secretStorageKey(p.id), secretGenKey(p.id)]));
      const connections: Record<string, number> = Object.create(null);
      for (const profile of profiles) {
        const credential = parseCredential(profile.id, credentials[secretStorageKey(profile.id)]);
        const generation = credentials[secretGenKey(profile.id)] ?? 0;
        if (credential?.binding === authBindingOf(profile) && credential.generation === generation) {
          connections[profile.id] = credential.generation;
        }
      }
      return { profiles, active: profiles.find(p => p.id === bag[ACTIVE_PROVIDER_ID_KEY]) ?? null, connections };
    },

    async list() {
      return readAll();
    },

    async getActive() {
      await initialize();
      const bag = await readMany([PROVIDER_PROFILES_KEY, ACTIVE_PROVIDER_ID_KEY]);
      const profiles = Object.hasOwn(bag, PROVIDER_PROFILES_KEY)
        ? parseStoredProfiles(bag[PROVIDER_PROFILES_KEY])
        : [];
      const activeId =
        typeof bag[ACTIVE_PROVIDER_ID_KEY] === 'string'
          ? bag[ACTIVE_PROVIDER_ID_KEY]
          : null;
      if (activeId === null) return null;
      return profiles.find((item) => item.id === activeId) ?? null;
    },

    async getActiveCredentialRecord() {
      const first = await this.getActive();
      if (first === null) return null;
      const credBag = await readMany([secretStorageKey(first.id), secretGenKey(first.id)]);
      const credential = parseCredential(first.id, credBag[secretStorageKey(first.id)]);
      if (credential === null) return null;
      if (credential.binding !== authBindingOf(first)) return null;
      const firstGenRaw = credBag[secretGenKey(first.id)];
      const firstGen =
        typeof firstGenRaw === 'number' && Number.isInteger(firstGenRaw) && firstGenRaw > 0
          ? firstGenRaw
          : 0;
      if (firstGen !== credential.generation) return null;
      // Single batched re-check: active profile, credential and generation together.
      const verify = await readMany([
        PROVIDER_PROFILES_KEY,
        ACTIVE_PROVIDER_ID_KEY,
        secretStorageKey(first.id),
        secretGenKey(first.id),
      ]);
      const profiles = Object.hasOwn(verify, PROVIDER_PROFILES_KEY)
        ? parseStoredProfiles(verify[PROVIDER_PROFILES_KEY])
        : [];
      const activeId =
        typeof verify[ACTIVE_PROVIDER_ID_KEY] === 'string'
          ? verify[ACTIVE_PROVIDER_ID_KEY]
          : null;
      const second = activeId === null ? null : (profiles.find((item) => item.id === activeId) ?? null);
      if (
        second === null ||
        second.id !== first.id ||
        authBindingOf(second) !== authBindingOf(first)
      ) {
        return null;
      }
      const latest = parseCredential(first.id, verify[secretStorageKey(first.id)]);
      const latestGenRaw = verify[secretGenKey(first.id)];
      const latestGen =
        typeof latestGenRaw === 'number' && Number.isInteger(latestGenRaw) && latestGenRaw > 0
          ? latestGenRaw
          : 0;
      if (
        latest === null ||
        latest.binding !== credential.binding ||
        latest.generation !== credential.generation ||
        latest.value !== credential.value ||
        latestGen !== credential.generation
      ) {
        return null;
      }
      return { profile: second, credential: latest };
    },

    async getActiveCredentialContext() {
      const record = await this.getActiveCredentialRecord();
      if (record === null) return null;
      return {
        profile: record.profile,
        secret: record.credential.value,
        ...(record.credential.accountId !== undefined
          ? { accountId: record.credential.accountId }
          : {}),
      };
    },

    async setActive(id) {
      await ensureInitialized();
      return lock.withLock(REGISTRY_LOCK_ID, async () => {
        const profiles = await readProfilesNoMutation();
        const exists = profiles.some((item) => item.id === id);
        await storage.set({ [ACTIVE_PROVIDER_ID_KEY]: exists ? id : '' });
      });
    },

    async upsert(profile, expected) {
      // `upsert` is a public runtime boundary, not merely a typed UI helper.
      // Validate before initialization or any credential/profile mutation so
      // a bypassing caller cannot persist one malformed entry and invalidate
      // the otherwise-valid all-or-nothing registry.
      const nextId =
        typeof profile?.id === 'string' && profile.id.length > 0
          ? profile.id
          : `p-${Math.random().toString(36).slice(2, 10)}`;
      const saved = parseStoredProfile({ ...profile, id: nextId });
      if (saved === null) throw new Error('provider-profile-invalid');
      // Compare parsed profiles only. Capture the expected state before the first await.
      const baseline = expected == null ? expected : parseStoredProfile(expected);
      if (expected != null && baseline === null) throw new Error('provider-profile-invalid');
      await ensureInitialized();
      return lock.withLock(REGISTRY_LOCK_ID, () =>
        lock.withLock(credentialLockId(nextId), async () => {
          const profiles = await readProfilesNoMutation();
          const existing = profiles.find((item) => item.id === nextId);
          // A different tab can save or delete this profile after the UI's last
          // read. Refuse before touching the registry or rotating credentials.
          if (baseline !== undefined && JSON.stringify(existing ?? null) !== JSON.stringify(baseline)) {
            throw new ProviderProfileChangedError();
          }
          const bindingChanged =
            existing !== undefined &&
            authBindingOf(existing) !== authBindingOf(saved);
          if (bindingChanged) {
            await nextGen(nextId);
            await storage.remove(secretStorageKey(nextId));
          }
          const next =
            existing === undefined
              ? [...profiles, saved]
              : profiles.map((item) => (item.id === nextId ? saved : item));
          await storage.set({ [PROVIDER_PROFILES_KEY]: next });
          if (bindingChanged) {
            await nextGen(nextId);
            await storage.remove(secretStorageKey(nextId));
          }
          return saved;
        }),
      );
    },

    async remove(id) {
      if (id === DEEPSEEK_PRESET_ID) return;
      await ensureInitialized();
      return lock.withLock(REGISTRY_LOCK_ID, () =>
        lock.withLock(credentialLockId(id), async () => {
          const profiles = (await readProfilesNoMutation()).filter(
            (item) => item.id !== id,
          );
          await storage.set({ [PROVIDER_PROFILES_KEY]: profiles });
          await nextGen(id);
          await storage.remove(secretStorageKey(id));
          const active = await storage.get(ACTIVE_PROVIDER_ID_KEY);
          if (active[ACTIVE_PROVIDER_ID_KEY] === id) {
            await storage.set({ [ACTIVE_PROVIDER_ID_KEY]: '' });
          }
        }),
      );
    },

    async getSecret(id) {
      const credential = await this.getCredentialRecord(id);
      return credential === null ? null : credential.value.trim();
    },

    async getCredentialRecord(id) {
      await initialize();
      const bag = await readMany([PROVIDER_PROFILES_KEY, secretStorageKey(id), secretGenKey(id)]);
      const profiles = Object.hasOwn(bag, PROVIDER_PROFILES_KEY)
        ? parseStoredProfiles(bag[PROVIDER_PROFILES_KEY])
        : [];
      const profile = profiles.find((item) => item.id === id);
      if (profile === undefined) return null;
      const credential = parseCredential(id, bag[secretStorageKey(id)]);
      const genRaw = bag[secretGenKey(id)];
      const gen = typeof genRaw === 'number' && Number.isInteger(genRaw) && genRaw > 0 ? genRaw : 0;
      if (
        credential === null ||
        credential.binding !== authBindingOf(profile) ||
        credential.generation !== gen
      ) {
        return null;
      }
      return credential;
    },

    async hasCredential(id) {
      return (await this.getCredentialRecord(id)) !== null;
    },

    async getCredentialGeneration(id) {
      return readGen(id);
    },

    async setSecret(id, secret, expectedBinding) {
      const trimmed = secret.trim();
      if (trimmed.length === 0) return false;
      await ensureInitialized();
      return lock.withLock(credentialLockId(id), async () => {
        const profile = (await readProfilesNoMutation()).find((item) => item.id === id);
        if (profile === undefined) return false;
        const binding = authBindingOf(profile);
        if (expectedBinding !== undefined && expectedBinding !== binding) {
          return false;
        }
        const gen = await nextGen(id);
        await storage.set({
          [secretStorageKey(id)]: {
            value: trimmed,
            binding,
            generation: gen,
          } satisfies StoredCredential,
        });
        return checkCredentialStillValid(id, binding);
      });
    },

    async setOAuthCredential(id, tokens, expectedBinding) {
      const access = tokens.access.trim();
      if (access.length === 0) return false;
      if (
        tokens.expires !== undefined &&
        (!Number.isFinite(tokens.expires) || tokens.expires <= 0)
      ) {
        return false;
      }
      await ensureInitialized();
      return lock.withLock(credentialLockId(id), async () => {
        const profile = (await readProfilesNoMutation()).find((item) => item.id === id);
        if (profile === undefined) return false;
        const binding = authBindingOf(profile);
        if (expectedBinding !== undefined && expectedBinding !== binding) {
          return false;
        }
        const gen = await nextGen(id);
        const credential: StoredCredential = {
          value: access,
          binding,
          generation: gen,
          ...(tokens.refresh !== undefined && tokens.refresh.trim().length > 0
            ? { refresh: tokens.refresh.trim() }
            : {}),
          ...(tokens.expires !== undefined ? { expires: tokens.expires } : {}),
          ...(tokens.accountId !== undefined && tokens.accountId.trim().length > 0
            ? { accountId: tokens.accountId.trim() }
            : {}),
        };
        await storage.set({ [secretStorageKey(id)]: credential });
        return checkCredentialStillValid(id, binding);
      });
    },

    async beginCredentialFlow(id, expectedBinding) {
      await ensureInitialized();
      return lock.withLock(credentialLockId(id), async () => {
        const profile = (await readProfilesNoMutation()).find((item) => item.id === id);
        if (profile === undefined || authBindingOf(profile) !== expectedBinding) {
          return null;
        }
        const generation = await nextGen(id);
        await storage.remove(secretStorageKey(id));
        return generation;
      });
    },

    async invalidateCredentialFlow(id, expectedBinding, expectedGeneration) {
      await ensureInitialized();
      return lock.withLock(credentialLockId(id), async () => {
        const profile = (await readProfilesNoMutation()).find((item) => item.id === id);
        if (
          profile === undefined ||
          authBindingOf(profile) !== expectedBinding ||
          (await readGen(id)) !== expectedGeneration
        ) {
          return false;
        }
        // Bump first so an in-flight completion that captured this reservation
        // becomes stale. Removal is safe because the generation check and both
        // mutations share the provider lock; a newer credential cannot be
        // deleted by an older flow's cleanup.
        await nextGen(id);
        await storage.remove(secretStorageKey(id));
        return true;
      });
    },

    async completeOAuthCredential(id, tokens, expectedBinding, expectedGeneration) {
      const access = tokens.access.trim();
      if (access.length === 0) return false;
      if (tokens.expires !== undefined && (!Number.isFinite(tokens.expires) || tokens.expires <= 0)) {
        return false;
      }
      await ensureInitialized();
      return lock.withLock(credentialLockId(id), async () => {
        const profile = (await readProfilesNoMutation()).find((item) => item.id === id);
        if (profile === undefined || authBindingOf(profile) !== expectedBinding) {
          return false;
        }
        if ((await readGen(id)) !== expectedGeneration) return false;
        // Consume the reserved generation before writing. Concurrent completions
        // that captured the same pending flow then observe a stale generation
        // and cannot overwrite the first successful login.
        const completedGeneration = await nextGen(id);
        const credential: StoredCredential = {
          value: access,
          binding: expectedBinding,
          generation: completedGeneration,
          ...(tokens.refresh !== undefined && tokens.refresh.trim().length > 0
            ? { refresh: tokens.refresh.trim() }
            : {}),
          ...(tokens.expires !== undefined ? { expires: tokens.expires } : {}),
          ...(tokens.accountId !== undefined && tokens.accountId.trim().length > 0
            ? { accountId: tokens.accountId.trim() }
            : {}),
        };
        await storage.set({ [secretStorageKey(id)]: credential });
        const latest = await readCredential(id);
        if (
          (await readGen(id)) !== completedGeneration ||
          latest === null ||
          latest.binding !== expectedBinding ||
          latest.generation !== completedGeneration
        ) {
          await storage.remove(secretStorageKey(id));
          return false;
        }
        return true;
      });
    },

    async updateOAuthAccess(id, access, expires, expectedBinding, expectedGeneration, refresh, accountId) {
      const trimmed = access.trim();
      if (trimmed.length === 0) return false;
      if (expires !== undefined && (!Number.isFinite(expires) || expires <= 0)) {
        return false;
      }
      await ensureInitialized();
      return lock.withLock(credentialLockId(id), async () => {
        const profile = (await readProfilesNoMutation()).find((item) => item.id === id);
        if (profile === undefined) return false;
        const binding = authBindingOf(profile);
        if (binding !== expectedBinding) return false;
        // The generation must still be the one this refresh captured; a clear,
        // a newer login, or a newer refresh has otherwise superseded us.
        const currentGen = await readGen(id);
        if (currentGen !== expectedGeneration) return false;
        const existing = await readCredential(id);
        if (existing === null || existing.binding !== binding) return false;
        const refreshField =
          refresh !== undefined && refresh.trim().length > 0
            ? { refresh: refresh.trim() }
            : existing.refresh !== undefined
              ? { refresh: existing.refresh }
              : {};
        const accountField =
          accountId !== undefined && accountId.trim().length > 0
            ? { accountId: accountId.trim() }
            : existing.accountId !== undefined
              ? { accountId: existing.accountId }
              : {};
        // Consume the captured generation. Two refresh responses that used the
        // same old refresh token may race over the network, but only the first
        // result reaching this locked section can become current.
        const refreshedGeneration = await nextGen(id);
        const updated: StoredCredential = {
          value: trimmed,
          binding,
          ...refreshField,
          ...accountField,
          ...(expires !== undefined ? { expires } : {}),
          generation: refreshedGeneration,
        };
        await storage.set({ [secretStorageKey(id)]: updated });
        // After-write re-check: if a newer mutation somehow superseded this
        // generation, remove our stale write and fail closed.
        const latestGen = await readGen(id);
        const latest = await readCredential(id);
        if (
          latest === null ||
          latestGen !== refreshedGeneration ||
          latest.binding !== binding ||
          latest.generation !== refreshedGeneration
        ) {
          await storage.remove(secretStorageKey(id));
          return false;
        }
        return true;
      });
    },

    async clearSecret(id) {
      return lock.withLock(credentialLockId(id), async () => {
        // Bump the generation so any in-flight refresh/login snapshot is stale.
        await nextGen(id);
        await storage.remove(secretStorageKey(id));
        if (id === DEEPSEEK_PRESET_ID) {
          // Remove any legacy plain-text key under the old name too.
          await storage.remove(DEEPSEEK_KEY_STORAGE_KEY);
        }
      });
    },

    async hasActiveCredential() {
      return (await this.getActiveCredentialRecord()) !== null;
    },
  };
}
