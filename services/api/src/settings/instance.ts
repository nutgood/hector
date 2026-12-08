import { open } from '@hector/core';
import { eq, instanceSettings, type Tx, withUser } from '@hector/db';
import { ToolPolicy, WebSearchProvider } from '@hector/protocol';
import { z } from 'zod';
import type { Deps } from '../deps';
import type { AuthContext } from '../http/env';
import type { WebSearchConfig } from '../web';

export const StoredWebSearch = z.object({
  provider: WebSearchProvider,
  apiKeyEnc: z.string().optional(),
  baseUrl: z.string().optional(),
});
export type StoredWebSearch = z.infer<typeof StoredWebSearch>;

export async function readSetting<T extends z.ZodType>(tx: Tx, key: string, schema: T): Promise<z.infer<T> | null> {
  const rows = await tx
    .select({ value: instanceSettings.value })
    .from(instanceSettings)
    .where(eq(instanceSettings.key, key))
    .limit(1);
  const row = rows[0];
  if (row === undefined) return null;
  const parsed = schema.safeParse(row.value);
  return parsed.success ? parsed.data : null;
}

export async function writeSetting(tx: Tx, key: string, value: unknown, now: Date): Promise<void> {
  await tx
    .insert(instanceSettings)
    .values({ key, value, updatedAt: now })
    .onConflictDoUpdate({ target: instanceSettings.key, set: { value, updatedAt: now } });
}

async function toSearchConfig(stored: StoredWebSearch, key: CryptoKey): Promise<WebSearchConfig | null> {
  if (stored.provider === 'searxng') {
    return stored.baseUrl === undefined ? null : { provider: 'searxng', baseUrl: stored.baseUrl };
  }
  if (stored.apiKeyEnc === undefined) return null;
  return { provider: stored.provider, apiKey: await open(Buffer.from(stored.apiKeyEnc, 'base64'), key) };
}

export interface ToolSettings {
  toolPolicy: ToolPolicy;
  webSearch: WebSearchConfig | null;
}

export async function loadToolSettings(deps: Deps, auth: AuthContext): Promise<ToolSettings> {
  const { toolPolicy, webSearch } = await withUser(deps.db.app, auth, async (tx) => ({
    toolPolicy: await readSetting(tx, 'toolPolicy', ToolPolicy),
    webSearch: await readSetting(tx, 'webSearch', StoredWebSearch),
  }));
  return {
    toolPolicy: toolPolicy ?? {},
    webSearch: webSearch === null ? null : await toSearchConfig(webSearch, deps.secretKey),
  };
}
