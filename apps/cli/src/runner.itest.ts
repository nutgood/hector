import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeClock, systemClock } from '@hector/core';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import type { RunnerChunk, RunnerResult } from '@hector/protocol';
import { type RunningBroker, startBroker } from '../../../services/api/src/runners/broker';
import { type BrokerRequest, createBrokerClient } from '../../../services/api/src/runners/broker-client';
import { testApp, testDeps, testInternalToken } from '../../../services/api/src/test-helpers';
import { seedSession, seedUser } from '../../../services/api/src/test-seed';
import { type ResolvedConfig, readConfig } from './config';
import { pair } from './pair';
import { runRunner } from './runner/loop';

const TIMEOUT_MS = 60_000;

let tdb: TestDatabase;
let broker: RunningBroker;
let brokerPort = 0;
let api: ReturnType<typeof Bun.serve>;
let root: string;
let home: string;
let workspace: string;
let outside: string;
let config: ResolvedConfig;
let configPath: string;
let accessToken: string;
let stopRunner: AbortController;
let runnerDone: Promise<void>;
const logs: string[] = [];

const brokerClient = () => createBrokerClient({ url: `http://127.0.0.1:${brokerPort}`, token: testInternalToken });

async function eventually(check: () => boolean | Promise<boolean>, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('condition did not hold in time');
    await Bun.sleep(20);
  }
}

function brokerRunning(): RunningBroker {
  return startBroker({
    db: tdb.auth,
    clock: systemClock,
    logger: testDeps().deps.logger,
    internalToken: testInternalToken,
    port: brokerPort,
  });
}

function startRunnerLoop(): void {
  stopRunner = new AbortController();
  runnerDone = runRunner({
    config,
    configPath,
    sandbox: false,
    version: '9.9.9-test',
    platform: 'test-os',
    signal: stopRunner.signal,
    log: (line) => logs.push(line),
    home,
    processEnv: {
      PATH: process.env.PATH ?? '/usr/bin:/bin',
      HOME: home,
      LANG: 'C',
      LEAKED_SECRET: 'leak',
      ALLOWED_VAR: 'allowed',
    },
    reconnect: { minMs: 50, maxMs: 200 },
  });
}

async function call(request: BrokerRequest, opts: { signal?: AbortSignal } = {}) {
  const chunks: RunnerChunk[] = [];
  const result = await brokerClient().rpc(config.runnerId, request, {
    ...opts,
    onChunk: (chunk) => chunks.push(chunk),
  });
  return { result, chunks };
}

function output(chunks: RunnerChunk[], stream: 'stdout' | 'stderr'): string {
  return chunks
    .filter((chunk) => chunk.stream === stream)
    .map((chunk) => chunk.data)
    .join('');
}

function errorCode(result: RunnerResult): string | undefined {
  return result.ok ? undefined : result.error.code;
}

