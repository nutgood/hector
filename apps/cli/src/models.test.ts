import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type CliEnv, run } from './cli';
import { effectiveCapabilities, type RunnerConfig, writeConfig } from './config';
import { parseModelBaseUrl } from './models';

let home: string;
let configPath: string;

const base: RunnerConfig = {
  server: 'https://hector.test',
  runnerId: '3f9d2b1c-7e44-4c61-8b0a-5a1d6f2e9c10',
  token: 'hcr_secret',
  allowedDirs: ['/work'],
  capabilities: ['shell', 'fs'],
  models: [],
  mcp: {},
  env: [],
};

beforeAll(async () => {
  home = await mkdtemp(join(tmpdir(), 'hector-models-test-'));
  configPath = join(home, 'runner.json');
});

afterAll(async () => {
  await rm(home, { recursive: true, force: true });
});

beforeEach(async () => {
  await writeConfig(configPath, base);
});

function harness() {
  const out: string[] = [];
  const err: string[] = [];
  const env: CliEnv = {
    print: (text) => out.push(text),
    printError: (text) => err.push(text),
    home,
    platform: 'darwin',
    arch: 'arm64',
    uid: 501,
    execPath: '/usr/local/bin/hector',
    mainPath: '/$bunfs/root/hector',
    pathEnv: '/usr/bin',
    exec: async () => ({ code: 0, stdout: '' }),
    signal: new AbortController().signal,
  };
  return { env, out, err };
}

async function stored(): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(configPath, 'utf8'));
}

describe('hector runner models', () => {
  test('add writes the model and keeps every other setting and the 0600 mode', async () => {
    const h = harness();
    expect(
      await run(
        ['runner', 'models', 'add', 'qwen3.8-flash', 'http://127.0.0.1:8000/v1', '--config', configPath],
        h.env,
      ),
    ).toBe(0);
    expect(await stored()).toEqual({ ...base, models: [{ id: 'qwen3.8-flash', baseUrl: 'http://127.0.0.1:8000/v1' }] });
    expect((await stat(configPath)).mode & 0o777).toBe(0o600);
  });

  test('add with --api-key stores modelsApiKey', async () => {
    const h = harness();
    await run(
      ['runner', 'models', 'add', 'm', 'http://127.0.0.1:8000/v1', '--api-key', 'local', '--config', configPath],
      h.env,
    );
    expect((await stored()).modelsApiKey).toBe('local');
  });

  test('add replaces a model with the same id and strips a trailing slash', async () => {
    const h = harness();
    await run(['runner', 'models', 'add', 'm', 'http://127.0.0.1:8000/v1', '--config', configPath], h.env);
    await run(['runner', 'models', 'add', 'm', 'http://127.0.0.1:9000/v1/', '--config', configPath], h.env);
    expect((await stored()).models).toEqual([{ id: 'm', baseUrl: 'http://127.0.0.1:9000/v1' }]);
  });

  test('list prints one line per model', async () => {
    const h = harness();
    await run(['runner', 'models', 'add', 'a', 'http://127.0.0.1:8000/v1', '--config', configPath], h.env);
    await run(['runner', 'models', 'add', 'b', 'http://127.0.0.1:8001/v1', '--config', configPath], h.env);
    const listing = harness();
    expect(await run(['runner', 'models', 'list', '--config', configPath], listing.env)).toBe(0);
    expect(listing.out).toEqual(['a  http://127.0.0.1:8000/v1', 'b  http://127.0.0.1:8001/v1']);
  });

  test('list reports an empty set', async () => {
    const h = harness();
    expect(await run(['runner', 'models', 'list', '--config', configPath], h.env)).toBe(0);
    expect(h.out).toEqual(['no models configured']);
  });

  test('remove deletes the model and drops the local key with the last one', async () => {
    const h = harness();
    await run(
      ['runner', 'models', 'add', 'a', 'http://127.0.0.1:8000/v1', '--api-key', 'local', '--config', configPath],
      h.env,
    );
    await run(['runner', 'models', 'add', 'b', 'http://127.0.0.1:8001/v1', '--config', configPath], h.env);
    expect(await run(['runner', 'models', 'remove', 'a', '--config', configPath], h.env)).toBe(0);
    expect((await stored()).models).toEqual([{ id: 'b', baseUrl: 'http://127.0.0.1:8001/v1' }]);
    expect((await stored()).modelsApiKey).toBe('local');
    expect(await run(['runner', 'models', 'remove', 'b', '--config', configPath], h.env)).toBe(0);
    expect(await stored()).toEqual(base);
  });

  const failures: Record<string, [string[], number, string]> = {
    'remove of an unknown id': [['remove', 'ghost'], 1, 'no model with id ghost'],
    'add without a base url': [['add', 'm'], 2, 'models add needs <id> and <baseUrl>'],
    'add with a non-url': [['add', 'm', 'not a url'], 1, 'not a valid URL'],
    'add with a non-http scheme': [['add', 'm', 'file:///etc/passwd'], 1, 'http or https'],
    'add with credentials in the url': [['add', 'm', 'http://u:p@127.0.0.1:8000/v1'], 1, 'credentials'],
    'remove without an id': [['remove'], 2, 'models remove needs <id>'],
    'an unknown action': [['frobnicate'], 2, 'unknown models command'],
  };
  for (const [name, [args, code, message]] of Object.entries(failures)) {
    test(`${name} exits ${code}`, async () => {
      const h = harness();
      expect(await run(['runner', 'models', ...args, '--config', configPath], h.env)).toBe(code);
      expect(h.err.join('\n')).toContain(message);
      expect(await stored()).toEqual(base);
    });
  }

  test('a missing config tells the user to pair first', async () => {
    const h = harness();
    expect(await run(['runner', 'models', 'list', '--config', join(home, 'absent.json')], h.env)).toBe(1);
    expect(h.err.join('\n')).toContain('hector pair');
  });
});

describe('parseModelBaseUrl', () => {
  test('normalises trailing slashes', () => {
    expect(parseModelBaseUrl('http://localhost:8000/v1///')).toBe('http://localhost:8000/v1');
  });
});

describe('effectiveCapabilities', () => {
  const cases: Record<string, [RunnerConfig['capabilities'], RunnerConfig['models'], string[]]> = {
    'no models leaves the capabilities alone': [['shell', 'fs'], [], ['shell', 'fs']],
    'models enable the models capability': [['shell'], [{ id: 'm', baseUrl: 'http://x/v1' }], ['shell', 'models']],
    'a stale models capability is dropped when no models remain': [['shell', 'models'], [], ['shell']],
    'the capability is never duplicated': [['models', 'fs'], [{ id: 'm', baseUrl: 'http://x/v1' }], ['fs', 'models']],
  };
  for (const [name, [capabilities, models, expected]] of Object.entries(cases)) {
    test(name, () => {
      expect(effectiveCapabilities({ capabilities, models })).toEqual(expected);
    });
  }

  test('configured MCP servers enable the mcp capability once', () => {
    const mcp = { fixture: { command: 'bun' } };
    expect(effectiveCapabilities({ capabilities: ['shell', 'mcp'], models: [], mcp })).toEqual(['shell', 'mcp']);
    expect(effectiveCapabilities({ capabilities: ['shell', 'mcp'], models: [], mcp: {} })).toEqual(['shell']);
  });
});
