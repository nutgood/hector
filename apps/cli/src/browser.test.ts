import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { browserInstallCommand, installBrowser, setBrowserEnabled } from './browser';

const RUNNER_ID = '7c0d4e6a-35a1-4b8e-9b6f-0f5a2c1d9e01';

let dir: string;
let counter = 0;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'hector-browser-config-'));
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function configWith(extra: Record<string, unknown>, mode = 0o600): Promise<string> {
  counter += 1;
  const path = join(dir, `runner-${counter}.json`);
  const config = {
    server: 'https://h.example',
    runnerId: RUNNER_ID,
    token: 'secret',
    capabilities: ['shell'],
    ...extra,
  };
  await writeFile(path, JSON.stringify(config), { mode });
  return path;
}

const readJson = async (path: string) => JSON.parse(await readFile(path, 'utf8'));

describe('setBrowserEnabled', () => {
  test('enable adds the browser section and keeps every other field', async () => {
    const path = await configWith({
      models: [{ id: 'm', baseUrl: 'http://m' }],
      modelsApiKey: 'k',
      unknownField: { nested: true },
    });
    expect(await setBrowserEnabled(path, true)).toBe(true);
    expect(await readJson(path)).toEqual({
      server: 'https://h.example',
      runnerId: RUNNER_ID,
      token: 'secret',
      capabilities: ['shell'],
      models: [{ id: 'm', baseUrl: 'http://m' }],
      modelsApiKey: 'k',
      unknownField: { nested: true },
      browser: { enabled: true },
    });
  });

  test('disable keeps the other browser settings', async () => {
    const path = await configWith({
      browser: { enabled: true, headless: true, trustedOrigins: ['https://t.example'] },
    });
    expect(await setBrowserEnabled(path, false)).toBe(true);
    expect((await readJson(path)).browser).toEqual({
      enabled: false,
      headless: true,
      trustedOrigins: ['https://t.example'],
    });
  });

  test('the file is left at mode 0600 even when it was looser', async () => {
    const path = await configWith({}, 0o644);
    await setBrowserEnabled(path, true);
    expect((await stat(path)).mode & 0o777).toBe(0o600);
  });

  const noOps: Record<string, [Record<string, unknown>, boolean]> = {
    'enable when already enabled': [{ browser: { enabled: true } }, true],
    'disable when already disabled': [{ browser: { enabled: false } }, false],
    'disable when there is no browser section': [{}, false],
  };
  for (const [name, [extra, enabled]] of Object.entries(noOps)) {
    test(`${name} changes nothing`, async () => {
      const path = await configWith(extra);
      const before = await readFile(path, 'utf8');
      expect(await setBrowserEnabled(path, enabled)).toBe(false);
      expect(await readFile(path, 'utf8')).toBe(before);
    });
  }

  test('an invalid config is rejected and left alone', async () => {
    const path = await configWith({ browser: { enabled: 'yes' } });
    const before = await readFile(path, 'utf8');
    await expect(setBrowserEnabled(path, true)).rejects.toThrow('browser');
    expect(await readFile(path, 'utf8')).toBe(before);
  });
});

describe('installBrowser', () => {
  const launcher = {
    command: '/opt/hector/hector',
    args: ['/opt/hector/playwright-mcp/cli.js'],
    env: { BUN_BE_BUN: '1' },
  };

  test('installs through the launcher with BUN_BE_BUN set for the child only', async () => {
    const calls: { args: string[]; env: Record<string, string> | undefined }[] = [];
    await installBrowser({
      launcher,
      print: () => undefined,
      exec: async (args, options) => {
        calls.push({ args, env: options?.env });
        return { code: 0, stdout: '' };
      },
    });
    expect(calls).toEqual([{ args: browserInstallCommand(launcher), env: { BUN_BE_BUN: '1' } }]);
    expect(calls[0]?.args).toEqual([
      '/opt/hector/hector',
      '/opt/hector/playwright-mcp/cli.js',
      'install-browser',
      'chromium',
    ]);
    expect(process.env.BUN_BE_BUN).toBeUndefined();
  });
});
