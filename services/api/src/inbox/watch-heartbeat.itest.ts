import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test';
import { type MockModelServer, type MockStepScript, startMockModelServer } from '@hector/agent-core/test-mock-server';
import { FakeClock } from '@hector/core';
import { and, asc, eq, inboxItems, jobs, messages, threads, withUser } from '@hector/db';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import type { Hono } from 'hono';
import type { AppEnv } from '../http/env';
import { writeAgentFile } from '../memory/store';
import { type TestContext, testApp, testDeps } from '../test-helpers';
import { seedSession, seedUser } from '../test-seed';
import { fetchPage, type HostResolver } from '../web';
import { runHeartbeatJob } from './heartbeat';
import { syncHeartbeat } from './jobs';
import { createScheduler } from './scheduler';
import { hashPageText, runWatchJob } from './watch-run';

const TIMEOUT_MS = 60_000;
const HOUR_MS = 60 * 60 * 1000;
const NOW = '2026-03-07T15:00:00.000Z';
const PAGE_HOST = 'pages.test';

let tdb: TestDatabase;
let providerId = '';
const mock: MockModelServer = startMockModelServer();
let modelCounter = 0;

const pageBodies = new Map<string, string>([
  ['/kettle', 'Kettle price is $35 today.'],
  ['/stable', 'Nothing changes on this page.'],
]);

const pages = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  fetch(req) {
    const body = pageBodies.get(new URL(req.url).pathname);
    if (body === undefined) return new Response('missing', { status: 404 });
    return new Response(body, { headers: { 'content-type': 'text/plain' } });
  },
});

const resolver: HostResolver = async (host) => {
  if (host === PAGE_HOST) return [{ address: '93.184.216.34', family: 4 }];
  throw new Error(`unexpected lookup of ${host}`);
};

const localFetch = Object.assign(
  async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    if (url.hostname === PAGE_HOST) return fetch(`http://127.0.0.1:${pages.port}${url.pathname}`, init);
    throw new Error(`network access to ${url.hostname} is blocked in tests`);
  },
  { preconnect: fetch.preconnect },
);

interface Actor {
  ctx: TestContext;
  clock: FakeClock;
  app: Hono<AppEnv>;
  userId: string;
  access: string;
}

async function makeActor(role: 'admin' | 'member' = 'member'): Promise<Actor> {
  const clock = new FakeClock(NOW);
  const ctx = testDeps({ clock, db: { app: tdb.app, auth: tdb.auth }, web: { fetch: localFetch, resolver } });
  const userId = await seedUser(tdb.auth, { role });
  const session = await seedSession(tdb.auth, { userId, now: clock.now() });
  return { ctx, clock, app: testApp(ctx, { peer: '203.0.113.92' }), userId, access: session.accessToken };
}

