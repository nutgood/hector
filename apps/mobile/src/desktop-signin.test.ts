import { describe, expect, test } from 'bun:test';
import type { NativeWebSessionRequest } from '@hector/protocol';
import { ApiError } from './api';
import {
  appCallbackUrl,
  codeFromHash,
  DESKTOP_VERIFIER_KEY,
  type DesktopFinish,
  desktopSignInUrl,
  finishDesktopSignIn,
  isNativeRedirect,
  nativeTargetName,
} from './desktop-signin';

const CODE = `hcn_${'A'.repeat(43)}`;

describe('isNativeRedirect', () => {
  const cases: Record<string, { value: string | undefined; expected: boolean }> = {
    'the mobile app': { value: 'hector://auth', expected: true },
    'the desktop app': { value: 'hector-desktop://auth', expected: true },
    'an https site': { value: 'https://evil.test', expected: false },
    'a look-alike scheme': { value: 'hector-evil://auth', expected: false },
    'another host': { value: 'hector-desktop://other', expected: false },
    missing: { value: undefined, expected: false },
  };
  for (const [name, tc] of Object.entries(cases)) {
    test(name, () => expect(isNativeRedirect(tc.value)).toBe(tc.expected));
  }
});

test('nativeTargetName names the app the code goes to', () => {
  expect(nativeTargetName('hector-desktop://auth')).toBe('Hector for Mac');
  expect(nativeTargetName('hector://auth')).toBe('the Hector app');
});

test('appCallbackUrl encodes the code onto the allowed redirect', () => {
  expect(appCallbackUrl('hector-desktop://auth', 'a+b')).toBe('hector-desktop://auth?code=a%2Bb');
  expect(appCallbackUrl('hector://auth', CODE)).toBe(`hector://auth?code=${CODE}`);
});

test('desktopSignInUrl points the system browser at native-signin with the desktop redirect', () => {
  const url = new URL(desktopSignInUrl('https://hector.example.org', 'c'.repeat(43)));
  expect(url.origin).toBe('https://hector.example.org');
  expect(url.pathname).toBe('/native-signin');
  expect(url.searchParams.get('challenge')).toBe('c'.repeat(43));
  expect(url.searchParams.get('redirect')).toBe('hector-desktop://auth');
});

describe('codeFromHash', () => {
  const cases: Record<string, { hash: string; expected: string | null }> = {
    'a code fragment': { hash: `#code=${CODE}`, expected: CODE },
    'without the hash sign': { hash: `code=${CODE}`, expected: CODE },
    'no fragment': { hash: '', expected: null },
    'a malformed code': { hash: '#code=abc', expected: null },
    'two codes': { hash: `#code=${CODE}&code=${CODE}`, expected: null },
  };
  for (const [name, tc] of Object.entries(cases)) {
    test(name, () => expect(codeFromHash(tc.hash)).toBe(tc.expected));
  }
});

function memoryStore(initial: string | null): Map<string, string> {
  const store = new Map<string, string>();
  if (initial !== null) store.set(DESKTOP_VERIFIER_KEY, initial);
  return store;
}

function storeOf(map: Map<string, string>) {
  return { getItem: (key: string) => map.get(key) ?? null, removeItem: (key: string) => void map.delete(key) };
}

describe('finishDesktopSignIn', () => {
  const verifier = 'v'.repeat(43);
  const cases: Record<
    string,
    {
      stored: string | null;
      exchange: () => Promise<unknown>;
      kind: DesktopFinish['kind'];
      keepsVerifier: boolean;
      calls: number;
    }
  > = {
    'a successful exchange removes the verifier': {
      stored: verifier,
      exchange: async () => ({}),
      kind: 'signed-in',
      keepsVerifier: false,
      calls: 1,
    },
    'an invalid_grant removes the verifier': {
      stored: verifier,
      exchange: async () => {
        throw new ApiError(400, 'invalid_grant', 'Invalid code');
      },
      kind: 'failed',
      keepsVerifier: false,
      calls: 1,
    },
    'a network failure keeps the verifier for a retry': {
      stored: verifier,
      exchange: async () => {
        throw new TypeError('Load failed');
      },
      kind: 'failed',
      keepsVerifier: true,
      calls: 1,
    },
    'a rate limit keeps the verifier': {
      stored: verifier,
      exchange: async () => {
        throw new ApiError(429, 'rate_limited', 'Slow down');
      },
      kind: 'failed',
      keepsVerifier: true,
      calls: 1,
    },
    'no verifier skips the exchange': {
      stored: null,
      exchange: async () => ({}),
      kind: 'no-verifier',
      keepsVerifier: false,
      calls: 0,
    },
  };
  for (const [name, tc] of Object.entries(cases)) {
    test(name, async () => {
      const map = memoryStore(tc.stored);
      const sent: NativeWebSessionRequest[] = [];
      const outcome = await finishDesktopSignIn(CODE, storeOf(map), (body) => {
        sent.push(body);
        return tc.exchange();
      });
      expect(outcome.kind).toBe(tc.kind);
      expect(map.has(DESKTOP_VERIFIER_KEY)).toBe(tc.keepsVerifier);
      expect(sent).toEqual(tc.calls === 0 ? [] : [{ code: CODE, verifier }]);
    });
  }
});
