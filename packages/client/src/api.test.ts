import { afterEach, expect, test } from 'bun:test';
import type { TokenPair, TokenStore } from './api';
import { ApiError, createApi, hasDotSegment, isSignedOutError } from './api';

const realFetch = globalThis.fetch;
const realNavigator = globalThis.navigator;

afterEach(() => {
  globalThis.fetch = realFetch;
  globalThis.navigator = realNavigator;
});

const userId = '2b1a1f2c-0d7e-4c43-a3e9-52f71d0f4f11';
const deviceId = '7d9c0e4f-9a3b-4e0a-8f3c-1b6d5a2c9e77';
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

const refreshedSession = {
  session: {
    deviceId,
    accessExpiresAt: stamp,
    refreshExpiresAt: stamp,
    accessToken: 'hct_a_second',
    refreshToken: 'hct_r_second',
  },
};

type RecordedCall = {
  url: string;
  authorization: string | null;
  credentials: string | null;
  body: string | null;
};

type StoreState = { tokens: TokenPair | null };

function makeStore(initial: TokenPair | null): { store: TokenStore; state: StoreState } {
  const state: StoreState = { tokens: initial };
  return {
    state,
    store: {
      load: async () => state.tokens,
      save: async (tokens) => {
        state.tokens = tokens;
      },
    },
  };
}

