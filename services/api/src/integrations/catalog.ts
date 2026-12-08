import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Logger } from '@hector/core';
import { type IntegrationManifest, IntegrationSource, ManifestFileName } from '@hector/protocol';

export interface CatalogEntry {
  manifest: IntegrationManifest;
  files: Record<string, string>;
}

export function defaultCatalogDir(): string {
  return fileURLToPath(new URL('../../../../integrations/', import.meta.url));
}

async function readEntry(dir: string): Promise<unknown> {
  const manifest: unknown = JSON.parse(await readFile(join(dir, ManifestFileName.value), 'utf8'));
  const files: Record<string, string> = {};
  const listed = await readdir(dir, { recursive: true, withFileTypes: true });
  for (const item of listed) {
    if (!item.isFile()) continue;
    const path = join(item.parentPath, item.name).slice(dir.length + 1);
    if (path === ManifestFileName.value) continue;
    files[path] = await readFile(join(dir, path), 'utf8');
  }
  return { manifest, files };
}

export async function loadCatalog(dir: string, logger: Logger): Promise<CatalogEntry[]> {
  let names: string[];
  try {
    names = (await readdir(dir, { withFileTypes: true })).filter((item) => item.isDirectory()).map((i) => i.name);
  } catch {
    logger.warn({ dir }, 'integration catalog not found');
    return [];
  }
  const entries: CatalogEntry[] = [];
  for (const name of names.sort()) {
    const source = IntegrationSource.safeParse(await readEntry(join(dir, name)).catch(() => null));
    if (!source.success || source.data.manifest.name !== name) {
      logger.warn({ integration: name }, 'skipping invalid catalog integration');
      continue;
    }
    entries.push(source.data);
  }
  return entries;
}
