import { createInterface } from 'node:readline';

export interface McpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  call(input: Record<string, unknown>): Promise<string>;
}

interface JsonRpcMessage {
  id?: unknown;
  method?: string;
  params?: { name?: unknown; arguments?: unknown };
}

function send(message: unknown): void {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function callTool(tools: McpTool[], params: JsonRpcMessage['params']): Promise<unknown> {
  const tool = tools.find((candidate) => candidate.name === params?.name);
  if (tool === undefined) return { content: [{ type: 'text', text: 'unknown tool' }], isError: true };
  try {
    const text = await tool.call(isRecord(params?.arguments) ? params.arguments : {});
    return { content: [{ type: 'text', text }], isError: false };
  } catch (err) {
    return { content: [{ type: 'text', text: err instanceof Error ? err.message : 'tool failed' }], isError: true };
  }
}

async function handle(tools: McpTool[], info: { name: string; version: string }, message: JsonRpcMessage) {
  if (message.method === 'initialize') {
    return { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: info };
  }
  if (message.method === 'tools/list') {
    return { tools: tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) };
  }
  if (message.method === 'tools/call') return callTool(tools, message.params);
  return undefined;
}

export async function serveTools(info: { name: string; version: string }, tools: McpTool[]): Promise<void> {
  for await (const line of createInterface({ input: process.stdin })) {
    if (line.trim() === '') continue;
    const message: JsonRpcMessage = JSON.parse(line);
    if (message.id === undefined) continue;
    const result = await handle(tools, info, message);
    if (result === undefined) {
      send({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'Method not found' } });
    } else {
      send({ jsonrpc: '2.0', id: message.id, result });
    }
  }
}
