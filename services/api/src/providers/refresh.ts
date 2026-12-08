import { open } from '@hector/core';
import { and, eq, providers, tryAdvisorySessionLock } from '@hector/db';
import { ProviderKind, type ProviderKind as ProviderKindType } from '@hector/protocol';
import type { Deps } from '../deps';
import { runnerFetch } from '../runners/runner-fetch';
import { listModels } from './discover';

export interface RefreshActor {
  userId: string | null;
  ip: string | null;
  userAgent: string | null;
}

export interface RefreshableProvider {
  id: string;
  kind: string;
  baseUrl: string | null;
  apiKeyEnc: Uint8Array | null;
  models: string[];
  runnerId: string | null;
}

const AUTO_REFRESH_LOCK_KEY = 'hector.providers.auto-refresh';

const targetColumns = {
  id: providers.id,
  kind: providers.kind,
  baseUrl: providers.baseUrl,
  apiKeyEnc: providers.apiKeyEnc,
  models: providers.models,
  runnerId: providers.runnerId,
};

function decodeKind(value: string): ProviderKindType {
  const parsed = ProviderKind.safeParse(value);
  if (!parsed.success) {
    throw new Error(`unknown provider kind ${value}`);
  }
  return parsed.data;
}

const systemActor: RefreshActor = { userId: null, ip: null, userAgent: null };

export async function loadRefreshTarget(deps: Deps, id: string): Promise<RefreshableProvider | undefined> {
  const rows = await deps.db.auth.select(targetColumns).from(providers).where(eq(providers.id, id)).limit(1);
  return rows[0];
}

export async function refreshProviderModels(
  deps: Deps,
  row: RefreshableProvider,
  actor: RefreshActor = systemActor,
): Promise<string[]> {
  const apiKey = row.apiKeyEnc === null ? null : await open(row.apiKeyEnc, deps.secretKey);
  const fetchImpl = row.runnerId === null ? fetch : runnerFetch(deps, row.runnerId);
  const probe = await listModels({ kind: decodeKind(row.kind), baseUrl: row.baseUrl, apiKey }, fetchImpl, {
    logger: deps.logger,
  });
  if (!probe.ok) {
    deps.logger.warn({ providerId: row.id, error: probe.error }, 'provider model refresh failed');
    return row.models;
  }
  const added = probe.models.filter((model) => !row.models.includes(model));
  const removed = row.models.filter((model) => !probe.models.includes(model));
  if (added.length === 0 && removed.length === 0) {
    return row.models;
  }
  await deps.db.auth.update(providers).set({ models: probe.models }).where(eq(providers.id, row.id));
  await deps.audit.write({
    action: 'provider.models_refreshed',
    actorUserId: actor.userId,
    ip: actor.ip,
    userAgent: actor.userAgent,
    data: { providerId: row.id, added: added.sort(), removed: removed.sort() },
  });
  return probe.models;
}

export async function refreshAutoModels(deps: Deps): Promise<void> {
  const lock = await tryAdvisorySessionLock(deps.db.auth, AUTO_REFRESH_LOCK_KEY);
  if (lock === null) {
    return;
  }
  try {
    const rows = await deps.db.auth
      .select(targetColumns)
      .from(providers)
      .where(and(eq(providers.enabled, true), eq(providers.modelsAuto, true)));
    for (const row of rows) {
      try {
        await refreshProviderModels(deps, row);
      } catch (err) {
        deps.logger.warn({ err, providerId: row.id }, 'provider auto model refresh errored');
      }
    }
  } finally {
    await lock.release();
  }
}
