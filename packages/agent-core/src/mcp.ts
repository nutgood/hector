import { createMCPClient, type MCPClient } from '@ai-sdk/mcp';

export type McpToolInfo = { name: string; description: string; inputSchema: unknown };

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export type RemoteMcpOptions = {
  url: string;
  headers?: Record<string, string>;
  fetch?: FetchLike;
  timeoutMs?: number;
};

const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_LIST_PAGES = 10;

export class McpTimeoutError extends Error {
  constructor() {
    super('MCP server did not answer in time');
    this.name = 'McpTimeoutError';
  }
}

function abortableFetch(send: FetchLike, abort: AbortSignal): typeof fetch {
  return Object.assign(
    (input: string | URL | Request, init?: RequestInit) =>
      send(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, abort]) : abort }),
    { preconnect: fetch.preconnect },
  );
}

async function withClient<T>(
  opts: RemoteMcpOptions,
  signal: AbortSignal | undefined,
  run: (client: MCPClient, signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const limit = AbortSignal.timeout(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const combined = signal === undefined ? limit : AbortSignal.any([signal, limit]);
  const aborted = new Promise<never>((_, reject) => {
    const fail = (): void => reject(signal?.aborted ? signal.reason : new McpTimeoutError());
    if (combined.aborted) fail();
    else combined.addEventListener('abort', fail, { once: true });
  });
  aborted.catch(() => undefined);
  const connect = createMCPClient({
    transport: {
      type: 'http',
      url: opts.url,
      redirect: 'error',
      ...(opts.headers === undefined ? {} : { headers: opts.headers }),
      fetch: abortableFetch(opts.fetch ?? fetch, combined),
    },
  });
  connect.catch(() => undefined);
  let client: MCPClient | undefined;
  try {
    client = await Promise.race([connect, aborted]);
    return await Promise.race([run(client, combined), aborted]);
  } finally {
    if (client === undefined) void connect.then((late) => late.close()).catch(() => undefined);
    else await client.close().catch(() => undefined);
  }
}

export function listRemoteMcpTools(opts: RemoteMcpOptions, signal?: AbortSignal): Promise<McpToolInfo[]> {
  return withClient(opts, signal, async (client, requestSignal) => {
    const tools: McpToolInfo[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_LIST_PAGES; page += 1) {
      const result = await client.listTools({
        ...(cursor === undefined ? {} : { params: { cursor } }),
        options: { signal: requestSignal },
      });
      for (const tool of result.tools) {
        tools.push({ name: tool.name, description: tool.description ?? '', inputSchema: tool.inputSchema });
      }
      cursor = result.nextCursor;
      if (cursor === undefined) break;
    }
    return tools;
  });
}

export function callRemoteMcpTool(
  opts: RemoteMcpOptions,
  tool: string,
  input: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<unknown> {
  return withClient({ timeoutMs: 120_000, ...opts }, signal, (client, requestSignal) =>
    client.callTool({ name: tool, arguments: input, options: { signal: requestSignal } }),
  );
}
