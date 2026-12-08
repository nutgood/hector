import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { open, seal } from '@hector/core';
import { eq, inArray, providers, sql, type Tx } from '@hector/db';
import { ProvidersFile } from '@hector/protocol';
import type { Deps } from '../deps';
import { DEFAULT_MODEL_CHAIN_KEY, readDefaultModelChain, writeSetting } from '../settings/instance';
import { loadRefreshTarget, refreshProviderModels } from './refresh';

const PROVIDERS_CONFIG_LOCK_KEY = 'hector.providers.config';
const PROVIDERS_CONFIG_SYNC_INTERVAL_MS = 30_000;

export class ProvidersSyncError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProvidersSyncError';
  }
}

export interface ProvidersSyncResult {
  created: string[];
  updated: string[];
  deleted: string[];
}

export interface ProviderConfigSync {
  stop(): void;
}

const providerColumns = {
  id: providers.id,
  name: providers.name,
  kind: providers.kind,
  baseUrl: providers.baseUrl,
  apiKeyEnc: providers.apiKeyEnc,
  models: providers.models,
  enabled: providers.enabled,
  modelsAuto: providers.modelsAuto,
  source: providers.source,
};

type ConfigProviderRow = {
  id: string;
  name: string;
  kind: string;
  baseUrl: string | null;
  apiKeyEnc: Uint8Array | null;
  models: string[];
  enabled: boolean;
  modelsAuto: boolean;
  source: string;
};

function fileError(path: string, reason: string): Error {
  return new Error(`providers config file ${path} ${reason}`);
}

async function readText(path: string): Promise<string> {
  try {
    return await readFile(path, 'utf8');
  } catch {
    throw fileError(path, 'could not be read');
  }
}

function parseFile(text: string, path: string): ProvidersFile {
  let json: unknown;
  try {
    json = JSON.parse(text) as unknown;
  } catch {
    throw fileError(path, 'is not valid JSON');
  }
  const parsed = ProvidersFile.safeParse(json);
  if (!parsed.success) {
    const issues = parsed.error.issues.map(
      (issue) => `${issue.path.map(String).join('.') || 'providers file'}: ${issue.message}`,
    );
    throw fileError(path, `is invalid: ${issues.join('; ')}`);
  }
  return parsed.data;
}

export async function readProvidersFile(path: string): Promise<ProvidersFile> {
  return parseFile(await readText(path), path);
}

