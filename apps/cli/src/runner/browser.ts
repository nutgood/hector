import { existsSync, realpathSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { isBrowserMcpTool } from '@hector/protocol';
import { z } from 'zod';
import { guardBrowserInput } from './browser-url';
import { mcpFailure } from './mcp-host';
import { type McpTool, McpUnavailableError, type StdioClient, startStdioClient } from './mcp-stdio';
import { failure, type Outcome, success } from './outcome';

export const BROWSER_IDLE_MS = 30 * 60 * 1000;
const TERMINATE_GRACE_MS = 5_000;
const OUTPUT_MAX_BYTES = 50 * 1024 * 1024;
const BROWSER_ENV = [
  'PATH',
  'HOME',
  'LANG',
  'TMPDIR',
  'DISPLAY',
  'WAYLAND_DISPLAY',
  'XDG_RUNTIME_DIR',
  'DBUS_SESSION_BUS_ADDRESS',
  'PLAYWRIGHT_BROWSERS_PATH',
];
const SYSTEM_CHROME: Record<string, string[]> = {
  darwin: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'],
  linux: ['/opt/google/chrome/chrome'],
};

const UserId = z.uuid();

export const PLAYWRIGHT_MCP_ENV = 'HECTOR_PLAYWRIGHT_MCP';

export interface BrowserLauncher {
  command: string;
  args: string[];
  env?: Record<string, string>;
}

export interface BrowserLaunch {
  headless: boolean;
  executable?: string | undefined;
  systemChrome: boolean;
}

export interface BrowserInstanceInfo {
  userId: string;
  cdpPort: number;
  profileDir: string;
}

export interface BrowserHost {
  probe(): Promise<McpTool[]>;
  tools(): McpTool[];
  call(userId: string, tool: string, input: unknown, signal: AbortSignal): Promise<Outcome>;
  instances(): BrowserInstanceInfo[];
  retain(userId: string): (() => void) | undefined;
  stop(): Promise<void>;
}

export interface BrowserHostOptions {
  root: string;
  launch: BrowserLaunch;
  launcher: BrowserLauncher;
  processEnv: NodeJS.ProcessEnv;
  log(line: string): void;
  trustedOrigins?: string[];
  idleMs?: number;
  initTimeoutMs?: number;
  callTimeoutMs?: number;
}

interface Instance extends BrowserInstanceInfo {
  client: StdioClient;
  stopping: Promise<void> | undefined;
  active: number;
  idle: ReturnType<typeof setTimeout> | undefined;
}

export const BUNDLED_PLAYWRIGHT_MCP_CLI = join('playwright-mcp', 'node_modules', '@playwright', 'mcp', 'cli.js');

function realDir(execPath: string): string {
  try {
    return dirname(realpathSync(execPath));
  } catch {
    return dirname(execPath);
  }
}

export function bundledPlaywrightMcpCli(execPath = process.execPath): string | undefined {
  const cli = join(realDir(execPath), BUNDLED_PLAYWRIGHT_MCP_CLI);
  return existsSync(cli) ? cli : undefined;
}

function resolvedPlaywrightMcpCli(): string {
  try {
    return join(dirname(Bun.resolveSync('@playwright/mcp/package.json', import.meta.dir)), 'cli.js');
  } catch {
    throw new Error(`browser support needs @playwright/mcp installed next to hector or ${PLAYWRIGHT_MCP_ENV} set`);
  }
}

export function playwrightMcpLauncher(
  execPath = process.execPath,
  processEnv: NodeJS.ProcessEnv = process.env,
): BrowserLauncher {
  const cli = processEnv[PLAYWRIGHT_MCP_ENV] || bundledPlaywrightMcpCli(execPath) || resolvedPlaywrightMcpCli();
  // a compiled hector binary runs the script only when it acts as plain bun
  return { command: execPath, args: [cli], env: { BUN_BE_BUN: '1' } };
}

export function hasSystemChrome(platform: string = process.platform): boolean {
  return (SYSTEM_CHROME[platform] ?? []).some((path) => existsSync(path));
}

export function isValidUserId(userId: string): boolean {
  return UserId.safeParse(userId).success;
}

export function profileDirFor(root: string, userId: string): string {
  if (!isValidUserId(userId)) throw new Error('userId must be a uuid');
  return join(root, userId);
}

export function outputDirFor(root: string, userId: string): string {
  if (!isValidUserId(userId)) throw new Error('userId must be a uuid');
  return join(root, 'output', userId);
}

export function browserSelectionArgs(launch: BrowserLaunch): string[] {
  if (launch.executable !== undefined) return ['--browser', 'chromium', '--executable-path', launch.executable];
  return ['--browser', launch.systemChrome ? 'chrome' : 'chromium'];
}

export function instanceArgs(opts: {
  profileDir: string;
  outputDir: string;
  configPath: string;
  launch: BrowserLaunch;
}): string[] {
  return [
    '--user-data-dir',
    opts.profileDir,
    '--output-dir',
    opts.outputDir,
    '--output-max-size',
    String(OUTPUT_MAX_BYTES),
    '--config',
    opts.configPath,
    '--ignore-roots',
    '--idle-timeout',
    '0',
    ...browserSelectionArgs(opts.launch),
    ...(opts.launch.headless ? ['--headless'] : []),
  ];
}

export function launchConfig(cdpPort: number): unknown {
  return {
    browser: {
      launchOptions: { args: [`--remote-debugging-port=${cdpPort}`, '--remote-debugging-address=127.0.0.1'] },
    },
  };
}

export function browserEnv(processEnv: NodeJS.ProcessEnv): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of BROWSER_ENV) {
    const value = processEnv[name];
    if (value !== undefined) env[name] = value;
  }
  return env;
}

