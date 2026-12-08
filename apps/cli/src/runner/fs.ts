import { appendFile, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { PathResolver } from '../paths';
import { failure, type Outcome, success } from './outcome';

export const MAX_READ_BYTES = 1024 * 1024;
const MAX_LIST_ENTRIES = 5000;

type EntryType = 'file' | 'dir' | 'symlink' | 'other';

function entryType(entry: { isFile(): boolean; isDirectory(): boolean; isSymbolicLink(): boolean }): EntryType {
  if (entry.isFile()) return 'file';
  if (entry.isDirectory()) return 'dir';
  if (entry.isSymbolicLink()) return 'symlink';
  return 'other';
}

export async function fsRead(resolver: PathResolver, path: string): Promise<Outcome> {
  const real = await resolver.existing(path);
  const info = await stat(real);
  if (info.isDirectory()) return failure('is_directory', 'Path is a directory');
  if (!info.isFile()) return failure('not_file', 'Path is not a regular file');
  if (info.size > MAX_READ_BYTES) return failure('too_large', `File is larger than ${MAX_READ_BYTES} bytes`);
  const bytes = await readFile(real);
  if (bytes.length > MAX_READ_BYTES) return failure('too_large', `File is larger than ${MAX_READ_BYTES} bytes`);
  try {
    const content = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return success({ content, size: bytes.length });
  } catch {
    return failure('not_text', 'File is not valid UTF-8 text');
  }
}

export async function fsWrite(resolver: PathResolver, path: string, content: string, mode: string): Promise<Outcome> {
  if (mode !== 'replace' && mode !== 'append') return failure('invalid_mode', 'mode must be replace or append');
  const real = await resolver.forWrite(path);
  await mkdir(dirname(real), { recursive: true });
  if (mode === 'append') await appendFile(real, content);
  else await writeFile(real, content);
  return success({ bytes: Buffer.byteLength(content) });
}

export async function fsList(resolver: PathResolver, path: string): Promise<Outcome> {
  const real = await resolver.existing(path);
  const info = await stat(real);
  if (!info.isDirectory()) return failure('not_directory', 'Path is not a directory');
  const names = await readdir(real, { withFileTypes: true });
  const kept = names.slice(0, MAX_LIST_ENTRIES);
  const entries = await Promise.all(
    kept.map(async (entry) => {
      const type = entryType(entry);
      if (type !== 'file') return { name: entry.name, type };
      const size = await stat(join(real, entry.name)).then(
        (s) => s.size,
        () => null,
      );
      return { name: entry.name, type, size };
    }),
  );
  entries.sort((a, b) => a.name.localeCompare(b.name));
  return success({ entries, truncated: names.length > kept.length });
}
