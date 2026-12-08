import { callRemoteMcpTool, type FetchLike, listRemoteMcpTools, type McpToolInfo } from '@hector/agent-core';
import type { Deps } from '../deps';
import { type ToolDefinition, toolError } from '../tools/registry';
import { assertPublicUrl } from '../web';
import { MCP_TOOL_TIER, type McpToolContext, mcpToolResult, mcpToolSpec } from './convert';

export const MCP_TOOLS_TTL_MS = 5 * 60_000;
export const MCP_FAILURE_TTL_MS = 60_000;

export interface RemoteMcpServer {
  name: string;
  url: string;
  headers: Record<string, string>;
  allowPrivate: boolean;
}

interface CacheEntry {
  fingerprint: string;
  expiresAt: number;
  tools: Promise<McpToolInfo[] | null>;
}

const caches = new WeakMap<Deps, Map<string, CacheEntry>>();

function cacheFor(deps: Deps): Map<string, CacheEntry> {
  const existing = caches.get(deps);
  if (existing !== undefined) return existing;
  const created = new Map<string, CacheEntry>();
  caches.set(deps, created);
  return created;
}

function requestUrl(input: string | URL | Request): string {
  if (input instanceof Request) return input.url;
  return input.toString();
}

function guardedFetch(deps: Deps, server: RemoteMcpServer): FetchLike {
  const send = deps.web?.fetch ?? fetch;
  return async (input, init) => {
    if (!server.allowPrivate) await assertPublicUrl(requestUrl(input), deps.web?.resolver);
    return send(input, { ...init, redirect: 'error' });
  };
}

function connection(deps: Deps, server: RemoteMcpServer) {
  return {
    url: server.url,
    fetch: guardedFetch(deps, server),
    ...(Object.keys(server.headers).length === 0 ? {} : { headers: server.headers }),
  };
}

function fingerprint(server: RemoteMcpServer): string {
  return JSON.stringify([server.url, server.allowPrivate, server.headers]);
}

function listTools(deps: Deps, server: RemoteMcpServer): Promise<McpToolInfo[] | null> {
  const cache = cacheFor(deps);
  const now = deps.clock.now().getTime();
  const key = fingerprint(server);
  const cached = cache.get(server.name);
  if (cached !== undefined && cached.fingerprint === key && cached.expiresAt > now) return cached.tools;
  const entry: CacheEntry = {
    fingerprint: key,
    expiresAt: now + MCP_TOOLS_TTL_MS,
    tools: listRemoteMcpTools(connection(deps, server)).catch((err: unknown) => {
      deps.logger.warn({ err, server: server.name }, 'remote mcp server skipped');
      entry.expiresAt = now + MCP_FAILURE_TTL_MS;
      return null;
    }),
  };
  cache.set(server.name, entry);
  return entry.tools;
}

function remoteTool(server: RemoteMcpServer, tool: McpToolInfo, context: McpToolContext): ToolDefinition {
  return {
    spec: mcpToolSpec(context.namer.assign(server.name, tool.name), server.name, tool),
    tier: MCP_TOOL_TIER,
    taints: !context.trusted.has(server.name),
    async execute(ctx, input) {
      try {
        return mcpToolResult(
          await callRemoteMcpTool(connection(ctx.deps, server), tool.name, toArguments(input), ctx.signal),
        );
      } catch (error) {
        if (ctx.signal.aborted) throw error;
        ctx.deps.logger.warn({ err: error, server: server.name }, 'remote mcp call failed');
        return toolError('mcp_call_failed');
      }
    },
  };
}

function toArguments(input: unknown): Record<string, unknown> {
  return typeof input === 'object' && input !== null && !Array.isArray(input)
    ? Object.fromEntries(Object.entries(input))
    : {};
}

export async function loadRemoteMcpTools(
  deps: Deps,
  servers: RemoteMcpServer[],
  context: McpToolContext,
): Promise<ToolDefinition[]> {
  const listed = await Promise.all(servers.map(async (server) => ({ server, tools: await listTools(deps, server) })));
  return listed.flatMap(({ server, tools }) => (tools ?? []).map((tool) => remoteTool(server, tool, context)));
}
