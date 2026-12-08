import type { MemoryFileEntry, MemoryScope, MemorySearchResult } from '@hector/protocol';
import { MemoryPath } from '@hector/protocol';
import { relativeAge } from '../chat-ui/format';
import { STANDARD_FILES } from '../memory-api';

export interface FileRow {
  scope: MemoryScope;
  path: string;
  entry: MemoryFileEntry | null;
}

export function scopeRows(entries: MemoryFileEntry[], scope: MemoryScope): FileRow[] {
  const rows = new Map<string, FileRow>();
  for (const path of STANDARD_FILES[scope]) {
    rows.set(path, { scope, path, entry: null });
  }
  for (const entry of entries) {
    if (entry.scope === scope) {
      rows.set(entry.path, { scope, path: entry.path, entry });
    }
  }
  return [...rows.values()].sort((a, b) => a.path.localeCompare(b.path));
}

export function fileMeta(entry: MemoryFileEntry | null, now: Date): string {
  if (entry === null) {
    return 'not started';
  }
  return `v${entry.version} · ${entry.updatedVia} · ${relativeAge(entry.updatedAt, now)}`;
}

export function normalizePath(input: string): string {
  const trimmed = input.trim().toLowerCase().replace(/^\/+/, '').replace(/\s+/g, '-');
  if (trimmed.length === 0 || trimmed.endsWith('.md')) {
    return trimmed;
  }
  return `${trimmed}.md`;
}

export function pathProblem(path: string): string | null {
  if (path.length === 0) {
    return 'Enter a path, for example projects/garden.md';
  }
  return MemoryPath.safeParse(path).success ? null : 'Use 1 to 3 lowercase segments of a–z, 0–9, - or _';
}

export function templateFor(path: string): string {
  const base = path.split('/').at(-1)?.replace(/\.md$/, '') ?? path;
  const words = base.replace(/[-_]+/g, ' ').trim();
  const title = words.length === 0 ? 'Notes' : `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
  return `# ${title}\n`;
}

export function flatSnippet(snippet: string): string {
  return snippet
    .split('\n')
    .map((line) =>
      line
        .replace(/^\s*(#+|>|[-*+]|\d+\.)\s+/, '')
        .replace(/[*`_]+/g, '')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter((line) => line.length > 0)
    .join(' · ');
}

export function uniqueResults(results: MemorySearchResult[]): MemorySearchResult[] {
  const seen = new Set<string>();
  return results.filter((result) => {
    const key = `${result.scope}/${result.path}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

export function memoryHref(scope: MemoryScope, path: string): string {
  return `/memory/${scope}/${path.replace(/\.md$/, '')}`;
}

export function pathFromRoute(segments: string[] | string | undefined): string {
  const joined = Array.isArray(segments) ? segments.join('/') : (segments ?? '');
  return `${joined.replace(/\.md$/, '')}.md`;
}

export function visualLineCount(text: string, columns: number): number {
  return text.split('\n').reduce((total, line) => total + Math.max(1, Math.ceil(line.length / columns)), 0);
}