async function request(actor: Actor, path: string, init: { method?: string; body?: unknown } = {}): Promise<Response> {
  return actor.app.request(path, {
    method: init.method ?? 'GET',
    headers: { Authorization: `Bearer ${actor.access}`, 'content-type': 'application/json' },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

async function json<T>(res: Response, status = 200): Promise<T> {
  expect(res.status).toBe(status);
  return (await res.json()) as T;
}

async function useModel(actor: Actor, script: { deltas?: string[]; steps?: MockStepScript[] }): Promise<string> {
  modelCounter += 1;
  const model = `bg-model-${modelCounter}`;
  mock.setScript(model, { deltas: script.deltas ?? [], steps: script.steps });
  const res = await request(actor, '/api/v1/me/model-chain', {
    method: 'PUT',
    body: { chain: [`${providerId}/${model}`] },
  });
  expect(res.status).toBe(200);
  return model;
}

function toolCall(id: string, name: string, input: unknown): MockStepScript {
  return { toolCalls: [{ id, name, args: [JSON.stringify(input)] }] };
}

function asUser<T>(actor: Actor, fn: Parameters<typeof withUser<T>>[2]): Promise<T> {
  return withUser(tdb.app, { userId: actor.userId, role: 'member' }, fn);
}

async function itemsFor(actor: Actor) {
  return asUser(actor, (tx) => tx.select().from(inboxItems).orderBy(asc(inboxItems.title)));
}

async function threadTitles(actor: Actor): Promise<string[]> {
  const rows = await asUser(actor, (tx) => tx.select({ title: threads.title }).from(threads));
  return rows.map((row) => row.title).sort();
}

async function jobRow(id: string) {
  const rows = await tdb.auth.select().from(jobs).where(eq(jobs.id, id));
  const row = rows[0];
  if (row === undefined) throw new Error(`no job ${id}`);
  return row;
}

async function heartbeatRow(userId: string) {
  const rows = await tdb.auth
    .select()
    .from(jobs)
    .where(and(eq(jobs.userId, userId), eq(jobs.kind, 'heartbeat')));
  return rows;
}

async function pageHash(path: string): Promise<string> {
  const page = await fetchPage(`http://${PAGE_HOST}${path}`, { fetchImpl: localFetch, resolver });
  return hashPageText(page.text);
}

async function seedWatch(userId: string, path: string, lastHash: string | null): Promise<string> {
  const rows = await tdb.auth
    .insert(jobs)
    .values({
      userId,
      kind: 'watch',
      title: 'Kettle price',
      url: `http://${PAGE_HOST}${path}`,
      condition: 'the kettle costs under $40',
      everyMinutes: 15,
      lastHash,
      nextRunAt: new Date(Date.parse(NOW) - HOUR_MS),
    })
    .returning({ id: jobs.id });
  const id = rows[0]?.id;
  if (id === undefined) throw new Error('job insert returned no row');
  return id;
}

async function seedDueHeartbeat(actor: Actor): Promise<string> {
  await asUser(actor, (tx) => syncHeartbeat(tx, actor.userId, 6, actor.clock.now()));
  const rows = await tdb.auth
    .update(jobs)
    .set({ nextRunAt: new Date(Date.parse(NOW) - HOUR_MS) })
    .where(and(eq(jobs.userId, actor.userId), eq(jobs.kind, 'heartbeat')))
    .returning({ id: jobs.id });
  const id = rows[0]?.id;
  if (id === undefined) throw new Error('heartbeat sync made no row');
  return id;
}

beforeAll(async () => {
  tdb = await createTestDatabase();
  const admin = await makeActor('admin');
  const models = Array.from({ length: 20 }, (_, index) => `bg-model-${index + 1}`);
  const provider = await json<{ provider: { id: string } }>(
    await request(admin, '/api/v1/admin/providers', {
      method: 'POST',
      body: {
        name: 'Mock',
        kind: 'openai_compatible',
        baseUrl: `${mock.baseUrl}/v1`,
        apiKey: 'mock-key',
        models,
        enabled: true,
      },
    }),
    201,
  );
  providerId = provider.provider.id;
}, TIMEOUT_MS);

beforeEach(async () => {
  await tdb.auth.delete(jobs);
});

afterAll(async () => {
  mock.stop();
  pages.stop(true);
  await tdb.close();
}, TIMEOUT_MS);

interface WatchCase {
  path: string;
  previous: 'same' | 'other' | 'none';
  reply: string;
  turns: number;
  items: { kind: string; title: string; body: string; priority: string }[];
  hashStored: boolean;
  threads: string[];
}

const watchCases: Record<string, WatchCase> = {
  'unchanged content runs no turn': {
    path: '/kettle',
    previous: 'same',
    reply: '{"met": true, "summary": "unused"}',
    turns: 0,
    items: [],
    hashStored: true,
    threads: [],
  },
  'changed content that does not meet the condition stores the hash and posts nothing': {
    path: '/kettle',
    previous: 'other',
    reply: '{"met": false, "summary": "Still $55"}',
    turns: 1,
    items: [],
    hashStored: true,
    threads: [],
  },
  'unparseable output counts as not met': {
    path: '/kettle',
    previous: 'none',
    reply: 'I think so, probably.',
    turns: 1,
    items: [],
    hashStored: true,
    threads: [],
  },
  'changed content that meets the condition posts one timely item': {
    path: '/kettle',
    previous: 'other',
    reply: 'Here you go: {"met": true, "summary": "The kettle is $35"}',
    turns: 1,
    items: [
      {
        kind: 'watch',
        title: 'Kettle price',
        body: `The kettle is $35\n\nhttp://${PAGE_HOST}/kettle`,
        priority: 'timely',
      },
    ],
    hashStored: true,
    threads: ['Kettle price'],
  },
};

for (const [name, tc] of Object.entries(watchCases)) {
  test(
    `watch: ${name}`,
    async () => {
      const actor = await makeActor();
      const model = await useModel(actor, { deltas: [tc.reply] });
      const current = await pageHash(tc.path);
      const previous = tc.previous === 'same' ? current : tc.previous === 'other' ? 'stale-hash' : null;
      const id = await seedWatch(actor.userId, tc.path, previous);
      await createScheduler(actor.ctx.deps, { runners: { watch: runWatchJob } }).tick();
      expect(mock.requestCount(model)).toBe(tc.turns);
      expect((await jobRow(id)).lastHash).toBe(tc.hashStored ? current : previous);
      const items = await itemsFor(actor);
      expect(items).toMatchObject(tc.items.map((item) => ({ ...item, jobId: id })));
      expect(await threadTitles(actor)).toEqual(tc.threads);
      if (items[0] !== undefined) {
        expect(items[0].threadId).not.toBeNull();
        expect(items[0].pushedAt).toEqual(actor.clock.now());
      }
    },
    TIMEOUT_MS,
  );
}

test(
  'watch: the evaluation turn sees the condition and page and only memory_search',
  async () => {
    const actor = await makeActor();
    const model = await useModel(actor, { deltas: ['{"met": false, "summary": "no"}'] });
    await seedWatch(actor.userId, '/kettle', null);
    await createScheduler(actor.ctx.deps, { runners: { watch: runWatchJob } }).tick();
    const body = mock.requestBody(model, 0);
    const sent = JSON.stringify(body.messages);
    expect(sent).toContain('the kettle costs under $40');
    expect(sent).toContain('Kettle price is $35 today.');
    const tools = body.tools as { function: { name: string } }[];
    expect(tools.map((tool) => tool.function.name)).toEqual(['memory_search']);
  },
  TIMEOUT_MS,
);

test(
  'watch: a run whose job was retargeted mid-run keeps the reset hash and posts nothing',
  async () => {
    const actor = await makeActor();
    await useModel(actor, { deltas: ['{"met": true, "summary": "The kettle is $35"}'] });
    const id = await seedWatch(actor.userId, '/kettle', 'stale-hash');
    const claimed = { ...(await jobRow(id)), role: 'member' as const, claimedAt: actor.clock.now() };
    await tdb.auth.update(jobs).set({ condition: 'the kettle costs under $20', lastHash: null }).where(eq(jobs.id, id));
    await runWatchJob(actor.ctx.deps, claimed);
    expect((await jobRow(id)).lastHash).toBeNull();
    expect(await itemsFor(actor)).toEqual([]);
    expect(await threadTitles(actor)).toEqual([]);
  },
  TIMEOUT_MS,
);

const fetchFailures: Record<string, string> = {
  'a missing page': `http://${PAGE_HOST}/gone`,
  'a private address': 'http://127.0.0.1/secret',
};

for (const [name, url] of Object.entries(fetchFailures)) {
  test(
    `watch: ${name} keeps the old hash and posts nothing`,
    async () => {
      const actor = await makeActor();
      const model = await useModel(actor, { deltas: ['{"met": true, "summary": "x"}'] });
      const id = await seedWatch(actor.userId, '/kettle', 'old-hash');
      await tdb.auth.update(jobs).set({ url }).where(eq(jobs.id, id));
      await createScheduler(actor.ctx.deps, { runners: { watch: runWatchJob } }).tick();
      expect(mock.requestCount(model)).toBe(0);
      const row = await jobRow(id);
      expect(row.lastHash).toBe('old-hash');
      expect(row.runningSince).toBeNull();
      expect(await itemsFor(actor)).toEqual([]);
      const failures = actor.ctx.logs.filter((line) => line.includes('watch fetch failed'));
      expect(failures).toHaveLength(1);
      expect(failures[0]).not.toContain(url);
    },
    TIMEOUT_MS,
  );
}

const lazyCases: Record<
  string,
  { hours: number | null; enabled: boolean; everyMinutes: number | null; next: string | null }
> = {
  'default settings': { hours: null, enabled: true, everyMinutes: 360, next: '2026-03-07T21:00:00.000Z' },
  'a two-hour setting': { hours: 2, enabled: true, everyMinutes: 120, next: '2026-03-07T17:00:00.000Z' },
  'heartbeat disabled': { hours: 0, enabled: false, everyMinutes: null, next: null },
};

for (const [name, tc] of Object.entries(lazyCases)) {
  test(
    `heartbeat: the scheduler creates one lazily with ${name}`,
    async () => {
      const actor = await makeActor();
      if (tc.hours !== null) {
        await json(
          await request(actor, '/api/v1/me/settings', {
            method: 'PUT',
            body: { notifications: { heartbeatHours: tc.hours } },
          }),
        );
        await tdb.auth.delete(jobs).where(eq(jobs.userId, actor.userId));
      }
      expect(await heartbeatRow(actor.userId)).toEqual([]);
      const scheduler = createScheduler(actor.ctx.deps, { runners: { heartbeat: runHeartbeatJob } });
      await scheduler.tick();
      await scheduler.tick();
      const rows = await heartbeatRow(actor.userId);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ title: 'Heartbeat', enabled: tc.enabled, everyMinutes: tc.everyMinutes });
      expect(rows[0]?.nextRunAt?.toISOString() ?? null).toBe(tc.next);
    },
    TIMEOUT_MS,
  );
}

test(
  'heartbeat: changing the setting reschedules, disables and re-enables it',
  async () => {
    const actor = await makeActor();
    await createScheduler(actor.ctx.deps, { runners: { heartbeat: runHeartbeatJob } }).tick();
    const steps: { hours: number; enabled: boolean; next: string | null }[] = [
      { hours: 1, enabled: true, next: '2026-03-07T16:10:00.000Z' },
      { hours: 0, enabled: false, next: null },
      { hours: 12, enabled: true, next: '2026-03-08T03:10:00.000Z' },
    ];
    actor.clock.set('2026-03-07T15:10:00.000Z');
    for (const step of steps) {
      await json(
        await request(actor, '/api/v1/me/settings', {
          method: 'PUT',
          body: { notifications: { heartbeatHours: step.hours } },
        }),
      );
      const rows = await heartbeatRow(actor.userId);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.enabled).toBe(step.enabled);
      expect(rows[0]?.nextRunAt?.toISOString() ?? null).toBe(step.next);
    }
  },
  TIMEOUT_MS,
);

