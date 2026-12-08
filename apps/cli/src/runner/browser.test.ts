import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { browserInstallCommand } from '../browser';
import { effectiveCapabilities, RunnerConfig } from '../config';
import { createPathPolicy, createPathResolver } from '../paths';
import {
  type BrowserHost,
  type BrowserLaunch,
  BUNDLED_PLAYWRIGHT_MCP_CLI,
  browserEnv,
  browserSelectionArgs,
  bundledPlaywrightMcpCli,
  createBrowserHost,
  instanceArgs,
  isValidUserId,
  launchConfig,
  outputDirFor,
  PLAYWRIGHT_MCP_ENV,
  pickLocalPort,
  playwrightMcpLauncher,
  profileDirFor,
} from './browser';
import { createDispatcher } from './dispatch';
import { browserRoot } from './loop';
import { success } from './outcome';

const USER = '3f1c2b7a-8d4e-4f6a-9b1c-2d3e4f5a6b70';

describe('userId validation', () => {
  const cases: Record<string, [string, boolean]> = {
    'a v4 uuid': [USER, true],
    'an empty string': ['', false],
    'a path traversal': ['../../etc', false],
    'a nested path': [`${USER}/x`, false],
    'a uuid with a trailing slash': [`${USER}/`, false],
    'an absolute path': ['/tmp/profile', false],
    'a plain name': ['alice', false],
  };
  for (const [name, [userId, valid]] of Object.entries(cases)) {
    test(`${name} is ${valid ? 'accepted' : 'rejected'}`, () => {
      expect(isValidUserId(userId)).toBe(valid);
      if (valid) expect(profileDirFor('/data/browser', userId)).toBe(join('/data/browser', userId));
      else expect(() => profileDirFor('/data/browser', userId)).toThrow('userId must be a uuid');
    });
  }
});

