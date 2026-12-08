import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { FakeClock } from '@hector/core';
import { eq, inboxItems, providers, pursuits, runners } from '@hector/db';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import type {
  AdminPursuitList,
  AdminSettings,
  Pursuit,
  PursuitDetail,
  PursuitList,
  PursuitResponse,
  UserSettings,
} from '@hector/protocol';
import type { Hono } from 'hono';
import { hashToken } from '../auth/tokens';
import type { AppEnv } from '../http/env';
import { claimQueuedPursuits } from '../inbox/scheduler';
import { defaultPursuitSettings } from '../pursuits/settings';
import { type TestContext, testApp, testDeps } from '../test-helpers';
import { seedSession, seedUser } from '../test-seed';

const TIMEOUT_MS = 60_000;
const MINUTE_MS = 60 * 1000;
const NOW = '2026-03-07T15:00:00.000Z';

let tdb: TestDatabase;

beforeAll(async () => {
  tdb = await createTestDatabase();
}, TIMEOUT_MS);

afterAll(async () => {
  await tdb.close();
}, TIMEOUT_MS);

interface Actor {
  ctx: TestContext;
  app: Hono<AppEnv>;
  userId: string;
  access: string;
}

async function makeActor(role: 'admin' | 'member' = 'member', displayName = 'Seed User'): Promise<Actor> {
  const clock = new FakeClock(NOW);
  const ctx = testDeps({ clock, db: { app: tdb.app, auth: tdb.auth } });
  const userId = await seedUser(tdb.auth, { role, displayName });
  const session = await seedSession(tdb.auth, { userId, now: clock.now() });
  return { ctx, app: testApp(ctx, { peer: '203.0.113.91' }), userId, access: session.accessToken };
}

function call(actor: Actor, path: string, init: { method?: string; body?: unknown } = {}): Promise<Response> {
  return Promise.resolve(
    actor.app.request(path, {
      method: init.method ?? 'GET',
      headers: { Authorization: `Bearer ${actor.access}`, 'content-type': 'application/json' },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    }),
  );
}

async function json<T>(res: Response, status = 200): Promise<T> {
  expect(res.status).toBe(status);
  return (await res.json()) as T;
}

let seedCount = 0;

async function seedPursuit(userId: string, values: Partial<typeof pursuits.$inferInsert> = {}): Promise<string> {
  seedCount += 1;
  const rows = await tdb.auth
    .insert(pursuits)
    .values({
      userId,
      title: `Pursuit ${seedCount}`,
      goal: 'Find something useful',
      why: 'Noticed a pattern',
      createdAt: new Date(Date.parse(NOW) - (100 - seedCount) * MINUTE_MS),
      ...values,
    })
    .returning({ id: pursuits.id });
  const id = rows[0]?.id;
  if (id === undefined) throw new Error('pursuit insert returned no row');
  return id;
}

async function seedRunner(ownerId: string, kind: 'personal' | 'sandbox', revoked = false): Promise<string> {
  const rows = await tdb.auth
    .insert(runners)
    .values({
      ownerId,
      name: `${kind}-box`,
      kind,
      platform: 'linux',
      tokenHash: hashToken(crypto.randomUUID()),
      revokedAt: revoked ? new Date(NOW) : null,
    })
    .returning({ id: runners.id });
  const id = rows[0]?.id;
  if (id === undefined) throw new Error('runner insert returned no row');
  return id;
}

async function pursuitRow(id: string): Promise<typeof pursuits.$inferSelect> {
  const rows = await tdb.auth.select().from(pursuits).where(eq(pursuits.id, id));
  const row = rows[0];
  if (row === undefined) throw new Error('pursuit missing');
  return row;
}

