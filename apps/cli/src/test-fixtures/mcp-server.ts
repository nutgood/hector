import { createInterface } from 'node:readline';

const tools = [
  {
    name: 'echo',
    description: 'Echo the text back',
    inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
  },
  { name: 'fail', description: 'Always fails', inputSchema: { type: 'object', properties: {} } },
  {
    name: 'env',
    description: 'Report an environment variable',
    inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
  },
  { name: 'crash', description: 'Exit the server process', inputSchema: { type: 'object', properties: {} } },
  { name: 'hang', description: 'Never answers', inputSchema: { type: 'object', properties: {} } },
];

function reply(id: unknown, result: unknown): void {
  console.log(JSON.stringify({ jsonrpc: '2.0', id, result }));
}

function textResult(text: string, isError = false): unknown {
  return { content: [{ type: 'text', text }], isError };
}

function callTool(name: string, args: Record<string, unknown>): unknown {
  if (name === 'echo') return textResult(`echo: ${String(args.text)}`);
  if (name === 'fail') return textResult('the fail tool always fails', true);
  if (name === 'env') return textResult(process.env[String(args.name)] ?? '<unset>');
  if (name === 'crash') process.exit(3);
  return null;
}

for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line) as { id?: unknown; method: string; params?: Record<string, unknown> };
  if (message.id === undefined) continue;
  if (message.method === 'initialize') {
    reply(message.id, {
      protocolVersion: '2025-06-18',
      capabilities: { tools: {} },
      serverInfo: { name: 'fixture', version: '1.0.0' },
    });
  } else if (message.method === 'tools/list') {
    reply(message.id, { tools });
  } else if (message.method === 'tools/call') {
    const name = String(message.params?.name);
    const result = callTool(name, (message.params?.arguments ?? {}) as Record<string, unknown>);
    if (result !== null) reply(message.id, result);
  } else {
    console.log(
      JSON.stringify({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'Method not found' } }),
    );
  }
}