describe('browser launch arguments', () => {
  const cases: Record<string, [BrowserLaunch, string[]]> = {
    'system Chrome when present': [{ headless: false, systemChrome: true }, ['--browser', 'chrome']],
    "Playwright's Chromium otherwise": [{ headless: false, systemChrome: false }, ['--browser', 'chromium']],
    'a configured executable wins': [
      { headless: false, systemChrome: true, executable: '/opt/chromium/chrome' },
      ['--browser', 'chromium', '--executable-path', '/opt/chromium/chrome'],
    ],
  };
  for (const [name, [launch, expected]] of Object.entries(cases)) {
    test(name, () => {
      expect(browserSelectionArgs(launch)).toEqual(expected);
    });
  }

  test('an instance gets its profile, output dir, launch config and headless flag', () => {
    const args = instanceArgs({
      profileDir: `/data/browser/${USER}`,
      outputDir: `/data/browser/output/${USER}`,
      configPath: `/data/browser/launch/${USER}.json`,
      launch: { headless: true, systemChrome: false },
    });
    expect(args).toEqual([
      '--user-data-dir',
      `/data/browser/${USER}`,
      '--output-dir',
      `/data/browser/output/${USER}`,
      '--output-max-size',
      String(50 * 1024 * 1024),
      '--config',
      `/data/browser/launch/${USER}.json`,
      '--ignore-roots',
      '--idle-timeout',
      '0',
      '--browser',
      'chromium',
      '--headless',
    ]);
    expect(
      instanceArgs({
        profileDir: 'p',
        outputDir: 'o',
        configPath: 'c',
        launch: { headless: false, systemChrome: false },
      }),
    ).not.toContain('--headless');
  });

  test('the launch config binds remote debugging to localhost on the chosen port', () => {
    expect(launchConfig(9333)).toEqual({
      browser: { launchOptions: { args: ['--remote-debugging-port=9333', '--remote-debugging-address=127.0.0.1'] } },
    });
  });

  test('picked ports are free localhost ports', async () => {
    const port = await pickLocalPort();
    expect(port).toBeGreaterThan(0);
    expect(port).toBeLessThan(65_536);
  });

  test('the browser env keeps display and Playwright variables but drops secrets', () => {
    expect(
      browserEnv({ PATH: '/bin', HOME: '/h', DISPLAY: ':0', PLAYWRIGHT_BROWSERS_PATH: '/pw', AWS_SECRET: 's' }),
    ).toEqual({ PATH: '/bin', HOME: '/h', DISPLAY: ':0', PLAYWRIGHT_BROWSERS_PATH: '/pw' });
  });

  test('the launcher runs the package CLI and install uses its install-browser command', () => {
    const launcher = playwrightMcpLauncher('/usr/bin/bun', {});
    expect(launcher.command).toBe('/usr/bin/bun');
    expect(launcher.args[0]).toEndWith(join('@playwright', 'mcp', 'cli.js'));
    expect(launcher.env).toEqual({ BUN_BE_BUN: '1' });
    expect(browserInstallCommand(launcher)).toEqual([
      ...[launcher.command, ...launcher.args],
      'install-browser',
      'chromium',
    ]);
  });

  describe('the package bundled next to the binary', () => {
    let dir: string;
    let binary: string;
    let bundled: string;

    beforeAll(async () => {
      dir = await realpath(await mkdtemp(join(tmpdir(), 'hector-bundled-mcp-')));
      binary = join(dir, 'hector');
      bundled = join(dir, BUNDLED_PLAYWRIGHT_MCP_CLI);
      await mkdir(dirname(bundled), { recursive: true });
      await writeFile(bundled, '');
    });

    afterAll(async () => {
      await rm(dir, { recursive: true, force: true });
    });

    test('is found beside the binary and run as plain bun', () => {
      expect(bundledPlaywrightMcpCli(binary)).toBe(bundled);
      expect(playwrightMcpLauncher(binary, {})).toEqual({
        command: binary,
        args: [bundled],
        env: { BUN_BE_BUN: '1' },
      });
    });

    test('is found through a symlink to the binary', async () => {
      const elsewhere = await mkdtemp(join(tmpdir(), 'hector-bundled-link-'));
      await writeFile(binary, '');
      const link = join(elsewhere, 'hector');
      await symlink(binary, link);
      expect(bundledPlaywrightMcpCli(link)).toBe(bundled);
      await rm(elsewhere, { recursive: true, force: true });
    });

    test('loses to the environment override', () => {
      const override = '/opt/other/cli.js';
      expect(playwrightMcpLauncher(binary, { [PLAYWRIGHT_MCP_ENV]: override }).args).toEqual([override]);
    });

    test('is absent next to a binary without it', () => {
      expect(bundledPlaywrightMcpCli(join(tmpdir(), 'no-such-hector-dir', 'hector'))).toBeUndefined();
    });
  });

  test('a packaged hector finds the Playwright MCP CLI through the environment', () => {
    const cli = '/opt/hector/playwright-mcp/node_modules/@playwright/mcp/cli.js';
    const launcher = playwrightMcpLauncher('/usr/local/bin/hector', { [PLAYWRIGHT_MCP_ENV]: cli });
    expect(launcher).toEqual({ command: '/usr/local/bin/hector', args: [cli], env: { BUN_BE_BUN: '1' } });
  });
});

describe('browser profile location', () => {
  const config = RunnerConfig.parse({
    server: 'https://h.example',
    runnerId: '7c0d4e6a-35a1-4b8e-9b6f-0f5a2c1d9e01',
    token: 't',
    capabilities: [],
    browser: { enabled: true },
  });

  test('personal runners keep profiles next to the runner config', () => {
    expect(
      browserRoot({
        config: { ...config, allowedDirs: ['/w'] },
        configPath: '/h/.config/hector/runner.json',
        sandbox: false,
      }),
    ).toBe('/h/.config/hector/browser');
  });

  test("sandbox runners keep the profile on the thread's workspace", () => {
    expect(
      browserRoot({ config: { ...config, allowedDirs: ['/workspace'] }, configPath: '/c.json', sandbox: true }),
    ).toBe('/workspace/.hector/browser');
  });
});

describe('browser config', () => {
  const base = {
    server: 'https://h.example',
    runnerId: '7c0d4e6a-35a1-4b8e-9b6f-0f5a2c1d9e01',
    token: 't',
    capabilities: ['shell'],
  };

  test('enabling the browser advertises the capability once', () => {
    expect(
      effectiveCapabilities({ capabilities: ['shell', 'browser'], models: [], browser: { enabled: true } }),
    ).toEqual(['shell', 'browser']);
    expect(
      effectiveCapabilities({ capabilities: ['shell', 'browser'], models: [], browser: { enabled: false } }),
    ).toEqual(['shell']);
  });

  test('accepts executable and headless and rejects unknown keys', () => {
    expect(
      RunnerConfig.safeParse({ ...base, browser: { enabled: true, executable: '/c', headless: true } }).success,
    ).toBe(true);
    expect(RunnerConfig.safeParse({ ...base, browser: { enabled: true, port: 9 } }).success).toBe(false);
  });

  test('the browser MCP server name is reserved', () => {
    expect(RunnerConfig.safeParse({ ...base, mcp: { browser: { command: 'x' } } }).success).toBe(false);
  });
});