export function pickLocalPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      server.close(() => (port > 0 ? resolve(port) : reject(new Error('no local port available'))));
    });
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function initialized(client: StdioClient): Promise<void> {
  try {
    await Promise.race([
      client.initialize(),
      client.exited.then(() => {
        throw new McpUnavailableError('browser MCP server exited during startup');
      }),
    ]);
  } catch (err) {
    client.close();
    throw err;
  }
}

export function createBrowserHost(opts: BrowserHostOptions): BrowserHost {
  const idleMs = opts.idleMs ?? BROWSER_IDLE_MS;
  const running = new Map<string, Instance>();
  const starting = new Map<string, Promise<Instance>>();
  const stopping = new Map<string, Promise<void>>();
  let reported: McpTool[] = [];
  let stopped = false;

  const client = (args: string[], cwd: string): StdioClient =>
    startStdioClient({
      command: opts.launcher.command,
      args: [...opts.launcher.args, ...args],
      cwd,
      env: { ...browserEnv(opts.processEnv), ...opts.launcher.env },
      ...(opts.initTimeoutMs === undefined ? {} : { initTimeoutMs: opts.initTimeoutMs }),
      ...(opts.callTimeoutMs === undefined ? {} : { callTimeoutMs: opts.callTimeoutMs }),
    });

  function shutdown(instance: Instance, reason: string): Promise<void> {
    if (instance.stopping !== undefined) return instance.stopping;
    clearTimeout(instance.idle);
    if (running.get(instance.userId) === instance) running.delete(instance.userId);
    opts.log(`browser user=${instance.userId} status=down reason=${reason}`);
    const done = instance.client.terminate(TERMINATE_GRACE_MS).finally(() => {
      if (stopping.get(instance.userId) === done) stopping.delete(instance.userId);
    });
    instance.stopping = done;
    stopping.set(instance.userId, done);
    return done;
  }

  async function launch(userId: string): Promise<Instance> {
    const profileDir = profileDirFor(opts.root, userId);
    const outputDir = outputDirFor(opts.root, userId);
    const configPath = join(opts.root, 'launch', `${userId}.json`);
    await Promise.all(
      [profileDir, outputDir, dirname(configPath)].map((dir) => mkdir(dir, { recursive: true, mode: 0o700 })),
    );
    const cdpPort = await pickLocalPort();
    await writeFile(configPath, JSON.stringify(launchConfig(cdpPort)), { mode: 0o600 });
    const started = client(instanceArgs({ profileDir, outputDir, configPath, launch: opts.launch }), outputDir);
    await initialized(started);
    const instance: Instance = {
      userId,
      cdpPort,
      profileDir,
      client: started,
      stopping: undefined,
      active: 0,
      idle: undefined,
    };
    void started.exited.then(() => {
      clearTimeout(instance.idle);
      if (running.get(userId) !== instance) return;
      running.delete(userId);
      opts.log(`browser user=${userId} status=down reason=exited`);
    });
    opts.log(`browser user=${userId} status=up cdpPort=${cdpPort}`);
    return instance;
  }

  function instanceFor(userId: string): Promise<Instance> {
    const existing = running.get(userId);
    if (existing !== undefined) return Promise.resolve(existing);
    const pending = starting.get(userId);
    if (pending !== undefined) return pending;
    const next = Promise.resolve(stopping.get(userId))
      .then(() => launch(userId))
      .then(async (instance) => {
        if (stopped) {
          await instance.client.terminate(TERMINATE_GRACE_MS);
          throw new McpUnavailableError('runner is stopping');
        }
        running.set(userId, instance);
        return instance;
      })
      .finally(() => starting.delete(userId));
    starting.set(userId, next);
    return next;
  }

  function release(instance: Instance): void {
    instance.active -= 1;
    if (instance.active > 0 || running.get(instance.userId) !== instance) return;
    instance.idle = setTimeout(() => void shutdown(instance, 'idle'), idleMs);
  }

  return {
    async probe() {
      await mkdir(opts.root, { recursive: true, mode: 0o700 });
      const probe = client(['--isolated', '--headless', ...browserSelectionArgs(opts.launch)], opts.root);
      try {
        await initialized(probe);
        reported = (await probe.listTools()).filter((tool) => isBrowserMcpTool(tool.name));
        return reported;
      } finally {
        await probe.terminate(TERMINATE_GRACE_MS);
      }
    },
    tools: () => reported,
    async call(userId, tool, input, signal) {
      if (stopped) return failure('mcp_unavailable', 'Browser is not running');
      if (!isValidUserId(userId)) return failure('invalid_request', 'userId must be a uuid');
      if (!isBrowserMcpTool(tool)) return failure('mcp_unknown_tool', 'Browser tool is not available');
      if (input !== undefined && input !== null && !isRecord(input)) {
        return failure('invalid_request', 'Browser tool input must be an object');
      }
      const guarded = guardBrowserInput(tool, input ?? {}, opts.trustedOrigins ?? []);
      if (!guarded.ok) return guarded;
      let instance: Instance;
      try {
        instance = await instanceFor(userId);
      } catch (err) {
        opts.log(`browser user=${userId} status=down reason=launch_failed`);
        return mcpFailure(err);
      }
      clearTimeout(instance.idle);
      instance.active += 1;
      try {
        return success(await instance.client.callTool(tool, guarded.value, signal));
      } catch (err) {
        return mcpFailure(err);
      } finally {
        release(instance);
      }
    },
    instances: () => [...running.values()].map(({ userId, cdpPort, profileDir }) => ({ userId, cdpPort, profileDir })),
    retain(userId) {
      const instance = running.get(userId);
      if (instance === undefined) return undefined;
      clearTimeout(instance.idle);
      instance.active += 1;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        release(instance);
      };
    },
    async stop() {
      stopped = true;
      await Promise.allSettled([...starting.values()]);
      await Promise.all([...running.values()].map((instance) => shutdown(instance, 'stopped')));
      await Promise.allSettled([...stopping.values()]);
    },
  };
}
