import { expect, test } from 'bun:test';
import { parseThemePreference, resolveDark } from './theme';

const cases: Record<string, [string | null, boolean, boolean]> = {
  'nothing stored follows a dark system': [null, true, true],
  'nothing stored follows a light system': [null, false, false],
  'an unknown value follows the system': ['sepia', true, true],
  'light wins over a dark system': ['light', true, false],
  'dark wins over a light system': ['dark', false, true],
  'system follows the system': ['system', false, false],
};

for (const [name, [stored, systemDark, expected]] of Object.entries(cases)) {
  test(name, () => {
    expect(resolveDark(parseThemePreference(stored), systemDark)).toBe(expected);
  });
}