test(
  'heartbeat: an unchanged setting does not push the next run back',
  async () => {
    const actor = await makeActor();
    await createScheduler(actor.ctx.deps, { runners: { heartbeat: runHeartbeatJob } }).tick();
    actor.clock.set('2026-03-07T15:10:00.000Z');
    await json(
      await request(actor, '/api/v1/me/settings', {
        method: 'PUT',
        body: { notifications: { heartbeatHours: 6, pushBudget: 2 } },
      }),
    );
    const rows = await heartbeatRow(actor.userId);
    expect(rows[0]?.nextRunAt?.toISOString()).toBe('2026-03-07T21:00:00.000Z');
  },
  TIMEOUT_MS,
);

async function seedThread(actor: Actor, title: string, reply: string, updatedAt: Date): Promise<void> {
  await asUser(actor, async (tx) => {
    const rows = await tx
      .insert(threads)
      .values({ userId: actor.userId, title, updatedAt })
      .returning({ id: threads.id });
    const threadId = rows[0]?.id;
    if (threadId === undefined) throw new Error('thread insert returned no row');
    await tx.insert(messages).values([
      { threadId, userId: actor.userId, role: 'user', content: 'hi', status: 'complete' },
      { threadId, userId: actor.userId, role: 'assistant', content: reply, status: 'complete' },
    ]);
  });
}

