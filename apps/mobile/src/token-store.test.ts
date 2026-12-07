import { afterEach, expect, test } from 'bun:test';
import { createApi, type TokenStore } from './api';
import { createServerBoundTokenStore, originOf, type SecretKv } from './token-store';

const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
});

const userId = '2b1a1f2c-0d7e-4c43-a3e9-52f71d0f4f11';
const stamp = '2026-12-07T10:00:00.000Z';

const mePayload = {
  user: {
    id: userId,
    displayName: 'Test Person',
    email: null,
    role: 'member',
    status: 'active',
    createdAt: stamp,
  },
};

function makeKv(): { kv: SecretKv; data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    kv: {
      get: async (key) => data.get(key) ?? null,
      set: async (key, value) => {
        data.set(key, value);
      },
      remove: async (key) => {
        data.delete(key);
      },
    },
  };
}

function boundStore(kv: SecretKv, origins: { current: string }): TokenStore {
  return createServerBoundTokenStore(kv, () => origins.current);
}

const originCases: { name: string; url: string; expected: string }[] = [
  { name: 'a plain https url', url: 'https://hector.example.com', expected: 'https://hector.example.com' },
  { name: 'a path and trailing slash', url: 'https://hector.example.com/app/', expected: 'https://hector.example.com' },
  { name: 'a port', url: 'http://192.168.1.5:8080/api', expected: 'http://192.168.1.5:8080' },
  { name: 'an invalid url', url: 'not a url', expected: '' },
  { name: 'an empty url', url: '', expected: '' },
];

for (const tc of originCases) {
  test(`originOf returns ${tc.name}`, () => {
    expect(originOf(tc.url)).toBe(tc.expected);
  });
}

test('save stores the tokens together with the current origin', async () => {
  const { kv, data } = makeKv();
  const origins = { current: 'https://one.test' };
  const store = boundStore(kv, origins);

  await store.save({ accessToken: 'hct_a', refreshToken: 'hct_r' });

  expect(data.size).toBe(3);
  expect(await store.load()).toEqual({ accessToken: 'hct_a', refreshToken: 'hct_r' });
});

test('load returns null once the server origin changed', async () => {
  const { kv } = makeKv();
  const origins = { current: 'https://one.test' };
  const store = boundStore(kv, origins);
  await store.save({ accessToken: 'hct_a', refreshToken: 'hct_r' });

  origins.current = 'https://two.test';

  expect(await store.load()).toBeNull();
});

test('save null removes the tokens and the origin', async () => {
  const { kv, data } = makeKv();
  const store = boundStore(kv, { current: 'https://one.test' });
  await store.save({ accessToken: 'hct_a', refreshToken: 'hct_r' });

  await store.save(null);

  expect(data.size).toBe(0);
  expect(await store.load()).toBeNull();
});

test('load returns null when the origin key is missing', async () => {
  const { kv, data } = makeKv();
  data.set('hector.accessToken', 'hct_a');
  data.set('hector.refreshToken', 'hct_r');

  expect(await boundStore(kv, { current: 'https://one.test' }).load()).toBeNull();
});

test('changing the server stops the bearer token being sent', async () => {
  const authorizations: (string | null)[] = [];
  globalThis.fetch = (async (_input: URL | Request | string, init?: RequestInit) => {
    authorizations.push(new Headers(init?.headers).get('authorization'));
    return new Response(JSON.stringify(mePayload), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;
  const { kv } = makeKv();
  const origins = { current: 'https://one.test' };
  const store = boundStore(kv, origins);
  await store.save({ accessToken: 'hct_a', refreshToken: 'hct_r' });
  const api = createApi({ baseUrl: 'http://api.test', mode: 'native', tokenStore: store });

  await api.me();
  origins.current = 'https://two.test';
  await api.me();

  expect(authorizations).toEqual(['Bearer hct_a', null]);
});
