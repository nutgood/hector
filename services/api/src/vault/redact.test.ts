import { expect, test } from 'bun:test';
import { createRedactor, type RedactionEntry } from './redact';

const entries: RedactionEntry[] = [
  { handle: 'secret://mail', values: ['hunter22-app-pass'] },
  { handle: 'secret://short', values: ['abc12'] },
  { handle: 'secret://caldav', values: ['alice@example.com', 'cal-pass-9000'] },
  { handle: 'secret://prefix', values: ['hunter22'] },
];

const cases: Record<string, { input: unknown; expected: unknown }> = {
  'plain string': { input: 'pw is hunter22-app-pass!', expected: 'pw is secret://mail!' },
  'repeated occurrences': {
    input: 'hunter22-app-pass hunter22-app-pass',
    expected: 'secret://mail secret://mail',
  },
  'shorter overlapping value after the longer one': {
    input: 'hunter22 and hunter22-app-pass',
    expected: 'secret://prefix and secret://mail',
  },
  'values under six characters stay': { input: 'code abc12', expected: 'code abc12' },
  'every field value of a fields secret': {
    input: { user: 'alice@example.com', pass: 'cal-pass-9000' },
    expected: { user: 'secret://caldav', pass: 'secret://caldav' },
  },
  'nested arrays and keys': {
    input: [{ 'cal-pass-9000': ['x', 'hunter22-app-pass'] }, 7, null, true],
    expected: [{ 'secret://caldav': ['x', 'secret://mail'] }, 7, null, true],
  },
  'non-strings untouched': { input: 42, expected: 42 },
};

for (const [name, tc] of Object.entries(cases)) {
  test(`redacts ${name}`, () => {
    expect(createRedactor(entries).value(tc.input)).toEqual(tc.expected);
  });
}

test('redacts streamed text', () => {
  expect(createRedactor(entries).text('stdout: cal-pass-9000\n')).toBe('stdout: secret://caldav\n');
});

test('an empty vault returns values unchanged', () => {
  const output = { nested: ['hunter22-app-pass'] };
  expect(createRedactor([]).value(output)).toBe(output);
});