test(
  'heartbeat: posts nothing and leaves no thread when the model has nothing to say, with full context in the prompt',
  async () => {
    const actor = await makeActor();
    const now = Date.parse(NOW);
    await asUser(actor, async (tx) => {
      await writeAgentFile(tx, {
        scope: 'personal',
        path: 'preferences.md',
        userId: actor.userId,
        content: '\n- Less like: Weather updates\n',
        mode: 'append',
        now: actor.clock.now(),
      });
      await writeAgentFile(tx, {
        scope: 'personal',
        path: 'projects/garden.md',
        userId: actor.userId,
        content: 'Plant tomatoes after the last frost.',
        mode: 'replace',
        now: actor.clock.now(),
      });
      await tx.insert(inboxItems).values({ userId: actor.userId, kind: 'job', title: 'Renew passport' });
    });
    await seedThread(actor, 'Trip planning', 'Flights are booked for Friday.', new Date(now - HOUR_MS));
    await seedThread(actor, 'Old topic', 'Ancient history.', new Date(now - 48 * HOUR_MS));
    const model = await useModel(actor, { deltas: ['Nothing worth posting.'] });
    const id = await seedDueHeartbeat(actor);
    await createScheduler(actor.ctx.deps, { runners: { heartbeat: runHeartbeatJob } }).tick();
    expect(mock.requestCount(model)).toBe(1);
    const body = mock.requestBody(model, 0);
    const sent = JSON.stringify(body.messages);
    for (const expected of [
      'Less like: Weather updates',
      'personal/projects/garden.md',
      'Plant tomatoes after the last frost.',
      'Trip planning',
      'Flights are booked for Friday.',
      'Renew passport',
      'Post nothing rather than noise',
    ]) {
      expect(sent).toContain(expected);
    }
    expect(sent).not.toContain('Old topic');
    const tools = (body.tools as { function: { name: string } }[]).map((tool) => tool.function.name).sort();
    expect(tools).toEqual(['inbox_post', 'memory_read', 'memory_search', 'memory_write', 'pursuit_start']);
    expect((await itemsFor(actor)).map((item) => item.title)).toEqual(['Renew passport']);
    expect(await threadTitles(actor)).toEqual(['Old topic', 'Trip planning']);
    const row = await jobRow(id);
    expect(row.runningSince).toBeNull();
    expect(row.nextRunAt?.toISOString()).toBe('2026-03-07T21:00:00.000Z');
  },
  TIMEOUT_MS,
);

test(
  'heartbeat: posts at most three items through inbox_post and never its final text',
  async () => {
    const actor = await makeActor();
    const posts = ['First', 'Second', 'Third', 'Fourth'].map((title, index) =>
      toolCall(`post-${index}`, 'inbox_post', { title, body: `${title} body`, priority: 'timely' }),
    );
    await useModel(actor, { steps: [...posts, { deltas: ['Posted three things.'] }] });
    const id = await seedDueHeartbeat(actor);
    await createScheduler(actor.ctx.deps, { runners: { heartbeat: runHeartbeatJob } }).tick();
    const items = await itemsFor(actor);
    expect(items.map((item) => item.title)).toEqual(['First', 'Second', 'Third']);
    for (const item of items) {
      expect(item).toMatchObject({ kind: 'heartbeat', priority: 'timely', jobId: id });
      expect(item.threadId).not.toBeNull();
    }
    expect(await threadTitles(actor)).toEqual(['Heartbeat']);
  },
  TIMEOUT_MS,
);
