import { InferHead, type RunnerChunk } from '@hector/protocol';
import type { Deps } from '../deps';
import { BrokerError } from './broker-client';

const BODYLESS_STATUSES = new Set([204, 205, 304]);

async function inferRequest(input: Parameters<typeof fetch>[0], init: RequestInit | undefined) {
  const request = input instanceof Request ? new Request(input, init) : new Request(input.toString(), init);
  const url = new URL(request.url);
  const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
  return {
    signal: request.signal,
    infer: {
      type: 'infer' as const,
      method: request.method,
      path: `${url.pathname}${url.search}`,
      headers: Object.fromEntries(request.headers),
      body: hasBody ? await request.text() : '',
    },
  };
}

export function runnerFetch(deps: Pick<Deps, 'broker'>, runnerId: string): typeof fetch {
  const tunnel = async (input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
    const { signal, infer } = await inferRequest(input, init);
    const controller = new AbortController();
    const abort = (): void => controller.abort();
    if (signal.aborted) abort();
    signal.addEventListener('abort', abort, { once: true });

    return new Promise<Response>((resolve, reject) => {
      let bodyController: ReadableStreamDefaultController<Uint8Array> | undefined;
      let open = true;
      let headSent = false;
      const body = new ReadableStream<Uint8Array>({
        start(streamController) {
          bodyController = streamController;
        },
        cancel() {
          open = false;
          abort();
        },
      });

      const fail = (error: unknown): void => {
        if (headSent) {
          if (open) bodyController?.error(error);
          open = false;
        } else {
          reject(error);
        }
      };

      const onHead = (chunk: RunnerChunk): void => {
        try {
          const head = InferHead.parse(JSON.parse(chunk.data));
          headSent = true;
          resolve(
            new Response(BODYLESS_STATUSES.has(head.status) ? null : body, {
              status: head.status,
              headers: head.headers,
            }),
          );
        } catch (error) {
          abort();
          reject(error);
        }
      };

      const onChunk = (chunk: RunnerChunk): void => {
        if (chunk.stream === 'head') {
          if (!headSent) onHead(chunk);
        } else if (chunk.stream === 'body' && open) {
          bodyController?.enqueue(Buffer.from(chunk.data, 'base64'));
        }
      };

      deps.broker.rpc(runnerId, infer, { signal: controller.signal, onChunk }).then(
        (result) => {
          if (!result.ok) return fail(new BrokerError(result.error.code, result.error.message));
          if (headSent && open) bodyController?.close();
          open = false;
        },
        (error: unknown) => fail(error),
      );
    });
  };
  return Object.assign(tunnel, { preconnect: () => undefined });
}
