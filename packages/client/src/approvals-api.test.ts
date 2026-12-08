import { expect, test } from 'bun:test';
import type { Approval } from '@hector/protocol';
import type { Api, FetchLike } from './api';
import { createApi } from './api';
import {
  decideApproval,
  fetchUserSettings,
  firstPendingThread,
  listApprovals,
  saveUserSettings,
} from './approvals-api';

const approvalId = '3f1c2b4a-6d5e-4f70-8a9b-0c1d2e3f4a50';
const threadA = '0e6c1f3a-9a2b-4f3e-8d1c-5b7a9c2e4d10';
const threadB = '9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b60';

const pending: Approval = {
  id: approvalId,
  threadId: threadA,
  messageId: '6a5b4c3d-2e1f-4a0b-9c8d-7e6f5a4b3c20',
  kind: 'tool',
  reason: null,
  tool: 'shell_run',
  input: { command: 'df -h' },
  payload: null,
  runnerId: '7c0d4e6a-35a1-4b8e-9b6f-0f5a2c1d9e01',
  tier: 4,
  tainted: false,
  status: 'pending',
  createdAt: '2026-12-07T10:00:00.000Z',
  decidedAt: null,
};

type RecordedCall = { url: string; method: string; body: unknown };

function fakeClient(status: number, payload: unknown): { client: Api; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const fetchImpl: FetchLike = async (input, init) => {
    calls.push({
      url: input,
      method: init.method ?? 'GET',
      body: typeof init.body === 'string' ? JSON.parse(init.body) : null,
    });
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

test('listApprovals filters by status in the query', async () => {
  const { client, calls } = fakeClient(200, { items: [pending] });
  expect(await listApprovals(client, 'pending')).toEqual([pending]);
  expect(calls[0]?.url).toBe('http://api.test/api/v1/approvals?status=pending');
});

test('listApprovals without a status lists everything', async () => {
  const { client, calls } = fakeClient(200, { items: [] });
  expect(await listApprovals(client)).toEqual([]);
  expect(calls[0]?.url).toBe('http://api.test/api/v1/approvals');
});

test('decideApproval posts the decision', async () => {
  const decided = { ...pending, status: 'approved', decidedAt: '2026-12-07T10:00:05.000Z' };
  const { client, calls } = fakeClient(200, { approval: decided });
  const approval = await decideApproval(client, approvalId, 'approve');
  expect(approval.status).toBe('approved');
  expect(calls[0]).toEqual({
    url: `http://api.test/api/v1/approvals/${approvalId}`,
    method: 'POST',
    body: { decision: 'approve' },
  });
});

test('decideApproval keeps a crafted id inside the approvals path', async () => {
  const { client, calls } = fakeClient(404, { error: { code: 'not_found', message: 'no', requestId: 'r' } });
  await expect(decideApproval(client, '../admin/signout-all', 'approve')).rejects.toMatchObject({ status: 404 });
  expect(calls[0]?.url).toBe('http://api.test/api/v1/approvals/..%2Fadmin%2Fsignout-all');
  expect(new URL(calls[0]?.url ?? '').pathname).toBe('/api/v1/approvals/..%2Fadmin%2Fsignout-all');
  await expect(decideApproval(client, '..', 'approve')).rejects.toMatchObject({ code: 'bad_request' });
  expect(calls.length).toBe(1);
});

test('decideApproval surfaces a conflict', async () => {
  const { client } = fakeClient(409, {
    error: { code: 'conflict', message: 'Approval is already decided', requestId: 'r1' },
  });
  await expect(decideApproval(client, approvalId, 'deny')).rejects.toMatchObject({ status: 409, code: 'conflict' });
});

test('user settings read and write bypassApprovals', async () => {
  const notifications = {
    timezone: 'UTC',
    quietHours: null,
    digestTimes: ['08:00'],
    pushBudget: 3,
    heartbeatHours: 6,
  };
  const pursuits = { enabled: true, pursuitRunner: 'sandbox', pursuitModel: null, perDay: 3 };
  const read = fakeClient(200, { bypassApprovals: false, notifications, pursuits, pursuitsPaused: true });
  expect(await fetchUserSettings(read.client)).toEqual({
    bypassApprovals: false,
    notifications,
    pursuits,
    pursuitsPaused: true,
  });
  expect(read.calls[0]?.url).toBe('http://api.test/api/v1/me/settings');

  const write = fakeClient(200, { bypassApprovals: true, notifications, pursuits, pursuitsPaused: false });
  expect(await saveUserSettings(write.client, { bypassApprovals: true })).toEqual({
    bypassApprovals: true,
    notifications,
    pursuits,
    pursuitsPaused: false,
  });
  expect(write.calls[0]).toEqual({
    url: 'http://api.test/api/v1/me/settings',
    method: 'PUT',
    body: { bypassApprovals: true },
  });
});

test('firstPendingThread picks the oldest pending approval', () => {
  const newer = { ...pending, id: 'b', threadId: threadB, createdAt: '2026-12-07T11:00:00.000Z' };
  const decided = { ...pending, id: 'c', status: 'approved' as const, createdAt: '2026-12-07T09:00:00.000Z' };
  expect(firstPendingThread([newer, decided, pending])).toBe(threadA);
  expect(firstPendingThread([decided])).toBeNull();
});
