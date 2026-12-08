import { expect, test } from 'bun:test';
import type { DiffLine } from '@hector/protocol';
import { diffVersions, lineDiff } from './diff';

function render(lines: DiffLine[]): string[] {
  return lines.map((line) => `${{ same: ' ', add: '+', del: '-' }[line.op]}${line.text}`);
}

const cases: Record<string, [string, string, string[]]> = {
  'identical text': ['a\nb\n', 'a\nb\n', [' a', ' b']],
  'an added line': ['a\nc\n', 'a\nb\nc\n', [' a', '+b', ' c']],
  'a removed line': ['a\nb\nc', 'a\nc', [' a', '-b', ' c']],
  'a changed line': ['a\nb\nc', 'a\nB\nc', [' a', '-b', '+B', ' c']],
  'from empty': ['', 'x\ny', ['+x', '+y']],
  'to empty': ['x\ny', '', ['-x', '-y']],
  'a moved block': ['1\n2\n3\n4', '3\n4\n1\n2', ['-1', '-2', ' 3', ' 4', '+1', '+2']],
  'interleaved edits': ['a\nb\nc\nd\ne', 'a\nx\nc\ny\ne', [' a', '-b', '+x', ' c', '-d', '+y', ' e']],
};

for (const [name, [before, after, expected]] of Object.entries(cases)) {
  test(`lineDiff handles ${name}`, () => {
    expect(render(lineDiff(before, after))).toEqual(expected);
  });
}

test('lineDiff falls back to a block replace when the middle is huge', () => {
  const before = Array.from({ length: 3000 }, (_, i) => `old ${i}`).join('\n');
  const after = Array.from({ length: 3000 }, (_, i) => `new ${i}`).join('\n');
  const lines = lineDiff(`head\n${before}\ntail`, `head\n${after}\ntail`);
  expect(lines[0]).toEqual({ op: 'same', text: 'head' });
  expect(lines.at(-1)).toEqual({ op: 'same', text: 'tail' });
  expect(lines.filter((line) => line.op === 'del')).toHaveLength(3000);
  expect(lines.filter((line) => line.op === 'add')).toHaveLength(3000);
});

test('diffVersions lists changed, added and removed files including the manifest', () => {
  const from = { manifest: { version: '1.0.0' }, files: { 'server.ts': 'a\n', 'old.ts': 'x\n', 'same.ts': 's\n' } };
  const to = { manifest: { version: '1.1.0' }, files: { 'server.ts': 'b\n', 'new.ts': 'y\n', 'same.ts': 's\n' } };
  const files = diffVersions(from, to);
  expect(files.map((file) => [file.path, file.status])).toEqual([
    ['hector.json', 'changed'],
    ['new.ts', 'added'],
    ['old.ts', 'removed'],
    ['server.ts', 'changed'],
  ]);
  expect(render(files[3]?.lines ?? [])).toEqual(['-a', '+b']);
});

test('diffVersions against nothing shows every file as added', () => {
  const files = diffVersions(null, { manifest: { v: 1 }, files: { 'server.ts': 'a' } });
  expect(files.map((file) => file.status)).toEqual(['added', 'added']);
});
