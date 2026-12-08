import { expect, test } from 'bun:test';
import { normalizeServerUrl } from './server-url';

const cases: Record<string, [string, string]> = {
  'keeps a full https url': ['https://hector.example.org', 'https://hector.example.org'],
  'keeps an explicit http url': ['http://192.168.1.4:8080', 'http://192.168.1.4:8080'],
  'adds https to a bare host': ['hector.example.org', 'https://hector.example.org'],
  'trims spaces and trailing slashes': ['  https://hector.example.org//  ', 'https://hector.example.org'],
  'leaves empty input empty': ['   ', ''],
};

for (const [name, [input, expected]] of Object.entries(cases)) {
  test(name, () => {
    expect(normalizeServerUrl(input)).toBe(expected);
  });
}
