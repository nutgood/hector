const DELTAS = ['Hello', ' from', ' the mock'];
const USAGE = { input: 5, output: 3 };
const DELAY_MS = 5;
const SHELL_MODEL = 'mock-shell';
const SHELL_COMMAND = 'echo hi && id -u';

const port = Number(process.env.PORT ?? '8080');

const server = Bun.serve({
  hostname: '0.0.0.0',
  port,
  fetch: async (request) => {
    const { pathname } = new URL(request.url);
    if (request.method === 'GET' && pathname === '/health') {
      return Response.json({ ok: true });
    }
    if (request.method === 'GET' && pathname === '/v1/models') {
      return Response.json({
        object: 'list',
        data: ['mock-1', SHELL_MODEL].map((id) => ({
          id,
          object: 'model',
          created: 1796673600,
          owned_by: 'hector-mock',
        })),
      });
    }
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const model = typeof body.model === 'string' ? body.model : 'mock-1';
    const messages = Array.isArray(body.messages) ? (body.messages as { role?: unknown }[]) : [];
    const lastRole = messages.at(-1)?.role;
    const frame = (delta: unknown, finishReason: string | null = null): string =>
      `data: ${JSON.stringify({
        id: `chatcmpl-${model}`,
        object: 'chat.completion.chunk',
        created: 1796673600,
        model,
        choices: [{ index: 0, delta, finish_reason: finishReason }],
      })}\n\n`;
    const usageFrame = (): string =>
      `data: ${JSON.stringify({
        id: `chatcmpl-${model}`,
        object: 'chat.completion.chunk',
        created: 1796673600,
        model,
        choices: [],
        usage: {
          prompt_tokens: USAGE.input,
          completion_tokens: USAGE.output,
          total_tokens: USAGE.input + USAGE.output,
        },
      })}\n\n`;
    const stream = new ReadableStream<Uint8Array>({
      start: async (controller) => {
        const send = (text: string): void => {
          controller.enqueue(new TextEncoder().encode(text));
        };
        send(frame({ role: 'assistant', content: '' }));
        if (model === SHELL_MODEL && lastRole !== 'tool') {
          const call = { index: 0, id: 'call-shell', type: 'function' };
          send(frame({ tool_calls: [{ ...call, function: { name: 'shell_run', arguments: '' } }] }));
          send(
            frame({ tool_calls: [{ index: 0, function: { arguments: JSON.stringify({ command: SHELL_COMMAND }) } }] }),
          );
          send(frame({}, 'tool_calls'));
        } else {
          for (const delta of model === SHELL_MODEL ? ['shell ran'] : DELTAS) {
            await Bun.sleep(DELAY_MS);
            send(frame({ content: delta }));
          }
          send(frame({}, 'stop'));
        }
        send(usageFrame());
        send('data: [DONE]\n\n');
        controller.close();
      },
    });
    return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });
  },
});

console.log(`mock provider listening on ${server.port}`);
