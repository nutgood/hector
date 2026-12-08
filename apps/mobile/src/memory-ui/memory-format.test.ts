import { describe, expect, test } from 'bun:test';
import type { MemoryFileEntry } from '@hector/protocol';
import {
  fileMeta,
  flatSnippet,
  memoryHref,
  normalizePath,
  pathFromRoute,
  pathProblem,
  scopeRows,
  templateFor,
  uniqueResults,
  visualLineCount,
} from './memory-format';

const now = new Date(2026, 11, 8, 19, 30);

function entry(scope: 'personal' | 'household', path: string, version = 1): MemoryFileEntry {
  return { scope, path, version, updatedAt: new Date(2026, 11, 8, 17, 30).toISOString(), updatedVia: 'agent' };
}

test('scopeRows merges the standard files and sorts by path', () => {
  const rows = scopeRows([entry('personal', 'projects/garden.md'), entry('personal', 'about.md', 3)], 'personal');

  expect(rows.map((row) => row.path)).toEqual([
    'about.md',
    'interests.md',
    'people.md',
    'preferences.md',
    'projects/garden.md',
  ]);
  expect(rows[0]?.entry?.version).toBe(3);
  expect(rows[1]?.entry).toBeNull();
});

test('scopeRows keeps scopes apart', () => {
  const rows = scopeRows([entry('personal', 'recipes.md'), entry('household', 'recipes.md')], 'household');

  expect(rows.map((row) => row.path)).toEqual(['about.md', 'recipes.md']);
});

test('fileMeta shows version, author and age', () => {
  expect(fileMeta(entry('personal', 'about.md', 12), now)).toBe('v12 · agent · 2h');
  expect(fileMeta(null, now)).toBe('not started');
});

describe('normalizePath', () => {
  const cases: Record<string, [string, string]> = {
    'adds the extension': ['projects/garden', 'projects/garden.md'],
    'keeps the extension': ['about.md', 'about.md'],
    'lowercases and trims': ['  Projects/Garden.md ', 'projects/garden.md'],
    'drops a leading slash': ['/notes', 'notes.md'],
    'turns spaces into dashes': ['Recipes/Weeknight Soups', 'recipes/weeknight-soups.md'],
    'leaves empty input': ['  ', ''],
  };
  for (const [name, [input, expected]] of Object.entries(cases)) {
    test(name, () => expect(normalizePath(input)).toBe(expected));
  }
});

describe('pathProblem', () => {
  const cases: Record<string, [string, boolean]> = {
    'a flat file': ['recipes.md', true],
    'three segments': ['a/b/c.md', true],
    'four segments': ['a/b/c/d.md', false],
    'a space': ['my notes.md', false],
    empty: ['', false],
  };
  for (const [name, [path, valid]] of Object.entries(cases)) {
    test(name, () => expect(pathProblem(path) === null).toBe(valid));
  }
});

test('templateFor titles the file from its name', () => {
  expect(templateFor('projects/garden-beds.md')).toBe('# Garden beds\n');
  expect(templateFor('recipes.md')).toBe('# Recipes\n');
});

test('flatSnippet strips markdown and collapses whitespace', () => {
  expect(flatSnippet('## Garden\n\n- **tomatoes** in the `south` bed\n2. Top up')).toBe(
    'Garden · tomatoes in the south bed · Top up',
  );
});

test('uniqueResults keeps the first hit per file', () => {
  const results = uniqueResults([
    { scope: 'personal', path: 'about.md', snippet: 'first' },
    { scope: 'household', path: 'about.md', snippet: 'other scope' },
    { scope: 'personal', path: 'about.md', snippet: 'second' },
  ]);

  expect(results.map((result) => result.snippet)).toEqual(['first', 'other scope']);
});

test('memoryHref drops the extension so the web server serves the app', () => {
  expect(memoryHref('personal', 'projects/garden.md')).toBe('/memory/personal/projects/garden');
});

describe('pathFromRoute', () => {
  const cases: Record<string, [string[] | string | undefined, string]> = {
    'catch-all segments': [['projects', 'garden'], 'projects/garden.md'],
    'a single string': ['about', 'about.md'],
    'an explicit extension': [['about.md'], 'about.md'],
    missing: [undefined, '.md'],
  };
  for (const [name, [segments, expected]] of Object.entries(cases)) {
    test(name, () => expect(pathFromRoute(segments)).toBe(expected));
  }
});

test('visualLineCount counts wrapped lines', () => {
  expect(visualLineCount('short\n\n' + 'x'.repeat(25), 10)).toBe(5);
});
