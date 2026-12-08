import { describe, expect, test } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPathPolicy, createPathResolver } from '../paths';
import { createDispatcher, MAX_FRAME_BYTES } from './dispatch';
import { scrubbedEnv } from './exec';
import { backoffDelay, DEFAULT_RECONNECT, type IncomingFrame, readFrame } from './loop';

describe('backoffDelay', () => {
  const cases: Record<string, [number, number, number]> = {
    'first attempt with the lowest jitter clamps up to 1s': [0, 0, 1000],
    'first attempt with mid jitter is 1s': [0, 0.5, 1000],
    'first attempt with the highest jitter': [0, 1, 1200],
    'second attempt doubles': [1, 0.5, 2000],
    'fifth attempt': [4, 0.5, 16_000],
    'sixth attempt': [5, 0.5, 32_000],
    'seventh attempt is capped at 60s': [6, 0.5, 60_000],
    'huge attempt counts stay capped': [50, 1, 60_000],
    'low jitter near the cap stays under it': [10, 0, 48_000],
  };
  for (const [name, [attempt, random, expected]] of Object.entries(cases)) {
    test(name, () => {
      expect(backoffDelay(attempt, DEFAULT_RECONNECT, () => random)).toBe(expected);
    });
  }

  test('always stays within bounds', () => {
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const delay = backoffDelay(attempt, DEFAULT_RECONNECT, Math.random);
      expect(delay).toBeGreaterThanOrEqual(1000);
      expect(delay).toBeLessThanOrEqual(60_000);
    }
  });
});

describe('readFrame', () => {
  const padded = (bytes: number) => JSON.stringify({ v: 1, type: 'ping', pad: 'x'.repeat(bytes - 30) });
  const atLimit = padded(MAX_FRAME_BYTES);
  const cases: Record<string, [unknown, IncomingFrame]> = {
    'a small frame parses': ['{"v":1,"type":"ping"}', { ok: true, frame: { v: 1, type: 'ping' } }],
    'a frame at the limit parses': [atLimit, { ok: true, frame: JSON.parse(atLimit) }],
    'a frame one byte over the limit is refused': [`${atLimit} `, { ok: false, reason: 'too_large' }],
    'multibyte text over the limit is refused': [
      'é'.repeat(MAX_FRAME_BYTES / 2 + 1),
      { ok: false, reason: 'too_large' },
    ],
    'an oversized frame is refused before parsing': [
      '{'.repeat(MAX_FRAME_BYTES + 1),
      { ok: false, reason: 'too_large' },
    ],
    'invalid json is ignored': ['{nope', { ok: false, reason: 'invalid_json' }],
    'binary data is ignored': [new Uint8Array([1, 2]), { ok: false, reason: 'not_text' }],
  };
  for (const [name, [data, expected]] of Object.entries(cases)) {
    test(name, () => {
      expect(readFrame(data)).toEqual(expected);
    });
  }
});

describe('scrubbedEnv', () => {
  const processEnv = { PATH: '/bin', HOME: '/h', LANG: 'C', SHELL: '/bin/zsh', AWS_SECRET: 's', EXTRA: 'e' };

  test('keeps only PATH, HOME and LANG by default', () => {
    expect(scrubbedEnv(processEnv, [])).toEqual({ PATH: '/bin', HOME: '/h', LANG: 'C' });
  });

  test('adds allowlisted variables that exist', () => {
    expect(scrubbedEnv(processEnv, ['EXTRA', 'MISSING'])).toEqual({ PATH: '/bin', HOME: '/h', LANG: 'C', EXTRA: 'e' });
  });

  test('accepts requested overrides only for allowlisted names', () => {
    const env = scrubbedEnv(processEnv, ['EXTRA'], { EXTRA: 'x', PATH: '/evil', LD_PRELOAD: '/evil.so' });
    expect(env).toEqual({ PATH: '/bin', HOME: '/h', LANG: 'C', EXTRA: 'x' });
  });
});

