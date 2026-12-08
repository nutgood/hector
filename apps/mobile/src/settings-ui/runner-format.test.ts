import { expect, test } from 'bun:test';
import { lastSeenText, platformText, runnerSummary, sortRunners } from './runner-format';

const now = new Date('2026-12-07T14:00:00.000Z');

const seenCases: Record<string, [boolean, string | null, string]> = {
  online: [true, '2026-12-01T00:00:00.000Z', 'connected now'],
  never: [false, null, 'never connected'],
  'seconds ago': [false, '2026-12-07T13:59:30.000Z', 'seen just now'],
  'minutes ago': [false, '2026-12-07T13:48:00.000Z', 'seen 12 min ago'],
  'hours ago': [false, '2026-12-07T09:00:00.000Z', 'seen 5 h ago'],
  'days ago': [false, '2026-12-04T13:00:00.000Z', 'seen 3 d ago'],
};

for (const [name, [online, lastSeenAt, expected]] of Object.entries(seenCases)) {
  test(`lastSeenText ${name}`, () => {
    expect(lastSeenText({ online, lastSeenAt }, now)).toBe(expected);
  });
}

test('runnerSummary counts paired and online runners', () => {
  expect(runnerSummary([])).toBe('none paired');
  expect(runnerSummary([{ online: true }, { online: false }])).toBe('2 paired · 1 online');
});

test('platformText hides an unknown version', () => {
  expect(platformText({ platform: 'linux-x64', version: '0.3.0' })).toBe('linux-x64 · v0.3.0');
  expect(platformText({ platform: 'darwin-x64', version: '' })).toBe('darwin-x64');
});

test('sortRunners lists online runners first, then by name', () => {
  const sorted = sortRunners([
    { name: 'nas', online: false },
    { name: 'work', online: true },
    { name: 'mac', online: true },
  ]);
  expect(sorted.map((runner) => runner.name)).toEqual(['mac', 'work', 'nas']);
});
