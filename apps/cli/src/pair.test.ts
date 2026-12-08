import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { formatUserCode, PairingFailed, pair } from './pair';

const runnerId = '7c0fae18-9dd1-41c5-b40b-0fe8c12cd7dd';
const pairingId = '11111111-2222-4333-8444-555555555555';
let home: string;

beforeAll(async () => {
  home = await mkdtemp(join(tmpdir(), 'hector-pair-test-'));
});

afterAll(async () => {
  await rm(home, { recursive: true, force: true });
});

interface Script {
  start?: Response;
  polls: (Response | Error)[];
}

function fakeServer(script: Script) {
  const calls: { path: string; body: unknown }[] = [];
  const polls = [...script.polls];
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    calls.push({ path, body: JSON.parse(String(init?.body)) });
    if (path === '/api/v1/runners/pair/start') {
      return (
        script.start ??
        Response.json({ pairingId, userCode: 'AB12-CD34', pollSecret: 'hcrp_x', expiresAt: '2026-01-01T00:10:00.000Z' })
      );
    }
    const next = polls.shift();
    if (next === undefined) throw new Error('no more scripted polls');
    if (next instanceof Error) throw next;
    return next;
  }) as typeof fetch;
  return { fetcher, calls };
}

const pending = () => Response.json({ status: 'pending' });
const approved = () => Response.json({ status: 'approved', runnerId, token: 'hcr_secret' });

function options(server: ReturnType<typeof fakeServer>, configPath: string, extra: { now?: () => number } = {}) {
  const printed: string[] = [];
  const sleeps: number[] = [];
  return {
    printed,
    sleeps,
    opts: {
      server: 'hector.example.com/',
      configPath,
      platform: 'darwin-arm64',
      home,
      print: (text: string) => printed.push(text),
      fetch: server.fetcher,
      sleep: async (ms: number) => {
        sleeps.push(ms);
      },
      ...extra,
    },
  };
}

describe('pair', () => {
  test('starts with hostname, platform and capabilities, polls every 2s and writes the config', async () => {
    const server = fakeServer({ polls: [pending(), pending(), approved()] });
    const configPath = join(home, 'cfg-ok', 'runner.json');
    const { opts, printed, sleeps } = options(server, configPath);
    const config = await pair(opts);

    expect(server.calls[0]).toEqual({
      path: '/api/v1/runners/pair/start',
      body: { name: hostname().slice(0, 80), platform: 'darwin-arm64', capabilities: ['shell', 'fs'] },
    });
    expect(server.calls.slice(1).map((call) => call.body)).toEqual(Array(3).fill({ pairingId, pollSecret: 'hcrp_x' }));
    expect(sleeps).toEqual([2000, 2000, 2000]);
    expect(printed.join('\n')).toContain('AB12-CD34');
    expect(printed.join('\n')).toContain('Approve this code in Hector → Settings → Runners');
    expect(config).toEqual({
      server: 'https://hector.example.com',
      runnerId,
      token: 'hcr_secret',
      allowedDirs: [join(home, 'hector-workspace')],
      capabilities: ['shell', 'fs'],
      models: [],
      mcp: {},
      env: [],
    });
    expect((await stat(configPath)).mode & 0o777).toBe(0o600);
    expect((await stat(join(home, 'hector-workspace'))).isDirectory()).toBe(true);
    expect(printed.join('\n')).not.toContain('hcr_secret');
  });

  test('honours a custom name and capability list', async () => {
    const server = fakeServer({ polls: [approved()] });
    const { opts } = options(server, join(home, 'cfg-name', 'runner.json'));
    const config = await pair({ ...opts, name: 'Studio', capabilities: ['shell'] });
    expect(server.calls[0]?.body).toMatchObject({ name: 'Studio', capabilities: ['shell'] });
    expect(config.capabilities).toEqual(['shell']);
  });

  test('keeps polling through transient failures', async () => {
    const server = fakeServer({
      polls: [new Error('offline'), new Response('x', { status: 503 }), new Response('x', { status: 429 }), approved()],
    });
    const { opts } = options(server, join(home, 'cfg-flaky', 'runner.json'));
    expect((await pair(opts)).token).toBe('hcr_secret');
  });

  const failures: Record<string, { script: Script; message: RegExp }> = {
    'server rejects the start': {
      script: { start: new Response('{}', { status: 429 }), polls: [] },
      message: /refused to start pairing \(HTTP 429\)/,
    },
    'start response is malformed': {
      script: { start: Response.json({ nope: true }), polls: [] },
      message: /refused to start pairing/,
    },
    'the code expired on the server': {
      script: { polls: [pending(), new Response('{}', { status: 404 })] },
      message: /expired or was not found/,
    },
    'the poll response is malformed': {
      script: { polls: [Response.json({ status: 'wat' })] },
      message: /unexpected pairing response/,
    },
  };
  for (const [name, { script, message }] of Object.entries(failures)) {
    test(`fails when ${name} and writes no config`, async () => {
      const configPath = join(home, `cfg-fail-${name.replaceAll(' ', '-')}`, 'runner.json');
      const { opts } = options(fakeServer(script), configPath);
      await expect(pair(opts)).rejects.toThrow(message);
      expect(
        await stat(configPath).then(
          () => true,
          () => false,
        ),
      ).toBe(false);
    });
  }

  test('fails when the server is unreachable', async () => {
    const fetcher = (async () => {
      throw new Error('ECONNREFUSED');
    }) as unknown as typeof fetch;
    await expect(
      pair({
        server: 'x.test',
        configPath: join(home, 'x.json'),
        platform: 'p',
        home,
        print: () => undefined,
        fetch: fetcher,
      }),
    ).rejects.toBeInstanceOf(PairingFailed);
  });

  test('gives up locally once the pairing window has passed', async () => {
    let time = 0;
    const server = fakeServer({ polls: Array.from({ length: 1000 }, pending) });
    const { opts } = options(server, join(home, 'cfg-timeout', 'runner.json'), { now: () => time });
    const sleepAndAdvance = async (ms: number) => {
      time += ms * 100;
    };
    await expect(pair({ ...opts, sleep: sleepAndAdvance })).rejects.toThrow(/expired/);
  });
});

describe('formatUserCode', () => {
  test('boxes the code', () => {
    expect(formatUserCode('AB12-CD34')).toBe(
      ['', '  ┌─────────────────┐', '  │    AB12-CD34    │', '  └─────────────────┘', ''].join('\n'),
    );
  });
});
