/**
 * DeepSeek access for the desktop task pane.
 *
 * Reuses the extension's vendor-agnostic reviewer (prompt, adapters, Schema)
 * and redirect-locked transport. Only the credential handling is desktop
 * specific: the key is kept on this machine by `local-store.ts` (the user's
 * choice) and is never written to PluginStorage or diagnostics.
 */

import { createRedirectLockedPostJson, type RedirectLockedFetch } from '../../../src/review/auth/redirect-locked-fetch';
import { createDeepSeekReviewer, type DeepSeekReviewer } from '../../../src/review/provider/deepseek-adapter';
import { getProviderPreset, profileForPresetModel } from '../../../src/review/provider/model-catalog';
import { modelCapabilities } from '../../../src/review/provider/model-capabilities';
import { THINKING_LEVEL_LABELS, type ThinkingLevel } from '../../../src/review/provider/thinking';

export const DESKTOP_PRESET_ID = 'preset-deepseek';

export interface DesktopModelOption {
  id: string;
  label: string;
}

export interface DesktopModelSettings {
  model: string;
  thinking: ThinkingLevel;
}

function preset() {
  const found = getProviderPreset(DESKTOP_PRESET_ID);
  if (found === undefined) throw new Error('DeepSeek preset missing from the catalog');
  return found;
}

export function desktopModelOptions(): readonly DesktopModelOption[] {
  return preset().models.map((model) => ({ id: model.id, label: model.label }));
}

/** The thinking levels the selected model really supports (shared capability table), with its note. */
export function desktopThinkingOptions(model: string): { options: readonly { id: ThinkingLevel; label: string }[]; note: string } {
  const profile = profileForPresetModel(preset(), model);
  if (profile === null) return { options: [{ id: 'none', label: THINKING_LEVEL_LABELS.none }], note: '' };
  const capabilities = modelCapabilities(profile);
  return { options: capabilities.levels.map((id) => ({ id, label: THINKING_LEVEL_LABELS[id] })), note: capabilities.thinkingNote };
}

/** Keeps the chosen thinking level if the new model supports it, otherwise falls back to its first supported level. */
export function clampThinkingLevel(model: string, thinking: ThinkingLevel): ThinkingLevel {
  const options = desktopThinkingOptions(model).options;
  return options.some((option) => option.id === thinking) ? thinking : (options[0]?.id ?? 'none');
}

export function defaultDesktopModelSettings(): DesktopModelSettings {
  return { model: preset().profile.model, thinking: 'none' };
}

/** Where the desktop pane keeps an API key; `LocalCredential` saves it on this machine. */
export interface DesktopCredential {
  set(value: string): void;
  clear(): void;
  has(): boolean;
  get(): string | null;
}

/** A saved model choice that still exists in the catalog, with a thinking level that model offers. */
export function isDesktopModelSettings(value: unknown): value is DesktopModelSettings {
  const settings = value as Partial<DesktopModelSettings> | null;
  if (typeof settings?.model !== 'string' || typeof settings.thinking !== 'string') return false;
  return desktopModelOptions().some((option) => option.id === settings.model)
    && desktopThinkingOptions(settings.model).options.some((option) => option.id === settings.thinking);
}

export function createDesktopReviewer(input: {
  credential: DesktopCredential;
  settings: () => DesktopModelSettings;
  fetchFn?: RedirectLockedFetch;
}): DeepSeekReviewer {
  const postJson = createRedirectLockedPostJson(input.fetchFn);
  return createDeepSeekReviewer({
    transport: { postJson },
    getCredentialContext: async () => {
      const secret = input.credential.get();
      if (secret === null) return null;
      const profile = profileForPresetModel(preset(), input.settings().model);
      return profile === null ? null : { profile, secret };
    },
    getThinkingLevel: async () => input.settings().thinking,
  });
}