describe('user routes', () => {
  test(
    'lists newest first with a status filter and hides other users',
    async () => {
      const alice = await makeActor();
      const bob = await makeActor();
      const older = await seedPursuit(alice.userId, {
        status: 'done',
        steps: 12,
        usage: { inputTokens: 5, outputTokens: 7 },
      });
      const newer = await seedPursuit(alice.userId, { status: 'queued' });
      const running = await seedPursuit(alice.userId, { status: 'running', model: 'local/qwen' });
      await seedPursuit(bob.userId);

      const all = await json<PursuitList>(await call(alice, '/api/v1/pursuits'));
      expect(all.pursuits.map((p) => p.id)).toEqual([running, newer, older]);
      expect(all.pursuits[2]).toMatchObject({ status: 'done', steps: 12, usage: { inputTokens: 5, outputTokens: 7 } });
      expect(all.pursuits[1]).toMatchObject({ usage: { inputTokens: 0, outputTokens: 0 }, stopRequestedAt: null });

      const filters: Record<string, string[]> = { queued: [newer], running: [running], done: [older], failed: [] };
      for (const [status, ids] of Object.entries(filters)) {
        const page = await json<PursuitList>(await call(alice, `/api/v1/pursuits?status=${status}`));
        expect(
          page.pursuits.map((p) => p.id),
          status,
        ).toEqual(ids);
      }
      expect((await call(alice, '/api/v1/pursuits?status=bogus')).status).toBe(400);

      const bobs = await json<PursuitList>(await call(bob, '/api/v1/pursuits'));
      expect(bobs.pursuits.every((p) => ![older, newer, running].includes(p.id))).toBe(true);
      expect(bobs.pursuits).toHaveLength(1);
      expect((await call(bob, `/api/v1/pursuits/${newer}`)).status).toBe(404);
      expect((await call(bob, `/api/v1/pursuits/${newer}/stop`, { method: 'POST' })).status).toBe(404);
      expect((await pursuitRow(newer)).status).toBe('queued');
    },
    TIMEOUT_MS,
  );

  test(
    'detail includes children and the deliverable summary',
    async () => {
      const alice = await makeActor();
      const items = await tdb.auth
        .insert(inboxItems)
        .values({ userId: alice.userId, kind: 'job', title: 'Here it is', createdAt: new Date(NOW), feedback: 'up' })
        .returning({ id: inboxItems.id });
      const itemId = items[0]?.id ?? '';
      const parent = await seedPursuit(alice.userId, { status: 'done', deliverableItemId: itemId });
      const first = await seedPursuit(alice.userId, { parentId: parent, depth: 1 });
      const second = await seedPursuit(alice.userId, { parentId: parent, depth: 1, status: 'running' });
      await seedPursuit(alice.userId, { parentId: first, depth: 2 });

      const detail = await json<PursuitDetail>(await call(alice, `/api/v1/pursuits/${parent}`));
      expect(detail.pursuit).toMatchObject({ id: parent, deliverableItemId: itemId, depth: 0 });
      expect(detail.children.map((p) => p.id)).toEqual([second, first]);
      expect(detail.deliverable).toEqual({
        id: itemId,
        title: 'Here it is',
        createdAt: NOW,
        readAt: null,
        feedback: 'up',
      });

      const leaf = await json<PursuitDetail>(await call(alice, `/api/v1/pursuits/${second}`));
      expect(leaf).toMatchObject({ children: [], deliverable: null, pursuit: { parentId: parent } });
      expect((await call(alice, `/api/v1/pursuits/${crypto.randomUUID()}`)).status).toBe(404);
      expect((await call(alice, '/api/v1/pursuits/not-a-uuid')).status).toBe(400);
    },
    TIMEOUT_MS,
  );

  test(
    'stop ends a queued Pursuit at once and flags a running one',
    async () => {
      const alice = await makeActor();
      const queued = await seedPursuit(alice.userId);
      const running = await seedPursuit(alice.userId, { status: 'running', startedAt: new Date(NOW) });
      const done = await seedPursuit(alice.userId, { status: 'done' });

      const stopped = await json<PursuitResponse>(
        await call(alice, `/api/v1/pursuits/${queued}/stop`, { method: 'POST' }),
      );
      expect(stopped.pursuit).toMatchObject({ status: 'stopped', stopRequestedAt: NOW, finishedAt: NOW });

      const flagged = await json<PursuitResponse>(
        await call(alice, `/api/v1/pursuits/${running}/stop`, { method: 'POST' }),
      );
      expect(flagged.pursuit).toMatchObject({ status: 'running', stopRequestedAt: NOW, finishedAt: null });

      alice.ctx.clock.advance(5 * MINUTE_MS);
      const again = await json<PursuitResponse>(
        await call(alice, `/api/v1/pursuits/${running}/stop`, { method: 'POST' }),
      );
      expect(again.pursuit.stopRequestedAt).toBe(NOW);

      const conflicts: Record<string, string> = { 'already stopped': queued, done };
      for (const [name, id] of Object.entries(conflicts)) {
        expect((await call(alice, `/api/v1/pursuits/${id}/stop`, { method: 'POST' })).status, name).toBe(409);
      }
      expect((await call(alice, `/api/v1/pursuits/${crypto.randomUUID()}/stop`, { method: 'POST' })).status).toBe(404);
    },
    TIMEOUT_MS,
  );
});

