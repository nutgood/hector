import type { RunnerMcpServer } from '@hector/protocol';
import type { McpServerConfig } from '../config';
import type { PathResolver } from '../paths';
import { backoffDelay, type ReconnectPolicy, sleep } from './backoff';
import { scrubbedEnv } from './exec';
import {
  McpCancelledError,
  McpRpcError,
  McpTimeoutError,
  type McpTool,
  McpUnavailableError,
  type StdioClient,
  startStdioClient,
} from './mcp-stdio';
import { failure, type Outcome, success } from './outcome';

const STABLE_UPTIME_MS = 30_000;

export interface McpHost {
  start(): void;
  ready(): Promise<void>;
  tools(): RunnerMcpServer[];
  call(server: string, tool: string, input: unknown, signal: AbortSignal): Promise<Outcome>;
  onChange(listener: () => void): () => void;
  stop(): void;
}

export interface McpHostOptions {
  servers: Record<string, McpServerConfig>;
  resolver: PathResolver;
  processEnv: NodeJS.ProcessEnv;
  envAllowlist: string[];
  reconnect: ReconnectPolicy;
  random: () => number;
  log(line: string): void;
  initTimeoutMs?: number;
  callTimeoutMs?: number;
}

interface ServerState {
  client: StdioClient | undefined;
  tools: McpTool[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function reasonOf(err: unknown): string {
  if (err instanceof McpRpcError) return `rpc_error:${err.code}`;
  if (err instanceof McpTimeoutError) return 'timeout';
  if (err instanceof McpUnavailableError) return 'exited';
  if (err instanceof Error && 'code' in err && typeof err.code === 'string') return err.code;
  return 'failed';
}

export function mcpFailure(err: unknown): Outcome {
  if (err instanceof McpCancelledError) return failure('cancelled', 'Request was cancelled');
  if (err instanceof McpTimeoutError) return failure('timeout', err.message);
  if (err instanceof McpUnavailableError) return failure('mcp_unavailable', 'MCP server is not running');
  if (err instanceof McpRpcError) return failure('mcp_error', err.message);
  return failure('internal', 'Request failed');
}

export function createMcpHost(opts: McpHostOptions): McpHost {
  const states = new Map<string, ServerState>();
  const listeners = new Set<() => void>();
  const stopController = new AbortController();
  const firstAttempts: Promise<void>[] = [];
  const notify = (): void => {
    for (const listener of listeners) listener();
  };

  async function connect(config: McpServerConfig, state: ServerState): Promise<StdioClient> {
    const cwd = await opts.resolver.existing(config.cwd ?? '.');
    const client = startStdioClient({
      command: config.command,
      args: config.args ?? [],
      cwd,
      env: { ...scrubbedEnv(opts.processEnv, opts.envAllowlist), ...config.env },
      ...(opts.initTimeoutMs === undefined ? {} : { initTimeoutMs: opts.initTimeoutMs }),
      ...(opts.callTimeoutMs === undefined ? {} : { callTimeoutMs: opts.callTimeoutMs }),
      onToolsChanged: () => {
        client.listTools().then(
          (tools) => {
            if (state.client !== client) return;
            state.tools = tools;
            notify();
          },
          () => undefined,
        );
      },
    });
    stopController.signal.addEventListener('abort', client.close, { once: true });
    try {
      await Promise.race([
        (async () => {
          await client.initialize();
          state.tools = await client.listTools();
        })(),
        client.exited.then(() => {
          throw new McpUnavailableError('MCP server exited during startup');
        }),
      ]);
    } catch (err) {
      client.close();
      throw err;
    }
    state.client = client;
    return client;
  }

  async function supervise(name: string, config: McpServerConfig, state: ServerState, settled: () => void) {
    let attempt = 0;
    while (!stopController.signal.aborted) {
      const startedAt = Date.now();
      try {
        const client = await connect(config, state);
        opts.log(`mcp server=${name} status=up tools=${state.tools.length}`);
        notify();
        settled();
        await client.exited;
        opts.log(`mcp server=${name} status=down reason=exited`);
      } catch (err) {
        opts.log(`mcp server=${name} status=down reason=${reasonOf(err)}`);
        settled();
      }
      state.client = undefined;
      state.tools = [];
      notify();
      if (stopController.signal.aborted) return;
      if (Date.now() - startedAt >= STABLE_UPTIME_MS) attempt = 0;
      const delay = backoffDelay(attempt, opts.reconnect, opts.random);
      attempt += 1;
      await sleep(delay, stopController.signal);
    }
  }

  return {
    start() {
      for (const [name, config] of Object.entries(opts.servers)) {
        const state: ServerState = { client: undefined, tools: [] };
        states.set(name, state);
        firstAttempts.push(
          new Promise<void>((resolve) => {
            void supervise(name, config, state, resolve);
          }),
        );
      }
    },
    ready: async () => {
      await Promise.all(firstAttempts);
    },
    tools() {
      return [...states.entries()]
        .filter(([, state]) => state.client !== undefined)
        .map(([server, state]) => ({ server, tools: state.tools }));
    },
    async call(server, tool, input, signal) {
      const state = states.get(server);
      if (state === undefined) return failure('mcp_unknown_server', 'MCP server is not configured');
      if (state.client === undefined) return failure('mcp_unavailable', 'MCP server is not running');
      if (input !== undefined && input !== null && !isRecord(input)) {
        return failure('invalid_request', 'MCP tool input must be an object');
      }
      try {
        return success(await state.client.callTool(tool, input ?? {}, signal));
      } catch (err) {
        return mcpFailure(err);
      }
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    stop() {
      stopController.abort();
      for (const state of states.values()) state.client?.close();
    },
  };
}
