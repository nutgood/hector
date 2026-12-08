import { spawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { z } from 'zod';
import { VERSION } from '../version';
import { killGroup } from './exec';

const PROTOCOL_VERSION = '2025-06-18';
const MAX_LINE_BYTES = 8 * 1024 * 1024;
const MAX_LIST_PAGES = 20;
const DEFAULT_INIT_TIMEOUT_MS = 30_000;
const DEFAULT_CALL_TIMEOUT_MS = 120_000;
const METHOD_NOT_FOUND = -32601;

export interface McpTool {
  name: string;
  description: string;
  inputSchema: unknown;
}

export class McpUnavailableError extends Error {
  constructor(message = 'MCP server is not running') {
    super(message);
    this.name = 'McpUnavailableError';
  }
}

export class McpRpcError extends Error {
  readonly code: number;

  constructor(code: number, message: string) {
    super(message);
    this.name = 'McpRpcError';
    this.code = code;
  }
}

export class McpTimeoutError extends Error {
  constructor() {
    super('MCP server did not answer in time');
    this.name = 'McpTimeoutError';
  }
}

export class McpCancelledError extends Error {
  constructor() {
    super('Request was cancelled');
    this.name = 'McpCancelledError';
  }
}

export interface StdioClientOptions {
  command: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  initTimeoutMs?: number;
  callTimeoutMs?: number;
  onToolsChanged?: () => void;
}

export interface StdioClient {
  readonly exited: Promise<void>;
  initialize(): Promise<void>;
  listTools(): Promise<McpTool[]>;
  callTool(name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<unknown>;
  close(): void;
  terminate(graceMs: number): Promise<void>;
}

const ToolsPage = z.object({
  tools: z.array(z.object({ name: z.string(), description: z.string().optional(), inputSchema: z.unknown() })),
  nextCursor: z.string().optional(),
});

const Incoming = z.object({
  id: z.union([z.string(), z.number()]).optional(),
  method: z.string().optional(),
  result: z.unknown().optional(),
  error: z.object({ code: z.number(), message: z.string() }).optional(),
});

interface Pending {
  resolve(value: unknown): void;
  reject(error: Error): void;
}

export function startStdioClient(opts: StdioClientOptions): StdioClient {
  const child = spawn(opts.command, opts.args, {
    cwd: opts.cwd,
    env: opts.env,
    detached: true,
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const pending = new Map<number, Pending>();
  const decoder = new StringDecoder('utf8');
  let buffer = '';
  let nextId = 1;
  let closed = false;
  let resolveExited: () => void = () => undefined;
  const exited = new Promise<void>((resolve) => {
    resolveExited = resolve;
  });

  const write = (message: Record<string, unknown>): void => {
    if (closed) return;
    child.stdin?.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  };

  const shutdown = (): void => {
    if (closed) return;
    closed = true;
    killGroup(child.pid);
    const failed = [...pending.values()];
    pending.clear();
    for (const entry of failed) entry.reject(new McpUnavailableError());
    resolveExited();
  };

  const handleLine = (line: string): void => {
    if (line.trim() === '') return;
    let json: unknown;
    try {
      json = JSON.parse(line);
    } catch {
      return;
    }
    const parsed = Incoming.safeParse(json);
    if (!parsed.success) return;
    const message = parsed.data;
    if (message.method !== undefined) {
      if (message.id !== undefined) {
        if (message.method === 'ping') write({ id: message.id, result: {} });
        else write({ id: message.id, error: { code: METHOD_NOT_FOUND, message: 'Method not supported' } });
      } else if (message.method === 'notifications/tools/list_changed') {
        opts.onToolsChanged?.();
      }
      return;
    }
    if (typeof message.id !== 'number') return;
    const entry = pending.get(message.id);
    if (entry === undefined) return;
    pending.delete(message.id);
    if (message.error !== undefined) entry.reject(new McpRpcError(message.error.code, message.error.message));
    else entry.resolve(message.result);
  };

  child.stdout?.on('data', (data: Buffer) => {
    buffer += decoder.write(data);
    let newline = buffer.indexOf('\n');
    while (newline >= 0) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      handleLine(line);
      newline = buffer.indexOf('\n');
    }
    if (buffer.length > MAX_LINE_BYTES) shutdown();
  });
  child.stdin?.on('error', shutdown);
  child.on('error', shutdown);
  child.on('exit', shutdown);
  child.on('close', shutdown);

  function request(
    method: string,
    params: unknown,
    limits: { timeoutMs: number; signal?: AbortSignal },
  ): Promise<unknown> {
    if (closed) return Promise.reject(new McpUnavailableError());
    if (limits.signal?.aborted) return Promise.reject(new McpCancelledError());
    const id = nextId;
    nextId += 1;
    return new Promise<unknown>((resolve, reject) => {
      const settle = (action: () => void): void => {
        clearTimeout(timer);
        limits.signal?.removeEventListener('abort', onAbort);
        pending.delete(id);
        action();
      };
      const onAbort = (): void => {
        settle(() => {
          write({ method: 'notifications/cancelled', params: { requestId: id, reason: 'cancelled' } });
          reject(new McpCancelledError());
        });
      };
      const timer = setTimeout(() => {
        settle(() => {
          write({ method: 'notifications/cancelled', params: { requestId: id, reason: 'timeout' } });
          reject(new McpTimeoutError());
        });
      }, limits.timeoutMs);
      pending.set(id, {
        resolve: (value) => settle(() => resolve(value)),
        reject: (error) => settle(() => reject(error)),
      });
      limits.signal?.addEventListener('abort', onAbort, { once: true });
      write({ id, method, params });
    });
  }

  const initTimeoutMs = opts.initTimeoutMs ?? DEFAULT_INIT_TIMEOUT_MS;
  const callTimeoutMs = opts.callTimeoutMs ?? DEFAULT_CALL_TIMEOUT_MS;

  return {
    exited,
    async initialize() {
      await request(
        'initialize',
        {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: {},
          clientInfo: { name: 'hector-runner', version: VERSION },
        },
        { timeoutMs: initTimeoutMs },
      );
      write({ method: 'notifications/initialized' });
    },
    async listTools() {
      const tools: McpTool[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < MAX_LIST_PAGES; page += 1) {
        const result = ToolsPage.parse(
          await request('tools/list', cursor === undefined ? {} : { cursor }, { timeoutMs: initTimeoutMs }),
        );
        for (const tool of result.tools) {
          tools.push({ name: tool.name, description: tool.description ?? '', inputSchema: tool.inputSchema });
        }
        cursor = result.nextCursor;
        if (cursor === undefined) break;
      }
      return tools;
    },
    callTool(name, args, signal) {
      return request('tools/call', { name, arguments: args }, { timeoutMs: callTimeoutMs, signal });
    },
    close: shutdown,
    async terminate(graceMs) {
      if (closed) return;
      child.stdin?.end();
      const timer = setTimeout(shutdown, graceMs);
      await exited;
      clearTimeout(timer);
    },
  };
}