describe('dispatcher', () => {
  const home = '/nonexistent-home';
  const resolver = createPathResolver(createPathPolicy({ allowedDirs: ['/tmp'], home, sandbox: true }), home);

  function harness(capabilities: string[]) {
    const sent: Record<string, unknown>[] = [];
    const logs: string[] = [];
    const dispatcher = createDispatcher({
      resolver,
      capabilities,
      envAllowlist: [],
      processEnv: { PATH: process.env.PATH ?? '' },
      log: (line) => logs.push(line),
    });
    const send = (frame: unknown) => {
      if (typeof frame === 'object' && frame !== null) sent.push(Object.fromEntries(Object.entries(frame)));
    };
    return { dispatcher, sent, logs, send };
  }

  test('answers ping with pong', async () => {
    const h = harness(['shell', 'fs']);
    await h.dispatcher.handle({ v: 1, type: 'ping' }, h.send);
    expect(h.sent).toEqual([{ v: 1, type: 'pong' }]);
  });

  const refusals: Record<string, [Record<string, unknown>, string[], string]> = {
    'exec without the shell capability': [
      { type: 'exec', command: 'true', cwd: '/tmp' },
      ['fs'],
      'capability_disabled',
    ],
    'fs.read without the fs capability': [{ type: 'fs.read', path: '/tmp/x' }, ['shell'], 'capability_disabled'],
    'fs.write without the fs capability': [
      { type: 'fs.write', path: '/tmp/x', content: '', mode: 'replace' },
      ['shell'],
      'capability_disabled',
    ],
    'fs.list without the fs capability': [{ type: 'fs.list', path: '/tmp' }, [], 'capability_disabled'],
    'mcp.call without the mcp capability': [
      { type: 'mcp.call', server: 's', tool: 't', input: {} },
      ['shell', 'fs'],
      'capability_disabled',
    ],
    'mcp.call with the capability but no servers configured': [
      { type: 'mcp.call', server: 's', tool: 't', input: {} },
      ['mcp'],
      'mcp_unavailable',
    ],
    infer: [{ type: 'infer', method: 'GET', path: '/', headers: {}, body: '' }, ['shell', 'fs'], 'capability_disabled'],
    'mcp.list is not in the protocol': [{ type: 'mcp.list' }, ['shell'], 'invalid_request'],
    'an unknown request type': [{ type: 'teleport' }, ['shell'], 'invalid_request'],
    'a malformed request': [{ type: 'exec', command: 5, cwd: '/tmp' }, ['shell'], 'invalid_request'],
  };
  for (const [name, [request, capabilities, code]] of Object.entries(refusals)) {
    test(`${name} answers ${code}`, async () => {
      const h = harness(capabilities);
      await h.dispatcher.handle({ v: 1, id: 'r1', ...request }, h.send);
      expect(h.sent).toEqual([
        { v: 1, type: 'result', id: 'r1', ok: false, error: { code, message: expect.any(String) } },
      ]);
      expect(h.logs).toHaveLength(1);
      expect(h.logs[0]).toMatch(new RegExp(`^request id=r1 type=\\S+ ms=\\d+ status=error:${code}$`));
    });
  }

  test('frames without an id are ignored', async () => {
    const h = harness(['shell']);
    await h.dispatcher.handle({ type: 'exec' }, h.send);
    await h.dispatcher.handle('nope', h.send);
    await h.dispatcher.handle(null, h.send);
    expect(h.sent).toEqual([]);
  });

  test('a result larger than the frame limit becomes result_too_large', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'hector-dispatch-'));
    await writeFile(join(dir, 'quotes.txt'), '"'.repeat(900_000));
    const scoped = createPathResolver(createPathPolicy({ allowedDirs: [dir], home, sandbox: true }), home);
    const big = createDispatcher({
      resolver: scoped,
      capabilities: ['fs'],
      envAllowlist: [],
      processEnv: {},
      log: () => undefined,
    });
    const sent: unknown[] = [];
    await big.handle({ v: 1, id: 'r2', type: 'fs.read', path: 'quotes.txt' }, (frame) => sent.push(frame));
    expect(sent).toEqual([
      { v: 1, type: 'result', id: 'r2', ok: false, error: { code: 'result_too_large', message: expect.any(String) } },
    ]);
    await rm(dir, { recursive: true, force: true });
  });

  test('a base64 fs.read streams binary files in frames under the limit', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'hector-dispatch-'));
    const bytes = Buffer.from(Array.from({ length: 1_300_000 }, (_, index) => index % 256));
    await writeFile(join(dir, 'chart.png'), bytes);
    const scoped = createPathResolver(createPathPolicy({ allowedDirs: [dir], home, sandbox: true }), home);
    const reader = createDispatcher({
      resolver: scoped,
      capabilities: ['fs'],
      envAllowlist: [],
      processEnv: {},
      log: () => undefined,
    });
    const sent: { type: string; stream?: string; data?: string; ok?: boolean; value?: unknown }[] = [];
    await reader.handle({ v: 1, id: 'r3', type: 'fs.read', path: 'chart.png', encoding: 'base64' }, (frame) =>
      sent.push(frame as (typeof sent)[number]),
    );
    const chunks = sent.filter((frame) => frame.type === 'chunk');
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.stream).toBe('body');
      expect(Buffer.byteLength(JSON.stringify(chunk))).toBeLessThan(MAX_FRAME_BYTES);
    }
    expect(Buffer.concat(chunks.map((chunk) => Buffer.from(chunk.data ?? '', 'base64')))).toEqual(bytes);
    expect(sent.at(-1)).toMatchObject({ type: 'result', ok: true, value: { size: bytes.length } });
    await rm(dir, { recursive: true, force: true });
  });
});
