import { RunnerChunk, type RunnerRequest, RunnerResult } from '@hector/protocol';
import { z } from 'zod';

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

export type BrokerRequest = DistributiveOmit<Exclude<z.input<typeof RunnerRequest>, { type: 'cancel' }>, 'id' | 'v'>;

export interface RpcOptions {
  signal?: AbortSignal;
  onChunk?: (chunk: RunnerChunk) => void;
}

export interface BrokerClient {
  rpc(runnerId: string, request: BrokerRequest, opts?: RpcOptions): Promise<RunnerResult>;
  online(): Promise<Set<string>>;
  waitForOnline(runnerId: string, waitMs: number, signal?: AbortSignal): Promise<boolean>;
}

export class BrokerError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'BrokerError';
    this.code = code;
  }
}

const ONLINE_TIMEOUT_MS = 2000;
const StreamFrame = z.union([RunnerChunk, RunnerResult]);
const OnlineResponse = z.object({ runnerIds: z.array(z.string()) });
const OnlineFlag = z.object({ online: z.boolean() });
const ErrorResponse = z.object({ error: z.object({ code: z.string(), message: z.string() }) });

async function brokerError(res: Response): Promise<BrokerError> {
  const parsed = ErrorResponse.safeParse(await res.json().catch(() => null));
  if (parsed.success) return new BrokerError(parsed.data.error.code, parsed.data.error.message);
  return new BrokerError('broker_error', `broker responded ${res.status}`);
}

function unreachable(err: unknown, signal: AbortSignal | undefined): never {
  if (signal?.aborted) throw err;
  throw new BrokerError('runner_unavailable', 'Broker is unreachable');
}

async function readResult(body: ReadableStream<Uint8Array>, opts: RpcOptions): Promise<RunnerResult> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newline = buffer.indexOf('\n');
    while (newline >= 0) {
      const frame = StreamFrame.parse(JSON.parse(buffer.slice(0, newline)));
      buffer = buffer.slice(newline + 1);
      if (frame.type === 'result') {
        await reader.cancel();
        return frame;
      }
      opts.onChunk?.(frame);
      newline = buffer.indexOf('\n');
    }
  }
  throw new BrokerError('runner_unavailable', 'Broker stream ended without a result');
}

export function createBrokerClient(opts: { url: string; token: string }): BrokerClient {
  const authorization = `Bearer ${opts.token}`;
  return {
    async rpc(runnerId, request, rpcOpts = {}) {
      const res = await fetch(`${opts.url}/internal/rpc`, {
        method: 'POST',
        headers: { authorization, 'content-type': 'application/json' },
        body: JSON.stringify({ runnerId, request: { ...request, v: 1, id: crypto.randomUUID() } }),
        signal: rpcOpts.signal,
      }).catch((err: unknown) => unreachable(err, rpcOpts.signal));
      if (!res.ok || res.body === null) throw await brokerError(res);
      try {
        return await readResult(res.body, rpcOpts);
      } catch (err) {
        if (err instanceof BrokerError) throw err;
        return unreachable(err, rpcOpts.signal);
      }
    },
    async online() {
      const res = await fetch(`${opts.url}/internal/runners/online`, {
        headers: { authorization },
        signal: AbortSignal.timeout(ONLINE_TIMEOUT_MS),
      });
      if (!res.ok) throw await brokerError(res);
      return new Set(OnlineResponse.parse(await res.json()).runnerIds);
    },
    async waitForOnline(runnerId, waitMs, signal) {
      const timeout = AbortSignal.timeout(waitMs + ONLINE_TIMEOUT_MS);
      const res = await fetch(`${opts.url}/internal/runners/${runnerId}/online?waitMs=${waitMs}`, {
        headers: { authorization },
        signal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]),
      }).catch((err: unknown) => unreachable(err, signal));
      if (!res.ok) throw await brokerError(res);
      return OnlineFlag.parse(await res.json()).online;
    },
  };
}
