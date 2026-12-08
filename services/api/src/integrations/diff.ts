import { type DiffLine, type IntegrationFileDiff, ManifestFileName } from '@hector/protocol';

const MAX_TABLE_CELLS = 4_000_000;

function splitLines(text: string): string[] {
  return text === '' ? [] : text.replace(/\n$/, '').split('\n');
}

const same = (text: string): DiffLine => ({ op: 'same', text });
const del = (text: string): DiffLine => ({ op: 'del', text });
const add = (text: string): DiffLine => ({ op: 'add', text });

function diffMiddle(a: string[], b: string[]): DiffLine[] {
  if (a.length * b.length > MAX_TABLE_CELLS) return [...a.map(del), ...b.map(add)];
  const width = b.length + 1;
  const lcs = new Uint32Array((a.length + 1) * width);
  const at = (i: number, j: number): number => lcs[i * width + j] ?? 0;
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      lcs[i * width + j] = a[i] === b[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }
  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      lines.push(same(a[i] ?? ''));
      i += 1;
      j += 1;
    } else if (at(i + 1, j) >= at(i, j + 1)) {
      lines.push(del(a[i] ?? ''));
      i += 1;
    } else {
      lines.push(add(b[j] ?? ''));
      j += 1;
    }
  }
  return [...lines, ...a.slice(i).map(del), ...b.slice(j).map(add)];
}

export function lineDiff(before: string, after: string): DiffLine[] {
  const a = splitLines(before);
  const b = splitLines(after);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }
  return [
    ...a.slice(0, start).map(same),
    ...diffMiddle(a.slice(start, endA), b.slice(start, endB)),
    ...a.slice(endA).map(same),
  ];
}

export interface DiffableVersion {
  manifest: unknown;
  files: Record<string, string>;
}

function asFiles(version: DiffableVersion | null): Map<string, string> {
  if (version === null) return new Map();
  return new Map([
    [ManifestFileName.value, `${JSON.stringify(version.manifest, null, 2)}\n`],
    ...Object.entries(version.files),
  ]);
}

export function diffVersions(from: DiffableVersion | null, to: DiffableVersion): IntegrationFileDiff[] {
  const before = asFiles(from);
  const after = asFiles(to);
  const paths = [...new Set([...before.keys(), ...after.keys()])].sort();
  return paths.flatMap((path): IntegrationFileDiff[] => {
    const old = before.get(path);
    const next = after.get(path);
    if (old === next) return [];
    const status = old === undefined ? 'added' : next === undefined ? 'removed' : 'changed';
    return [{ path, status, lines: lineDiff(old ?? '', next ?? '') }];
  });
}
