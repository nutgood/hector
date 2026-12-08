import { expect, test } from 'bun:test';
import type { OAuthProvider } from '@hector/protocol';
import { buildAuthorizeUrl, createPkce, oauthRedirectUri, pkceChallenge } from './oauth';

const provider: OAuthProvider = {
  authorizeUrl: 'https://auth.example.com/oauth/authorize?prompt=consent',
  tokenUrl: 'https://auth.example.com/oauth/token',
  scopes: ['calendar.read', 'offline_access'],
  clientId: 'client 1',
};

test('pkce challenge matches the RFC 7636 S256 example', () => {
  expect(pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe(
    'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
  );
});

test('createPkce returns a 43 character unreserved verifier and its S256 challenge', () => {
  const first = createPkce();
  const second = createPkce();
  expect(first.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(first.challenge).toBe(pkceChallenge(first.verifier));
  expect(first.verifier).not.toBe(second.verifier);
});

test('redirect uri points at the callback under the public url', () => {
  expect(oauthRedirectUri('https://hector.example.com')).toBe('https://hector.example.com/api/v1/oauth/callback');
});

const authorizeCases: Record<string, { provider: OAuthProvider; expected: Record<string, string | null> }> = {
  'all parameters with scopes and existing query kept': {
    provider,
    expected: {
      prompt: 'consent',
      response_type: 'code',
      client_id: 'client 1',
      redirect_uri: 'https://hector.test/api/v1/oauth/callback',
      scope: 'calendar.read offline_access',
      state: 'state-value',
      code_challenge: 'challenge-value',
      code_challenge_method: 'S256',
    },
  },
  'no scope parameter without scopes': { provider: { ...provider, scopes: [] }, expected: { scope: null } },
  'provider cannot override the flow parameters': {
    provider: { ...provider, authorizeUrl: 'https://auth.example.com/authorize?state=evil&response_type=token' },
    expected: { state: 'state-value', response_type: 'code' },
  },
};

for (const [name, tc] of Object.entries(authorizeCases)) {
  test(`authorize url: ${name}`, () => {
    const url = new URL(
      buildAuthorizeUrl(tc.provider, {
        redirectUri: 'https://hector.test/api/v1/oauth/callback',
        state: 'state-value',
        challenge: 'challenge-value',
      }),
    );
    expect(url.origin + url.pathname).toBe(
      new URL(tc.provider.authorizeUrl).origin + new URL(tc.provider.authorizeUrl).pathname,
    );
    for (const [key, value] of Object.entries(tc.expected)) {
      expect({ key, value: url.searchParams.get(key) }).toEqual({ key, value });
      expect(url.searchParams.getAll(key).length).toBe(value === null ? 0 : 1);
    }
  });
}