function sameStrings(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((item, index) => item === b[index]);
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function resolveChainEntries(
  file: ProvidersFile,
  rows: ConfigProviderRow[],
): { resolved: string[]; problems: string[] } {
  const byName = new Map(rows.map((row) => [row.name, row]));
  const resolved: string[] = [];
  const problems: string[] = [];
  for (const entry of file.defaultChain ?? []) {
    const separator = entry.indexOf('/');
    const name = entry.slice(0, separator);
    const modelId = entry.slice(separator + 1);
    const row = byName.get(name);
    if (row === undefined) {
      problems.push(`unknown provider ${name}`);
      continue;
    }
    if (!row.modelsAuto && !row.models.includes(modelId)) {
      problems.push(`provider ${name} does not declare model ${modelId}`);
    }
    resolved.push(`${row.id}/${modelId}`);
  }
  return { resolved, problems };
}

async function syncWithinTransaction(
  deps: Deps,
  tx: Tx,
  file: ProvidersFile,
): Promise<{ result: ProvidersSyncResult; autoIds: string[] }> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${PROVIDERS_CONFIG_LOCK_KEY}))`);
  const rows: ConfigProviderRow[] = await tx.select(providerColumns).from(providers);
  const byName = new Map(rows.map((row) => [row.name, row]));
  const created: string[] = [];
  const updated: string[] = [];
  const autoIds: string[] = [];
  for (const entry of file.providers) {
    const modelsAuto = entry.models === 'auto';
    const declaredModels = entry.models === 'auto' ? null : entry.models;
    const baseUrl = entry.baseUrl ?? null;
    const apiKeyEnc = entry.apiKey === undefined ? null : await seal(entry.apiKey, deps.secretKey);
    const row = byName.get(entry.name);
    if (row === undefined) {
      const inserted = await tx
        .insert(providers)
        .values({
          name: entry.name,
          kind: entry.kind,
          baseUrl,
          apiKeyEnc,
          models: declaredModels ?? [],
          modelsAuto,
          enabled: entry.enabled,
          source: 'config',
        })
        .returning({ id: providers.id });
      const insertedRow = inserted[0];
      if (insertedRow === undefined) {
        throw new ProvidersSyncError(`provider ${entry.name} insert returned no row`);
      }
      created.push(entry.name);
      if (modelsAuto && entry.enabled) {
        autoIds.push(insertedRow.id);
      }
      continue;
    }
    const patch: Partial<typeof providers.$inferInsert> = {};
    if (row.source !== 'config') {
      patch.source = 'config';
    }
    if (row.kind !== entry.kind) {
      patch.kind = entry.kind;
    }
    if (row.baseUrl !== baseUrl) {
      patch.baseUrl = baseUrl;
    }
    if (row.enabled !== entry.enabled) {
      patch.enabled = entry.enabled;
    }
    if (row.modelsAuto !== modelsAuto) {
      patch.modelsAuto = modelsAuto;
      if (modelsAuto) {
        patch.models = [];
      }
    }
    if (!modelsAuto && declaredModels !== null && !sameStrings(row.models, declaredModels)) {
      patch.models = declaredModels;
    }
    const storedKey = row.apiKeyEnc === null ? null : await open(row.apiKeyEnc, deps.secretKey);
    if ((entry.apiKey ?? null) !== storedKey) {
      patch.apiKeyEnc = apiKeyEnc;
    }
    if (Object.keys(patch).length > 0) {
      await tx.update(providers).set(patch).where(eq(providers.id, row.id));
      updated.push(entry.name);
      if (modelsAuto && entry.enabled) {
        autoIds.push(row.id);
      }
    }
  }

  const declaredNames = new Set(file.providers.map((entry) => entry.name));
  const stale = rows.filter((row) => row.source === 'config' && !declaredNames.has(row.name));
  if (stale.length > 0) {
    await tx.delete(providers).where(
      inArray(
        providers.id,
        stale.map((row) => row.id),
      ),
    );
  }
  const deleted = stale.map((row) => row.name);

  if (file.defaultChain !== undefined) {
    const after: ConfigProviderRow[] = await tx.select(providerColumns).from(providers);
    const { resolved, problems } = resolveChainEntries(file, after);
    if (problems.length > 0) {
      throw new ProvidersSyncError(`providers config default chain is unresolvable: ${problems.join('; ')}`);
    }
    const previous = await readDefaultModelChain(tx);
    if (!sameStrings(previous, resolved)) {
      await writeSetting(tx, DEFAULT_MODEL_CHAIN_KEY, resolved, deps.clock.now());
    }
  }

  return { result: { created, updated, deleted }, autoIds };
}

export async function syncProviders(deps: Deps, file: ProvidersFile): Promise<ProvidersSyncResult> {
  const { result, autoIds } = await deps.db.auth.transaction((tx) => syncWithinTransaction(deps, tx, file));
  for (const id of autoIds) {
    const target = await loadRefreshTarget(deps, id);
    if (target === undefined) {
      continue;
    }
    try {
      await refreshProviderModels(deps, target);
    } catch (err) {
      deps.logger.warn({ err, providerId: id }, 'config provider auto model probe failed');
    }
  }
  if (result.created.length > 0 || result.updated.length > 0 || result.deleted.length > 0) {
    await deps.audit.write({
      action: 'provider.config_synced',
      actorUserId: null,
      ip: null,
      userAgent: null,
      data: { created: result.created, updated: result.updated, deleted: result.deleted },
    });
    deps.logger.info(
      { created: result.created.length, updated: result.updated.length, deleted: result.deleted.length },
      'providers config synced',
    );
  }
  return result;
}

export async function startProviderConfigSync(deps: Deps): Promise<ProviderConfigSync> {
  const path = deps.config.providersFile;
  if (path === undefined) {
    return { stop: () => {} };
  }
  const initialText = await readText(path);
  const initial = parseFile(initialText, path);
  let lastHash = sha256(initialText);
  try {
    await syncProviders(deps, initial);
  } catch (err) {
    deps.logger.error({ err }, 'providers config sync failed at startup, keeping the previous state');
  }
  const tick = async (): Promise<void> => {
    const text = await readText(path);
    const hash = sha256(text);
    if (hash === lastHash) {
      return;
    }
    lastHash = hash;
    await syncProviders(deps, parseFile(text, path));
  };
  const timer = setInterval(() => {
    void tick().catch((err: unknown) => deps.logger.error({ err }, 'providers config sync failed'));
  }, PROVIDERS_CONFIG_SYNC_INTERVAL_MS);
  return {
    stop: () => {
      clearInterval(timer);
    },
  };
}
