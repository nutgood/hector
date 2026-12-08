export interface McpTestServer {
  url: string;
  port: number;
  methods: string[];
  authorizations: (string | null)[];
  stop(): void;
}

interface RpcRequest {
  id?: string | number;
  method: string;
  params?: { name?: string; arguments?: Record<string, unknown>; protocolVersion?: string };
}

const TOOLS = [
  {
    name: 'echo',
    description: 'Echo the text back',
    inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
  },
  { name: 'fail', description: 'Always fails', inputSchema: { type: 'object', properties: {} } },
  { name: 'list-items', description: 'A tool whose name needs sanitising', inputSchema: { type: 'object' } },
];

function callResult(name: string | undefined, args: Record<string, unknown>): unknown {
  if (name === 'echo') return { content: [{ type: 'text', text: `remote echo: ${String(args.text)}` }] };
  if (name === 'fail') return { content: [{ type: 'text', text: 'remote failure' }], isError: true };
  return { content: [{ type: 'text', text: 'ok' }] };
}

function rpcResponse(request: RpcRequest): Response {
  const reply = (result: unknown, headers: Record<string, string> = {}): Response =>
    Response.json({ jsonrpc: '2.0', id: request.id, result }, { headers });
  if (request.method === 'initialize') {
    return reply(
      {
        protocolVersion: request.params?.protocolVersion ?? '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'remote-fixture', version: '1.0.0' },
      },
      { 'mcp-session-id': 'test-session' },
    );
  }
  if (request.method === 'tools/list') return reply({ tools: TOOLS });
  if (request.method === 'tools/call') return reply(callResult(request.params?.name, request.params?.arguments ?? {}));
  return Response.json(
    { jsonrpc: '2.0', id: request.id, error: { code: -32601, message: 'Method not found' } },
    { status: 200 },
  );
}

export function startMcpTestServer(): McpTestServer {
  const methods: string[] = [];
  const authorizations: (string | null)[] = [];
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(req) {
      if (req.method === 'DELETE') return new Response(null, { status: 200 });
      if (req.method !== 'POST') return new Response(null, { status: 405 });
      const request = (await req.json()) as RpcRequest;
      methods.push(request.method);
      authorizations.push(req.headers.get('authorization'));
      if (request.id === undefined) return new Response(null, { status: 202 });
      return rpcResponse(request);
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}/mcp`,
    port: server.port ?? 0,
    methods,
    authorizations,
    stop: () => {
      server.stop(true);
    },
  };
}
