import { describe, expect, it } from 'vitest';

import {
  buildAuthorizeUrl,
  buildRefreshTokenBody,
  buildTokenBody,
  parseRedirectCode,
  readAccessToken,
  readOAuthTokenResponse,
} from '../../../src/review/auth/oauth';

describe('generic OAuth PKCE helpers', () => {
  it('builds a standard authorization-code URL', () => {
    const url = new URL(
      buildAuthorizeUrl({
        authorizeUrl: 'https://login.example.com/authorize',
        clientId: 'client',
        redirectUri: 'https://extension-id.chromiumapp.org/',
        scopes: 'openid profile',
        state: 'state',
        challenge: 'challenge',
      }),
    );
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('scope')).toBe('openid profile');
  });

  it('checks state and extracts a code', () => {
    expect(
      parseRedirectCode('https://cb/?code=abc&state=right', 'right'),
    ).toEqual({ ok: true, code: 'abc' });
    expect(parseRedirectCode('https://cb/?code=abc&state=wrong', 'right').ok).toBe(false);
  });

  it('builds token form data and reads JSON token', () => {
    const body = new URLSearchParams(
      buildTokenBody({
        code: 'abc',
        redirectUri: 'https://cb/',
        clientId: 'client',
        verifier: 'verifier',
      }),
    );
    expect(body.get('grant_type')).toBe('authorization_code');
    expect(body.get('code_verifier')).toBe('verifier');
    expect(readAccessToken('{"access_token":"token"}')).toBe('token');
    expect(readAccessToken('bad')).toBeNull();
  });

  it('reads access + refresh + expiry from a token response', () => {
    const tokens = readOAuthTokenResponse(
      JSON.stringify({ access_token: 'a', refresh_token: 'r', expires_in: 3600, created_at: 1000 }),
      0,
    );
    expect(tokens).toEqual({
      access: 'a',
      refresh: 'r',
      expires: (1000 + 3600) * 1000 - 5 * 60 * 1000,
    });
    expect(readOAuthTokenResponse('{}')).toBeNull();
    expect(readOAuthTokenResponse('bad')).toBeNull();
  });

  it('rejects a token already dead or inside the safety margin', () => {
    // expires_in = 1s at now=0: expiry lands inside the 60s reject slack.
    expect(
      readOAuthTokenResponse(
        JSON.stringify({ access_token: 'a', expires_in: 1 }),
        0,
      ),
    ).toBeNull();
    // created_at=1s and expires_in=1s: the token is already past expiry.
    expect(
      readOAuthTokenResponse(
        JSON.stringify({ access_token: 'a', expires_in: 1, created_at: 1 }),
        0,
      ),
    ).toBeNull();
  });

  it('rejects negative, non-finite, and non-number expiry fields', () => {
    expect(
      readOAuthTokenResponse(
        JSON.stringify({ access_token: 'a', expires_in: -5 }),
      ),
    ).toBeNull();
    expect(
      readOAuthTokenResponse(
        JSON.stringify({ access_token: 'a', expires_in: Infinity }),
      ),
    ).toBeNull();
    expect(
      readOAuthTokenResponse(
        JSON.stringify({ access_token: 'a', expires_in: '3600' }),
      ),
    ).toBeNull();
  });

  it('builds a refresh-token grant body', () => {
    const body = new URLSearchParams(
      buildRefreshTokenBody({ refreshToken: 'r', clientId: 'client' }),
    );
    expect(body.get('grant_type')).toBe('refresh_token');
    expect(body.get('refresh_token')).toBe('r');
    expect(body.get('client_id')).toBe('client');
  });
});
