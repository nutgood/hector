import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type CliEnv, run } from './cli';
import { type RunnerConfig, writeConfig } from './config';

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
  home = await mkdtemp(join(tmpdir(), 'hector-mcp-cli-test-'));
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

async function stored(): Promise<{ mcp: Record<string, unknown> }> {
  return JSON.parse(await readFile(configPath, 'utf8'));
}

describe('hector runner mcp', () => {
  test('add takes everything after -- as the command and its arguments', async () => {
    const h = harness();
    const argv = ['runner', 'mcp', 'add', 'files', '--config', configPath, '--', 'npx', '-y', '@mcp/files', '/work'];
    expect(await run(argv, h.env)).toBe(0);
    expect((await stored()).mcp).toEqual({ files: { command: 'npx', args: ['-y', '@mcp/files', '/work'] } });
    expect((await stat(configPath)).mode & 0o777).toBe(0o600);
  });

  test('add records --env and --cwd', async () => {
    const h = harness();
    const argv = ['runner', 'mcp', 'add', 'db', '--env', 'TOKEN=a=b', '--env', 'MODE=ro', '--cwd', 'db', '--config'];
    expect(await run([...argv, configPath, '--', 'bun', 'serve.ts'], h.env)).toBe(0);
    expect((await stored()).mcp).toEqual({
      db: { command: 'bun', args: ['serve.ts'], env: { TOKEN: 'a=b', MODE: 'ro' }, cwd: 'db' },
    });
  });

  test('add replaces a server with the same name and keeps the others', async () => {
    const h = harness();
    await run(['runner', 'mcp', 'add', 'a', '--config', configPath, '--', 'one'], h.env);
    await run(['runner', 'mcp', 'add', 'b', '--config', configPath, '--', 'two'], h.env);
    await run(['runner', 'mcp', 'add', 'a', '--config', configPath, '--', 'three'], h.env);
    expect((await stored()).mcp).toEqual({ a: { command: 'three' }, b: { command: 'two' } });
  });

  test('list shows commands and env names but never env values', async () => {
    const h = harness();
    await run(
      ['runner', 'mcp', 'add', 'db', '--env', 'TOKEN=hunter2', '--config', configPath, '--', 'bun', 'x'],
      h.env,
    );
    expect(await run(['runner', 'mcp', 'list', '--config', configPath], h.env)).toBe(0);
    expect(h.out.at(-1)).toBe('db  bun x  env=TOKEN');
    expect(h.out.join('\n')).not.toContain('hunter2');
  });

  test('list says so when nothing is configured', async () => {
    const h = harness();
    expect(await run(['runner', 'mcp', 'list', '--config', configPath], h.env)).toBe(0);
    expect(h.out).toEqual(['no MCP servers configured']);
  });

  test('remove deletes the server and fails for an unknown name', async () => {
    const h = harness();
    await run(['runner', 'mcp', 'add', 'a', '--config', configPath, '--', 'one'], h.env);
    expect(await run(['runner', 'mcp', 'remove', 'a', '--config', configPath], h.env)).toBe(0);
    expect((await stored()).mcp).toEqual({});
    expect(await run(['runner', 'mcp', 'remove', 'a', '--config', configPath], h.env)).toBe(1);
    expect(h.err.at(-1)).toBe('hector: no MCP server named a');
  });

  const rejected: Record<string, string[]> = {
    'a missing command': ['runner', 'mcp', 'add', 'a'],
    'an invalid name': ['runner', 'mcp', 'add', 'bad name', '--', 'one'],
    'a malformed --env': ['runner', 'mcp', 'add', 'a', '--env', 'NOEQUALS', '--', 'one'],
    'an unknown action': ['runner', 'mcp', 'frobnicate'],
  };
  for (const [name, argv] of Object.entries(rejected)) {
    test(`rejects ${name}`, async () => {
      const h = harness();
      expect(await run([...argv, '--config', configPath], h.env)).not.toBe(0);
      expect((await stored()).mcp).toEqual({});
    });
  }
});
