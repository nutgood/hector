import { expect, test } from 'bun:test';
import { type Config, loadConfig } from '@hector/core';
import { Hono } from 'hono';
import type { AppEnv } from '../http/env';
import { ACCESS_TTL_MS, REFRESH_TTL_MS } from './constants';
import { clearSessionCookies, readAccessToken, sessionInfo, setSessionCookies } from './sessions';
import type { IssuedSession } from './store';

const httpsConfig = loadConfig({ HECTOR_ENV: 'test', HECTOR_PUBLIC_URL: 'https://hector.test' });
const httpConfig = loadConfig({ HECTOR_ENV: 'test', HECTOR_PUBLIC_URL: 'http://localhost:8080' });

function issuedSession(client: IssuedSession['client']): IssuedSession {
  return {
    deviceId: '3f2b7c11-6d4e-4a2b-9c8a-1e5f2d7b3a90',
    client,
    accessToken: 'hct_a_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    refreshToken: 'hct_r_BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB',
    accessExpiresAt: new Date(Date.now() + ACCESS_TTL_MS),
    refreshExpiresAt: new Date(Date.now() + REFRESH_TTL_MS),
  };
}

function cookieApp(config: Config, session: IssuedSession): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  app.get('/set', (c) => {
    setSessionCookies(c, config, session);
    return c.text('ok');
  });
  app.get('/clear', (c) => {
    clearSessionCookies(c, config);
    return c.text('ok');
  });
  return app;
}

function readTokenApp(config: Config): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  app.get('/read', (c) => {
    const found = readAccessToken(c, config);
    return found === null ? c.text('none', 404) : c.json(found);
  });
  return app;
}

function maxAgeOf(cookie: string): number {
  const match = /Max-Age=(\d+)/.exec(cookie);
  if (match === null || match[1] === undefined) {
    throw new Error(`cookie has no Max-Age: ${cookie}`);
  }
  return Number(match[1]);
}

for (const [name, client, sendsTokens] of [
  ['web omits tokens', 'web', false],
  ['native includes tokens', 'native', true],
  ['cli includes tokens', 'cli', true],
] as const) {
  test(`sessionInfo for ${name}`, () => {
    const session = issuedSession(client);
    const info = sessionInfo(session);
    expect(info.deviceId).toBe(session.deviceId);
    expect(info.accessExpiresAt).toBe(session.accessExpiresAt.toISOString());
    expect(info.refreshExpiresAt).toBe(session.refreshExpiresAt.toISOString());
    expect('accessToken' in info).toBe(sendsTokens);
    expect('refreshToken' in info).toBe(sendsTokens);
    if (sendsTokens) {
      expect(info.accessToken).toBe(session.accessToken);
      expect(info.refreshToken).toBe(session.refreshToken);
    }
  });
}

test('https cookies use __Host- names with full attributes', async () => {
  const session = issuedSession('web');
  const res = await cookieApp(httpsConfig, session).request('/set');
  const cookies = res.headers.getSetCookie();
  expect(cookies.length).toBe(2);
  const access = cookies.find((cookie) => cookie.startsWith('__Host-hector_at='));
  const refresh = cookies.find((cookie) => cookie.startsWith('__Host-hector_rt='));
  expect(access).toBeDefined();
  expect(refresh).toBeDefined();
  for (const cookie of [access, refresh]) {
    if (cookie === undefined) {
      throw new Error('missing cookie');
    }
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Secure');
    expect(cookie).toContain('SameSite=Strict');
    expect(cookie).toContain('Path=/');
    expect(cookie).not.toContain('Domain');
  }
  if (access === undefined || refresh === undefined) {
    throw new Error('missing cookies');
  }
  const accessAge = maxAgeOf(access);
  const refreshAge = maxAgeOf(refresh);
  expect(accessAge).toBeGreaterThanOrEqual(Math.floor(ACCESS_TTL_MS / 1000) - 1);
  expect(accessAge).toBeLessThanOrEqual(ACCESS_TTL_MS / 1000);
  expect(refreshAge).toBeGreaterThanOrEqual(Math.floor(REFRESH_TTL_MS / 1000) - 1);
  expect(refreshAge).toBeLessThanOrEqual(REFRESH_TTL_MS / 1000);
});

test('http dev cookies use plain names without Secure', async () => {
  const session = issuedSession('web');
  const res = await cookieApp(httpConfig, session).request('/set');
  const cookies = res.headers.getSetCookie();
  expect(cookies.length).toBe(2);
  expect(cookies.some((cookie) => cookie.startsWith('hector_at='))).toBe(true);
  expect(cookies.some((cookie) => cookie.startsWith('hector_rt='))).toBe(true);
  for (const cookie of cookies) {
    expect(cookie).toContain('HttpOnly');
    expect(cookie).not.toContain('Secure');
    expect(cookie).toContain('SameSite=Strict');
    expect(cookie).toContain('Path=/');
  }
});

test('clearSessionCookies deletes both names with Max-Age 0', async () => {
  const res = await cookieApp(httpsConfig, issuedSession('web')).request('/clear');
  const cookies = res.headers.getSetCookie();
  expect(cookies.length).toBe(2);
  expect(cookies.some((cookie) => cookie.startsWith('__Host-hector_at='))).toBe(true);
  expect(cookies.some((cookie) => cookie.startsWith('__Host-hector_rt='))).toBe(true);
  for (const cookie of cookies) {
    expect(maxAgeOf(cookie)).toBe(0);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Secure');
    expect(cookie).toContain('SameSite=Strict');
    expect(cookie).toContain('Path=/');
  }
});

const readCases = [
  {
    name: 'bearer wins over cookie',
    headers: { Authorization: 'Bearer hct_a_bearertoken', Cookie: '__Host-hector_at=hct_a_cookietoken' },
    expected: { token: 'hct_a_bearertoken', via: 'bearer' } as object | null,
  },
  {
    name: 'non-bearer scheme is malformed',
    headers: { Authorization: 'Token abc', Cookie: '__Host-hector_at=hct_a_cookietoken' },
    expected: null,
  },
  {
    name: 'bearer without token is malformed',
    headers: { Authorization: 'Bearer ' },
    expected: null,
  },
  {
    name: 'bare bearer is malformed',
    headers: { Authorization: 'Bearer', Cookie: '__Host-hector_at=hct_a_cookietoken' },
    expected: null,
  },
  {
    name: 'cookie only',
    headers: { Cookie: '__Host-hector_at=hct_a_cookietoken' },
    expected: { token: 'hct_a_cookietoken', via: 'cookie' } as object | null,
  },
  { name: 'nothing present', headers: {}, expected: null },
] as const;

for (const tc of readCases) {
  test(`readAccessToken: ${tc.name}`, async () => {
    const res = await readTokenApp(httpsConfig).request('/read', { headers: { ...tc.headers } });
    if (tc.expected === null) {
      expect(res.status).toBe(404);
      return;
    }
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(tc.expected);
  });
}
