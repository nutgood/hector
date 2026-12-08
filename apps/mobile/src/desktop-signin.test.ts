import { describe, expect, test } from 'bun:test';
import { appCallbackUrl, codeFromHash, desktopSignInUrl, isNativeRedirect } from './desktop-signin';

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
