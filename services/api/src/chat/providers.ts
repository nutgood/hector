import { open } from '@hector/core';
import { providers } from '@hector/db';
import { ProviderKind, type ProviderKind as ProviderKindType } from '@hector/protocol';
import type { Deps } from '../deps';

export interface ProviderRuntimeConfig {
  id: string;
  kind: ProviderKindType;
  baseUrl: string | null;
  apiKey: string | null;
}

function providerKind(value: string): ProviderKindType {
  const parsed = ProviderKind.safeParse(value);
  if (!parsed.success) {
    throw new Error(`unknown provider kind ${value}`);
  }
  return parsed.data;
}

export async function loadProviderConfigs(deps: Deps): Promise<Map<string, ProviderRuntimeConfig>> {
  const rows = await deps.db.auth.select().from(providers);
  const configs = new Map<string, ProviderRuntimeConfig>();
  for (const row of rows) {
    configs.set(row.id, {
      id: row.id,
      kind: providerKind(row.kind),
      baseUrl: row.baseUrl,
      apiKey: row.apiKeyEnc === null ? null : await open(row.apiKeyEnc, deps.secretKey),
    });
  }
  return configs;
}
