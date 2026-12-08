import { open, seal } from '@hector/core';
import { eq, instanceSettings, type Tx, withUser } from '@hector/db';
import { DefaultModelChain, McpServerName, ToolPolicy, WebSearchProvider } from '@hector/protocol';
import { z } from 'zod';
import type { Deps } from '../deps';
import type { UserContext } from '../http/env';
import type { RemoteMcpServer } from '../mcp/remote';
import type { WebSearchConfig } from '../web';

export const StoredWebSearch = z.object({
  provider: WebSearchProvider,
  apiKeyEnc: z.string().optional(),
  baseUrl: z.string().optional(),
});
export type StoredWebSearch = z.infer<typeof StoredWebSearch>;

export const StoredMcpServer = z.object({
  name: McpServerName,
  url: z.string(),
  allowPrivate: z.boolean().default(false),
  headersEnc: z.string().optional(),
});
export type StoredMcpServer = z.infer<typeof StoredMcpServer>;
export const StoredMcpServers = z.array(StoredMcpServer);
export const TrustedMcpServers = z.array(McpServerName);

const StoredHeaders = z.record(z.string(), z.string());

export async function sealHeaders(headers: Record<string, string>, key: CryptoKey): Promise<string> {
  return Buffer.from(await seal(JSON.stringify(headers), key)).toString('base64');
}

async function openHeaders(headersEnc: string | undefined, key: CryptoKey): Promise<Record<string, string>> {
  if (headersEnc === undefined) return {};
  return StoredHeaders.parse(JSON.parse(await open(Buffer.from(headersEnc, 'base64'), key)));
}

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

export const DEFAULT_MODEL_CHAIN_KEY = 'defaultModelChain';

export async function readDefaultModelChain(tx: Tx): Promise<string[]> {
  return (await readSetting(tx, DEFAULT_MODEL_CHAIN_KEY, DefaultModelChain)) ?? [];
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
  mcpServers: RemoteMcpServer[];
  trustedMcpServers: string[];
}

export async function loadToolSettings(deps: Deps, auth: UserContext): Promise<ToolSettings> {
  const stored = await withUser(deps.db.app, auth, async (tx) => ({
    toolPolicy: await readSetting(tx, 'toolPolicy', ToolPolicy),
    webSearch: await readSetting(tx, 'webSearch', StoredWebSearch),
    mcpServers: await readSetting(tx, 'mcpServers', StoredMcpServers),
    trustedMcpServers: await readSetting(tx, 'trustedMcpServers', TrustedMcpServers),
  }));
  return {
    toolPolicy: stored.toolPolicy ?? {},
    webSearch: stored.webSearch === null ? null : await toSearchConfig(stored.webSearch, deps.secretKey),
    mcpServers: await Promise.all(
      (stored.mcpServers ?? []).map(async (server) => ({
        name: server.name,
        url: server.url,
        allowPrivate: server.allowPrivate,
        headers: await openHeaders(server.headersEnc, deps.secretKey),
      })),
    ),
    trustedMcpServers: stored.trustedMcpServers ?? [],
  };
}
