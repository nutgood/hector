import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { FakeClock } from '@hector/core';
import { auditEvents } from '@hector/db';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import type { Hono } from 'hono';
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
}

async function makeActor(role: 'admin' | 'member'): Promise<Harness> {
  const clock = new FakeClock();
  const ctx = testDeps({ clock, db: { app: tdb.app, auth: tdb.auth } });
  const app = testApp(ctx, { peer: '203.0.113.60' });
  const userId = await seedUser(tdb.auth, { role });
  const session = await seedSession(tdb.auth, { userId, now: clock.now() });
  return { ctx, app, clock, userId, access: session.accessToken };
}

function bearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

async function errorBody(res: Response): Promise<{ code: string; message: string }> {
  const body = (await res.json()) as { error?: { code?: string; message?: string } };
  return { code: body.error?.code ?? '', message: body.error?.message ?? '' };
}

interface InsertSpec {
  at: Date;
  actorUserId?: string | null;
  subjectUserId?: string | null;
}

async function insertEvents(rows: InsertSpec[]): Promise<Array<{ id: string; at: number }>> {
  const out: Array<{ id: string; at: number }> = [];
  for (const row of rows) {
    const inserted = await tdb.auth
      .insert(auditEvents)
      .values({
        at: row.at,
        action: 'auth.session_created',
        actorUserId: row.actorUserId ?? null,
        subjectUserId: row.subjectUserId ?? null,
      })
      .returning({ id: auditEvents.id });
    const created = inserted[0];
    if (created === undefined) {
      throw new Error('audit insert returned no row');
    }
    out.push({ id: created.id, at: row.at.getTime() });
  }
  return out;
}

describe('audit pagination', () => {
  test(
    'pages 7 events with limit 3 in strict at-desc, id-desc order',
    async () => {
      const admin = await makeActor('admin');
      const base = Date.parse('2026-05-05T10:00:00.000Z');
      const offsets = [60_000, 50_000, 40_000, 40_000, 30_000, 20_000, 10_000];
      const inserted = await insertEvents(
        offsets.map((offset) => ({ at: new Date(base + offset), actorUserId: admin.userId })),
      );

      const expected = inserted
        .slice()
        .sort((a, b) => (a.at !== b.at ? b.at - a.at : a.id < b.id ? 1 : -1))
        .map((row) => row.id);

      const pageLengths: number[] = [];
      const collected: string[] = [];
      let cursor: string | null = null;
      for (let page = 0; page < 10; page++) {
        const url = cursor === null ? '/api/v1/admin/audit?limit=3' : `/api/v1/admin/audit?limit=3&cursor=${cursor}`;
        const res = await admin.app.request(url, { headers: bearer(admin.access) });
        expect(res.status).toBe(200);
        const body = (await res.json()) as { items: Array<{ id: string }>; nextCursor: string | null };
        pageLengths.push(body.items.length);
        for (const item of body.items) {
          collected.push(item.id);
        }
        cursor = body.nextCursor;
        if (cursor === null) {
          break;
        }
      }

      expect(pageLengths).toEqual([3, 3, 1]);
      expect(collected).toEqual(expected);
      expect(new Set(collected).size).toBe(7);
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'rejects an invalid cursor with 400',
    async () => {
      const admin = await makeActor('admin');
      const badPattern = await admin.app.request('/api/v1/admin/audit?cursor=zz!zz', { headers: bearer(admin.access) });
      expect(badPattern.status).toBe(400);
      expect((await errorBody(badPattern)).code).toBe('validation_failed');

      const noPipe = Buffer.from('noseparator', 'utf8').toString('base64url');
      const noSeparator = await admin.app.request(`/api/v1/admin/audit?cursor=${noPipe}`, {
        headers: bearer(admin.access),
      });
      expect(noSeparator.status).toBe(400);
      expect((await errorBody(noSeparator)).code).toBe('validation_failed');
    },
    TEST_TIMEOUT_MS,
  );
});

describe('audit visibility', () => {
  test(
    'a member sees only their events; an admin sees all',
    async () => {
      const memberA = await makeActor('member');
      const memberB = await makeActor('member');
      const admin = await makeActor('admin');
      const now = new Date();

      const inserted = await insertEvents([
        { at: now, actorUserId: memberA.userId, subjectUserId: memberA.userId },
        { at: now, actorUserId: memberA.userId, subjectUserId: null },
        { at: now, actorUserId: null, subjectUserId: memberA.userId },
        { at: now, actorUserId: memberB.userId, subjectUserId: memberB.userId },
        { at: now, actorUserId: null, subjectUserId: null },
      ]);
      const aVisible = inserted.slice(0, 3).map((row) => row.id);
      const allIds = inserted.map((row) => row.id);

      const memberRes = await memberA.app.request('/api/v1/audit', { headers: bearer(memberA.access) });
      expect(memberRes.status).toBe(200);
      const memberBody = (await memberRes.json()) as { items: Array<{ id: string }> };
      expect(memberBody.items.map((item) => item.id).sort()).toEqual(aVisible.slice().sort());

      const adminRes = await admin.app.request('/api/v1/admin/audit', { headers: bearer(admin.access) });
      expect(adminRes.status).toBe(200);
      const adminBody = (await adminRes.json()) as { items: Array<{ id: string }> };
      const adminIds = adminBody.items.map((item) => item.id);
      for (const id of allIds) {
        expect(adminIds).toContain(id);
      }
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'a member gets 403 on the admin audit route, anonymous gets 401',
    async () => {
      const member = await makeActor('member');
      const forbidden = await member.app.request('/api/v1/admin/audit', { headers: bearer(member.access) });
      expect(forbidden.status).toBe(403);
      expect((await errorBody(forbidden)).code).toBe('forbidden');

      const clock = new FakeClock();
      const ctx = testDeps({ clock, db: { app: tdb.app, auth: tdb.auth } });
      const app = testApp(ctx, { peer: '203.0.113.60' });
      const anon = await app.request('/api/v1/admin/audit');
      expect(anon.status).toBe(401);
      expect((await errorBody(anon)).code).toBe('unauthorized');
    },
    TEST_TIMEOUT_MS,
  );
});
