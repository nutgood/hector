import { expect, test } from 'bun:test';
import type { Runner } from '@hector/protocol';
import type { Api, FetchLike } from './api';
import { ApiError, createApi } from './api';
import {
  approvePairing,
  formatUserCode,
  isCompleteUserCode,
  listRunners,
  newRunners,
  revokeRunner,
  runnerCode,
  setThreadRunner,
  updateRunner,
} from './runners-api';

const runnerId = '7c0d4e6a-35a1-4b8e-9b6f-0f5a2c1d9e01';
const threadId = '0e6c1f3a-9a2b-4f3e-8d1c-5b7a9c2e4d10';
const stamp = '2026-12-07T10:00:00.000Z';

const runnerRow: Runner = {
  id: runnerId,
  ownerId: '5a8d2c1e-7b3f-4e9a-a1d2-3c4b5e6f7a80',
  name: 'mac-mini',
  kind: 'personal',
  platform: 'darwin-arm64',
  version: '0.3.0',
  capabilities: ['shell', 'fs'],
  allowedDirs: ['/Users/leca/src'],
  sharedWithHousehold: false,
  lastSeenAt: stamp,
  createdAt: stamp,
  online: true,
};

const threadRow = {
  id: threadId,
  title: 'Disk usage',
  model: null,
  runnerId,
  cwd: '/Users/leca/src',
  createdAt: stamp,
  updatedAt: stamp,
};

type RecordedCall = { url: string; method: string; body: unknown };

function json(status: number, payload: unknown): Response {
  return new Response(payload === undefined ? null : JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function fakeClient(status: number, payload?: unknown): { client: Api; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const fetchImpl: FetchLike = async (input, init) => {
    calls.push({
      url: input,
      method: init.method ?? 'GET',
      body: typeof init.body === 'string' ? JSON.parse(init.body) : null,
    });
    return json(status, payload);
  };
  const client = createApi({
    baseUrl: 'http://api.test',
    mode: 'web',
    tokenStore: { load: async () => null, save: async () => {} },
    fetchImpl,
  });
  return { client, calls };
}

test('listRunners returns the parsed roster', async () => {
  const { client, calls } = fakeClient(200, { items: [runnerRow], sandboxEnabled: true });
  expect(await listRunners(client)).toEqual({ items: [runnerRow], sandboxEnabled: true });
  expect(calls).toEqual([{ url: 'http://api.test/api/v1/runners', method: 'GET', body: null }]);
});

test('listRunners rejects a response that breaks the contract', async () => {
  const { client } = fakeClient(200, { items: [{ ...runnerRow, kind: 'cloud' }], sandboxEnabled: true });
  await expect(listRunners(client)).rejects.toBeInstanceOf(ApiError);
});

test('updateRunner patches name and sharing', async () => {
  const { client, calls } = fakeClient(200, { runner: { ...runnerRow, name: 'studio', sharedWithHousehold: true } });
  const runner = await updateRunner(client, runnerId, { name: 'studio', sharedWithHousehold: true });
  expect(runner.name).toBe('studio');
  expect(calls[0]).toEqual({
    url: `http://api.test/api/v1/runners/${runnerId}`,
    method: 'PATCH',
    body: { name: 'studio', sharedWithHousehold: true },
  });
});

test('revokeRunner sends DELETE and accepts 204', async () => {
  const { client, calls } = fakeClient(204);
  await revokeRunner(client, runnerId);
  expect(calls[0]?.method).toBe('DELETE');
  expect(calls[0]?.url).toBe(`http://api.test/api/v1/runners/${runnerId}`);
});

test('approvePairing omits a blank name', async () => {
  const { client, calls } = fakeClient(204);
  await approvePairing(client, 'ABCD-EFGH', '  ');
  await approvePairing(client, 'ABCD-EFGH', ' laptop ');
  expect(calls.map((call) => call.body)).toEqual([
    { userCode: 'ABCD-EFGH' },
    { userCode: 'ABCD-EFGH', name: 'laptop' },
  ]);
  expect(calls[0]?.url).toBe('http://api.test/api/v1/runners/pair/approve');
});

test('approvePairing surfaces a 404 as an ApiError', async () => {
  const { client } = fakeClient(404, {
    error: { code: 'not_found', message: 'Runner or pairing not found', requestId: 'r1' },
  });
  await expect(approvePairing(client, 'ABCD-EFGH')).rejects.toMatchObject({ status: 404, code: 'not_found' });
});

test('setThreadRunner patches runnerId and cwd', async () => {
  const { client, calls } = fakeClient(200, { thread: threadRow });
  const thread = await setThreadRunner(client, threadId, { runnerId, cwd: '/Users/leca/src' });
  expect(thread.runnerId).toBe(runnerId);
  expect(calls[0]).toEqual({
    url: `http://api.test/api/v1/threads/${threadId}`,
    method: 'PATCH',
    body: { runnerId, cwd: '/Users/leca/src' },
  });
});

const codeCases: Record<string, [string, string, boolean]> = {
  empty: ['', '', false],
  partial: ['ab', 'AB', false],
  'inserts the dash': ['abcde', 'ABCD-E', false],
  complete: ['abcd efgh', 'ABCD-EFGH', true],
  'drops extra characters': ['ABCD-EFGH-IJ', 'ABCD-EFGH', true],
  'ignores punctuation': ['a.b/c_d-e f!g?h', 'ABCD-EFGH', true],
};

for (const [name, [input, formatted, complete]] of Object.entries(codeCases)) {
  test(`formatUserCode: ${name}`, () => {
    expect(formatUserCode(input)).toBe(formatted);
    expect(isCompleteUserCode(input)).toBe(complete);
  });
}

test('newRunners finds the runner that appeared', () => {
  const added = { ...runnerRow, id: '1f2e3d4c-5b6a-4987-8a7b-6c5d4e3f2a10', name: 'laptop' };
  expect(newRunners([runnerRow], [runnerRow, added])).toEqual([added]);
});

test('runnerCode is a short mono id', () => {
  expect(runnerCode(runnerRow)).toBe('RN-7C0D');
});