describe('dispatcher browser routing', () => {
  const home = '/nonexistent-home';
  const resolver = createPathResolver(createPathPolicy({ allowedDirs: ['/tmp'], home, sandbox: true }), home);
  const calls: { userId: string; tool: string; input: unknown }[] = [];
  const browser: BrowserHost = {
    probe: async () => [],
    tools: () => [],
    call: async (userId, tool, input) => {
      calls.push({ userId, tool, input });
      return success({ content: [{ type: 'text', text: 'ok' }] });
    },
    instances: () => [],
    retain: () => undefined,
    stop: async () => undefined,
  };

  async function dispatch(request: Record<string, unknown>, capabilities: string[], withHost = true) {
    const sent: unknown[] = [];
    const dispatcher = createDispatcher({
      resolver,
      capabilities,
      envAllowlist: [],
      processEnv: {},
      ...(withHost ? { browser } : {}),
      log: () => undefined,
    });
    await dispatcher.handle({ v: 1, id: 'b1', type: 'mcp.call', server: 'browser', ...request }, (frame) =>
      sent.push(frame),
    );
    return sent[0];
  }

  const refusals: Record<string, [Record<string, unknown>, string[], boolean, string]> = {
    'without the browser capability': [
      { tool: 'browser_snapshot', input: {}, userId: USER },
      ['mcp'],
      true,
      'capability_disabled',
    ],
    'without a browser host': [
      { tool: 'browser_snapshot', input: {}, userId: USER },
      ['browser'],
      false,
      'mcp_unavailable',
    ],
    'without a userId': [{ tool: 'browser_snapshot', input: {} }, ['browser'], true, 'invalid_request'],
    'with a userId that is not a uuid': [
      { tool: 'browser_snapshot', input: {}, userId: '../x' },
      ['browser'],
      true,
      'invalid_request',
    ],
  };
  for (const [name, [request, capabilities, withHost, code]] of Object.entries(refusals)) {
    test(`refuses ${name} with ${code}`, async () => {
      expect(await dispatch(request, capabilities, withHost)).toMatchObject({ ok: false, error: { code } });
    });
  }

  test("routes to the user's instance even without the mcp capability", async () => {
    calls.length = 0;
    const reply = await dispatch({ tool: 'browser_navigate', input: { url: 'http://x' }, userId: USER }, ['browser']);
    expect(reply).toMatchObject({ ok: true, value: { content: [{ type: 'text', text: 'ok' }] } });
    expect(calls).toEqual([{ userId: USER, tool: 'browser_navigate', input: { url: 'http://x' } }]);
  });
});

describe('instance lifecycle', () => {
  test('a call during an idle shutdown waits for the old instance to exit before relaunching', async () => {
    const root = await mkdtemp(join(tmpdir(), 'hector-browser-lifecycle-'));
    const host = createBrowserHost({
      root,
      launch: { headless: true, systemChrome: false },
      launcher: { command: process.execPath, args: [join(import.meta.dir, '..', 'test-fixtures', 'slow-exit-mcp.ts')] },
      processEnv: process.env,
      log: () => undefined,
      idleMs: 20,
    });
    try {
      const signal = new AbortController().signal;
      expect((await host.call(USER, 'browser_snapshot', {}, signal)).ok).toBe(true);
      while (host.instances().length > 0) await Bun.sleep(5);
      expect((await host.call(USER, 'browser_snapshot', {}, signal)).ok).toBe(true);
      const events = (await readFile(join(outputDirFor(root, USER), 'lifecycle.log'), 'utf8'))
        .trim()
        .split('\n')
        .map((line) => line.split(' ')[0]);
      expect(events).toEqual(['start', 'exit', 'start']);
    } finally {
      await host.stop();
      await rm(root, { recursive: true, force: true });
    }
  });
});
