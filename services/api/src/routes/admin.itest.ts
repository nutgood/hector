import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { FakeClock } from '@hector/core';
import { devices, eq, invites } from '@hector/db';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import type { Hono } from 'hono';
import { hashToken, tokenKind } from '../auth/tokens';
import type { AppEnv } from '../http/env';
import { type TestContext, testApp, testDeps } from '../test-helpers';
import { seedSession, seedUser } from '../test-seed';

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

async function makeActor(role: 'admin' | 'member'): Promise<Harness> {
  const clock = new FakeClock();
  const ctx = testDeps({ clock, db: { app: tdb.app, auth: tdb.auth } });
  const app = testApp(ctx, { peer: '203.0.113.40' });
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

describe('admin authorization', () => {
  test(
    'a member gets 403 and an anonymous caller gets 401',
    async () => {
      const member = await makeActor('member');
      const forbidden = await member.app.request('/api/v1/admin/users', { headers: bearer(member.access) });
      expect(forbidden.status).toBe(403);
      expect((await errorBody(forbidden)).code).toBe('forbidden');

      const clock = new FakeClock();
      const ctx = testDeps({ clock, db: { app: tdb.app, auth: tdb.auth } });
      const app = testApp(ctx, { peer: '203.0.113.40' });
      const anon = await app.request('/api/v1/admin/users');
      expect(anon.status).toBe(401);
      expect((await errorBody(anon)).code).toBe('unauthorized');
    },
    TEST_TIMEOUT_MS,
  );
});

describe('admin users', () => {
  test(
    'lists every user',
    async () => {
      const admin = await makeActor('admin');
      const other = await seedUser(tdb.auth, { role: 'member', displayName: 'Someone' });
      const res = await admin.app.request('/api/v1/admin/users', { headers: bearer(admin.access) });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { items: Array<{ id: string }> };
      const ids = body.items.map((item) => item.id);
      expect(ids).toContain(admin.userId);
      expect(ids).toContain(other);
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'disabling a user revokes their devices and 401s their tokens',
    async () => {
      const admin = await makeActor('admin');
      const victim = await makeActor('member');
      const res = await admin.app.request(`/api/v1/admin/users/${victim.userId}/disable`, {
        method: 'POST',
        headers: bearer(admin.access),
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { user: { id: string; status: string } };
      expect(body.user.id).toBe(victim.userId);
      expect(body.user.status).toBe('disabled');

      const probe = await victim.app.request('/api/v1/me', { headers: bearer(victim.access) });
      expect(probe.status).toBe(401);

      const deviceRows = await tdb.auth.select().from(devices).where(eq(devices.id, victim.deviceId));
      expect(deviceRows[0]?.revokedReason).toBe('user_disabled');
      expect(deviceRows[0]?.revokedAt).not.toBeNull();

      const audit = admin.ctx.auditEvents.find((event) => event.action === 'user.disabled');
      expect(audit?.subjectUserId).toBe(victim.userId);
      expect(audit?.notify).toBe(true);
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'an admin cannot disable themselves',
    async () => {
      const admin = await makeActor('admin');
      const res = await admin.app.request(`/api/v1/admin/users/${admin.userId}/disable`, {
        method: 'POST',
        headers: bearer(admin.access),
      });
      expect(res.status).toBe(409);
      expect(await errorBody(res)).toEqual({ code: 'conflict', message: 'You cannot disable yourself' });
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'enabling a disabled user works and 404s for a missing user',
    async () => {
      const admin = await makeActor('admin');
      const victim = await seedUser(tdb.auth, { role: 'member', status: 'disabled' });
      const enabled = await admin.app.request(`/api/v1/admin/users/${victim}/enable`, {
        method: 'POST',
        headers: bearer(admin.access),
      });
      expect(enabled.status).toBe(200);
      const body = (await enabled.json()) as { user: { status: string } };
      expect(body.user.status).toBe('active');

      const missing = await admin.app.request(`/api/v1/admin/users/${crypto.randomUUID()}/enable`, {
        method: 'POST',
        headers: bearer(admin.access),
      });
      expect(missing.status).toBe(404);
    },
    TEST_TIMEOUT_MS,
  );
});

describe('admin invites', () => {
  test(
    'creates an invite with a fragment URL and a hashed token',
    async () => {
      const admin = await makeActor('admin');
      const res = await admin.app.request('/api/v1/admin/invites', {
        method: 'POST',
        headers: jsonBearer(admin.access),
        body: JSON.stringify({ name: 'Ada', email: 'Ada@Example.COM', role: 'member' }),
      });
      expect(res.status).toBe(201);
      const body = (await res.json()) as {
        invite: { id: string; email: string | null; createdBy: string | null };
        token: string;
        url: string;
      };
      expect(body.url).toBe(`https://hector.test/invite#${body.token}`);
      expect(tokenKind(body.token)).toBe('invite');
      expect(body.invite.email).toBe('ada@example.com');
      expect(body.invite.createdBy).toBe(admin.userId);

      const rows = await tdb.auth.select().from(invites).where(eq(invites.id, body.invite.id));
      const row = rows[0];
      if (row === undefined) {
        throw new Error('missing invite row');
      }
      expect(Array.from(row.tokenHash)).toEqual(Array.from(hashToken(body.token)));
      expect(JSON.stringify({ ...row, tokenHash: null })).not.toContain(body.token);
      expect(row.createdBy).toBe(admin.userId);

      const audit = admin.ctx.auditEvents.find((event) => event.action === 'invite.created');
      expect(audit?.data).toEqual({ inviteId: body.invite.id, role: 'member' });
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'rejects ttl over 24 hours with 400',
    async () => {
      const admin = await makeActor('admin');
      const res = await admin.app.request('/api/v1/admin/invites', {
        method: 'POST',
        headers: jsonBearer(admin.access),
        body: JSON.stringify({ name: 'Ada', role: 'member', ttlHours: 25 }),
      });
      expect(res.status).toBe(400);
      expect((await errorBody(res)).code).toBe('validation_failed');
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'lists invites newest first',
    async () => {
      const admin = await makeActor('admin');
      const first = await admin.app.request('/api/v1/admin/invites', {
        method: 'POST',
        headers: jsonBearer(admin.access),
        body: JSON.stringify({ name: 'First', role: 'member' }),
      });
      admin.clock.advance(60_000);
      const second = await admin.app.request('/api/v1/admin/invites', {
        method: 'POST',
        headers: jsonBearer(admin.access),
        body: JSON.stringify({ name: 'Second', role: 'member' }),
      });
      const firstId = ((await first.json()) as { invite: { id: string } }).invite.id;
      const secondId = ((await second.json()) as { invite: { id: string } }).invite.id;

      const res = await admin.app.request('/api/v1/admin/invites', { headers: bearer(admin.access) });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { items: Array<{ id: string }> };
      const ids = body.items.map((item) => item.id);
      expect(ids.indexOf(secondId)).toBeLessThan(ids.indexOf(firstId));
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'revokes an invite, and handles used, revoked and missing',
    async () => {
      const admin = await makeActor('admin');
      const created = await admin.app.request('/api/v1/admin/invites', {
        method: 'POST',
        headers: jsonBearer(admin.access),
        body: JSON.stringify({ name: 'Revocable', role: 'member' }),
      });
      const inviteId = ((await created.json()) as { invite: { id: string } }).invite.id;

      const revoked = await admin.app.request(`/api/v1/admin/invites/${inviteId}`, {
        method: 'DELETE',
        headers: bearer(admin.access),
      });
      expect(revoked.status).toBe(204);

      const repeat = await admin.app.request(`/api/v1/admin/invites/${inviteId}`, {
        method: 'DELETE',
        headers: bearer(admin.access),
      });
      expect(repeat.status).toBe(204);

      const usedCreated = await admin.app.request('/api/v1/admin/invites', {
        method: 'POST',
        headers: jsonBearer(admin.access),
        body: JSON.stringify({ name: 'Used', role: 'member' }),
      });
      const usedId = ((await usedCreated.json()) as { invite: { id: string } }).invite.id;
      await tdb.auth.update(invites).set({ usedAt: admin.clock.now() }).where(eq(invites.id, usedId));
      const usedDel = await admin.app.request(`/api/v1/admin/invites/${usedId}`, {
        method: 'DELETE',
        headers: bearer(admin.access),
      });
      expect(usedDel.status).toBe(409);
      expect(await errorBody(usedDel)).toEqual({ code: 'conflict', message: 'Invite already used' });

      const missing = await admin.app.request(`/api/v1/admin/invites/${crypto.randomUUID()}`, {
        method: 'DELETE',
        headers: bearer(admin.access),
      });
      expect(missing.status).toBe(404);

      const audit = admin.ctx.auditEvents.filter((event) => event.action === 'invite.revoked');
      expect(audit.length).toBe(1);
    },
    TEST_TIMEOUT_MS,
  );
});

describe('admin signout-all', () => {
  test(
    'revokes every device including the caller',
    async () => {
      const admin = await makeActor('admin');
      const member = await makeActor('member');

      const res = await admin.app.request('/api/v1/admin/signout-all', {
        method: 'POST',
        headers: bearer(admin.access),
      });
      expect(res.status).toBe(204);

      const adminProbe = await admin.app.request('/api/v1/me', { headers: bearer(admin.access) });
      expect(adminProbe.status).toBe(401);
      const memberProbe = await member.app.request('/api/v1/me', { headers: bearer(member.access) });
      expect(memberProbe.status).toBe(401);

      const memberDevice = await tdb.auth.select().from(devices).where(eq(devices.id, member.deviceId));
      expect(memberDevice[0]?.revokedReason).toBe('signout_all');

      const audit = admin.ctx.auditEvents.find((event) => event.action === 'admin.signout_all');
      expect(typeof audit?.data?.revoked).toBe('number');
    },
    TEST_TIMEOUT_MS,
  );
});
