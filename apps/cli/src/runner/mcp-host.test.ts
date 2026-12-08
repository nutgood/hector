import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { McpServerConfig } from '../config';
import { createPathPolicy, createPathResolver } from '../paths';
import { createMcpHost, type McpHost } from './mcp-host';
import type { Outcome } from './outcome';

const FIXTURE = join(import.meta.dir, '..', 'test-fixtures', 'mcp-server.ts');
const RECONNECT = { minMs: 50, maxMs: 100 };

let root: string;
let workspace: string;
const hosts: McpHost[] = [];

beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'hector-mcp-host-')));
  workspace = join(root, 'workspace');
  await mkdir(workspace, { recursive: true });
});

afterEach(() => {
  for (const host of hosts.splice(0)) host.stop();
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

function fixtureServer(overrides: Partial<McpServerConfig> = {}): McpServerConfig {
  return { command: process.execPath, args: [FIXTURE], ...overrides };
}

async function startHost(
  servers: Record<string, McpServerConfig>,
  opts: { allowlist?: string[]; processEnv?: NodeJS.ProcessEnv } = {},
) {
  const home = join(root, 'home');
  const logs: string[] = [];
  const host = createMcpHost({
    servers,
    resolver: createPathResolver(createPathPolicy({ allowedDirs: [workspace], home, sandbox: true }), home),
    processEnv: opts.processEnv ?? { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: home, LANG: 'C' },
    envAllowlist: opts.allowlist ?? [],
    reconnect: RECONNECT,
    random: () => 0.5,
    log: (line) => logs.push(line),
    callTimeoutMs: 5000,
  });
  hosts.push(host);
  host.start();
  await host.ready();
  return { host, logs };
}

async function eventually(check: () => boolean, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('condition did not hold in time');
    await Bun.sleep(20);
  }
}

function call(host: McpHost, tool: string, input: unknown = {}, signal = new AbortController().signal) {
  return host.call('fixture', tool, input, signal);
}

function textOf(outcome: Outcome): string {
  if (!outcome.ok) throw new Error(`expected ok, got ${outcome.error.code}`);
  const value = outcome.value as { content: { text: string }[] };
  return value.content.map((part) => part.text).join('');
}

describe('mcp host over stdio', () => {
  test('lists the tools a server reports with their schemas', async () => {
    const { host } = await startHost({ fixture: fixtureServer() });
    const [server] = host.tools();
    expect(server?.server).toBe('fixture');
    expect(server?.tools.map((tool) => tool.name)).toEqual(['echo', 'fail', 'env', 'crash', 'hang']);
    expect(server?.tools[0]).toEqual({
      name: 'echo',
      description: 'Echo the text back',
      inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
    });
  });

  test('calls a tool and returns the server result, including isError results', async () => {
    const { host } = await startHost({ fixture: fixtureServer() });
    const echoed = await call(host, 'echo', { text: 'hi' });
    expect(textOf(echoed)).toBe('echo: hi');
    const failed = await call(host, 'fail');
    expect(failed).toMatchObject({ ok: true, value: { isError: true } });
    expect(textOf(failed)).toBe('the fail tool always fails');
  });

  test('rejects unknown servers and malformed input', async () => {
    const { host } = await startHost({ fixture: fixtureServer() });
    expect(await host.call('missing', 'echo', {}, new AbortController().signal)).toMatchObject({
      ok: false,
      error: { code: 'mcp_unknown_server' },
    });
    expect(await call(host, 'echo', 'not-an-object')).toMatchObject({ ok: false, error: { code: 'invalid_request' } });
  });

  test('scrubs the environment like exec and adds the server env', async () => {
    const { host } = await startHost(
      { fixture: fixtureServer({ env: { SERVER_ONLY: 'server-value', LEAKED_SECRET: 'from-server-env' } }) },
      {
        allowlist: ['ALLOWED_VAR'],
        processEnv: {
          PATH: process.env.PATH ?? '/usr/bin:/bin',
          HOME: '/home/x',
          LANG: 'C',
          LEAKED_SECRET: 'leak',
          OTHER_SECRET: 'leak-2',
          ALLOWED_VAR: 'allowed',
        },
      },
    );
    const read = async (name: string) => textOf(await call(host, 'env', { name }));
    expect(await read('OTHER_SECRET')).toBe('<unset>');
    expect(await read('ALLOWED_VAR')).toBe('allowed');
    expect(await read('SERVER_ONLY')).toBe('server-value');
    expect(await read('LEAKED_SECRET')).toBe('from-server-env');
    expect(await read('HOME')).toBe('/home/x');
  });

  test('restarts a crashed server with backoff and reports mcp_unavailable while it is down', async () => {
    const { host, logs } = await startHost({ fixture: fixtureServer() });
    expect(await call(host, 'crash')).toMatchObject({ ok: false, error: { code: 'mcp_unavailable' } });
    await eventually(() => host.tools().length === 0);
    expect(await call(host, 'echo', { text: 'x' })).toMatchObject({ ok: false, error: { code: 'mcp_unavailable' } });
    await eventually(() => host.tools().length === 1);
    expect(textOf(await call(host, 'echo', { text: 'again' }))).toBe('echo: again');
    expect(logs.filter((line) => line.includes('status=up'))).toHaveLength(2);
  });

  test('notifies listeners when the tool set changes', async () => {
    const { host } = await startHost({ fixture: fixtureServer() });
    let changes = 0;
    host.onChange(() => {
      changes += 1;
    });
    await call(host, 'crash');
    await eventually(() => changes >= 2 && host.tools().length === 1);
  });

  test('cancels an in-flight call when its signal aborts', async () => {
    const { host } = await startHost({ fixture: fixtureServer() });
    const controller = new AbortController();
    const pending = call(host, 'hang', {}, controller.signal);
    setTimeout(() => controller.abort(), 50);
    expect(await pending).toMatchObject({ ok: false, error: { code: 'cancelled' } });
    expect(textOf(await call(host, 'echo', { text: 'still up' }))).toBe('echo: still up');
  });

  test('times out a call that never answers', async () => {
    const { host } = await startHost({ fixture: fixtureServer() });
    const outcome = await Promise.race([call(host, 'hang'), Bun.sleep(8000).then(() => 'late' as const)]);
    expect(outcome).toMatchObject({ ok: false, error: { code: 'timeout' } });
  }, 15_000);

  test('refuses to start a server whose cwd is outside the allowed directories', async () => {
    const { host, logs } = await startHost({ fixture: fixtureServer({ cwd: root }) });
    expect(host.tools()).toEqual([]);
    expect(await call(host, 'echo', { text: 'x' })).toMatchObject({ ok: false, error: { code: 'mcp_unavailable' } });
    expect(logs).toContain('mcp server=fixture status=down reason=path_denied');
  });

  test('starts a server in a cwd inside the allowed directories', async () => {
    const nested = join(workspace, 'nested');
    await mkdir(nested, { recursive: true });
    const { host } = await startHost({ fixture: fixtureServer({ cwd: 'nested' }) });
    expect(host.tools()).toHaveLength(1);
  });

  test('a server that cannot be spawned stays down without failing the others', async () => {
    const { host, logs } = await startHost({
      broken: { command: join(root, 'does-not-exist') },
      fixture: fixtureServer(),
    });
    expect(host.tools().map((server) => server.server)).toEqual(['fixture']);
    expect(logs.some((line) => line.startsWith('mcp server=broken status=down'))).toBe(true);
  });
});
