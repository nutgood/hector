import { expect, test } from 'bun:test';
import type { AdminPursuit, AdminSettings, Pursuit, PursuitDetail } from '@hector/protocol';
import type { Api, FetchLike } from './api';
import { createApi } from './api';
import {
  fetchAdminSettings,
  fetchPursuit,
  listAdminPursuits,
  listPursuits,
  saveAdminSettings,
  stopPursuit,
} from './pursuits-api';

const pursuitId = '5b1d2c3e-4f50-4a61-8b72-93a4b5c6d7e8';
const userId = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';

const pursuit: Pursuit = {
  id: pursuitId,
  title: 'Compare heat pumps',
  goal: 'Find two cold-climate heat pumps that fit the house',
  why: 'you asked about heating costs twice this week',
  status: 'running',
  parentId: null,
  depth: 0,
  threadId: null,
  runnerId: null,
  model: 'p/qwen3.8-flash',
  steps: 14,
  usage: { inputTokens: 12000, outputTokens: 3400 },
  deliverableItemId: null,
  stopRequestedAt: null,
  createdAt: '2026-12-08T10:00:00.000Z',
  startedAt: '2026-12-08T10:01:00.000Z',
  finishedAt: null,
  error: null,
};

const adminSettings: AdminSettings = {
  embeddingModel: null,
  webSearch: null,
  toolPolicy: {},
  mcpServers: [],
  trustedMcpServers: [],
  defaultModelChain: [],
  pursuitsPaused: false,
  maxSteps: 60,
  maxMinutes: 30,
};

type RecordedCall = { url: string; method: string; body: unknown };

function fakeClient(status: number, payload?: unknown): { client: Api; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const fetchImpl: FetchLike = async (input, init) => {
    calls.push({
      url: input,
      method: init.method ?? 'GET',
      body: typeof init.body === 'string' ? JSON.parse(init.body) : null,
    });
    if (payload === undefined) {
      return new Response(null, { status });
    }
    return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } });
  };
  const client = createApi({
    baseUrl: 'http://api.test',
    mode: 'web',
    tokenStore: { load: async () => null, save: async () => {} },
    fetchImpl,
  });
  return { client, calls };
}

const listCases: Record<string, { status?: Pursuit['status']; url: string }> = {
  'all statuses': { url: 'http://api.test/api/v1/pursuits' },
  'one status': { status: 'running', url: 'http://api.test/api/v1/pursuits?status=running' },
};

for (const [name, tc] of Object.entries(listCases)) {
  test(`listPursuits unwraps the list · ${name}`, async () => {
    const { client, calls } = fakeClient(200, { pursuits: [pursuit] });
    expect(await listPursuits(client, tc.status)).toEqual([pursuit]);
    expect(calls[0]).toEqual({ url: tc.url, method: 'GET', body: null });
  });
}

test('fetchPursuit returns the detail with children and deliverable', async () => {
  const detail: PursuitDetail = {
    pursuit,
    children: [{ ...pursuit, id: '6c2e3d4f-5a61-4b72-9c83-a4b5c6d7e8f9', parentId: pursuitId, depth: 1 }],
    deliverable: {
      id: '7d3f4e5a-6b72-4c83-8d94-b5c6d7e8f9a0',
      title: 'Compare heat pumps',
      createdAt: '2026-12-08T10:30:00.000Z',
      readAt: null,
      feedback: null,
    },
  };
  const { client, calls } = fakeClient(200, detail);
  expect(await fetchPursuit(client, pursuitId)).toEqual(detail);
  expect(calls[0]?.url).toBe(`http://api.test/api/v1/pursuits/${pursuitId}`);
});

test('stopPursuit posts to the stop route and unwraps the pursuit', async () => {
  const stopping = { ...pursuit, stopRequestedAt: '2026-12-08T10:05:00.000Z' };
  const { client, calls } = fakeClient(200, { pursuit: stopping });
  expect(await stopPursuit(client, pursuitId)).toEqual(stopping);
  expect(calls[0]).toEqual({ url: `http://api.test/api/v1/pursuits/${pursuitId}/stop`, method: 'POST', body: null });
});

test('stopPursuit surfaces a finished pursuit as an ApiError', async () => {
  const { client } = fakeClient(409, {
    error: { code: 'conflict', message: 'Pursuit already finished', requestId: 'r' },
  });
  await expect(stopPursuit(client, pursuitId)).rejects.toMatchObject({ status: 409, code: 'conflict' });
});

test('listAdminPursuits reads everyone with their names', async () => {
  const row: AdminPursuit = { ...pursuit, userId, displayName: 'Sam' };
  const { client, calls } = fakeClient(200, { pursuits: [row] });
  expect(await listAdminPursuits(client, 'done')).toEqual([row]);
  expect(calls[0]?.url).toBe('http://api.test/api/v1/admin/pursuits?status=done');
});

test('admin settings read and write pursuit limits', async () => {
  const read = fakeClient(200, adminSettings);
  expect(await fetchAdminSettings(read.client)).toEqual(adminSettings);
  expect(read.calls[0]?.url).toBe('http://api.test/api/v1/admin/settings');

  const paused = { ...adminSettings, pursuitsPaused: true, maxSteps: 80 };
  const write = fakeClient(200, paused);
  expect(await saveAdminSettings(write.client, { pursuitsPaused: true, maxSteps: 80 })).toEqual(paused);
  expect(write.calls[0]).toEqual({
    url: 'http://api.test/api/v1/admin/settings',
    method: 'PUT',
    body: { pursuitsPaused: true, maxSteps: 80 },
  });
});
