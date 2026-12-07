import { expect, test } from 'bun:test';
import { authCodeFrom } from './native-callback';

const cases: { name: string; url: string; expected: string | null }[] = [
  { name: 'a bare auth callback', url: 'hector://auth?code=abc123', expected: 'abc123' },
  { name: 'a root-path auth callback', url: 'hector://auth/?code=abc123', expected: 'abc123' },
  { name: 'a url-encoded code', url: 'hector://auth?code=a%2Bb%3D%3D', expected: 'a+b==' },
  { name: 'a look-alike host', url: 'hector://auth.attacker?code=x', expected: null },
  { name: 'another path', url: 'hector://auth/other?code=x', expected: null },
  { name: 'the wrong scheme', url: 'https://auth?code=x', expected: null },
  { name: 'the wrong host', url: 'hector://evil?code=x', expected: null },
  { name: 'no code', url: 'hector://auth', expected: null },
  { name: 'an empty code', url: 'hector://auth?code=', expected: null },
  { name: 'two codes', url: 'hector://auth?code=x&code=y', expected: null },
  { name: 'an opaque form', url: 'hector:auth?code=x', expected: null },
  { name: 'garbage', url: 'not a url', expected: null },
];

for (const tc of cases) {
  test(`authCodeFrom accepts or rejects ${tc.name}`, () => {
    expect(authCodeFrom(tc.url)).toBe(tc.expected);
  });
}
