import { expect, test } from 'bun:test';
import { safeRedirect, signInHref } from './safe-redirect';

const cases: Record<string, [string | undefined, string]> = {
  'no target goes home': [undefined, '/'],
  'an app path is kept': ['/threads/abc?x=1', '/threads/abc?x=1'],
  'an absolute url is refused': ['https://evil.test/', '/'],
  'a protocol-relative url is refused': ['//evil.test/', '/'],
  'a backslash trick is refused': ['/\\evil.test', '/'],
  'a relative path is refused': ['threads', '/'],
};

for (const [name, [target, expected]] of Object.entries(cases)) {
  test(name, () => {
    expect(safeRedirect(target)).toBe(expected);
  });
}

test('signInHref keeps the return path as one encoded parameter', () => {
  expect(signInHref()).toBe('/sign-in');
  expect(signInHref('/threads/abc?x=1&y=2')).toBe('/sign-in?redirect=%2Fthreads%2Fabc%3Fx%3D1%26y%3D2');
});
