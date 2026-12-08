import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const EXIT_DELAY_MS = 400;
const LOG = 'lifecycle.log';

function record(event: string): void {
  appendFileSync(LOG, `${event} ${Date.now()}\n`);
}

function reply(id: unknown, result: unknown): void {
  console.log(JSON.stringify({ jsonrpc: '2.0', id, result }));
}

record('start');
for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line) as { id?: unknown; method: string };
  if (message.id === undefined) continue;
  if (message.method === 'initialize') {
    reply(message.id, {
      protocolVersion: '2025-06-18',
      capabilities: { tools: {} },
      serverInfo: { name: 'slow-exit', version: '1.0.0' },
    });
  } else if (message.method === 'tools/call') {
    reply(message.id, { content: [{ type: 'text', text: 'ok' }] });
  }
}
await Bun.sleep(EXIT_DELAY_MS);
record('exit');