function json(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function sessionExpired(): Response {
  return json(401, { error: { code: 'session_expired', message: 'access token expired', requestId: 'req-1' } });
}

function useFetch(handler: (url: string) => Response | Promise<Response>): RecordedCall[] {
  const calls: RecordedCall[] = [];
  const stub = async (input: URL | Request | string, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    calls.push({
      url,
      authorization: headers.get('authorization'),
      credentials: init?.credentials === undefined ? null : String(init.credentials),
      body: init?.body === undefined || init?.body === null ? null : String(init.body),
    });
    return handler(url);
  };
  globalThis.fetch = stub as typeof fetch;
  return calls;
}

async function catchApiError(promise: Promise<unknown>): Promise<ApiError> {
  const caught = await promise.then(
    () => null,
    (error: unknown) => error,
  );
  expect(caught).toBeInstanceOf(ApiError);
  if (!(caught instanceof ApiError)) {
    throw new Error('unreachable');
  }
  return caught;
}

test('concurrent 401 session_expired triggers one refresh and three retries', async () => {
  let meCalls = 0;
  let refreshCalls = 0;
  const { store, state } = makeStore({ accessToken: 'hct_a_first', refreshToken: 'hct_r_first' });
  const calls = useFetch((url) => {
    if (url.endsWith('/api/v1/me')) {
      meCalls += 1;
      return meCalls <= 3 ? sessionExpired() : json(200, mePayload);
    }
    if (url.endsWith('/api/v1/auth/refresh')) {
      refreshCalls += 1;
      return new Promise<Response>((resolve) => {
        setTimeout(() => resolve(json(200, refreshedSession)), 10);
      });
    }
    throw new Error(`unexpected request ${url}`);
  });
  const api = createApi({ baseUrl: 'http://api.test', mode: 'native', tokenStore: store });

  const results = await Promise.all([api.me(), api.me(), api.me()]);

  for (const result of results) {
    expect(result.user.displayName).toBe('Test Person');
  }
  expect(refreshCalls).toBe(1);
  expect(meCalls).toBe(6);
  expect(state.tokens).toEqual({ accessToken: 'hct_a_second', refreshToken: 'hct_r_second' });

  const refreshCall = calls.find((call) => call.url.endsWith('/api/v1/auth/refresh'));
  expect(refreshCall?.body).toContain('hct_r_first');
  const meAuthorizations = calls.filter((call) => call.url.endsWith('/api/v1/me')).map((call) => call.authorization);
  expect(meAuthorizations.slice(0, 3)).toEqual(['Bearer hct_a_first', 'Bearer hct_a_first', 'Bearer hct_a_first']);
  expect(meAuthorizations.slice(3)).toEqual(['Bearer hct_a_second', 'Bearer hct_a_second', 'Bearer hct_a_second']);
});

test('a failed refresh surfaces the refresh ApiError', async () => {
  useFetch((url) => {
    if (url.endsWith('/api/v1/me')) {
      return sessionExpired();
    }
    return json(401, { error: { code: 'refresh_reused', message: 'refresh token reused', requestId: 'req-2' } });
  });
  const { store, state } = makeStore({ accessToken: 'hct_a_first', refreshToken: 'hct_r_first' });
  const api = createApi({ baseUrl: 'http://api.test', mode: 'native', tokenStore: store });

  const error = await catchApiError(Promise.all([api.me(), api.me(), api.me()]));

  expect(error.code).toBe('refresh_reused');
  expect(error.status).toBe(401);
  expect(state.tokens).toBeNull();
});

test('native mode sends the bearer token', async () => {
  const calls = useFetch(() => json(200, mePayload));
  const { store } = makeStore({ accessToken: 'hct_a_native', refreshToken: 'hct_r_native' });
  const api = createApi({ baseUrl: 'http://api.test', mode: 'native', tokenStore: store });

  await api.me();

  expect(calls[0]?.url).toBe('http://api.test/api/v1/me');
  expect(calls[0]?.authorization).toBe('Bearer hct_a_native');
});

test('web mode sends cookies and no authorization header', async () => {
  const calls = useFetch(() => json(200, mePayload));
  const { store } = makeStore(null);
  const api = createApi({ baseUrl: 'http://api.test', mode: 'web', tokenStore: store });

  await api.me();

  expect(calls[0]?.credentials).toBe('include');
  expect(calls[0]?.authorization).toBeNull();
});

test('a response that fails schema validation becomes bad_response', async () => {
  useFetch(() => json(200, { user: { displayName: 'nope' } }));
  const { store } = makeStore(null);
  const api = createApi({ baseUrl: 'http://api.test', mode: 'web', tokenStore: store });

  const error = await catchApiError(api.me());

  expect(error.code).toBe('bad_response');
  expect(error.status).toBe(200);
});

test('web tabs share one refresh through navigator.locks', async () => {
  let meCalls = 0;
  let refreshCalls = 0;
  let accepted = false;
  const lockNames: string[] = [];
  let tail: Promise<unknown> = Promise.resolve();
  globalThis.navigator = {
    locks: {
      request(name: string, callback: () => Promise<Response>): Promise<Response> {
        lockNames.push(name);
        const run = tail.then(callback, callback);
        tail = run.then(
          () => {},
          () => {},
        );
        return run;
      },
    },
  } as unknown as Navigator;
  const calls = useFetch((url) => {
    if (url.endsWith('/api/v1/me')) {
      meCalls += 1;
      return accepted ? json(200, mePayload) : sessionExpired();
    }
    if (url.endsWith('/api/v1/auth/refresh')) {
      refreshCalls += 1;
      accepted = true;
      return json(200, { session: { deviceId, accessExpiresAt: stamp, refreshExpiresAt: stamp } });
    }
    throw new Error(`unexpected request ${url}`);
  });
  const tab = () => createApi({ baseUrl: 'http://api.test', mode: 'web', tokenStore: makeStore(null).store });
  const results = await Promise.all([tab().me(), tab().me()]);

  for (const result of results) {
    expect(result.user.displayName).toBe('Test Person');
  }
  expect(refreshCalls).toBe(1);
  expect(meCalls).toBe(5);
  expect(lockNames).toEqual(['hector-refresh', 'hector-refresh']);

  const firstTabRetries = calls.filter((call) => call.url.endsWith('/api/v1/me')).map((call) => call.credentials);
  expect(firstTabRetries.every((credentials) => credentials === 'include')).toBe(true);
});

test('onSignedOut fires once the session is gone after a failed refresh', async () => {
  useFetch((url) => {
    if (url.endsWith('/api/v1/me')) {
      return sessionExpired();
    }
    return json(401, { error: { code: 'session_expired', message: 'refresh expired', requestId: 'req-9' } });
  });
  let signedOut = 0;
  const api = createApi({
    baseUrl: 'http://api.test',
    mode: 'web',
    tokenStore: makeStore(null).store,
    onSignedOut: () => {
      signedOut += 1;
    },
  });
  const error = await catchApiError(api.me());
  expect(error.code).toBe('session_expired');
  expect(signedOut).toBe(1);
});

test('onSignedOut ignores a failed passkey check and other errors', async () => {
  useFetch((url) =>
    url.endsWith('/auth/login/verify')
      ? json(401, { error: { code: 'passkey_invalid', message: 'bad passkey', requestId: 'req-10' } })
      : json(403, { error: { code: 'forbidden', message: 'admins only', requestId: 'req-11' } }),
  );
  let signedOut = 0;
  const api = createApi({
    baseUrl: 'http://api.test',
    mode: 'web',
    tokenStore: makeStore(null).store,
    onSignedOut: () => {
      signedOut += 1;
    },
  });
  await catchApiError(
    api.loginVerify({
      challengeId: '2b1a1f2c-0d7e-4c43-a3e9-52f71d0f4f11',
      response: {},
      device: { name: 'Chrome on macOS', client: 'web' },
    }),
  );
  await catchApiError(api.me());
  expect(signedOut).toBe(0);
});

const signedOutCases: Record<string, [unknown, boolean]> = {
  unauthorized: [new ApiError(401, 'unauthorized', 'no session'), true],
  'session expired': [new ApiError(401, 'session_expired', 'expired'), true],
  'refresh reused': [new ApiError(401, 'refresh_reused', 'reused'), true],
  'passkey invalid': [new ApiError(401, 'passkey_invalid', 'bad passkey'), false],
  forbidden: [new ApiError(403, 'forbidden', 'no'), false],
  'not an ApiError': [new Error('boom'), false],
};

for (const [name, [error, expected]] of Object.entries(signedOutCases)) {
  test(`isSignedOutError: ${name}`, () => {
    expect(isSignedOutError(error)).toBe(expected);
  });
}

test('a cold web load with only a refresh cookie refreshes and retries', async () => {
  globalThis.navigator = {} as Navigator;
  let refreshed = false;
  const calls = useFetch((url) => {
    if (url.endsWith('/api/v1/me')) {
      return refreshed ? json(200, mePayload) : sessionExpired();
    }
    if (url.endsWith('/api/v1/auth/refresh')) {
      refreshed = true;
      return json(200, { session: { deviceId, accessExpiresAt: stamp, refreshExpiresAt: stamp } });
    }
    throw new Error(`unexpected request ${url}`);
  });
  const api = createApi({ baseUrl: 'http://api.test', mode: 'web', tokenStore: makeStore(null).store });

  const result = await api.me();

  expect(result.user.displayName).toBe('Test Person');
  expect(calls.map((call) => new URL(call.url).pathname)).toEqual(['/api/v1/me', '/api/v1/auth/refresh', '/api/v1/me']);
  expect(calls.every((call) => call.credentials === 'include')).toBe(true);
});

test('a network error during a native refresh keeps the stored tokens', async () => {
  useFetch((url) => {
    if (url.endsWith('/api/v1/me')) {
      return sessionExpired();
    }
    throw new TypeError('Network request failed');
  });
  const { store, state } = makeStore({ accessToken: 'hct_a_first', refreshToken: 'hct_r_first' });
  const api = createApi({ baseUrl: 'http://api.test', mode: 'native', tokenStore: store });

  const caught = await api.me().then(
    () => null,
    (error: unknown) => error,
  );

  expect(caught).toBeInstanceOf(TypeError);
  expect(state.tokens).toEqual({ accessToken: 'hct_a_first', refreshToken: 'hct_r_first' });
});

const dotSegmentCases: Record<string, [string, boolean]> = {
  'a plain path': ['/approvals/2b1a1f2c-0d7e-4c43-a3e9-52f71d0f4f11', false],
  'an encoded slash': ['/approvals/..%2Fadmin%2Fsignout-all', false],
  'a dotted file name': ['/memory/files/user/notes.v2.md', false],
  'dots in the query': ['/memory/search?q=..', false],
  'a parent segment': ['/approvals/..', true],
  'a current segment': ['/approvals/./x', true],
  'a percent-encoded parent segment': ['/approvals/%2E%2e/x', true],
  'a mixed parent segment': ['/approvals/.%2E', true],
};

for (const [name, [path, expected]] of Object.entries(dotSegmentCases)) {
  test(`hasDotSegment: ${name}`, () => {
    expect(hasDotSegment(path)).toBe(expected);
  });
}
