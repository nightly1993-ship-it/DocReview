/**
 * Popup-side device code panel decisions, kept pure so they can be tested
 * without a DOM or a browser. The verification page is NEVER opened
 * automatically: the user must copy or note the userCode first, then open the
 * page from the panel button. A Background `status` response restores the same
 * code across popup reopens; anything invalid (missing, expired, or another
 * flow) yields null so the Popup shows no stale panel.
 */

import type { ProviderProfile } from '../provider/provider-profile';
import type { DeviceAuthResponse } from '../messages';

export interface DevicePanelInfo {
  providerId: string;
  userCode: string;
  verificationUri: string;
  expiresAt: number;
}

/** Built-in Device Code auth drivers served by the Background coordinator. */
export function isDeviceCodeProfile(profile: ProviderProfile): boolean {
  return (
    profile.authDriver === 'openai-codex-device' ||
    profile.authDriver === 'xai-device'
  );
}

export type DevicePanelSource = Extract<DeviceAuthResponse, { kind: 'panel' }>;

/**
 * Builds the panel from a strictly-parsed start/status response. A panel is
 * rejected when its expiry is already in the past (injectable `nowMs` so tests
 * can prove a code that crossed its boundary is never shown).
 */
export function applyDeviceStartResponse(
  providerId: string,
  response: DevicePanelSource,
  nowMs = Date.now(),
): { panel: DevicePanelInfo | null; openVerificationPage: boolean } {
  if (response.expiresAt <= nowMs) return { panel: null, openVerificationPage: false };
  return {
    panel: {
      providerId,
      userCode: response.userCode,
      verificationUri: response.verificationUri,
      expiresAt: response.expiresAt,
    },
    openVerificationPage: false,
  };
}

/** Restores the panel from a strictly-parsed `status` response, or null to hide it. */
export function applyDeviceStatusResponse(
  providerId: string,
  response: DevicePanelSource,
  nowMs = Date.now(),
): DevicePanelInfo | null {
  if (response.expiresAt <= nowMs) return null;
  return {
    providerId,
    userCode: response.userCode,
    verificationUri: response.verificationUri,
    expiresAt: response.expiresAt,
  };
}

/**
 * Unified operation epoch for every deviceInfo write in the Popup. Any user
 * Provider switch, Device start, or reload synchronously advances the epoch
 * (before its first await) bound to the active provider; a deferred start or
 * status result may only apply when it is still the most recent operation for
 * the same active provider. This prevents late responses from overwriting a
 * newer switch/start/reload and from resurrecting a panel for another provider.
 */
export interface DeviceOperationEpoch {
  /** Advances the epoch for the given active provider and returns its id. */
  mark(activeProviderId: string): number;
  /** True only for the most recent mark of the same active provider. */
  canApply(epochId: number, providerId: string): boolean;
}

export function createDeviceOperationEpoch(): DeviceOperationEpoch {
  let current = 0;
  let provider: string | null = null;
  return {
    mark(activeProviderId: string) {
      current += 1;
      provider = activeProviderId;
      return current;
    },
    canApply(epochId: number, providerId: string) {
      return epochId === current && providerId === provider;
    },
  };
}