describe('user settings', () => {
  test(
    'pursuits settings default, merge on PUT and keep other settings',
    async () => {
      const alice = await makeActor();
      const initial = await json<UserSettings>(await call(alice, '/api/v1/me/settings'));
      expect(initial.pursuits).toEqual(defaultPursuitSettings);

      const runnerId = await seedRunner(alice.userId, 'personal');
      const providerRows = await tdb.auth
        .insert(providers)
        .values({
          name: 'Local',
          kind: 'openai_compatible',
          baseUrl: 'http://127.0.0.1:1',
          models: ['qwen'],
          enabled: true,
        })
        .returning({ id: providers.id });
      const model = `${providerRows[0]?.id ?? ''}/qwen`;

      const first = await json<UserSettings>(
        await call(alice, '/api/v1/me/settings', {
          method: 'PUT',
          body: { bypassApprovals: true, pursuits: { pursuitRunner: runnerId, perDay: 5 } },
        }),
      );
      expect(first).toMatchObject({
        bypassApprovals: true,
        pursuits: { ...defaultPursuitSettings, pursuitRunner: runnerId, perDay: 5 },
      });

      const second = await json<UserSettings>(
        await call(alice, '/api/v1/me/settings', {
          method: 'PUT',
          body: { pursuits: { enabled: false, pursuitModel: [model] } },
        }),
      );
      expect(second.pursuits).toEqual({ enabled: false, pursuitRunner: runnerId, pursuitModel: [model], perDay: 5 });

      const notificationsOnly = await json<UserSettings>(
        await call(alice, '/api/v1/me/settings', { method: 'PUT', body: { notifications: { pushBudget: 1 } } }),
      );
      expect(notificationsOnly.pursuits).toEqual(second.pursuits);

      const cleared = await json<UserSettings>(
        await call(alice, '/api/v1/me/settings', {
          method: 'PUT',
          body: { pursuits: { pursuitModel: null, pursuitRunner: 'sandbox' } },
        }),
      );
      expect(cleared.pursuits).toEqual({ enabled: false, pursuitRunner: 'sandbox', pursuitModel: null, perDay: 5 });
    },
    TIMEOUT_MS,
  );

  test(
    'rejects invalid pursuits settings and runners the user does not own',
    async () => {
      const alice = await makeActor();
      const bob = await makeActor();
      const runnerIds = {
        "another user's runner": await seedRunner(bob.userId, 'personal'),
        'a sandbox runner': await seedRunner(alice.userId, 'sandbox'),
        'a revoked runner': await seedRunner(alice.userId, 'personal', true),
        'an unknown runner': crypto.randomUUID(),
      };
      const cases: Record<string, unknown> = {
        ...Object.fromEntries(Object.entries(runnerIds).map(([name, id]) => [name, { pursuitRunner: id }])),
        'a non-uuid runner': { pursuitRunner: 'laptop' },
        'perDay 0': { perDay: 0 },
        'perDay 11': { perDay: 11 },
        'a fractional perDay': { perDay: 2.5 },
        'an empty model chain': { pursuitModel: [] },
        'a model from no enabled provider': { pursuitModel: [`${crypto.randomUUID()}/qwen`] },
        'an unknown field': { maxSteps: 10 },
      };
      for (const [name, pursuits] of Object.entries(cases)) {
        const res = await call(alice, '/api/v1/me/settings', { method: 'PUT', body: { pursuits } });
        expect(res.status, name).toBe(400);
      }
      const after = await json<UserSettings>(await call(alice, '/api/v1/me/settings'));
      expect(after.pursuits).toEqual(defaultPursuitSettings);
    },
    TIMEOUT_MS,
  );
});

