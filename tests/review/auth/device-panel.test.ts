import { describe, expect, it } from 'vitest';

import {
  applyDeviceStartResponse,
  applyDeviceStatusResponse,
  createDeviceOperationEpoch,
  isDeviceCodeProfile,
} from '../../../src/review/auth/device-panel';
import type { DeviceAuthResponse } from '../../../src/review/messages';
import { getProviderPreset } from '../../../src/review/provider/model-catalog';
import type { ProviderProfile } from '../../../src/review/provider/provider-profile';

function builtIn(id: string): ProviderProfile {
  const value = getProviderPreset(id)?.profile;
  if (value === undefined) throw new Error(`missing ${id}`);
  return value;
}

function panel(
  overrides: Partial<Extract<DeviceAuthResponse, { kind: 'panel' }>> = {},
): Extract<DeviceAuthResponse, { kind: 'panel' }> {
  return {
    ok: true,
    kind: 'panel',
    userCode: 'ABCD-EFGH',
    verificationUri: 'https://auth.openai.com/codex/device',
    expiresAt: 901000,
    ...overrides,
  };
}

describe('device panel seams', () => {
  it('recognizes only built-in Device Code profiles for status restore', () => {
    expect(isDeviceCodeProfile(builtIn('preset-chatgpt-codex'))).toBe(true);
    expect(isDeviceCodeProfile(builtIn('preset-supergrok'))).toBe(true);
    expect(
      isDeviceCodeProfile({ ...builtIn('preset-chatgpt-codex'), authDriver: 'oauth-pkce' }),
    ).toBe(false);
    expect(
      isDeviceCodeProfile({ ...builtIn('preset-chatgpt-codex'), id: 'clone' }),
    ).toBe(true);
  });

  it('a successful start never auto-opens the verification page and builds the panel', () => {
    const flow = applyDeviceStartResponse('preset-chatgpt-codex', panel(), 1000);
    expect(flow.openVerificationPage).toBe(false);
    expect(flow.panel).toEqual({
      providerId: 'preset-chatgpt-codex',
      userCode: 'ABCD-EFGH',
      verificationUri: 'https://auth.openai.com/codex/device',
      expiresAt: 901000,
    });
  });

  it('status restores a valid pending panel across popup reopens', () => {
    expect(
      applyDeviceStatusResponse('preset-chatgpt-codex', panel(), 1000),
    ).toEqual({
      providerId: 'preset-chatgpt-codex',
      userCode: 'ABCD-EFGH',
      verificationUri: 'https://auth.openai.com/codex/device',
      expiresAt: 901000,
    });
  });

  it('rejects a panel whose expiry is already past (injectable now)', () => {
    expect(applyDeviceStatusResponse('p', panel({ expiresAt: 1000 }), 2000)).toBeNull();
    expect(applyDeviceStartResponse('p', panel({ expiresAt: 500 }), 600)).toEqual({
      panel: null,
      openVerificationPage: false,
    });
  });
});

describe('device operation epoch', () => {
  it('a late status after switching to a non-Device provider is rejected', () => {
    const epoch = createDeviceOperationEpoch();
    const statusEpoch = epoch.mark('preset-chatgpt-codex');
    // User switches to a non-Device provider: synchronous mark + clear.
    const switchEpoch = epoch.mark('preset-deepseek');
    expect(epoch.canApply(statusEpoch, 'preset-chatgpt-codex')).toBe(false);
    expect(epoch.canApply(switchEpoch, 'preset-deepseek')).toBe(true);
  });

  it('an old Device A panel cannot survive a switch to Device B', () => {
    const epoch = createDeviceOperationEpoch();
    const statusA = epoch.mark('preset-chatgpt-codex');
    const switchB = epoch.mark('preset-supergrok');
    expect(epoch.canApply(statusA, 'preset-chatgpt-codex')).toBe(false);
    expect(epoch.canApply(switchB, 'preset-supergrok')).toBe(true);
  });

  it('a same-provider old status is rejected after a new start', () => {
    const epoch = createDeviceOperationEpoch();
    const oldStatus = epoch.mark('preset-chatgpt-codex');
    const newStart = epoch.mark('preset-chatgpt-codex');
    expect(epoch.canApply(oldStatus, 'preset-chatgpt-codex')).toBe(false);
    expect(epoch.canApply(newStart, 'preset-chatgpt-codex')).toBe(true);
  });

  it('a late start result is rejected after a subsequent provider switch', () => {
    const epoch = createDeviceOperationEpoch();
    const startEpoch = epoch.mark('preset-chatgpt-codex');
    epoch.mark('preset-deepseek');
    expect(epoch.canApply(startEpoch, 'preset-chatgpt-codex')).toBe(false);
  });
});
