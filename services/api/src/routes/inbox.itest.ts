import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { FakeClock } from '@hector/core';
import { approvals, eq, inboxItems, instanceSettings, jobs, pushTargets, threads, withUser } from '@hector/db';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import type { InboxItem, InboxPage, UserSettings } from '@hector/protocol';
import type { Hono } from 'hono';
import { sweepInterruptedTurns } from '../chat/sweep';
import type { AppEnv } from '../http/env';
import { defaultNotificationSettings } from '../inbox/settings';
import { defaultPursuitSettings } from '../pursuits/settings';
import { type TestContext, testApp, testDeps } from '../test-helpers';
import { seedSession, seedUser } from '../test-seed';
import { requestApproval } from '../tools/approvals';

const TEST_TIMEOUT_MS = 60_000;
const MINUTE_MS = 60 * 1000;

let tdb: TestDatabase;

beforeAll(async () => {
  tdb = await createTestDatabase();
}, TEST_TIMEOUT_MS);

afterAll(async () => {
  await tdb.close();
}, TEST_TIMEOUT_MS);

interface Actor {
  ctx: TestContext;
  clock: FakeClock;
  app: Hono<AppEnv>;
  userId: string;
  deviceId: string;
  access: string;
}

async function makeActor(): Promise<Actor> {
  const clock = new FakeClock();
  const ctx = testDeps({
    clock,
    db: { app: tdb.app, auth: tdb.auth },
    approvalTiming: { pollMs: 10, timeoutMs: 15 * MINUTE_MS },
  });
  const userId = await seedUser(tdb.auth, { role: 'member' });
  const session = await seedSession(tdb.auth, { userId, now: clock.now() });
  return {
    ctx,
    clock,
    app: testApp(ctx, { peer: '203.0.113.80' }),
    userId,
    deviceId: session.deviceId,
    access: session.accessToken,
  };
}

async function secondDevice(actor: Actor): Promise<{ deviceId: string; access: string }> {
  const session = await seedSession(tdb.auth, { userId: actor.userId, now: actor.clock.now(), name: 'Second' });
  return { deviceId: session.deviceId, access: session.accessToken };
}

