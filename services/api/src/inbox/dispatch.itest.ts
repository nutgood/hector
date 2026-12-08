import { afterAll, beforeAll, expect, test } from 'bun:test';
import { FakeClock } from '@hector/core';
import {
  and,
  devices,
  eq,
  inboxItems,
  memoryFiles,
  messages,
  pushTargets,
  type Tx,
  threads,
  users,
  withUser,
} from '@hector/db';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import type { InboxFeedback, InboxPriority, NotificationSettings } from '@hector/protocol';
import type { Hono } from 'hono';
import { generateVAPIDKeys } from 'web-push';
import type { AppEnv } from '../http/env';
import { type TestContext, testApp, testDeps } from '../test-helpers';
import { seedSession, seedUser } from '../test-seed';
import { requestApproval } from '../tools/approvals';
import { createWsHub } from '../ws/hub';
import { deliverNewItem } from './dispatch';
import { appendFeedbackPreference } from './feedback';
import type { PushMessage, PushResult, PushTarget, PushTransport } from './push';
import { runDeliveryPass } from './scheduler';
import { defaultNotificationSettings } from './settings';

const TIMEOUT_MS = 60_000;
const MINUTE_MS = 60 * 1000;
const EXPO_TOKEN = 'ExponentPushToken[dispatch-test]';

let tdb: TestDatabase;

beforeAll(async () => {
  tdb = await createTestDatabase();
}, TIMEOUT_MS);

afterAll(async () => {
  await tdb.close();
}, TIMEOUT_MS);

interface SentPush {
  target: PushTarget;
  message: PushMessage;
}

interface FakeTransport extends PushTransport {
  sent: SentPush[];
  result: PushResult;
}

function fakeTransport(): FakeTransport {
  const transport: FakeTransport = {
    sent: [],
    result: 'sent',
    async send(target, message) {
      transport.sent.push({ target, message });
      return transport.result;
    },
  };
  return transport;
}

interface Actor {
  ctx: TestContext;
  clock: FakeClock;
  app: Hono<AppEnv>;
  userId: string;
  access: string;
  expo: FakeTransport;
  webpush: FakeTransport;
  frames: unknown[];
}

async function makeActor(
  start: string,
  notifications: Partial<NotificationSettings> = {},
  env: Record<string, string> = {},
): Promise<Actor> {
  const clock = new FakeClock(start);
  const expo = fakeTransport();
  const webpush = fakeTransport();
  const wsHub = createWsHub();
  const ctx = testDeps({
    clock,
    env,
    wsHub,
    db: { app: tdb.app, auth: tdb.auth },
    approvalTiming: { pollMs: 10, timeoutMs: 15 * MINUTE_MS },
    push: { expo, webpush },
  });
  const userId = await seedUser(tdb.auth, { role: 'member' });
  await tdb.auth
    .update(users)
    .set({ settings: { notifications: { ...defaultNotificationSettings, ...notifications } } })
    .where(eq(users.id, userId));
  const session = await seedSession(tdb.auth, { userId, now: clock.now() });
  const frames: unknown[] = [];
  wsHub.add({
    session: { userId, deviceId: session.deviceId, tokenHash: new Uint8Array(), via: 'bearer' },
    close: () => {},
    send: (data) => frames.push(JSON.parse(data)),
  });
  const actor = { ctx, clock, app: testApp(ctx, { peer: '203.0.113.120' }), userId, access: session.accessToken };
  return { ...actor, expo, webpush, frames };
}

