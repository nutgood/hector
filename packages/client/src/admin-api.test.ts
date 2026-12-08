import { afterEach, expect, test } from 'bun:test';
import {
  actorName,
  auditActionLabel,
  auditDetail,
  auditFields,
  auditPath,
  createInvite,
  type InviteState,
  inviteState,
  setUserEnabled,
  sortInvites,
} from './admin-api';
import { createApi } from './api';

const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
});

const now = new Date('2026-12-08T12:00:00.000Z');
const userId = '0e9b2c4c-6f5d-4c0e-8c33-3f0f1c2b0a01';

const stateCases: Record<
  string,
  [{ usedAt: string | null; revokedAt: string | null; expiresAt: string }, InviteState]
> = {
  pending: [{ usedAt: null, revokedAt: null, expiresAt: '2026-12-08T13:00:00.000Z' }, 'pending'],
  expired: [{ usedAt: null, revokedAt: null, expiresAt: '2026-12-08T11:00:00.000Z' }, 'expired'],
  used: [{ usedAt: '2026-12-08T10:00:00.000Z', revokedAt: null, expiresAt: '2026-12-08T11:00:00.000Z' }, 'used'],
  revoked: [{ usedAt: null, revokedAt: '2026-12-08T10:00:00.000Z', expiresAt: '2026-12-08T13:00:00.000Z' }, 'revoked'],
};

for (const [name, [invite, expected]] of Object.entries(stateCases)) {
  test(`inviteState: ${name}`, () => {
    expect(inviteState(invite, now)).toBe(expected);
  });
}

test('sortInvites puts pending invites first, newest first', () => {
  const base = { usedAt: null, revokedAt: null };
  const sorted = sortInvites(
    [
      { ...base, id: 'old-pending', createdAt: '2026-12-08T09:00:00.000Z', expiresAt: '2026-12-09T09:00:00.000Z' },
      { ...base, id: 'expired', createdAt: '2026-12-08T11:00:00.000Z', expiresAt: '2026-12-08T11:30:00.000Z' },
      { ...base, id: 'new-pending', createdAt: '2026-12-08T10:00:00.000Z', expiresAt: '2026-12-09T10:00:00.000Z' },
    ],
    now,
  );
  expect(sorted.map((invite) => invite.id)).toEqual(['new-pending', 'old-pending', 'expired']);
});

test('auditPath builds both scopes with an optional cursor', () => {
  expect(auditPath('admin', null)).toBe('/admin/audit?limit=50');
  expect(auditPath('me', 'abc', 20)).toBe('/audit?limit=20&cursor=abc');
});

test('audit formatting', () => {
  expect(auditActionLabel('device.revoked')).toBe('Device revoked');
  expect(auditActionLabel('login_failed')).toBe('Login failed');
  expect(auditDetail({ data: { name: 'Laptop', count: 2, nested: { a: 1 } } })).toBe('name: Laptop · count: 2');
  expect(auditFields({ data: { name: 'Laptop', notify: true, nested: { a: 1 } } })).toEqual([
    ['name', 'Laptop'],
    ['notify', 'true'],
  ]);
  expect(actorName(null, [])).toBe('system');
  expect(actorName(userId, [{ id: userId, displayName: 'Ada' }])).toBe('Ada');
  expect(actorName(userId, [])).toBe('0e9b2c4c');
});

test('setUserEnabled and createInvite post to the admin routes', async () => {
  const calls: string[] = [];
  const user = {
    id: userId,
    displayName: 'Ada',
    email: null,
    role: 'member',
    status: 'disabled',
    createdAt: now.toISOString(),
  };
  const invite = {
    id: userId,
    name: 'Bo',
    email: null,
    role: 'member',
    createdAt: now.toISOString(),
    expiresAt: now.toISOString(),
    usedAt: null,
    revokedAt: null,
    createdBy: null,
  };
  globalThis.fetch = (async (input: URL | Request | string, init?: RequestInit) => {
    calls.push(`${init?.method} ${String(input).replace('http://h.test/api/v1', '')} ${init?.body ?? ''}`);
    const payload = String(input).includes('/invites')
      ? { invite, token: 'hci_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', url: 'http://h.test/invite#t' }
      : { user };
    return new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  const api = createApi({
    baseUrl: 'http://h.test',
    mode: 'web',
    tokenStore: { load: async () => null, save: async () => {} },
  });
  expect((await setUserEnabled(api, userId, false)).status).toBe('disabled');
  await setUserEnabled(api, userId, true);
  await createInvite(api, { name: 'Bo', role: 'member', ttlHours: 24 });
  expect(calls).toEqual([
    `POST /admin/users/${userId}/disable `,
    `POST /admin/users/${userId}/enable `,
    'POST /admin/invites {"name":"Bo","role":"member","ttlHours":24}',
  ]);
});
