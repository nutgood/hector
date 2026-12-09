import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ResolvedConfig } from '../config';
import type { BrowserHost } from './browser';
import { runRunner } from './loop';
import type { McpTool } from './mcp-stdio';

interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(err: unknown): void;
}

function deferred<T>(): Deferred<T> {
  const box = { resolve: (_value: T): void => undefined, reject: (_err: unknown): void => undefined };
  const promise = new Promise<T>((resolve, reject) => {
    box.resolve = resolve;
    box.reject = reject;
  });
  return { promise, resolve: box.resolve, reject: box.reject };
}

interface SocketEvent {
  code?: number;
}

type SocketListener = (event: SocketEvent) => void;

class FakeWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static instances: FakeWebSocket[] = [];
  readyState = FakeWebSocket.CONNECTING;
  sent: Record<string, unknown>[] = [];
  private readonly listeners = new Map<string, Set<SocketListener>>();

  constructor(_url: string, _opts?: unknown) {
    FakeWebSocket.instances.push(this);
    setTimeout(() => this.open(), 0);
  }

  addEventListener(type: string, listener: SocketListener): void {
    const set = this.listeners.get(type) ?? new Set<SocketListener>();
    set.add(listener);
    this.listeners.set(type, set);
  }

  emit(type: string, event: SocketEvent): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }

  open(): void {
    if (this.readyState !== FakeWebSocket.CONNECTING) return;
    this.readyState = FakeWebSocket.OPEN;
    this.emit('open', {});
  }

  send(data: string): void {
    if (this.readyState === FakeWebSocket.OPEN) this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }

  close(code = 1000): void {
    if (this.readyState === FakeWebSocket.CLOSED) return;
    this.readyState = FakeWebSocket.CLOSED;
    this.emit('close', { code });
  }

  frames(type: string): Record<string, unknown>[] {
    return this.sent.filter((frame) => frame.type === type);
  }
}

const BROWSER_TOOL: McpTool = { name: 'browser_navigate', description: 'navigate', inputSchema: {} };

function fakeHost(probe: Deferred<McpTool[]>): BrowserHost {
  let reported: McpTool[] = [];
  return {
    async probe() {
      const tools = await probe.promise;
      reported = tools;
      return tools;
    },
    tools: () => reported,
    call: async () => {
      throw new Error('the fake browser host is not called');
    },
    instances: () => [],
    retain: () => undefined,
    stop: async () => undefined,
  };
}

async function waitFor<T>(read: () => T | undefined, timeoutMs = 5_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error('condition did not hold in time');
    await Bun.sleep(10);
  }
}

const originalWebSocket = globalThis.WebSocket;

afterEach(async () => {
  globalThis.WebSocket = originalWebSocket;
  FakeWebSocket.instances = [];
});

async function startRunner(
  browser: BrowserHost,
  logs: string[],
): Promise<{ socket: FakeWebSocket; stop(): Promise<void> }> {
  const workspace = await mkdtemp(join(tmpdir(), 'hector-loop-test-'));
  const controller = new AbortController();
  const config: ResolvedConfig = {
    server: 'http://127.0.0.1:9',
    runnerId: crypto.randomUUID(),
    token: 'runner_test_token',
    allowedDirs: [workspace],
    capabilities: ['shell', 'fs'],
    models: [],
    mcp: {},
    env: [],
    browser: { enabled: true, headless: true },
  };
  globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
  const done = runRunner({
    config,
    configPath: join(workspace, 'runner.json'),
    sandbox: true,
    version: '9.9.9-test',
    platform: 'test-os',
    signal: controller.signal,
    log: (line) => logs.push(line),
    home: workspace,
    reconnect: { minMs: 50, maxMs: 100 },
    createBrowser: () => browser,
  });
  const socket = await waitFor(() => FakeWebSocket.instances[0]);
  return {
    socket,
    async stop() {
      controller.abort();
      await done.catch(() => undefined);
      await rm(workspace, { recursive: true, force: true });
    },
  };
}

describe('runRunner hello ordering', () => {
  test('hello is sent before the browser probe resolves and re-sent once the browser is ready', async () => {
    const logs: string[] = [];
    const probe = deferred<McpTool[]>();
    const runner = await startRunner(fakeHost(probe), logs);
    try {
      await waitFor(() => (runner.socket.frames('hello').length > 0 ? true : undefined));
      expect(runner.socket.frames('hello')).toHaveLength(1);
      expect(runner.socket.frames('hello')[0]).toMatchObject({
        type: 'hello',
        capabilities: ['shell', 'fs', 'browser'],
        mcp: [],
      });
      expect(logs.some((line) => line.startsWith('connected server='))).toBe(true);
      expect(logs.some((line) => line.startsWith('browser status='))).toBe(false);

      probe.resolve([BROWSER_TOOL]);
      await waitFor(() => (runner.socket.frames('hello').length > 1 ? true : undefined));
      expect(runner.socket.frames('hello')).toHaveLength(2);
      expect(runner.socket.frames('hello')[1]?.mcp).toEqual([{ server: 'browser', tools: [BROWSER_TOOL] }]);
      expect(logs).toContain('browser status=ready tools=1');
    } finally {
      await runner.stop();
    }
  });

  test('a failed browser probe reports no browser tools and sends no second hello', async () => {
    const logs: string[] = [];
    const probe = deferred<McpTool[]>();
    const runner = await startRunner(fakeHost(probe), logs);
    try {
      await waitFor(() => (runner.socket.frames('hello').length > 0 ? true : undefined));
      probe.reject(new Error('probe exploded'));
      await waitFor(() => logs.find((line) => line === 'browser status=down reason=probe_failed'));
      expect(runner.socket.frames('hello')).toHaveLength(1);
      expect(runner.socket.frames('hello')[0]?.mcp).toEqual([]);
    } finally {
      await runner.stop();
    }
  });
});
