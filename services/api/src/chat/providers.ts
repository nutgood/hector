import { open } from '@hector/core';
import { and, asc, eq, inArray, isNull, providers, withUser } from '@hector/db';
import { ProviderKind, type ProviderKind as ProviderKindType } from '@hector/protocol';
import type { Deps } from '../deps';

export interface ProviderRuntimeConfig {
  id: string;
  kind: ProviderKindType;
  baseUrl: string | null;
  apiKey: string | null;
  models: string[];
  runnerId: string | null;
}

function providerKind(value: string): ProviderKindType {
  const parsed = ProviderKind.safeParse(value);
  if (!parsed.success) {
    throw new Error(`unknown provider kind ${value}`);
  }
  return parsed.data;
}

export interface ProviderViewer {
  userId: string;
  role: 'admin' | 'member';
}

async function visibleProviderIds(deps: Deps, viewer: ProviderViewer): Promise<string[]> {
  const rows = await withUser(deps.db.app, { userId: viewer.userId, role: viewer.role }, (tx) =>
    tx.select({ id: providers.id }).from(providers).where(eq(providers.enabled, true)),
  );
  return rows.map((row) => row.id);
}

export async function loadProviderConfigs(
  deps: Deps,
  viewer: ProviderViewer | null,
): Promise<Map<string, ProviderRuntimeConfig>> {
  const configs = new Map<string, ProviderRuntimeConfig>();
  let scope: ReturnType<typeof and>;
  if (viewer === null) {
    scope = isNull(providers.runnerId);
  } else {
    const ids = await visibleProviderIds(deps, viewer);
    if (ids.length === 0) return configs;
    scope = inArray(providers.id, ids);
  }
  const rows = await deps.db.auth
    .select()
    .from(providers)
    .where(and(eq(providers.enabled, true), scope))
    .orderBy(asc(providers.createdAt));
  for (const row of rows) {
    configs.set(row.id, {
      id: row.id,
      kind: providerKind(row.kind),
      baseUrl: row.baseUrl,
      apiKey: row.apiKeyEnc === null ? null : await open(row.apiKeyEnc, deps.secretKey),
      models: row.models,
      runnerId: row.runnerId,
    });
  }
  return configs;
}