async function call(actor: Actor, path: string, init: { method?: string; body?: unknown } = {}): Promise<Response> {
  const headers: Record<string, string> = { Authorization: `Bearer ${actor.access}` };
  if (init.body !== undefined) headers['content-type'] = 'application/json';
  return actor.app.request(path, {
    method: init.method ?? 'GET',
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

async function registerTargets(actor: Actor): Promise<void> {
  const keys = generateVAPIDKeys();
  const bodies = [
    { kind: 'expo', token: EXPO_TOKEN },
    {
      kind: 'webpush',
      subscription: {
        endpoint: `https://push.example.com/${actor.userId}`,
        keys: { p256dh: keys.publicKey, auth: 'c2VjcmV0LWF1dGgtMTIzNA' },
      },
    },
  ];
  for (const body of bodies) {
    const res = await call(actor, '/api/v1/me/push-targets', { method: 'POST', body });
    expect(res.status).toBe(204);
  }
}

function sentTo(actor: Actor): SentPush[] {
  return [...actor.expo.sent, ...actor.webpush.sent];
}

function resetSent(actor: Actor): void {
  actor.expo.sent.length = 0;
  actor.webpush.sent.length = 0;
}

interface NewItem {
  title: string;
  priority?: InboxPriority;
  createdAt?: Date;
  read?: boolean;
  archived?: boolean;
  pushedAt?: Date;
}

async function insertItem(actor: Actor, item: NewItem): Promise<string> {
  const at = item.createdAt ?? actor.clock.now();
  const rows = await withUser(tdb.app, { userId: actor.userId, role: 'member' }, (tx) =>
    tx
      .insert(inboxItems)
      .values({
        userId: actor.userId,
        kind: 'job',
        title: item.title,
        priority: item.priority ?? 'normal',
        createdAt: at,
        readAt: item.read === true ? at : null,
        archivedAt: item.archived === true ? at : null,
        pushedAt: item.pushedAt ?? null,
      })
      .returning({ id: inboxItems.id }),
  );
  const row = rows[0];
  if (row === undefined) throw new Error('item insert returned no row');
  return row.id;
}

async function postItem(actor: Actor, item: NewItem): Promise<string> {
  const id = await insertItem(actor, item);
  await deliverNewItem(actor.ctx.deps, { userId: actor.userId, role: 'member' }, id);
  return id;
}

async function itemRow(id: string) {
  const rows = await tdb.auth.select().from(inboxItems).where(eq(inboxItems.id, id)).limit(1);
  const row = rows[0];
  if (row === undefined) throw new Error(`no item ${id}`);
  return row;
}

async function digestsOf(actor: Actor) {
  return tdb.auth
    .select()
    .from(inboxItems)
    .where(and(eq(inboxItems.userId, actor.userId), eq(inboxItems.kind, 'digest')));
}

test(
  'a blocker pushes right away to every target with a content-free message',
  async () => {
    const actor = await makeActor('2026-12-07T12:00:00.000Z');
    await registerTargets(actor);
    const id = await postItem(actor, { title: 'Approve shell on the mac mini', priority: 'blocker' });
    expect(
      sentTo(actor)
        .map((push) => push.target.kind)
        .sort(),
    ).toEqual(['expo', 'webpush']);
    for (const push of sentTo(actor)) {
      expect(push.message).toEqual({ title: 'Hector', body: 'Needs you', data: { itemId: id } });
    }
    expect((await itemRow(id)).pushedAt).toEqual(actor.clock.now());
  },
  TIMEOUT_MS,
);

test(
  'every pushed item sends one content-free inbox frame, including digests and released blockers',
  async () => {
    const actor = await makeActor('2026-12-07T12:00:00.000Z', { pushBudget: 1 });
    await registerTargets(actor);
    const blocker = await postItem(actor, { title: 'Secret blocker title', priority: 'blocker' });
    const timely = await postItem(actor, { title: 'Secret timely title', priority: 'timely' });
    await postItem(actor, { title: 'Over budget', priority: 'timely' });
    await postItem(actor, { title: 'A normal item', priority: 'normal' });
    expect(actor.frames).toEqual([
      { type: 'inbox', itemId: blocker, priority: 'blocker' },
      { type: 'inbox', itemId: timely, priority: 'timely' },
    ]);

    actor.frames.length = 0;
    actor.clock.set('2026-12-08T08:00:00.000Z');
    await runDeliveryPass(actor.ctx.deps);
    const digests = await digestsOf(actor);
    expect(digests.length).toBe(1);
    expect(actor.frames).toEqual([{ type: 'inbox', itemId: digests[0]?.id, priority: 'normal' }]);
    actor.frames.length = 0;
    await runDeliveryPass(actor.ctx.deps);
    expect(actor.frames).toEqual([]);

    const quiet = await makeActor('2026-12-07T23:30:00.000Z', {
      timezone: 'America/Toronto',
      quietHours: { start: '17:00', end: '07:00' },
    });
    await registerTargets(quiet);
    const held = await postItem(quiet, { title: 'Held blocker', priority: 'blocker' });
    expect(quiet.frames).toEqual([]);
    quiet.clock.set('2026-12-08T12:00:00.000Z');
    await runDeliveryPass(quiet.ctx.deps);
    expect(sentTo(quiet).length).toBe(2);
    expect(quiet.frames).toEqual([{ type: 'inbox', itemId: held, priority: 'blocker' }]);
    quiet.frames.length = 0;
    await runDeliveryPass(quiet.ctx.deps);
    expect(quiet.frames).toEqual([]);
  },
  TIMEOUT_MS,
);

test(
  'an approval request posts a blocker that pushes',
  async () => {
    const actor = await makeActor('2026-12-07T12:00:00.000Z');
    await registerTargets(actor);
    const threadRows = await tdb.auth
      .insert(threads)
      .values({ userId: actor.userId, title: 'Approval thread' })
      .returning({ id: threads.id });
    const threadId = threadRows[0]?.id ?? '';
    const messageRows = await tdb.auth
      .insert(messages)
      .values({ threadId, userId: actor.userId, role: 'assistant', content: '', status: 'streaming' })
      .returning({ id: messages.id });
    const controller = new AbortController();
    const waiting = requestApproval(
      actor.ctx.deps,
      { userId: actor.userId, role: 'member' },
      {
        threadId,
        messageId: messageRows[0]?.id ?? '',
        tool: 'shell',
        input: {},
        tier: 4,
        tainted: false,
        runner: null,
      },
      {
        signal: controller.signal,
        emit: (event) => {
          if (event.type === 'approval-request') setTimeout(() => controller.abort(), 50);
        },
      },
    );
    expect(await waiting).toBe('cancelled');
    expect(sentTo(actor).map((push) => push.message.body)).toEqual(['Needs you', 'Needs you']);
  },
  TIMEOUT_MS,
);

test(
  'a blocker in quiet hours is held, then released once when quiet hours end',
  async () => {
    const actor = await makeActor('2026-12-07T23:30:00.000Z', {
      timezone: 'America/Toronto',
      quietHours: { start: '17:00', end: '07:00' },
    });
    await registerTargets(actor);
    const id = await postItem(actor, { title: 'Held blocker', priority: 'blocker' });
    expect(sentTo(actor)).toEqual([]);
    expect((await itemRow(id)).pushedAt).toBeNull();

    actor.clock.set('2026-12-08T11:59:00.000Z');
    await runDeliveryPass(actor.ctx.deps);
    expect(sentTo(actor)).toEqual([]);

    actor.clock.set('2026-12-08T12:00:00.000Z');
    await runDeliveryPass(actor.ctx.deps);
    expect(sentTo(actor).map((push) => push.message)).toEqual([
      { title: 'Hector', body: 'Needs you', data: { itemId: id } },
      { title: 'Hector', body: 'Needs you', data: { itemId: id } },
    ]);
    expect((await itemRow(id)).pushedAt).toEqual(actor.clock.now());

    resetSent(actor);
    await runDeliveryPass(actor.ctx.deps);
    expect(sentTo(actor)).toEqual([]);
  },
  TIMEOUT_MS,
);

test(
  'timely items push within the daily budget, then go to the digest; normal items always digest',
  async () => {
    const actor = await makeActor('2026-12-07T12:00:00.000Z', { pushBudget: 2 });
    await registerTargets(actor);
    const cases: { title: string; priority: InboxPriority; pushed: boolean }[] = [
      { title: 'blocker outside the budget', priority: 'blocker', pushed: true },
      { title: 'first timely', priority: 'timely', pushed: true },
      { title: 'a normal item', priority: 'normal', pushed: false },
      { title: 'second timely', priority: 'timely', pushed: true },
      { title: 'over budget', priority: 'timely', pushed: false },
    ];
    for (const tc of cases) {
      resetSent(actor);
      const id = await postItem(actor, { title: tc.title, priority: tc.priority });
      expect({ title: tc.title, pushes: sentTo(actor).length }).toEqual({ title: tc.title, pushes: tc.pushed ? 2 : 0 });
      expect((await itemRow(id)).pushedAt === null).toBe(!tc.pushed);
    }

    resetSent(actor);
    actor.clock.set('2026-12-08T12:00:00.000Z');
    await postItem(actor, { title: 'next day timely', priority: 'timely' });
    expect(sentTo(actor).map((push) => push.message.body)).toEqual(['New in your inbox', 'New in your inbox']);
  },
  TIMEOUT_MS,
);

test(
  'a digest at the digest time groups undigested unread items once, even with concurrent passes',
  async () => {
    const actor = await makeActor('2026-12-07T08:30:00.000Z');
    await registerTargets(actor);
    const at = (iso: string) => new Date(iso);
    const included = [
      await insertItem(actor, { title: 'overnight job', createdAt: at('2026-12-07T03:00:00.000Z') }),
      await insertItem(actor, { title: 'over budget', priority: 'timely', createdAt: at('2026-12-07T07:59:00.000Z') }),
    ];
    const excluded = [
      await insertItem(actor, { title: 'read', createdAt: at('2026-12-07T04:00:00.000Z'), read: true }),
      await insertItem(actor, { title: 'archived', createdAt: at('2026-12-07T04:00:00.000Z'), archived: true }),
      await insertItem(actor, {
        title: 'blocker',
        priority: 'blocker',
        createdAt: at('2026-12-07T05:00:00.000Z'),
        pushedAt: at('2026-12-07T07:00:00.000Z'),
      }),
      await insertItem(actor, {
        title: 'already pushed',
        priority: 'timely',
        createdAt: at('2026-12-07T06:00:00.000Z'),
        pushedAt: at('2026-12-07T06:00:00.000Z'),
      }),
    ];
    const afterSlot = await insertItem(actor, { title: 'after the slot', createdAt: at('2026-12-07T08:10:00.000Z') });

    const otherPod = testDeps({
      clock: actor.clock,
      db: { app: tdb.app, auth: tdb.auth },
      push: { expo: actor.expo, webpush: actor.webpush },
    });
    await Promise.all([runDeliveryPass(actor.ctx.deps), runDeliveryPass(otherPod.deps)]);

    const digests = await digestsOf(actor);
    expect(digests.length).toBe(1);
    const digest = digests[0];
    if (digest === undefined) throw new Error('no digest');
    expect(digest.createdAt).toEqual(at('2026-12-07T08:00:00.000Z'));
    expect(digest.body).toContain(`(/inbox/${included[0]})`);
    expect(digest.body).toContain(`(/inbox/${included[1]})`);
    for (const id of included) expect((await itemRow(id)).digestId).toBe(digest.id);
    for (const id of [...excluded, afterSlot]) expect((await itemRow(id)).digestId).toBeNull();
    expect(sentTo(actor).map((push) => push.message)).toEqual([
      { title: 'Hector', body: 'New in your inbox', data: { itemId: digest.id } },
      { title: 'Hector', body: 'New in your inbox', data: { itemId: digest.id } },
    ]);

    resetSent(actor);
    actor.clock.set('2026-12-07T09:00:00.000Z');
    await runDeliveryPass(actor.ctx.deps);
    expect((await digestsOf(actor)).length).toBe(1);
    expect(sentTo(actor)).toEqual([]);

    actor.clock.set('2026-12-07T18:00:30.000Z');
    await runDeliveryPass(actor.ctx.deps);
    const evening = (await digestsOf(actor)).find((row) => row.id !== digest.id);
    expect(evening?.createdAt).toEqual(at('2026-12-07T18:00:00.000Z'));
    expect((await itemRow(afterSlot)).digestId).toBe(evening?.id ?? 'missing');
  },
  TIMEOUT_MS,
);

test(
  'no digest is created when nothing is waiting',
  async () => {
    const actor = await makeActor('2026-12-07T08:05:00.000Z');
    await registerTargets(actor);
    await runDeliveryPass(actor.ctx.deps);
    expect(await digestsOf(actor)).toEqual([]);
    expect(sentTo(actor)).toEqual([]);
  },
  TIMEOUT_MS,
);

test(
  'a target that comes back gone is deleted and the others stay',
  async () => {
    const actor = await makeActor('2026-12-07T12:00:00.000Z');
    await registerTargets(actor);
    actor.expo.result = 'gone';
    await postItem(actor, { title: 'Blocker for gone device', priority: 'blocker' });
    const remaining = await tdb.auth
      .select({ kind: pushTargets.kind })
      .from(pushTargets)
      .where(eq(pushTargets.userId, actor.userId));
    expect(remaining).toEqual([{ kind: 'webpush' }]);

    resetSent(actor);
    await postItem(actor, { title: 'Next blocker', priority: 'blocker' });
    expect(sentTo(actor).map((push) => push.target.kind)).toEqual(['webpush']);
  },
  TIMEOUT_MS,
);

test(
  'a signed-out device gets no pushes even though its target row remains',
  async () => {
    const actor = await makeActor('2026-12-07T12:00:00.000Z');
    await registerTargets(actor);
    const other = await seedSession(tdb.auth, { userId: actor.userId, now: actor.clock.now() });
    await withUser(tdb.app, { userId: actor.userId, role: 'member' }, (tx) =>
      tx
        .insert(pushTargets)
        .values({ userId: actor.userId, deviceId: other.deviceId, kind: 'expo', token: EXPO_TOKEN }),
    );
    await postItem(actor, { title: 'Before sign-out', priority: 'blocker' });
    expect(actor.expo.sent).toHaveLength(2);

    resetSent(actor);
    await tdb.auth
      .update(devices)
      .set({ revokedAt: actor.clock.now(), revokedReason: 'logout' })
      .where(eq(devices.id, other.deviceId));
    await postItem(actor, { title: 'After sign-out', priority: 'blocker' });
    expect(
      sentTo(actor)
        .map((push) => push.target.kind)
        .sort(),
    ).toEqual(['expo', 'webpush']);
    expect(actor.expo.sent).toHaveLength(1);
  },
  TIMEOUT_MS,
);

test(
  'a digest slot inside quiet hours is created and pushed once quiet hours end',
  async () => {
    const actor = await makeActor('2026-12-07T23:30:00.000Z', {
      quietHours: { start: '22:00', end: '07:00' },
      digestTimes: ['23:00'],
    });
    await registerTargets(actor);
    const waiting = await insertItem(actor, { title: 'evening job', createdAt: new Date('2026-12-07T21:00:00.000Z') });
    await runDeliveryPass(actor.ctx.deps);
    expect(await digestsOf(actor)).toEqual([]);
    expect(sentTo(actor)).toEqual([]);

    actor.clock.set('2026-12-08T07:00:30.000Z');
    await runDeliveryPass(actor.ctx.deps);
    const digests = await digestsOf(actor);
    expect(digests.map((row) => row.createdAt)).toEqual([new Date('2026-12-07T23:00:00.000Z')]);
    const digestId = digests[0]?.id ?? 'missing';
    expect((await itemRow(waiting)).digestId).toBe(digestId);
    expect(sentTo(actor).map((push) => push.message.data)).toEqual([{ itemId: digestId }, { itemId: digestId }]);
  },
  TIMEOUT_MS,
);

const pushFailureCases: Record<string, { expo: PushResult; webpush: PushResult; pushed: boolean }> = {
  'every target failing un-marks the push so the item falls back to the digest': {
    expo: 'failed',
    webpush: 'failed',
    pushed: false,
  },
  'one target receiving it keeps the push': { expo: 'failed', webpush: 'sent', pushed: true },
  'a gone target with a failed one un-marks the push': { expo: 'gone', webpush: 'failed', pushed: false },
};

for (const [name, tc] of Object.entries(pushFailureCases)) {
  test(
    `timely push: ${name}`,
    async () => {
      const actor = await makeActor('2026-12-07T12:00:00.000Z');
      await registerTargets(actor);
      actor.expo.result = tc.expo;
      actor.webpush.result = tc.webpush;
      const id = await postItem(actor, { title: 'Parcel arriving', priority: 'timely' });
      expect(sentTo(actor)).toHaveLength(2);
      expect((await itemRow(id)).pushedAt).toEqual(tc.pushed ? actor.clock.now() : null);

      actor.clock.set('2026-12-07T18:00:30.000Z');
      await runDeliveryPass(actor.ctx.deps);
      const digested = (await itemRow(id)).digestId !== null;
      expect(digested).toBe(!tc.pushed);
    },
    TIMEOUT_MS,
  );
}

test(
  'an item already in a digest is never pushed on its own',
  async () => {
    const actor = await makeActor('2026-12-07T08:30:00.000Z');
    await registerTargets(actor);
    const id = await insertItem(actor, {
      title: 'Late timely',
      priority: 'timely',
      createdAt: new Date('2026-12-07T07:59:00.000Z'),
    });
    await runDeliveryPass(actor.ctx.deps);
    expect((await itemRow(id)).digestId).not.toBeNull();
    resetSent(actor);
    await deliverNewItem(actor.ctx.deps, { userId: actor.userId, role: 'member' }, id);
    expect(sentTo(actor)).toEqual([]);
    expect((await itemRow(id)).pushedAt).toBeNull();
  },
  TIMEOUT_MS,
);

async function preferences(actor: Actor) {
  const rows = await tdb.auth
    .select({ content: memoryFiles.content, updatedVia: memoryFiles.updatedVia })
    .from(memoryFiles)
    .where(and(eq(memoryFiles.ownerId, actor.userId), eq(memoryFiles.path, 'preferences.md')));
  return rows[0];
}

test(
  'feedback writes to preferences.md once per change, as the agent',
  async () => {
    const actor = await makeActor('2026-12-07T12:00:00.000Z');
    const id = await insertItem(actor, { title: 'Morning\nbrief' });
    const steps: { feedback: 'up' | 'down' | null; lines: string[] }[] = [
      { feedback: 'up', lines: ['- More like: Morning brief'] },
      { feedback: 'up', lines: ['- More like: Morning brief'] },
      { feedback: null, lines: ['- More like: Morning brief'] },
      { feedback: 'down', lines: ['- More like: Morning brief', '- Less like: Morning brief'] },
    ];
    for (const step of steps) {
      const res = await call(actor, `/api/v1/inbox/${id}`, { method: 'PATCH', body: { feedback: step.feedback } });
      expect(res.status).toBe(200);
      expect(((await res.json()) as { item: { feedback: string | null } }).item.feedback).toBe(step.feedback);
      const file = await preferences(actor);
      expect(file?.content.split('\n').filter((line) => line.startsWith('- '))).toEqual(step.lines);
      expect(file?.content.startsWith('# Preferences\n')).toBe(true);
      expect(file?.updatedVia).toBe('agent');
    }
  },
  TIMEOUT_MS,
);

test(
  'feedback appended while another feedback transaction is open waits for it instead of conflicting',
  async () => {
    const actor = await makeActor('2026-12-07T12:00:00.000Z');
    const user = { userId: actor.userId, role: 'member' as const };
    const append = (title: string, feedback: InboxFeedback) => (tx: Tx) =>
      appendFeedbackPreference(tx, { userId: actor.userId, feedback, title, now: actor.clock.now() });
    await withUser(tdb.app, user, append('Seed', 'up'));
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let firstWrote = (): void => undefined;
    const wrote = new Promise<void>((resolve) => {
      firstWrote = resolve;
    });
    const first = withUser(tdb.app, user, async (tx) => {
      await append('Weather', 'up')(tx);
      firstWrote();
      await held;
    });
    await wrote;
    const second = withUser(tdb.app, user, append('News', 'down'));
    await Bun.sleep(100);
    release();
    await Promise.all([first, second]);
    const lines = (await preferences(actor))?.content.split('\n').filter((line) => line.startsWith('- '));
    expect(lines).toEqual(['- More like: Seed', '- More like: Weather', '- Less like: News']);
  },
  TIMEOUT_MS,
);

test(
  'read and archive changes do not touch preferences.md',
  async () => {
    const actor = await makeActor('2026-12-07T12:00:00.000Z');
    const id = await insertItem(actor, { title: 'Quiet item' });
    const res = await call(actor, `/api/v1/inbox/${id}`, { method: 'PATCH', body: { read: true, archived: true } });
    expect(res.status).toBe(200);
    expect(await preferences(actor)).toBeUndefined();
  },
  TIMEOUT_MS,
);

const vapidKeys = generateVAPIDKeys();
const vapidCases: Record<string, { env: Record<string, string>; status: number; body: unknown }> = {
  'returns the public key when web push is configured': {
    env: { HECTOR_VAPID_PUBLIC_KEY: vapidKeys.publicKey, HECTOR_VAPID_PRIVATE_KEY: vapidKeys.privateKey },
    status: 200,
    body: { publicKey: vapidKeys.publicKey },
  },
  'is 404 when web push is not configured': { env: {}, status: 404, body: undefined },
};

for (const [name, tc] of Object.entries(vapidCases)) {
  test(
    `vapid public key route ${name}`,
    async () => {
      const actor = await makeActor('2026-12-07T12:00:00.000Z', {}, tc.env);
      const res = await call(actor, '/api/v1/push/vapid-public-key');
      expect(res.status).toBe(tc.status);
      if (tc.body !== undefined) expect(await res.json()).toEqual(tc.body);
      const anonymous = await actor.app.request('/api/v1/push/vapid-public-key');
      expect(anonymous.status).toBe(401);
    },
    TIMEOUT_MS,
  );
}
