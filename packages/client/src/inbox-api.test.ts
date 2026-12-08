import { expect, test } from 'bun:test';
import type { InboxItem } from '@hector/protocol';
import type { Api, FetchLike } from './api';
import { createApi } from './api';
import {
  fetchUnreadCount,
  fetchVapidPublicKey,
  getInboxItem,
  type InboxStatus,
  listInbox,
  markAllRead,
  openInboxItem,
  patchInboxItem,
  registerPushTarget,
  removePushTargets,
} from './inbox-api';

const itemId = '3f1c2b4a-6d5e-4f70-8a9b-0c1d2e3f4a50';

const item: InboxItem = {
  id: itemId,
  kind: 'job',
  title: 'Morning brief',
  body: 'Rain after 3pm.',
  threadId: '0e6c1f3a-9a2b-4f3e-8d1c-5b7a9c2e4d10',
  jobId: '9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b60',
  approvalId: null,
  approvalKind: null,
  priority: 'normal',
  createdAt: '2026-12-07T10:00:00.000Z',
  readAt: null,
  archivedAt: null,
  feedback: null,
  attachments: [],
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

const listCases: Record<string, { status: InboxStatus; cursor?: string | null; limit?: number; url: string }> = {
  'first page of everything': { status: 'all', url: '/inbox?status=all' },
  'unread with a cursor': { status: 'unread', cursor: 'c1', url: '/inbox?status=unread&cursor=c1' },
  'a null cursor is left out': { status: 'all', cursor: null, limit: 20, url: '/inbox?status=all&limit=20' },
};

for (const [name, tc] of Object.entries(listCases)) {
  test(`listInbox: ${name}`, async () => {
    const page = { items: [item], nextCursor: null, unreadCount: 1 };
    const { client, calls } = fakeClient(200, page);
    expect(await listInbox(client, tc.status, tc.cursor, tc.limit)).toEqual(page);
    expect(calls[0]?.url).toBe(`http://api.test/api/v1${tc.url}`);
  });
}

test('fetchUnreadCount asks for one unread item and returns the count', async () => {
  const { client, calls } = fakeClient(200, { items: [], nextCursor: null, unreadCount: 7 });
  expect(await fetchUnreadCount(client)).toBe(7);
  expect(calls[0]?.url).toBe('http://api.test/api/v1/inbox?status=unread&limit=1');
});

test('patchInboxItem sends the patch and returns the item', async () => {
  const { client, calls } = fakeClient(200, { item: { ...item, feedback: 'up' } });
  expect((await patchInboxItem(client, itemId, { feedback: 'up' })).feedback).toBe('up');
  expect(calls[0]).toEqual({
    url: `http://api.test/api/v1/inbox/${itemId}`,
    method: 'PATCH',
    body: { feedback: 'up' },
  });
});

test('getInboxItem reads one item without changing it', async () => {
  const { client, calls } = fakeClient(200, { item });
  expect(await getInboxItem(client, itemId)).toEqual(item);
  expect(calls).toEqual([{ url: `http://api.test/api/v1/inbox/${itemId}`, method: 'GET', body: null }]);
});

test('openInboxItem loads an unread item then marks it read', async () => {
  const read = { ...item, readAt: '2026-12-07T10:05:00.000Z' };
  const responses = [{ item }, { item: read }];
  const calls: RecordedCall[] = [];
  const client = createApi({
    baseUrl: 'http://api.test',
    mode: 'web',
    tokenStore: { load: async () => null, save: async () => {} },
    fetchImpl: async (input, init) => {
      calls.push({
        url: input,
        method: init.method ?? 'GET',
        body: typeof init.body === 'string' ? JSON.parse(init.body) : null,
      });
      return new Response(JSON.stringify(responses.shift()), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
  });
  expect(await openInboxItem(client, itemId)).toEqual(read);
  expect(calls.map((call) => [call.method, call.body])).toEqual([
    ['GET', null],
    ['PATCH', { read: true }],
  ]);
});

test('openInboxItem leaves an already read item alone', async () => {
  const read = { ...item, readAt: '2026-12-07T10:05:00.000Z' };
  const { client, calls } = fakeClient(200, { item: read });
  expect(await openInboxItem(client, itemId)).toEqual(read);
  expect(calls.map((call) => call.method)).toEqual(['GET']);
});

test('openInboxItem surfaces a missing item', async () => {
  const { client } = fakeClient(404, { error: { code: 'not_found', message: 'Inbox item not found', requestId: 'r' } });
  await expect(openInboxItem(client, itemId)).rejects.toMatchObject({ status: 404, code: 'not_found' });
});

test('markAllRead posts to read-all', async () => {
  const { client, calls } = fakeClient(204);
  await markAllRead(client);
  expect(calls[0]).toEqual({ url: 'http://api.test/api/v1/inbox/read-all', method: 'POST', body: null });
});

test('registerPushTarget posts a web push subscription', async () => {
  const { client, calls } = fakeClient(204);
  const subscription = { endpoint: 'https://push.test/abc', keys: { p256dh: 'p', auth: 'a' } };
  await registerPushTarget(client, { kind: 'webpush', subscription });
  expect(calls[0]).toEqual({
    url: 'http://api.test/api/v1/me/push-targets',
    method: 'POST',
    body: { kind: 'webpush', subscription },
  });
});

test('removePushTargets deletes this device’s targets', async () => {
  const { client, calls } = fakeClient(204);
  await removePushTargets(client);
  expect(calls[0]).toEqual({ url: 'http://api.test/api/v1/me/push-targets', method: 'DELETE', body: null });
});

test('fetchVapidPublicKey returns the key', async () => {
  const { client } = fakeClient(200, { publicKey: 'BPub' });
  expect(await fetchVapidPublicKey(client)).toBe('BPub');
});

test('fetchVapidPublicKey returns null when Web Push is not configured', async () => {
  const { client } = fakeClient(404, {
    error: { code: 'not_found', message: 'Web Push is not configured', requestId: 'r' },
  });
  expect(await fetchVapidPublicKey(client)).toBeNull();
});

test('fetchVapidPublicKey rethrows other failures', async () => {
  const { client } = fakeClient(401, { error: { code: 'unauthorized', message: 'no', requestId: 'r' } });
  await expect(fetchVapidPublicKey(client)).rejects.toMatchObject({ status: 401 });
});