describe('admin', () => {
  test(
    'instance settings default and validate pursuit limits',
    async () => {
      const admin = await makeActor('admin');
      const member = await makeActor();
      const initial = await json<AdminSettings>(await call(admin, '/api/v1/admin/settings'));
      expect(initial).toMatchObject({ pursuitsPaused: false, maxSteps: 60, maxMinutes: 30 });

      const updated = await json<AdminSettings>(
        await call(admin, '/api/v1/admin/settings', { method: 'PUT', body: { maxSteps: 120, maxMinutes: 45 } }),
      );
      expect(updated).toMatchObject({ pursuitsPaused: false, maxSteps: 120, maxMinutes: 45 });

      const invalid: Record<string, unknown> = {
        'maxSteps 4': { maxSteps: 4 },
        'maxSteps 201': { maxSteps: 201 },
        'maxMinutes 4': { maxMinutes: 4 },
        'maxMinutes 241': { maxMinutes: 241 },
        'a non-boolean pause': { pursuitsPaused: 'yes' },
      };
      for (const [name, body] of Object.entries(invalid)) {
        expect((await call(admin, '/api/v1/admin/settings', { method: 'PUT', body })).status, name).toBe(400);
      }
      expect((await call(member, '/api/v1/admin/settings', { method: 'PUT', body: { maxSteps: 10 } })).status).toBe(
        403,
      );

      const restored = await json<AdminSettings>(
        await call(admin, '/api/v1/admin/settings', { method: 'PUT', body: { maxSteps: 60, maxMinutes: 30 } }),
      );
      expect(restored).toMatchObject({ maxSteps: 60, maxMinutes: 30 });
    },
    TIMEOUT_MS,
  );

  test(
    "lists everyone's Pursuits with display names and usage",
    async () => {
      const admin = await makeActor('admin', 'Admin');
      const carol = await makeActor('member', 'Carol');
      const dave = await makeActor('member', 'Dave');
      const carols = await seedPursuit(carol.userId, {
        status: 'done',
        steps: 30,
        usage: { inputTokens: 1000, outputTokens: 200 },
        model: 'local/qwen',
      });
      const daves = await seedPursuit(dave.userId, { status: 'running' });

      const list = await json<AdminPursuitList>(await call(admin, '/api/v1/admin/pursuits'));
      const byId = new Map(list.pursuits.map((p) => [p.id, p]));
      expect(byId.get(carols)).toMatchObject({
        userId: carol.userId,
        displayName: 'Carol',
        steps: 30,
        usage: { inputTokens: 1000, outputTokens: 200 },
        model: 'local/qwen',
      });
      expect(byId.get(daves)).toMatchObject({ userId: dave.userId, displayName: 'Dave', status: 'running' });
      const created = list.pursuits.map((p) => Date.parse(p.createdAt));
      expect(created).toEqual([...created].sort((a, b) => b - a));

      const running = await json<AdminPursuitList>(await call(admin, '/api/v1/admin/pursuits?status=running'));
      expect(running.pursuits.every((p: Pursuit) => p.status === 'running')).toBe(true);
      expect(running.pursuits.some((p) => p.id === daves)).toBe(true);

      expect((await call(carol, '/api/v1/admin/pursuits')).status).toBe(403);
    },
    TIMEOUT_MS,
  );

  test(
    'pausing flags running Pursuits to stop and leaves queued ones to run after resume, with audit',
    async () => {
      const admin = await makeActor('admin');
      const erin = await makeActor();
      const frank = await makeActor();
      const queued = await seedPursuit(erin.userId);
      const running = await seedPursuit(frank.userId, { status: 'running' });
      const done = await seedPursuit(erin.userId, {
        status: 'done',
        finishedAt: new Date(Date.parse(NOW) - MINUTE_MS),
      });

      const paused = await json<AdminSettings>(
        await call(admin, '/api/v1/admin/settings', { method: 'PUT', body: { pursuitsPaused: true } }),
      );
      expect(paused.pursuitsPaused).toBe(true);

      expect(await pursuitRow(queued)).toMatchObject({ status: 'queued', stopRequestedAt: null, finishedAt: null });
      expect(await claimQueuedPursuits(admin.ctx.deps, 100)).toEqual([]);
      expect(await pursuitRow(running)).toMatchObject({
        status: 'running',
        stopRequestedAt: new Date(NOW),
        finishedAt: null,
      });
      expect(await pursuitRow(done)).toMatchObject({ status: 'done', stopRequestedAt: null });

      const pauses = admin.ctx.auditEvents.filter((event) => event.action === 'pursuits.pause');
      expect(pauses).toHaveLength(1);
      expect(pauses[0]).toMatchObject({ actorUserId: admin.userId });
      expect(pauses[0]?.data?.stopped).toBeUndefined();
      expect(Number(pauses[0]?.data?.stopping)).toBeGreaterThanOrEqual(1);

      await json<AdminSettings>(
        await call(admin, '/api/v1/admin/settings', { method: 'PUT', body: { pursuitsPaused: true } }),
      );
      expect(admin.ctx.auditEvents.filter((event) => event.action === 'pursuits.pause')).toHaveLength(1);

      const resumed = await json<AdminSettings>(
        await call(admin, '/api/v1/admin/settings', { method: 'PUT', body: { pursuitsPaused: false } }),
      );
      expect(resumed.pursuitsPaused).toBe(false);
      expect(admin.ctx.auditEvents.filter((event) => event.action === 'pursuits.resume')).toHaveLength(1);
      expect(await pursuitRow(running)).toMatchObject({ status: 'running' });
      const claimed = await claimQueuedPursuits(admin.ctx.deps, 100);
      expect(claimed.map((pursuit) => pursuit.id)).toContain(queued);
      expect(await pursuitRow(queued)).toMatchObject({ status: 'running', stopRequestedAt: null });
    },
    TIMEOUT_MS,
  );
});
