import { expect, test } from 'bun:test';
import { createRedactor, createStreamRedactor, type RedactionEntry } from './redact';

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

const streamEntries = [{ handle: 'secret://mail', values: ['hunter22-pass'] }];

function streamThrough(chunks: string[]): string {
  const redactor = createStreamRedactor(streamEntries);
  const parts = chunks.map((chunk) => redactor.push(Buffer.from(chunk)));
  return Buffer.concat([...parts, redactor.flush()]).toString('utf8');
}

const streamCases: Record<string, { chunks: string[]; output: string }> = {
  'single chunk': { chunks: ['a hunter22-pass b'], output: 'a secret://mail b' },
  'split across chunks': { chunks: ['a hunter', '22-pa', 'ss b'], output: 'a secret://mail b' },
  'one byte at a time': { chunks: [...'xhunter22-passy'], output: 'xsecret://maily' },
  'no secret': { chunks: ['hello ', 'world'], output: 'hello world' },
  'partial prefix at end': { chunks: ['tail hunter22'], output: 'tail hunter22' },
  empty: { chunks: [], output: '' },
};

for (const [name, tc] of Object.entries(streamCases)) {
  test(`stream redactor: ${name}`, () => {
    expect(streamThrough(tc.chunks)).toBe(tc.output);
  });
}

test('stream redactor passes bytes through untouched without entries', () => {
  const redactor = createStreamRedactor([]);
  const bytes = Uint8Array.from([0, 255, 1, 128]);
  expect([...Buffer.concat([redactor.push(bytes), redactor.flush()])]).toEqual([0, 255, 1, 128]);
});