async function call(
  actor: Actor,
  path: string,
  init: { method?: string; body?: unknown; access?: string } = {},
): Promise<Response> {
  const headers: Record<string, string> = { Authorization: `Bearer ${init.access ?? actor.access}` };
  if (init.body !== undefined) headers['content-type'] = 'application/json';
  return actor.app.request(path, {
    method: init.method ?? 'GET',
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

async function listPage(actor: Actor, query = ''): Promise<InboxPage> {
  const res = await call(actor, `/api/v1/inbox${query}`);
  expect(res.status).toBe(200);
  return (await res.json()) as InboxPage;
}

interface SeedItem {
  title: string;
  priority?: 'blocker' | 'timely' | 'normal';
  minutesAgo: number;
  read?: boolean;
  archived?: boolean;
}

async function seedItems(actor: Actor, items: SeedItem[]): Promise<Map<string, string>> {
  const now = actor.clock.now().getTime();
  const rows = await withUser(tdb.app, { userId: actor.userId, role: 'member' }, (tx) =>
    tx
      .insert(inboxItems)
      .values(
        items.map((item) => {
          const at = new Date(now - item.minutesAgo * MINUTE_MS);
          return {
            userId: actor.userId,
            kind: 'job',
            title: item.title,
            body: `Body of ${item.title}`,
            priority: item.priority ?? 'normal',
            createdAt: at,
            readAt: item.read === true ? at : null,
            archivedAt: item.archived === true ? at : null,
          };
        }),
      )
      .returning({ id: inboxItems.id, title: inboxItems.title }),
  );
  return new Map(rows.map((row) => [row.title, row.id]));
}

function itemIdOf(title: string, ids: Map<string, string>): string {
  const id = ids.get(title);
  if (id === undefined) throw new Error(`no seeded item ${title}`);
  return id;
}

async function allTitles(actor: Actor, status: 'all' | 'unread', limit: number): Promise<string[]> {
  const titles: string[] = [];
  let cursor: string | null = null;
  do {
    const query: string = `?status=${status}&limit=${limit}${cursor === null ? '' : `&cursor=${cursor}`}`;
    const page = await listPage(actor, query);
    expect(page.items.length).toBeLessThanOrEqual(limit);
    titles.push(...page.items.map((item) => item.title));
    cursor = page.nextCursor;
  } while (cursor !== null);
  return titles;
}

const mixedInbox: SeedItem[] = [
  { title: 'oldest normal', minutesAgo: 50 },
  { title: 'unread blocker', priority: 'blocker', minutesAgo: 40 },
  { title: 'timely', priority: 'timely', minutesAgo: 30, read: true },
  { title: 'read blocker', priority: 'blocker', minutesAgo: 20, read: true },
  { title: 'archived newest', minutesAgo: 1, archived: true },
  { title: 'older unread blocker', priority: 'blocker', minutesAgo: 60 },
  { title: 'newest normal', minutesAgo: 10 },
];

describe('inbox listing', () => {
  const cases: Record<string, { status: 'all' | 'unread'; limit: number; expected: string[] }> = {
    'all in one page': {
      status: 'all',
      limit: 50,
      expected: ['read blocker', 'unread blocker', 'older unread blocker', 'newest normal', 'timely', 'oldest normal'],
    },
    'all paginated by 2': {
      status: 'all',
      limit: 2,
      expected: ['read blocker', 'unread blocker', 'older unread blocker', 'newest normal', 'timely', 'oldest normal'],
    },
    'all paginated by 1': {
      status: 'all',
      limit: 1,
      expected: ['read blocker', 'unread blocker', 'older unread blocker', 'newest normal', 'timely', 'oldest normal'],
    },
    'unread paginated by 2': {
      status: 'unread',
      limit: 2,
      expected: ['read blocker', 'unread blocker', 'older unread blocker', 'newest normal', 'oldest normal'],
    },
  };

  for (const [name, tc] of Object.entries(cases)) {
    test(
      name,
      async () => {
        const actor = await makeActor();
        await seedItems(actor, mixedInbox);
        expect(await allTitles(actor, tc.status, tc.limit)).toEqual(tc.expected);
      },
      TEST_TIMEOUT_MS,
    );
  }

  test(
    'reports the unread count of unarchived items and maps every field',
    async () => {
      const actor = await makeActor();
      const ids = await seedItems(actor, mixedInbox);
      const page = await listPage(actor, '?limit=1');
      expect(page.unreadCount).toBe(4);
      expect(page.nextCursor).not.toBeNull();
      const all = await listPage(actor);
      expect(all.items.find((item) => item.title === 'unread blocker')).toEqual({
        id: itemIdOf('unread blocker', ids),
        kind: 'job',
        title: 'unread blocker',
        body: 'Body of unread blocker',
        threadId: null,
        jobId: null,
        approvalId: null,
        approvalKind: null,
        priority: 'blocker',
        createdAt: new Date(actor.clock.now().getTime() - 40 * MINUTE_MS).toISOString(),
        readAt: null,
        archivedAt: null,
        feedback: null,
        attachments: [],
      });
    },
    TEST_TIMEOUT_MS,
  );

  const badQueries: Record<string, string> = {
    'garbage cursor': '?cursor=not-a-cursor',
    'cursor with a bad id': `?cursor=${Buffer.from(JSON.stringify({ pinned: 0, at: new Date().toISOString(), id: 'x' })).toString('base64url')}`,
    'unknown status': '?status=archived',
    'unknown parameter': '?sort=asc',
    'limit too large': '?limit=101',
  };
  for (const [name, query] of Object.entries(badQueries)) {
    test(`rejects ${name}`, async () => {
      const actor = await makeActor();
      expect((await call(actor, `/api/v1/inbox${query}`)).status).toBe(400);
    });
  }

  test('requires a session', async () => {
    const actor = await makeActor();
    expect((await actor.app.request('/api/v1/inbox')).status).toBe(401);
  });
});

describe('inbox updates', () => {
  test(
    'patch sets read, archived and feedback and can clear them',
    async () => {
      const actor = await makeActor();
      const ids = await seedItems(actor, [{ title: 'one', minutesAgo: 5 }]);
      const id = itemIdOf('one', ids);
      const patch = async (body: unknown): Promise<InboxItem> => {
        const res = await call(actor, `/api/v1/inbox/${id}`, { method: 'PATCH', body });
        expect(res.status).toBe(200);
        return ((await res.json()) as { item: InboxItem }).item;
      };
      const now = actor.clock.now().toISOString();

      expect(await patch({ read: true, feedback: 'up' })).toMatchObject({ readAt: now, feedback: 'up' });
      actor.clock.advance(MINUTE_MS);
      expect(await patch({ read: true })).toMatchObject({ readAt: now });
      expect(await patch({ feedback: 'down' })).toMatchObject({ feedback: 'down', readAt: now });
      expect(await patch({ read: false, feedback: null })).toMatchObject({ readAt: null, feedback: null });
      expect(await patch({})).toMatchObject({ id, readAt: null });
      expect(await patch({ archived: true })).toMatchObject({ archivedAt: actor.clock.now().toISOString() });
      expect((await listPage(actor)).items).toEqual([]);
      expect(await patch({ archived: false })).toMatchObject({ archivedAt: null });
      expect((await listPage(actor)).items.map((item) => item.id)).toEqual([id]);
    },
    TEST_TIMEOUT_MS,
  );

  const badPatches: Record<string, unknown> = {
    'unknown feedback': { feedback: 'meh' },
    'non-boolean read': { read: 'yes' },
    'unknown key': { pinned: true },
  };
  for (const [name, body] of Object.entries(badPatches)) {
    test(`patch rejects ${name}`, async () => {
      const actor = await makeActor();
      const ids = await seedItems(actor, [{ title: 'one', minutesAgo: 5 }]);
      const res = await call(actor, `/api/v1/inbox/${itemIdOf('one', ids)}`, { method: 'PATCH', body });
      expect(res.status).toBe(400);
    });
  }

  test('patch returns 404 for an unknown item', async () => {
    const actor = await makeActor();
    const res = await call(actor, `/api/v1/inbox/${crypto.randomUUID()}`, { method: 'PATCH', body: { read: true } });
    expect(res.status).toBe(404);
  });

  test(
    'read-all marks unarchived unread items read, keeps earlier read times and keeps blockers pinned',
    async () => {
      const actor = await makeActor();
      await seedItems(actor, mixedInbox);
      actor.clock.advance(MINUTE_MS);
      const res = await call(actor, '/api/v1/inbox/read-all', { method: 'POST' });
      expect(res.status).toBe(204);
      const page = await listPage(actor);
      expect(page.unreadCount).toBe(0);
      expect((await listPage(actor, '?status=unread')).items.map((item) => item.title)).toEqual([
        'read blocker',
        'unread blocker',
        'older unread blocker',
      ]);
      const timely = page.items.find((item) => item.title === 'timely');
      expect(timely?.readAt).toBe(new Date(actor.clock.now().getTime() - 31 * MINUTE_MS).toISOString());
      expect(page.items.map((item) => item.title)).toEqual([
        'read blocker',
        'unread blocker',
        'older unread blocker',
        'newest normal',
        'timely',
        'oldest normal',
      ]);
      const archived = await withUser(tdb.app, { userId: actor.userId, role: 'member' }, (tx) =>
        tx.select({ readAt: inboxItems.readAt }).from(inboxItems).where(eq(inboxItems.title, 'archived newest')),
      );
      expect(archived).toEqual([{ readAt: null }]);
    },
    TEST_TIMEOUT_MS,
  );
});

describe('single item', () => {
  test(
    'returns one item, archived or not, and 404 for unknown ids',
    async () => {
      const actor = await makeActor();
      const ids = await seedItems(actor, [
        { title: 'live', minutesAgo: 2 },
        { title: 'filed', minutesAgo: 1, archived: true },
      ]);
      for (const title of ['live', 'filed']) {
        const res = await call(actor, `/api/v1/inbox/${itemIdOf(title, ids)}`);
        expect(res.status).toBe(200);
        const body = (await res.json()) as { item: InboxItem };
        expect(body.item).toMatchObject({ id: itemIdOf(title, ids), title, approvalKind: null });
      }
      expect((await call(actor, `/api/v1/inbox/${crypto.randomUUID()}`)).status).toBe(404);
      expect((await call(actor, '/api/v1/inbox/not-a-uuid')).status).toBe(400);
    },
    TEST_TIMEOUT_MS,
  );

  const approvalKinds = ['tool', 'takeover', 'secret', 'install'] as const;
  for (const kind of approvalKinds) {
    test(
      `carries the ${kind} approval kind in the list and the single item`,
      async () => {
        const actor = await makeActor();
        const asActor = { userId: actor.userId, role: 'member' as const };
        const id = await withUser(tdb.app, asActor, async (tx) => {
          const thread = await tx
            .insert(threads)
            .values({ userId: actor.userId, title: 'Kinds' })
            .returning({ id: threads.id });
          const approval = await tx
            .insert(approvals)
            .values({
              userId: actor.userId,
              threadId: thread[0]?.id ?? '',
              messageId: crypto.randomUUID(),
              kind,
              tool: 'browser',
              input: {},
              tier: 3,
              tainted: false,
            })
            .returning({ id: approvals.id });
          const item = await tx
            .insert(inboxItems)
            .values({
              userId: actor.userId,
              kind: 'approval',
              priority: 'blocker',
              title: 'Needs you',
              approvalId: approval[0]?.id ?? null,
            })
            .returning({ id: inboxItems.id });
          return item[0]?.id ?? '';
        });
        expect((await listPage(actor)).items.map((item) => item.approvalKind)).toEqual([kind]);
        const res = await call(actor, `/api/v1/inbox/${id}`);
        expect(((await res.json()) as { item: InboxItem }).item.approvalKind).toBe(kind);
      },
      TEST_TIMEOUT_MS,
    );
  }
});

describe('row level security', () => {
  test(
    "a user cannot read another user's item by id",
    async () => {
      const alice = await makeActor();
      const bob = await makeActor();
      const ids = await seedItems(alice, [{ title: 'secret', minutesAgo: 1 }]);
      const id = itemIdOf('secret', ids);
      const res = await call(bob, `/api/v1/inbox/${id}`);
      expect(res.status).toBe(404);
      expect(await res.text()).not.toContain('secret');
      expect((await call(alice, `/api/v1/inbox/${id}`)).status).toBe(200);
    },
    TEST_TIMEOUT_MS,
  );

  test(
    "a user can neither list nor patch another user's items",
    async () => {
      const alice = await makeActor();
      const bob = await makeActor();
      const ids = await seedItems(alice, [{ title: 'private', minutesAgo: 1 }]);
      const id = itemIdOf('private', ids);

      expect(await listPage(bob)).toEqual({ items: [], nextCursor: null, unreadCount: 0 });
      const patch = await call(bob, `/api/v1/inbox/${id}`, { method: 'PATCH', body: { archived: true } });
      expect(patch.status).toBe(404);
      expect((await call(bob, '/api/v1/inbox/read-all', { method: 'POST' })).status).toBe(204);
      expect((await listPage(alice)).items).toMatchObject([{ id, readAt: null, archivedAt: null }]);
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'jobs, inbox items and push targets of another user are invisible and cannot be written',
    async () => {
      const alice = await makeActor();
      const bob = await makeActor();
      await withUser(tdb.app, { userId: alice.userId, role: 'member' }, async (tx) => {
        await tx.insert(jobs).values({ userId: alice.userId, kind: 'cron', title: 'Morning', schedule: '0 7 * * *' });
        await tx.insert(inboxItems).values({ userId: alice.userId, kind: 'system', title: 'Hello' });
        await tx
          .insert(pushTargets)
          .values({ userId: alice.userId, deviceId: alice.deviceId, kind: 'expo', token: 't' });
      });
      const asBob = { userId: bob.userId, role: 'member' as const };
      const visible = await withUser(tdb.app, asBob, async (tx) => ({
        jobs: (await tx.select().from(jobs)).length,
        inboxItems: (await tx.select().from(inboxItems)).length,
        pushTargets: (await tx.select().from(pushTargets)).length,
      }));
      expect(visible).toEqual({ jobs: 0, inboxItems: 0, pushTargets: 0 });

      const forgedWrites: Record<string, () => Promise<unknown>> = {
        job: () =>
          withUser(tdb.app, asBob, (tx) =>
            tx.insert(jobs).values({ userId: alice.userId, kind: 'cron', title: 'Forged', schedule: '0 7 * * *' }),
          ),
        'inbox item': () =>
          withUser(tdb.app, asBob, (tx) =>
            tx.insert(inboxItems).values({ userId: alice.userId, kind: 'system', title: 'x' }),
          ),
        "push target on another user's device": () =>
          withUser(tdb.app, asBob, (tx) =>
            tx.insert(pushTargets).values({ userId: bob.userId, deviceId: alice.deviceId, kind: 'webpush' }),
          ),
      };
      for (const [name, write] of Object.entries(forgedWrites)) {
        await expect(write(), name).rejects.toThrow();
      }
    },
    TEST_TIMEOUT_MS,
  );
});

describe('notification settings', () => {
  test(
    'members read the instance pause of Pursuits but cannot set it',
    async () => {
      const actor = await makeActor();
      await tdb.auth.insert(instanceSettings).values({ key: 'pursuitsPaused', value: true, updatedAt: new Date() });
      try {
        const read = (await (await call(actor, '/api/v1/me/settings')).json()) as UserSettings;
        expect(read.pursuitsPaused).toBe(true);
        const put = await call(actor, '/api/v1/me/settings', { method: 'PUT', body: { pursuitsPaused: false } });
        expect(put.status).toBe(400);
        const saved = await call(actor, '/api/v1/me/settings', { method: 'PUT', body: { bypassApprovals: true } });
        expect(((await saved.json()) as UserSettings).pursuitsPaused).toBe(true);
      } finally {
        await tdb.auth.delete(instanceSettings).where(eq(instanceSettings.key, 'pursuitsPaused'));
      }
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'reads defaults, merges partial updates and keeps other settings',
    async () => {
      const actor = await makeActor();
      const read = async (): Promise<UserSettings> =>
        (await (await call(actor, '/api/v1/me/settings')).json()) as UserSettings;
      expect(await read()).toEqual({
        bypassApprovals: false,
        notifications: defaultNotificationSettings,
        pursuits: defaultPursuitSettings,
        pursuitsPaused: false,
      });

      const put = await call(actor, '/api/v1/me/settings', {
        method: 'PUT',
        body: { bypassApprovals: true, notifications: { timezone: 'America/Toronto', quietHours: null } },
      });
      expect(put.status).toBe(200);
      const expected = {
        bypassApprovals: true,
        notifications: { ...defaultNotificationSettings, timezone: 'America/Toronto', quietHours: null },
        pursuits: defaultPursuitSettings,
        pursuitsPaused: false,
      };
      expect(await put.json()).toEqual(expected);

      const second = await call(actor, '/api/v1/me/settings', {
        method: 'PUT',
        body: { notifications: { digestTimes: ['07:30'], pushBudget: 0, heartbeatHours: 0 } },
      });
      expect(second.status).toBe(200);
      const merged = {
        bypassApprovals: true,
        notifications: { ...expected.notifications, digestTimes: ['07:30'], pushBudget: 0, heartbeatHours: 0 },
        pursuits: defaultPursuitSettings,
        pursuitsPaused: false,
      };
      expect(await second.json()).toEqual(merged);
      expect(await read()).toEqual(merged);

      const bypassOnly = await call(actor, '/api/v1/me/settings', { method: 'PUT', body: { bypassApprovals: false } });
      expect(await bypassOnly.json()).toEqual({ ...merged, bypassApprovals: false });
    },
    TEST_TIMEOUT_MS,
  );

  const invalid: Record<string, unknown> = {
    'unknown timezone': { timezone: 'Mars/Olympus' },
    'malformed quiet hours': { quietHours: { start: '25:00', end: '07:00' } },
    'quiet hours missing end': { quietHours: { start: '22:00' } },
    'malformed digest time': { digestTimes: ['8:00'] },
    'duplicate digest time': { digestTimes: ['08:00', '08:00'] },
    'negative push budget': { pushBudget: -1 },
    'fractional heartbeat': { heartbeatHours: 1.5 },
    'unknown key': { sound: 'chime' },
  };
  for (const [name, notifications] of Object.entries(invalid)) {
    test(`rejects ${name}`, async () => {
      const actor = await makeActor();
      const res = await call(actor, '/api/v1/me/settings', { method: 'PUT', body: { notifications } });
      expect(res.status).toBe(400);
      const settings = (await (await call(actor, '/api/v1/me/settings')).json()) as UserSettings;
      expect(settings.notifications).toEqual(defaultNotificationSettings);
    });
  }
});

describe('push targets', () => {
  const subscription = {
    endpoint: 'https://push.example.test/send/abc',
    expirationTime: null,
    keys: { p256dh: 'BPk', auth: 'aut' },
  };

  async function targetsOf(deviceId: string) {
    return tdb.auth
      .select({ kind: pushTargets.kind, token: pushTargets.token, subscription: pushTargets.subscription })
      .from(pushTargets)
      .where(eq(pushTargets.deviceId, deviceId))
      .orderBy(pushTargets.kind);
  }

  test(
    'registers per device and kind, upserts and deletes the current device targets',
    async () => {
      const actor = await makeActor();
      const other = await secondDevice(actor);
      const register = async (body: unknown, access?: string): Promise<void> => {
        const res = await call(actor, '/api/v1/me/push-targets', { method: 'POST', body, access });
        expect(res.status).toBe(204);
      };
      await register({ kind: 'expo', token: 'ExponentPushToken[first]' });
      await register({ kind: 'expo', token: 'ExponentPushToken[second]' });
      await register({ kind: 'webpush', subscription });
      await register({ kind: 'expo', token: 'ExponentPushToken[other]' }, other.access);
      expect(await targetsOf(actor.deviceId)).toEqual([
        { kind: 'expo', token: 'ExponentPushToken[second]', subscription: null },
        { kind: 'webpush', token: null, subscription },
      ]);

      const removed = await call(actor, '/api/v1/me/push-targets', { method: 'DELETE' });
      expect(removed.status).toBe(204);
      expect(await targetsOf(actor.deviceId)).toEqual([]);
      expect(await targetsOf(other.deviceId)).toHaveLength(1);
    },
    TEST_TIMEOUT_MS,
  );

  const invalidBodies: Record<string, unknown> = {
    'unknown kind': { kind: 'sms', token: 'x' },
    'expo without token': { kind: 'expo' },
    'webpush with a token': { kind: 'webpush', token: 'x' },
    'webpush over http': { kind: 'webpush', subscription: { ...subscription, endpoint: 'http://push.example.test/x' } },
    'webpush without keys': { kind: 'webpush', subscription: { endpoint: subscription.endpoint } },
  };
  for (const [name, body] of Object.entries(invalidBodies)) {
    test(`rejects ${name}`, async () => {
      const actor = await makeActor();
      const res = await call(actor, '/api/v1/me/push-targets', { method: 'POST', body });
      expect(res.status).toBe(400);
      expect(await targetsOf(actor.deviceId)).toEqual([]);
    });
  }

  const revocations: Record<string, (actor: Actor, target: { deviceId: string; access: string }) => Promise<void>> = {
    'revoked from another device': async (actor, target) => {
      const res = await call(actor, `/api/v1/me/devices/${target.deviceId}`, { method: 'DELETE' });
      expect(res.status).toBe(204);
    },
    'logged out': async (actor, target) => {
      const res = await call(actor, '/api/v1/auth/logout', { method: 'POST', access: target.access });
      expect(res.status).toBe(204);
    },
  };
  for (const [name, revoke] of Object.entries(revocations)) {
    test(
      `a device ${name} loses its push targets`,
      async () => {
        const actor = await makeActor();
        const target = await secondDevice(actor);
        await call(actor, '/api/v1/me/push-targets', {
          method: 'POST',
          body: { kind: 'expo', token: 'ExponentPushToken[t]' },
          access: target.access,
        });
        await call(actor, '/api/v1/me/push-targets', {
          method: 'POST',
          body: { kind: 'expo', token: 'ExponentPushToken[k]' },
        });
        expect(await targetsOf(target.deviceId)).toHaveLength(1);
        await revoke(actor, target);
        expect(await targetsOf(target.deviceId)).toEqual([]);
        expect(await targetsOf(actor.deviceId)).toHaveLength(1);
      },
      TEST_TIMEOUT_MS,
    );
  }
});

describe('approval blockers', () => {
  async function seedThread(actor: Actor): Promise<string> {
    const rows = await withUser(tdb.app, { userId: actor.userId, role: 'member' }, (tx) =>
      tx.insert(threads).values({ userId: actor.userId, title: 'Approval thread' }).returning({ id: threads.id }),
    );
    const row = rows[0];
    if (row === undefined) throw new Error('thread insert returned no row');
    return row.id;
  }

  async function blockerArchivedAt(actor: Actor, approvalId: string): Promise<(Date | null)[]> {
    const rows = await withUser(tdb.app, { userId: actor.userId, role: 'member' }, (tx) =>
      tx.select({ archivedAt: inboxItems.archivedAt }).from(inboxItems).where(eq(inboxItems.approvalId, approvalId)),
    );
    return rows.map((row) => row.archivedAt);
  }

  async function waitForBlocker(actor: Actor): Promise<InboxItem> {
    for (let attempt = 0; attempt < 200; attempt++) {
      const page = await listPage(actor);
      const item = page.items[0];
      if (item !== undefined) return item;
      await Bun.sleep(10);
    }
    throw new Error('approval blocker never appeared');
  }

  const resolutions: Record<
    string,
    { outcome: string; resolve(actor: Actor, approvalId: string, abort: AbortController): Promise<void> }
  > = {
    approved: {
      outcome: 'approved',
      resolve: async (actor, approvalId) => {
        const res = await call(actor, `/api/v1/approvals/${approvalId}`, {
          method: 'POST',
          body: { decision: 'approve' },
        });
        expect(res.status).toBe(200);
      },
    },
    denied: {
      outcome: 'denied',
      resolve: async (actor, approvalId) => {
        const res = await call(actor, `/api/v1/approvals/${approvalId}`, {
          method: 'POST',
          body: { decision: 'deny' },
        });
        expect(res.status).toBe(200);
      },
    },
    'expired by cancellation': {
      outcome: 'cancelled',
      resolve: async (_actor, _approvalId, abort) => {
        abort.abort();
      },
    },
    'expired by timeout': {
      outcome: 'expired',
      resolve: async (actor) => {
        actor.clock.advance(16 * MINUTE_MS);
      },
    },
  };

  for (const [name, tc] of Object.entries(resolutions)) {
    test(
      `a pending approval is a blocker until ${name}`,
      async () => {
        const actor = await makeActor();
        const threadId = await seedThread(actor);
        const abort = new AbortController();
        const auth = {
          userId: actor.userId,
          role: 'member' as const,
          deviceId: actor.deviceId,
          via: 'bearer' as const,
        };
        const waiting = requestApproval(
          actor.ctx.deps,
          auth,
          {
            threadId,
            messageId: crypto.randomUUID(),
            tool: 'shell',
            input: { command: 'cat ~/.ssh/id_ed25519' },
            tier: 3,
            tainted: false,
            runner: null,
          },
          { signal: abort.signal, emit: () => undefined },
        );
        const blocker = await waitForBlocker(actor);
        expect(blocker).toMatchObject({
          kind: 'approval',
          priority: 'blocker',
          title: 'Approve shell',
          threadId,
          body: '',
          approvalKind: 'tool',
        });
        expect(JSON.stringify(blocker)).not.toContain('ssh');
        const approvalId = blocker.approvalId;
        if (approvalId === null) throw new Error('blocker has no approval id');

        await tc.resolve(actor, approvalId, abort);
        expect(await waiting).toBe(tc.outcome as Awaited<typeof waiting>);
        expect(await blockerArchivedAt(actor, approvalId)).toEqual([actor.clock.now()]);
      },
      TEST_TIMEOUT_MS,
    );
  }

  test(
    'the interrupted-turn sweep archives blockers of approvals it expires',
    async () => {
      const actor = await makeActor();
      const threadId = await seedThread(actor);
      const abort = new AbortController();
      const auth = { userId: actor.userId, role: 'member' as const, deviceId: actor.deviceId, via: 'bearer' as const };
      const slowDeps = { ...actor.ctx.deps, approvalTiming: { pollMs: 10, timeoutMs: 60 * MINUTE_MS } };
      const waiting = requestApproval(
        slowDeps,
        auth,
        { threadId, messageId: crypto.randomUUID(), tool: 'shell', input: {}, tier: 3, tainted: false, runner: null },
        { signal: abort.signal, emit: () => undefined },
      );
      const blocker = await waitForBlocker(actor);
      actor.clock.advance(16 * MINUTE_MS);
      await sweepInterruptedTurns(actor.ctx.deps);
      expect(await waiting).toBe('expired');
      expect(await blockerArchivedAt(actor, blocker.approvalId ?? '')).toEqual([actor.clock.now()]);
    },
    TEST_TIMEOUT_MS,
  );
});