function okValue(result: RunnerResult): Record<string, unknown> {
  if (!result.ok || typeof result.value !== 'object' || result.value === null) throw new Error('expected an ok result');
  return Object.fromEntries(Object.entries(result.value));
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

beforeAll(async () => {
  tdb = await createTestDatabase();
  root = await realpath(await mkdtemp(join(tmpdir(), 'hector-cli-itest-')));
  home = join(root, 'home');
  outside = join(root, 'outside');
  await mkdir(home, { recursive: true });
  await mkdir(outside, { recursive: true });
  await writeFile(join(outside, 'secret.txt'), 'secret');
  configPath = join(home, '.config', 'hector', 'runner.json');

  broker = brokerRunning();
  brokerPort = broker.port;

  const ctx = testDeps({ clock: new FakeClock(), db: { app: tdb.app, auth: tdb.auth }, broker: brokerClient() });
  const app = testApp(ctx, { peer: '203.0.113.70' });
  api = Bun.serve({ port: 0, fetch: (req) => app.fetch(req) });
  const userId = await seedUser(tdb.auth, { role: 'member' });
  accessToken = (await seedSession(tdb.auth, { userId, now: ctx.clock.now() })).accessToken;
}, TIMEOUT_MS);

afterAll(async () => {
  stopRunner?.abort();
  await runnerDone?.catch(() => undefined);
  await broker.stop();
  await api.stop(true);
  await tdb.close();
  await rm(root, { recursive: true, force: true });
}, TIMEOUT_MS);

test(
  'pairing writes a 0600 config and the runner comes online with its allowed dirs',
  async () => {
    const printed: string[] = [];
    let approved: Promise<Response> | undefined;
    const paired = await pair({
      server: `http://127.0.0.1:${api.port}`,
      configPath,
      name: 'Itest Mac',
      platform: 'test-os',
      home,
      pollIntervalMs: 20,
      print: (text) => {
        printed.push(text);
        const code = /[0-9A-Z]{4}-[0-9A-Z]{4}/.exec(text)?.[0];
        if (code === undefined || approved !== undefined) return;
        approved = fetch(`http://127.0.0.1:${api.port}/api/v1/runners/pair/approve`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', Authorization: `Bearer ${accessToken}` },
          body: JSON.stringify({ userCode: code }),
        });
      },
    });
    expect((await approved)?.status).toBe(204);
    expect(printed.join('\n')).toContain('Approve this code in Hector → Settings → Runners');

    workspace = join(home, 'hector-workspace');
    expect((await stat(configPath)).mode & 0o777).toBe(0o600);
    expect((await stat(workspace)).isDirectory()).toBe(true);
    expect(JSON.parse(await readFile(configPath, 'utf8'))).toEqual({
      server: `http://127.0.0.1:${api.port}`,
      runnerId: paired.runnerId,
      token: paired.token,
      allowedDirs: [workspace],
      capabilities: ['shell', 'fs'],
      models: [],
      mcp: {},
      env: [],
    });

    config = {
      ...(await readConfig(configPath, { sandbox: false, home })),
      server: `http://127.0.0.1:${brokerPort}`,
      env: ['ALLOWED_VAR'],
    };
    startRunnerLoop();
    await eventually(() => broker.online().includes(config.runnerId));

    const list = await fetch(`http://127.0.0.1:${api.port}/api/v1/runners`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const body = (await list.json()) as { items: Record<string, unknown>[] };
    expect(body.items[0]).toMatchObject({
      id: config.runnerId,
      name: 'Itest Mac',
      version: '9.9.9-test',
      platform: 'test-os',
      capabilities: ['shell', 'fs'],
      allowedDirs: [workspace],
      online: true,
    });
  },
  TIMEOUT_MS,
);

test(
  'exec streams stdout and stderr in order and reports the exit code',
  async () => {
    const { result, chunks } = await call({
      type: 'exec',
      command: 'printf one; printf two >&2; exit 3',
      cwd: workspace,
    });
    expect(output(chunks, 'stdout')).toBe('one');
    expect(output(chunks, 'stderr')).toBe('two');
    expect(okValue(result)).toEqual({ exitCode: 3, signal: null, timedOut: false, truncated: false });
  },
  TIMEOUT_MS,
);

test(
  'exec runs through sh -c inside the requested cwd, relative paths included',
  async () => {
    await mkdir(join(workspace, 'proj'), { recursive: true });
    const { result, chunks } = await call({ type: 'exec', command: 'pwd; echo $0', cwd: 'proj' });
    expect(output(chunks, 'stdout').split('\n')).toEqual([join(workspace, 'proj'), 'sh', '']);
    expect(okValue(result).exitCode).toBe(0);
  },
  TIMEOUT_MS,
);

test(
  'exec env is scrubbed to PATH, HOME, LANG and the allowlist',
  async () => {
    const { chunks } = await call({
      type: 'exec',
      command: 'echo "leak=$(printenv LEAKED_SECRET) allowed=$(printenv ALLOWED_VAR) home=$HOME"',
      cwd: workspace,
      env: { LEAKED_SECRET: 'injected', ALLOWED_VAR: 'override' },
    });
    expect(output(chunks, 'stdout').trim()).toBe(`leak= allowed=override home=${home}`);
  },
  TIMEOUT_MS,
);

test(
  'exec output past 256 KiB is truncated with a marker',
  async () => {
    const { result, chunks } = await call({
      type: 'exec',
      command: "head -c 400000 /dev/zero | tr '\\0' a",
      cwd: workspace,
    });
    const stdout = output(chunks, 'stdout');
    expect(stdout.startsWith('a'.repeat(256 * 1024))).toBe(true);
    expect(stdout.slice(256 * 1024)).toContain('[output truncated');
    expect(Buffer.byteLength(stdout)).toBeLessThan(256 * 1024 + 200);
    expect(okValue(result)).toMatchObject({ exitCode: 0, truncated: true });
  },
  TIMEOUT_MS,
);

test(
  'a timeout kills the whole process group',
  async () => {
    const { result, chunks } = await call({
      type: 'exec',
      command: 'sleep 60 & echo $!; wait',
      cwd: workspace,
      timeoutMs: 400,
    });
    expect(okValue(result)).toMatchObject({ timedOut: true, exitCode: null, signal: 'SIGKILL' });
    const grandchild = Number(output(chunks, 'stdout').trim());
    expect(Number.isInteger(grandchild) && grandchild > 1).toBe(true);
    await eventually(() => !alive(grandchild));
  },
  TIMEOUT_MS,
);

test(
  'cancel kills the running process group',
  async () => {
    const controller = new AbortController();
    const seen: string[] = [];
    const pending = brokerClient().rpc(
      config.runnerId,
      { type: 'exec', command: 'sleep 60 & echo $!; wait', cwd: workspace },
      {
        signal: controller.signal,
        onChunk: (chunk) => {
          seen.push(chunk.data);
          controller.abort();
        },
      },
    );
    await expect(pending).rejects.toThrow();
    const grandchild = Number(seen.join('').trim());
    expect(grandchild).toBeGreaterThan(1);
    await eventually(() => !alive(grandchild));
    await eventually(() => logs.some((line) => line.includes('type=exec') && line.includes('status=error:cancelled')));
    expect(logs.some((line) => line.includes('type=cancel'))).toBe(true);
  },
  TIMEOUT_MS,
);

test(
  'fs write, append, read and list work inside the allowed dir',
  async () => {
    const target = join(workspace, 'notes', 'deep', 'a.txt');
    expect(
      (await call({ type: 'fs.write', path: 'notes/deep/a.txt', content: 'hello', mode: 'replace' })).result.ok,
    ).toBe(true);
    expect((await call({ type: 'fs.write', path: target, content: ' world', mode: 'append' })).result.ok).toBe(true);
    expect(await readFile(target, 'utf8')).toBe('hello world');

    const read = await call({ type: 'fs.read', path: target });
    expect(okValue(read.result)).toEqual({ content: 'hello world', size: 11 });

    const listing = await call({ type: 'fs.list', path: 'notes/deep' });
    expect(okValue(listing.result)).toEqual({ entries: [{ name: 'a.txt', type: 'file', size: 11 }], truncated: false });

    const root = await call({ type: 'fs.list', path: '~/hector-workspace' });
    expect(JSON.stringify(okValue(root.result).entries)).toContain('"notes"');
  },
  TIMEOUT_MS,
);

test(
  'fs rejects invalid modes, directories, large files and binary files',
  async () => {
    await writeFile(join(workspace, 'big.txt'), 'x'.repeat(1024 * 1024 + 1));
    await writeFile(join(workspace, 'bin.dat'), new Uint8Array([0xff, 0xfe, 0x00]));
    const cases: Record<string, [BrokerRequest, string]> = {
      'invalid mode': [{ type: 'fs.write', path: 'x.txt', content: 'x', mode: 'truncate' }, 'invalid_mode'],
      'read a directory': [{ type: 'fs.read', path: 'notes' }, 'is_directory'],
      'list a file': [{ type: 'fs.list', path: 'big.txt' }, 'not_directory'],
      'read too large': [{ type: 'fs.read', path: 'big.txt' }, 'too_large'],
      'read binary': [{ type: 'fs.read', path: 'bin.dat' }, 'not_text'],
      'read missing': [{ type: 'fs.read', path: 'missing.txt' }, 'not_found'],
    };
    for (const [name, [request, code]] of Object.entries(cases)) {
      expect({ name, code: errorCode((await call(request)).result) }).toEqual({ name, code });
    }
  },
  TIMEOUT_MS,
);

test(
  'denied paths are refused for exec, read, write and list and nothing is created',
  async () => {
    await symlink(outside, join(workspace, 'escape'));
    await writeFile(join(workspace, '.env'), 'TOKEN=1');
    const cases: Record<string, BrokerRequest> = {
      'read outside absolute': { type: 'fs.read', path: join(outside, 'secret.txt') },
      'read etc passwd': { type: 'fs.read', path: '/etc/passwd' },
      'read dot dot traversal': { type: 'fs.read', path: '../../outside/secret.txt' },
      'read through symlink escape': { type: 'fs.read', path: 'escape/secret.txt' },
      'read dotenv': { type: 'fs.read', path: '.env' },
      'list outside': { type: 'fs.list', path: outside },
      'list home ssh': { type: 'fs.list', path: '~/.ssh' },
      'write outside': { type: 'fs.write', path: join(outside, 'new.txt'), content: 'x', mode: 'replace' },
      'write through symlink escape': { type: 'fs.write', path: 'escape/new.txt', content: 'x', mode: 'replace' },
      'write dotenv': { type: 'fs.write', path: '.env.local', content: 'x', mode: 'replace' },
      'write nested outside': { type: 'fs.write', path: join(outside, 'a', 'b.txt'), content: 'x', mode: 'replace' },
      'exec cwd outside': { type: 'exec', command: 'touch pwned', cwd: outside },
      'exec cwd through symlink': { type: 'exec', command: 'touch pwned', cwd: 'escape' },
    };
    for (const [name, request] of Object.entries(cases)) {
      expect({ name, code: errorCode((await call(request)).result) }).toEqual({ name, code: 'path_denied' });
    }
    for (const path of [join(outside, 'new.txt'), join(outside, 'a'), join(outside, 'pwned')]) {
      expect(
        await stat(path).then(
          () => true,
          () => false,
        ),
      ).toBe(false);
    }
  },
  TIMEOUT_MS,
);

test(
  'mcp requests need the mcp capability and inference needs the models capability',
  async () => {
    const mcp = await call({ type: 'mcp.call', server: 's', tool: 't', input: {} });
    const infer = await call({ type: 'infer', method: 'POST', path: '/v1/chat/completions', headers: {}, body: '{}' });
    expect(mcp.result).toMatchObject({ ok: false, error: { code: 'capability_disabled' } });
    expect(infer.result).toMatchObject({ ok: false, error: { code: 'capability_disabled' } });
  },
  TIMEOUT_MS,
);

test(
  'the log has one line per request with id, type and duration and never the contents',
  async () => {
    const marker = 'very-secret-marker-9f3a';
    const { result } = await call({ type: 'fs.write', path: 'log-check.txt', content: marker, mode: 'replace' });
    const lines = logs.filter((line) => line.includes(`id=${result.id}`));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/type=fs\.write ms=\d+ status=ok$/);
    expect(logs.some((line) => line.includes(marker))).toBe(false);
    expect(logs.some((line) => line.includes('printf one'))).toBe(false);
  },
  TIMEOUT_MS,
);

test(
  'the runner reconnects after the broker restarts',
  async () => {
    await broker.stop();
    await eventually(() => logs.some((line) => line.includes('disconnected code=')));
    broker = brokerRunning();
    expect(broker.port).toBe(brokerPort);
    await eventually(() => broker.online().includes(config.runnerId));
    const { result, chunks } = await call({ type: 'exec', command: 'echo back', cwd: workspace });
    expect(output(chunks, 'stdout')).toBe('back\n');
    expect(okValue(result).exitCode).toBe(0);
  },
  TIMEOUT_MS,
);
