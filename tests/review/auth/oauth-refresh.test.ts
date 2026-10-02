import { describe, expect, it, vi } from 'vitest';

import { maybeRefreshOAuth } from '../../../src/review/auth/oauth-refresh';
import {
  authBindingOf,
  createDeepSeekPreset,
  type ProviderProfile,
} from '../../../src/review/provider/provider-profile';
import type { StoredCredential } from '../../../src/review/provider/provider-store';
import { getProviderPreset } from '../../../src/review/provider/model-catalog';

function oauthProfile(): ProviderProfile {
  return {
    ...createDeepSeekPreset(),
    id: 'oauth1',
    authDriver: 'oauth-pkce',
    authorizeUrl: 'https://login.example.com/authorize',
    tokenUrl: 'https://login.example.com/token',
    clientId: 'client',
  };
}

function credential(overrides: Partial<StoredCredential> = {}): StoredCredential {
  return {
    value: 'access-1',
    binding: authBindingOf(oauthProfile()),
    refresh: 'r1',
    expires: 1000,
    generation: 1,
    ...overrides,
  };
}

describe('maybeRefreshOAuth', () => {
  it('shares an in-flight refresh for the same credential generation, then releases it', async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const deps = { updateOAuthAccess: vi.fn(async () => true) };
    const post = vi.fn(async () => { await gate; return { status: 200,
      bodyText: JSON.stringify({ access_token: 'new-access', expires_in: 3600 }) }; });
    const first = maybeRefreshOAuth(deps, oauthProfile(), credential(), Date.now(), post);
    const second = maybeRefreshOAuth(deps, oauthProfile(), credential(), Date.now(), post);
    expect(post).toHaveBeenCalledTimes(1);
    release();
    expect(await first).toEqual(await second);
    expect(deps.updateOAuthAccess).toHaveBeenCalledTimes(1);
    await maybeRefreshOAuth(deps, oauthProfile(), credential(), Date.now(), post);
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('does not share refreshes across generations or accept a rejected stale refresh', async () => {
    const deps = { updateOAuthAccess: vi.fn(async () => false) };
    const post = vi.fn(async () => ({ status: 200, bodyText: '{"access_token":"new","expires_in":3600}' }));
    const results = await Promise.all([1, 2].map(generation =>
      maybeRefreshOAuth(deps, oauthProfile(), credential({ generation }), Date.now(), post)));
    expect(results).toEqual([null, null]);
    expect(post).toHaveBeenCalledTimes(2);
  });
  it('uses the stored access when not known-expired without any network call', async () => {
    const update = vi.fn();
    const post = vi.fn();
    const result = await maybeRefreshOAuth(
      { updateOAuthAccess: update },
      oauthProfile(),
      credential({ expires: Date.now() + 600_000 }),
      Date.now(),
      post,
    );
    expect(result).toEqual({ secret: 'access-1' });
    expect(post).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('refreshes and rotates the refresh token when the provider returns one', async () => {
    const update = vi.fn(async () => true);
    const post = vi.fn(async () => ({
      status: 200,
      bodyText: JSON.stringify({
        access_token: 'new-access',
        refresh_token: 'new-refresh',
        expires_in: 3600,
      }),
    }));
    const result = await maybeRefreshOAuth(
      { updateOAuthAccess: update },
      oauthProfile(),
      credential({ expires: Date.now() - 1000 }),
      Date.now(),
      post,
    );
    expect(result).toEqual({ secret: 'new-access' });
    expect(update).toHaveBeenCalledWith(
      'oauth1',
      'new-access',
      expect.any(Number),
      expect.any(String),
      expect.any(Number),
      'new-refresh',
      undefined,
    );
  });

  it('preserves the old refresh token when the provider omits a new one', async () => {
    const update = vi.fn(async () => true);
    const post = vi.fn(async () => ({
      status: 200,
      bodyText: JSON.stringify({ access_token: 'new-access' }),
    }));
    await maybeRefreshOAuth(
      { updateOAuthAccess: update },
      oauthProfile(),
      credential({ expires: Date.now() - 1000 }),
      Date.now(),
      post,
    );
    expect(update).toHaveBeenCalledWith(
      'oauth1',
      'new-access',
      undefined,
      expect.any(String),
      expect.any(Number),
      undefined,
      undefined,
    );
  });

  it('fails closed when known-expired with no refresh token (never reuse expired access)', async () => {
    const update = vi.fn();
    const post = vi.fn();
    const result = await maybeRefreshOAuth(
      { updateOAuthAccess: update },
      oauthProfile(),
      credential({ expires: Date.now() - 1000, refresh: undefined }),
      Date.now(),
      post,
    );
    expect(result).toBeNull();
    expect(post).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('returns null when the refreshed token is already dead or malformed', async () => {
    const update = vi.fn(async () => true);
    const post = vi.fn(async () => ({
      status: 200,
      bodyText: JSON.stringify({ access_token: 'x', expires_in: 1 }),
    }));
    const result = await maybeRefreshOAuth(
      { updateOAuthAccess: update },
      oauthProfile(),
      credential({ expires: Date.now() - 1000 }),
      Date.now(),
      post,
    );
    expect(result).toBeNull();
    expect(update).not.toHaveBeenCalled();
  });

  it('returns null when the refresh POST fails', async () => {
    const post = vi.fn(async () => ({ status: 401, bodyText: 'nope' }));
    const result = await maybeRefreshOAuth(
      { updateOAuthAccess: vi.fn() },
      oauthProfile(),
      credential({ expires: Date.now() - 1000 }),
      Date.now(),
      post,
    );
    expect(result).toBeNull();
  });

  it('returns null when persisting the refreshed token fails', async () => {
    const update = vi.fn(async () => false);
    const post = vi.fn(async () => ({
      status: 200,
      bodyText: JSON.stringify({ access_token: 'x' }),
    }));
    const result = await maybeRefreshOAuth(
      { updateOAuthAccess: update },
      oauthProfile(),
      credential({ expires: Date.now() - 1000 }),
      Date.now(),
      post,
    );
    expect(result).toBeNull();
  });

  it('refreshes xAI with its approved token endpoint and rotates the token', async () => {
    const profile = getProviderPreset('preset-supergrok')!.profile;
    const update = vi.fn(async () => true);
    const post = vi.fn(async () => ({
      status: 200,
      bodyText: JSON.stringify({ access_token: 'x-new', refresh_token: 'x-r2', expires_in: 3600 }),
    }));
    const result = await maybeRefreshOAuth(
      { updateOAuthAccess: update },
      profile,
      {
        value: 'x-old',
        refresh: 'x-r1',
        expires: 1,
        binding: authBindingOf(profile),
        generation: 4,
      },
      1_000_000,
      post,
    );
    expect(result).toEqual({ secret: 'x-new' });
    expect(post).toHaveBeenCalledWith(
      'https://auth.x.ai/oauth2/token',
      expect.stringContaining('refresh_token=x-r1'),
    );
    expect(update).toHaveBeenCalledWith(
      profile.id,
      'x-new',
      expect.any(Number),
      authBindingOf(profile),
      4,
      'x-r2',
      undefined,
    );
  });

  it('refreshes Codex only when the new JWT still contains chatgpt_account_id', async () => {
    const profile = getProviderPreset('preset-chatgpt-codex')!.profile;
    const payload = btoa(JSON.stringify({
      'https://api.openai.com/auth': { chatgpt_account_id: 'acct-new' },
    })).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/u, '');
    const access = `h.${payload}.s`;
    const update = vi.fn(async () => true);
    const result = await maybeRefreshOAuth(
      { updateOAuthAccess: update },
      profile,
      {
        value: 'old',
        refresh: 'refresh',
        expires: 1,
        accountId: 'acct-old',
        binding: authBindingOf(profile),
        generation: 7,
      },
      1_000_000,
      async () => ({
        status: 200,
        bodyText: JSON.stringify({ access_token: access, refresh_token: 'r2', expires_in: 3600 }),
      }),
    );
    expect(result).toEqual({ secret: access, accountId: 'acct-new' });
    expect(update).toHaveBeenCalledWith(
      profile.id,
      access,
      expect.any(Number),
      authBindingOf(profile),
      7,
      'r2',
      'acct-new',
    );

    const rejected = await maybeRefreshOAuth(
      { updateOAuthAccess: vi.fn(async () => true) },
      profile,
      {
        value: 'old',
        refresh: 'refresh',
        expires: 1,
        accountId: 'acct-old',
        binding: authBindingOf(profile),
        generation: 7,
      },
      1_000_000,
      async () => ({ status: 200, bodyText: '{"access_token":"opaque","expires_in":3600}' }),
    );
    expect(rejected).toBeNull();
  });
});
