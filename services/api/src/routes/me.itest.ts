import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { FakeClock } from '@hector/core';
import { devices, eq, passkeys } from '@hector/db';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import type { Hono } from 'hono';
import type { AppEnv } from '../http/env';
import { type TestContext, testApp, testDeps } from '../test-helpers';
import { seedPasskey, seedSession, seedUser } from '../test-seed';

const TEST_TIMEOUT_MS = 60_000;

let tdb: TestDatabase;

beforeAll(async () => {
  tdb = await createTestDatabase();
}, TEST_TIMEOUT_MS);

afterAll(async () => {
  await tdb.close();
}, TEST_TIMEOUT_MS);

interface Harness {
  ctx: TestContext;
  app: Hono<AppEnv>;
  clock: FakeClock;
  userId: string;
  access: string;
  deviceId: string;
}

async function makeMember(role: 'admin' | 'member' = 'member'): Promise<Harness> {
  const clock = new FakeClock();
  const ctx = testDeps({ clock, db: { app: tdb.app, auth: tdb.auth } });
  const app = testApp(ctx, { peer: '203.0.113.20' });
  const userId = await seedUser(tdb.auth, { role });
  const session = await seedSession(tdb.auth, { userId, now: clock.now() });
  return { ctx, app, clock, userId, access: session.accessToken, deviceId: session.deviceId };
}

function bearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

function jsonBearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}`, 'content-type': 'application/json' };
}

async function errorBody(res: Response): Promise<{ code: string; message: string }> {
  const body = (await res.json()) as { error?: { code?: string; message?: string } };
  return { code: body.error?.code ?? '', message: body.error?.message ?? '' };
}

async function deviceRow(id: string): Promise<typeof devices.$inferSelect | undefined> {
  const rows = await tdb.auth.select().from(devices).where(eq(devices.id, id));
  return rows[0];
}

async function passkeyCount(userId: string): Promise<number> {
  const rows = await tdb.auth.select({ id: passkeys.id }).from(passkeys).where(eq(passkeys.userId, userId));
  return rows.length;
}

describe('GET/PATCH /me', () => {
  test(
    'reads the current user and updates the display name with trimming',
    async () => {
      const h = await makeMember();
      const before = await h.app.request('/api/v1/me', { headers: bearer(h.access) });
      expect(before.status).toBe(200);
      const beforeBody = (await before.json()) as { user: { id: string; displayName: string; role: string } };
      expect(beforeBody.user.id).toBe(h.userId);
      expect(beforeBody.user.role).toBe('member');

      const patched = await h.app.request('/api/v1/me', {
        method: 'PATCH',
        headers: jsonBearer(h.access),
        body: JSON.stringify({ displayName: '  Ada Lovelace  ' }),
      });
      expect(patched.status).toBe(200);
      const patchedBody = (await patched.json()) as { user: { displayName: string } };
      expect(patchedBody.user.displayName).toBe('Ada Lovelace');

      const reread = await h.app.request('/api/v1/me', { headers: bearer(h.access) });
      const rereadBody = (await reread.json()) as { user: { displayName: string } };
      expect(rereadBody.user.displayName).toBe('Ada Lovelace');
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'rejects an over-long display name with 400',
    async () => {
      const h = await makeMember();
      const res = await h.app.request('/api/v1/me', {
        method: 'PATCH',
        headers: jsonBearer(h.access),
        body: JSON.stringify({ displayName: 'x'.repeat(81) }),
      });
      expect(res.status).toBe(400);
      expect((await errorBody(res)).code).toBe('validation_failed');
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'requires a session',
    async () => {
      const clock = new FakeClock();
      const ctx = testDeps({ clock, db: { app: tdb.app, auth: tdb.auth } });
      const app = testApp(ctx, { peer: '203.0.113.20' });
      const res = await app.request('/api/v1/me');
      expect(res.status).toBe(401);
      expect((await errorBody(res)).code).toBe('unauthorized');
    },
    TEST_TIMEOUT_MS,
  );
});

describe('GET/DELETE /me/devices', () => {
  test(
    'lists devices with exactly one current, ordered by last seen',
    async () => {
      const h = await makeMember();
      await seedSession(tdb.auth, { userId: h.userId, now: h.clock.now() });
      h.clock.advance(60_000);
      await seedSession(tdb.auth, { userId: h.userId, now: h.clock.now() });

      const res = await h.app.request('/api/v1/me/devices', { headers: bearer(h.access) });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { items: Array<{ id: string; current: boolean; lastSeenAt: string }> };
      expect(body.items.length).toBe(3);
      const currents = body.items.filter((item) => item.current);
      expect(currents.length).toBe(1);
      expect(currents[0]?.id).toBe(h.deviceId);
      for (let i = 1; i < body.items.length; i++) {
        const prev = body.items[i - 1];
        const cur = body.items[i];
        if (prev !== undefined && cur !== undefined) {
          expect(Date.parse(prev.lastSeenAt)).toBeGreaterThanOrEqual(Date.parse(cur.lastSeenAt));
        }
      }
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'revokes the caller device, then that token gets 401, and repeat is 204',
    async () => {
      const h = await makeMember();
      const other = await seedSession(tdb.auth, { userId: h.userId, now: h.clock.now() });

      const del = await h.app.request(`/api/v1/me/devices/${other.deviceId}`, {
        method: 'DELETE',
        headers: bearer(h.access),
      });
      expect(del.status).toBe(204);

      const row = await deviceRow(other.deviceId);
      expect(row?.revokedAt).not.toBeNull();
      expect(row?.revokedReason).toBe('user');

      const probe = await h.app.request('/api/v1/me', { headers: bearer(other.accessToken) });
      expect(probe.status).toBe(401);

      const repeat = await h.app.request(`/api/v1/me/devices/${other.deviceId}`, {
        method: 'DELETE',
        headers: bearer(h.access),
      });
      expect(repeat.status).toBe(204);

      const audit = h.ctx.auditEvents.find((event) => event.action === 'session.revoked');
      expect(audit?.deviceId).toBe(other.deviceId);
      expect(audit?.data).toEqual({ reason: 'user' });
    },
    TEST_TIMEOUT_MS,
  );

  test(
    "another user's device is 404 and left untouched",
    async () => {
      const a = await makeMember();
      const b = await makeMember();
      const res = await a.app.request(`/api/v1/me/devices/${b.deviceId}`, {
        method: 'DELETE',
        headers: bearer(a.access),
      });
      expect(res.status).toBe(404);
      expect((await errorBody(res)).code).toBe('not_found');
      const row = await deviceRow(b.deviceId);
      expect(row?.revokedAt).toBeNull();
    },
    TEST_TIMEOUT_MS,
  );
});

describe('GET/PATCH/DELETE /me/passkeys', () => {
  test(
    'lists passkeys ordered by created_at',
    async () => {
      const h = await makeMember();
      const first = await seedPasskey(tdb.auth, {
        userId: h.userId,
        name: 'First',
        createdAt: new Date(h.clock.now().getTime() - 1000),
      });
      const second = await seedPasskey(tdb.auth, { userId: h.userId, name: 'Second', createdAt: h.clock.now() });
      const res = await h.app.request('/api/v1/me/passkeys', { headers: bearer(h.access) });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { items: Array<{ id: string; name: string }> };
      expect(body.items.map((item) => item.id)).toEqual([first, second]);
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'renames a passkey',
    async () => {
      const h = await makeMember();
      const passkeyId = await seedPasskey(tdb.auth, { userId: h.userId, name: 'Old' });
      const res = await h.app.request(`/api/v1/me/passkeys/${passkeyId}`, {
        method: 'PATCH',
        headers: jsonBearer(h.access),
        body: JSON.stringify({ name: 'Yubikey' }),
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { passkey: { id: string; name: string } };
      expect(body.passkey.id).toBe(passkeyId);
      expect(body.passkey.name).toBe('Yubikey');
      const audit = h.ctx.auditEvents.find((event) => event.action === 'auth.passkey_renamed');
      expect(audit?.subjectUserId).toBe(h.userId);
    },
    TEST_TIMEOUT_MS,
  );

  test(
    "renaming another user's passkey is 404 and leaves the name",
    async () => {
      const a = await makeMember();
      const b = await makeMember();
      const bPasskey = await seedPasskey(tdb.auth, { userId: b.userId, name: 'Victim' });
      const res = await a.app.request(`/api/v1/me/passkeys/${bPasskey}`, {
        method: 'PATCH',
        headers: jsonBearer(a.access),
        body: JSON.stringify({ name: 'Hijacked' }),
      });
      expect(res.status).toBe(404);
      expect((await errorBody(res)).code).toBe('not_found');
      const rows = await tdb.auth.select({ name: passkeys.name }).from(passkeys).where(eq(passkeys.id, bPasskey));
      expect(rows[0]?.name).toBe('Victim');
    },
    TEST_TIMEOUT_MS,
  );

  test(
    "deleting another user's passkey is 404 and leaves the row",
    async () => {
      const a = await makeMember();
      const b = await makeMember();
      const bFirst = await seedPasskey(tdb.auth, { userId: b.userId });
      await seedPasskey(tdb.auth, { userId: b.userId });
      const res = await a.app.request(`/api/v1/me/passkeys/${bFirst}`, { method: 'DELETE', headers: bearer(a.access) });
      expect(res.status).toBe(404);
      expect(await passkeyCount(b.userId)).toBe(2);
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'deletes one of two passkeys',
    async () => {
      const h = await makeMember();
      const first = await seedPasskey(tdb.auth, { userId: h.userId });
      await seedPasskey(tdb.auth, { userId: h.userId });
      const res = await h.app.request(`/api/v1/me/passkeys/${first}`, { method: 'DELETE', headers: bearer(h.access) });
      expect(res.status).toBe(204);
      expect(await passkeyCount(h.userId)).toBe(1);
      const audit = h.ctx.auditEvents.find((event) => event.action === 'auth.passkey_removed');
      expect(audit?.notify).toBe(true);
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'refuses to delete the only passkey with 409 last_passkey',
    async () => {
      const h = await makeMember();
      const only = await seedPasskey(tdb.auth, { userId: h.userId });
      const res = await h.app.request(`/api/v1/me/passkeys/${only}`, { method: 'DELETE', headers: bearer(h.access) });
      expect(res.status).toBe(409);
      expect((await errorBody(res)).code).toBe('last_passkey');
      expect(await passkeyCount(h.userId)).toBe(1);
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'concurrent deletes of two passkeys keep exactly one',
    async () => {
      const h = await makeMember();
      const first = await seedPasskey(tdb.auth, { userId: h.userId });
      const second = await seedPasskey(tdb.auth, { userId: h.userId });
      const results = await Promise.all(
        [first, second].map(async (id) => {
          const res = await h.app.request(`/api/v1/me/passkeys/${id}`, { method: 'DELETE', headers: bearer(h.access) });
          return res.status;
        }),
      );
      expect(results.filter((status) => status === 204).length).toBe(1);
      expect(results.filter((status) => status === 409).length).toBe(1);
      expect(await passkeyCount(h.userId)).toBe(1);
    },
    TEST_TIMEOUT_MS,
  );
});
