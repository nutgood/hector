export type MockToolCallScript = { id: string; name: string; args: string[] };

export type MockStepScript = {
  deltas?: string[];
  toolCalls?: MockToolCallScript[];
};

export type MockScript = {
  deltas: string[];
  usage?: { input: number; output: number };
  status?: number;
  errorBody?: string;
  errorAfter?: number;
  chunkDelayMs?: number;
  steps?: MockStepScript[];
};

type ModelLog = { count: number; bodies: Record<string, unknown>[]; disconnects: number };

export type MockModelServer = {
  baseUrl: string;
  setScript(model: string, script: MockScript): void;
  setEmbeddings(model: string, vectors: Record<string, number[]>): void;
  requestCount(model: string): number;
  requestBody(model: string, index: number): Record<string, unknown>;
  disconnectCount(model: string): number;
  stop(): void;
};

export function startMockModelServer(): MockModelServer {
  const scripts = new Map<string, MockScript>();
  const embeddings = new Map<string, Record<string, number[]>>();
  const logs = new Map<string, ModelLog>();
  const logFor = (model: string): ModelLog => {
    const existing = logs.get(model);
    if (existing !== undefined) return existing;
    const created: ModelLog = { count: 0, bodies: [], disconnects: 0 };
    logs.set(model, created);
    return created;
  };
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: async (request) => {
      const body = (await request.json()) as Record<string, unknown>;
      const model = typeof body.model === 'string' ? body.model : 'unknown';
      const log = logFor(model);
      log.count += 1;
      log.bodies.push(body);
      if (new URL(request.url).pathname === '/v1/embeddings') {
        const values = Array.isArray(body.input) ? body.input : [body.input];
        const vectors = embeddings.get(model) ?? {};
        return Response.json({
          object: 'list',
          model,
          data: values.map((value, index) => ({
            object: 'embedding',
            index,
            embedding: vectors[String(value)] ?? [1, 0],
          })),
          usage: { prompt_tokens: 1, total_tokens: 1 },
        });
      }
      const script = scripts.get(model) ?? { deltas: [] };
      if (script.status !== undefined) {
        return Response.json(
          { error: { message: script.errorBody ?? `mock failure for ${model}` } },
          { status: script.status },
        );
      }
      const delay = script.chunkDelayMs ?? 5;
      const step =
        script.steps === undefined ? undefined : script.steps[Math.min(log.count - 1, script.steps.length - 1)];
      const deltas = step?.deltas ?? (step === undefined ? script.deltas : []);
      const toolCalls = step?.toolCalls ?? [];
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
            prompt_tokens: script.usage?.input,
            completion_tokens: script.usage?.output,
            total_tokens: (script.usage?.input ?? 0) + (script.usage?.output ?? 0),
          },
        })}\n\n`;
      let stopped = false;
      const stream = new ReadableStream<Uint8Array>({
        start: async (controller) => {
          const send = (text: string): void => {
            controller.enqueue(new TextEncoder().encode(text));
          };
          try {
            send(frame({ role: 'assistant', content: '' }));
            for (const [index, delta] of deltas.entries()) {
              await Bun.sleep(delay);
              if (stopped) return;
              send(frame({ content: delta }));
              if (script.errorAfter === index + 1) {
                await Bun.sleep(delay * 2);
                if (stopped) return;
                throw new Error(`mock stream failure after ${index + 1} deltas`);
              }
            }
            for (const [index, call] of toolCalls.entries()) {
              await Bun.sleep(delay);
              if (stopped) return;
              send(frame({ tool_calls: [{ index, id: call.id, function: { name: call.name } }] }));
              for (const fragment of call.args) {
                await Bun.sleep(delay);
                if (stopped) return;
                send(frame({ tool_calls: [{ index, function: { arguments: fragment } }] }));
              }
            }
            if (stopped) return;
            send(frame({}, toolCalls.length > 0 ? 'tool_calls' : 'stop'));
            if (script.usage !== undefined) send(usageFrame());
            send('data: [DONE]\n\n');
            controller.close();
          } catch (error) {
            controller.error(error);
          }
        },
        cancel() {
          stopped = true;
          log.disconnects += 1;
        },
      });
      return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });
    },
  });
  return {
    baseUrl: `http://127.0.0.1:${server.port}`,
    setScript: (model, script) => {
      scripts.set(model, script);
    },
    setEmbeddings: (model, vectors) => {
      embeddings.set(model, vectors);
    },
    requestCount: (model) => logs.get(model)?.count ?? 0,
    requestBody: (model, index) => {
      const body = logs.get(model)?.bodies[index];
      if (body === undefined) throw new Error(`no request body for ${model} at index ${index}`);
      return body;
    },
    disconnectCount: (model) => logs.get(model)?.disconnects ?? 0,
    stop: () => {
      server.stop(true);
    },
  };
}
