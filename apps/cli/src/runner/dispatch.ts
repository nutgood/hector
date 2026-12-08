import { BrowserCapability, BrowserMcpServer, RunnerRequest } from '@hector/protocol';
import { PathError, type PathResolver } from '../paths';
import type { BrowserHost } from './browser';
import { runLive, sendInput } from './browser-live';
import { runExec } from './exec';
import { fsList, fsRead, fsReadBase64, fsWrite } from './fs';
import { type Fetcher, type ModelEndpoint, runInfer } from './infer';
import type { McpHost } from './mcp-host';
import { failure, type Outcome } from './outcome';

export const MAX_FRAME_BYTES = 1024 * 1024;
const MAX_IN_FLIGHT = 16;

export interface DispatcherDeps {
  resolver: PathResolver;
  capabilities: string[];
  envAllowlist: string[];
  processEnv: NodeJS.ProcessEnv;
  models?: ModelEndpoint[];
  modelsApiKey?: string | undefined;
  fetcher?: Fetcher;
  mcp?: McpHost;
  browser?: BrowserHost;
  log(line: string): void;
  now?: () => number;
}

export interface Dispatcher {
  handle(frame: unknown, send: (frame: unknown) => void): Promise<void>;
  abortAll(): void;
}

function errnoCode(err: unknown): string | undefined {
  if (typeof err === 'object' && err !== null && 'code' in err && typeof err.code === 'string') return err.code;
  return undefined;
}

function toFailure(err: unknown): Outcome {
  if (err instanceof PathError) return failure(err.code, err.message);
  const errno = errnoCode(err);
  if (errno !== undefined) return failure('io_error', `Filesystem operation failed (${errno})`);
  return failure('internal', 'Request failed');
}

function requestIdOf(frame: unknown): { id: string; type: string } | undefined {
  if (typeof frame !== 'object' || frame === null) return undefined;
  const id = 'id' in frame ? frame.id : undefined;
  const type = 'type' in frame ? frame.type : undefined;
  if (typeof id !== 'string' || id === '') return undefined;
  return { id, type: typeof type === 'string' ? type : 'unknown' };
}

function statusOf(outcome: Outcome): string {
  return outcome.ok ? 'ok' : `error:${outcome.error.code}`;
}

