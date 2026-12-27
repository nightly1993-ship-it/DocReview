import { describe, expect, it, vi } from 'vitest';

import { getProviderPreset } from '../../../src/review/provider/model-catalog';
import {
  ORIGIN_GRANT_GRACE_MS,
  freshGrants,
  isExactOriginPattern,
  originsToRevoke,
  pruneUnusedOrigins,
  requiredOrigins,
  type OriginPruneDeps,
} from '../../../src/review/provider/origin-pruning';
import type { ProviderProfile } from '../../../src/review/provider/provider-profile';

const preset = (id: string): ProviderProfile => getProviderPreset(id)!.profile;
const FIXED = ['https://api.deepseek.com/*', 'http://192.168.1.2:8089/*', 'http://192.168.1.7:8089/*'];
const openai = preset('preset-openai');
const anthropic = preset('preset-anthropic');
const pkce: ProviderProfile = {
  ...openai, id: 'custom-pkce', authDriver: 'oauth-pkce', baseUrl: 'https://llm.example.test/v1',
  authorizeUrl: 'https://login.example.test/authorize', tokenUrl: 'https://token.example.test/oauth/token',
  clientId: 'client', scopes: 'openid',
};

describe('required origins', () => {
  it('covers API, OAuth, Device Code and model discovery origins of every profile', () => {
    const origins = requiredOrigins([openai, pkce, preset('preset-chatgpt-codex'), preset('preset-supergrok')]);
    expect(origins).toContain('https://api.openai.com/*');
    expect(origins).toContain('https://llm.example.test/*');
    expect(origins).toContain('https://login.example.test/*');
    expect(origins).toContain('https://token.example.test/*');
    expect(origins).toContain('https://chatgpt.com/*');
    expect(origins).toContain('https://auth.openai.com/*');
    expect(origins).toContain('https://api.x.ai/*');
  });

  it('accepts only exact single-origin patterns', () => {
    expect(isExactOriginPattern('https://api.openai.com/*')).toBe(true);
    expect(isExactOriginPattern('http://10.0.0.5:8080/*')).toBe(true);
    for (const wild of ['https://*/*', 'http://*/*', '<all_urls>', 'https://*.openai.com/*', 'https://a.test/path/*']) {
      expect(isExactOriginPattern(wild)).toBe(false);
    }
  });
});

describe('originsToRevoke', () => {
  it('revokes only unused exact origins and keeps fixed, shared, protected and wildcard grants', () => {
    const revoke = originsToRevoke({
      granted: [...FIXED, 'https://api.openai.com/*', 'https://api.anthropic.com/*', 'https://old.example.test/*',
        'https://fresh.example.test/*', 'https://*/*', 'https://old.example.test/*'],
      required: requiredOrigins([openai, { ...anthropic, id: 'second' }]),
      fixed: FIXED,
      protectedOrigins: new Set(['https://fresh.example.test/*']),
    });
    expect(revoke).toEqual(['https://old.example.test/*']);
  });

  it('keeps an origin while any other profile still shares it', () => {
    const copy = { ...openai, id: 'openai-copy', model: 'other-model' };
    expect(originsToRevoke({ granted: ['https://api.openai.com/*'], required: requiredOrigins([copy]), fixed: FIXED, protectedOrigins: new Set() }))
      .toEqual([]);
  });
});

function deps(overrides: Partial<OriginPruneDeps> = {}): OriginPruneDeps & { removeOrigins: ReturnType<typeof vi.fn> } {
  return {
    readProfiles: async () => [openai],
    getGrantedOrigins: async () => [...FIXED, 'https://api.openai.com/*', 'https://old.example.test/*'],
    fixedOrigins: FIXED,
    recentGrants: async () => new Set(),
    hasPendingAuthorization: async () => false,
    removeOrigins: vi.fn(async () => true),
    ...overrides,
  } as OriginPruneDeps & { removeOrigins: ReturnType<typeof vi.fn> };
}

describe('pruneUnusedOrigins', () => {
  it('removes the origin a deleted/edited profile no longer needs', async () => {
    const d = deps();
    expect(await pruneUnusedOrigins(d)).toEqual({ status: 'removed', removed: ['https://old.example.test/*'] });
    expect(d.removeOrigins).toHaveBeenCalledWith(['https://old.example.test/*']);
  });

  it('revokes nothing while an authorization is pending', async () => {
    const d = deps({ hasPendingAuthorization: async () => true });
    expect((await pruneUnusedOrigins(d)).status).toBe('skipped-pending');
    expect(d.removeOrigins).not.toHaveBeenCalled();
  });

  it('revokes nothing when profile storage is unreliable', async () => {
    const d = deps({ readProfiles: async () => null });
    expect((await pruneUnusedOrigins(d)).status).toBe('skipped-unreliable');
    expect(d.removeOrigins).not.toHaveBeenCalled();
  });

  it('protects freshly granted origins (grant before save, failed save)', async () => {
    const d = deps({ recentGrants: async () => new Set(['https://old.example.test/*']) });
    expect(await pruneUnusedOrigins(d)).toEqual({ status: 'none', removed: [] });
  });

  it('preserves Chromium port-stripped loopback grants when a port-bearing origin is required', async () => {
    const d = deps({
      getGrantedOrigins: async () => ['http://127.0.0.1/*', 'https://old.example.test/*'],
      readProfiles: async () => [preset('preset-claude-local')],
    });
    expect(await pruneUnusedOrigins(d)).toEqual({ status: 'removed', removed: ['https://old.example.test/*'] });
    expect(d.removeOrigins).toHaveBeenCalledWith(['https://old.example.test/*']);
  });

  it('never throws', async () => {
    const d = deps({ getGrantedOrigins: async () => { throw new Error('boom'); } });
    expect(await pruneUnusedOrigins(d)).toEqual({ status: 'failed', removed: [] });
    const e = deps({ removeOrigins: vi.fn(async () => false) });
    expect((await pruneUnusedOrigins(e)).status).toBe('failed');
  });
});

describe('freshGrants', () => {
  it('keeps only recent, well-formed exact grants', () => {
    const now = 1_000_000_000;
    expect(freshGrants({
      'https://new.test/*': now - 1000,
      'https://old.test/*': now - ORIGIN_GRANT_GRACE_MS - 1,
      'https://*/*': now,
      'https://future.test/*': now + 10 * 60_000,
      'https://bad.test/*': 'x',
    }, now)).toEqual({ 'https://new.test/*': now - 1000 });
    expect(freshGrants(null, now)).toEqual({});
    expect(freshGrants([], now)).toEqual({});
  });
});
