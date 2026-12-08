import { expect, test } from 'bun:test';
import { safeRedirect } from './safe-redirect';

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