export function createDispatcher(deps: DispatcherDeps): Dispatcher {
  const now = deps.now ?? Date.now;
  const active = new Map<string, AbortController>();

  const requires = (capability: string): Outcome | undefined =>
    deps.capabilities.includes(capability)
      ? undefined
      : failure('capability_disabled', `Capability ${capability} is disabled`);

  async function callBrowser(
    request: Extract<RunnerRequest, { type: 'mcp.call' }>,
    signal: AbortSignal,
  ): Promise<Outcome> {
    const disabled = requires(BrowserCapability.value);
    if (disabled !== undefined) return disabled;
    if (deps.browser === undefined) return failure('mcp_unavailable', 'Browser is not configured');
    if (request.userId === undefined) return failure('invalid_request', 'Browser calls need a userId');
    return deps.browser.call(request.userId, request.tool, request.input, signal);
  }

  function browserHost(): BrowserHost | Outcome {
    const disabled = requires(BrowserCapability.value);
    if (disabled !== undefined) return disabled;
    return deps.browser ?? failure('browser_not_running', 'Browser is not configured');
  }

  async function execute(
    request: Exclude<RunnerRequest, { type: 'cancel' }>,
    signal: AbortSignal,
    send: (frame: unknown) => void,
  ): Promise<Outcome> {
    switch (request.type) {
      case 'exec':
        return (
          requires('shell') ??
          runExec(request, {
            resolver: deps.resolver,
            processEnv: deps.processEnv,
            envAllowlist: deps.envAllowlist,
            signal,
            sendChunk: (stream, data) => send({ v: 1, type: 'chunk', id: request.id, stream, data }),
          })
        );
      case 'fs.read':
        if (request.encoding === 'base64') {
          return (
            requires('fs') ??
            fsReadBase64(deps.resolver, request.path, (data) =>
              send({ v: 1, type: 'chunk', id: request.id, stream: 'body', data }),
            )
          );
        }
        return requires('fs') ?? fsRead(deps.resolver, request.path);
      case 'fs.write':
        return requires('fs') ?? fsWrite(deps.resolver, request.path, request.content, request.mode);
      case 'fs.list':
        return requires('fs') ?? fsList(deps.resolver, request.path);
      case 'mcp.call':
        if (request.server === BrowserMcpServer.value) return callBrowser(request, signal);
        return (
          requires('mcp') ??
          deps.mcp?.call(request.server, request.tool, request.input, signal) ??
          failure('mcp_unavailable', 'MCP is not configured')
        );
      case 'browser.live': {
        const host = browserHost();
        if ('ok' in host) return host;
        return runLive({
          host,
          userId: request.userId,
          signal,
          sendFrame: (data, meta) => send({ v: 1, type: 'chunk', id: request.id, stream: 'frame', data, meta }),
        });
      }
      case 'browser.input': {
        const host = browserHost();
        if ('ok' in host) return host;
        return sendInput(host, request.userId, request.event);
      }
      case 'infer':
        return (
          requires('models') ??
          runInfer(request, {
            models: deps.models ?? [],
            apiKey: deps.modelsApiKey,
            fetcher: deps.fetcher ?? ((url, init) => fetch(url, init)),
            signal,
            sendChunk: (stream, data) => send({ v: 1, type: 'chunk', id: request.id, stream, data }),
          })
        );
    }
  }

  function sendResult(id: string, outcome: Outcome, send: (frame: unknown) => void): Outcome {
    const frame = { v: 1, type: 'result', id, ...outcome };
    if (Buffer.byteLength(JSON.stringify(frame)) <= MAX_FRAME_BYTES) {
      send(frame);
      return outcome;
    }
    const tooLarge = failure('result_too_large', 'Result exceeds the 1 MiB frame limit');
    send({ v: 1, type: 'result', id, ...tooLarge });
    return tooLarge;
  }

  async function serve(
    request: Exclude<RunnerRequest, { type: 'cancel' }>,
    send: (frame: unknown) => void,
  ): Promise<void> {
    const started = now();
    const controller = new AbortController();
    active.set(request.id, controller);
    let outcome: Outcome;
    try {
      outcome = await execute(request, controller.signal, send);
    } catch (err) {
      outcome = toFailure(err);
    } finally {
      active.delete(request.id);
    }
    const sent = sendResult(request.id, outcome, send);
    deps.log(`request id=${request.id} type=${request.type} ms=${now() - started} status=${statusOf(sent)}`);
  }

  return {
    abortAll() {
      for (const controller of active.values()) controller.abort();
    },
    async handle(frame, send) {
      if (typeof frame === 'object' && frame !== null && 'type' in frame && frame.type === 'ping') {
        send({ v: 1, type: 'pong' });
        return;
      }
      const parsed = RunnerRequest.safeParse(frame);
      if (!parsed.success) {
        const identity = requestIdOf(frame);
        if (identity === undefined) return;
        const sent = sendResult(identity.id, failure('invalid_request', 'Request is not valid'), send);
        deps.log(`request id=${identity.id} type=${identity.type} ms=0 status=${statusOf(sent)}`);
        return;
      }
      const request = parsed.data;
      if (request.type === 'cancel') {
        active.get(request.targetId)?.abort();
        deps.log(`request id=${request.id} type=cancel ms=0 status=ok`);
        return;
      }
      if (active.size >= MAX_IN_FLIGHT) {
        const sent = sendResult(request.id, failure('busy', 'Too many requests in flight'), send);
        deps.log(`request id=${request.id} type=${request.type} ms=0 status=${statusOf(sent)}`);
        return;
      }
      await serve(request, send);
    },
  };
}
