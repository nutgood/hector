import { afterAll, beforeAll, expect, test } from 'bun:test';
import { FakeClock } from '@hector/core';
import { eq, jobs } from '@hector/db';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import type { Job } from '@hector/protocol';
import type { Hono } from 'hono';
import type { AppEnv } from '../http/env';
import { MAX_JOBS_PER_USER } from '../inbox/jobs';
import { testApp, testDeps } from '../test-helpers';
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
  clock: FakeClock;
  app: Hono<AppEnv>;
  userId: string;
  access: string;
}

async function makeActor(): Promise<Actor> {
  const clock = new FakeClock(NOW);
  const ctx = testDeps({ clock, db: { app: tdb.app, auth: tdb.auth } });
  const userId = await seedUser(tdb.auth, { role: 'member' });
  const session = await seedSession(tdb.auth, { userId, now: clock.now() });
  return { clock, app: testApp(ctx, { peer: '203.0.113.90' }), userId, access: session.accessToken };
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

async function createJob(actor: Actor, body: Record<string, unknown>): Promise<Job> {
  const res = await call(actor, '/api/v1/jobs', { method: 'POST', body });
  expect(res.status).toBe(201);
  return ((await res.json()) as { job: Job }).job;
}

async function patch(actor: Actor, id: string, body: Record<string, unknown>): Promise<Response> {
  return call(actor, `/api/v1/jobs/${id}`, { method: 'PATCH', body });
}

async function patchedJob(actor: Actor, id: string, body: Record<string, unknown>): Promise<Job> {
  const res = await patch(actor, id, body);
  expect(res.status).toBe(200);
  return ((await res.json()) as { job: Job }).job;
}

const morning = { kind: 'cron', title: 'Morning brief', prompt: 'Summarize my day', schedule: '0 7 * * *' };
const kettle = { kind: 'watch', title: 'Kettle price', url: 'https://shop.test/kettle', condition: 'under $40' };

test(
  'a cron job defaults to the notification timezone and gets its next fire',
  async () => {
    const actor = await makeActor();
    const settings = await call(actor, '/api/v1/me/settings', {
      method: 'PUT',
      body: { notifications: { timezone: 'America/Toronto' } },
    });
    expect(settings.status).toBe(200);
    const job = await createJob(actor, morning);
    expect(job).toMatchObject({
      kind: 'cron',
      timezone: 'America/Toronto',
      enabled: true,
      silent: false,
      nextRunAt: '2026-03-08T11:00:00.000Z',
      runningSince: null,
    });
    const explicit = await createJob(actor, { ...morning, timezone: 'Asia/Tokyo' });
    expect(explicit.nextRunAt).toBe('2026-03-07T22:00:00.000Z');
  },
  TIMEOUT_MS,
);

test(
  'a watch defaults to hourly checks',
  async () => {
    const actor = await makeActor();
    const job = await createJob(actor, kettle);
    expect(job).toMatchObject({ kind: 'watch', everyMinutes: 60, url: kettle.url, condition: kettle.condition });
    expect(job.nextRunAt).toBe(new Date(Date.parse(NOW) + 60 * MINUTE_MS).toISOString());
  },
  TIMEOUT_MS,
);

const invalidCreates: Record<string, Record<string, unknown>> = {
  'an invalid cron expression': { ...morning, schedule: 'every morning' },
  'a schedule firing every minute': { ...morning, schedule: '* * * * *' },
  'an unknown timezone': { ...morning, timezone: 'Mars/Olympus' },
  'a watch checking every 10 minutes': { ...kettle, everyMinutes: 10 },
  'a watch on a non-http url': { ...kettle, url: 'file:///etc/passwd' },
  'a heartbeat': { kind: 'heartbeat', title: 'Heartbeat' },
  'a cron job with watch fields': { ...morning, url: kettle.url },
  'an empty title': { ...morning, title: ' ' },
};

for (const [name, body] of Object.entries(invalidCreates)) {
  test(
    `creating ${name} is rejected`,
    async () => {
      const actor = await makeActor();
      const res = await call(actor, '/api/v1/jobs', { method: 'POST', body });
      expect(res.status).toBe(400);
    },
    TIMEOUT_MS,
  );
}

test(
  'patching timing recomputes the next run and disabling clears it',
  async () => {
    const actor = await makeActor();
    const job = await createJob(actor, morning);
    expect(job.nextRunAt).toBe('2026-03-08T07:00:00.000Z');
    const renamed = await patchedJob(actor, job.id, { title: 'Daily brief', silent: true });
    expect(renamed).toMatchObject({ title: 'Daily brief', silent: true, nextRunAt: job.nextRunAt });
    const retimed = await patchedJob(actor, job.id, { schedule: '30 18 * * *', timezone: 'Europe/Paris' });
    expect(retimed.nextRunAt).toBe('2026-03-07T17:30:00.000Z');
    const disabled = await patchedJob(actor, job.id, { enabled: false });
    expect(disabled).toMatchObject({ enabled: false, nextRunAt: null });
    actor.clock.advance(3 * 60 * MINUTE_MS);
    actor.access = (await seedSession(tdb.auth, { userId: actor.userId, now: actor.clock.now() })).accessToken;
    const enabled = await patchedJob(actor, job.id, { enabled: true });
    expect(enabled.nextRunAt).toBe('2026-03-08T17:30:00.000Z');
    const watch = await createJob(actor, kettle);
    const slower = await patchedJob(actor, watch.id, { everyMinutes: 120 });
    expect(slower.nextRunAt).toBe(new Date(actor.clock.now().getTime() + 120 * MINUTE_MS).toISOString());
  },
  TIMEOUT_MS,
);

const invalidPatches: Record<string, { target: 'cron' | 'watch'; body: Record<string, unknown> }> = {
  'a schedule that fires too often': { target: 'cron', body: { schedule: '*/2 * * * *' } },
  'an unknown timezone': { target: 'cron', body: { timezone: 'Nowhere/Land' } },
  'a url on a cron job': { target: 'cron', body: { url: kettle.url } },
  'a prompt on a watch': { target: 'watch', body: { prompt: 'hello' } },
  'a 5-minute watch interval': { target: 'watch', body: { everyMinutes: 5 } },
  'an unknown field': { target: 'cron', body: { kind: 'watch' } },
};

for (const [name, tc] of Object.entries(invalidPatches)) {
  test(
    `patching ${name} is rejected`,
    async () => {
      const actor = await makeActor();
      const job = await createJob(actor, tc.target === 'cron' ? morning : kettle);
      const res = await patch(actor, job.id, tc.body);
      expect(res.status).toBe(400);
    },
    TIMEOUT_MS,
  );
}

test(
  'run now makes the job due immediately, unless it is disabled',
  async () => {
    const actor = await makeActor();
    const job = await createJob(actor, morning);
    const run = await call(actor, `/api/v1/jobs/${job.id}/run`, { method: 'POST' });
    expect(run.status).toBe(204);
    const listed = (await (await call(actor, '/api/v1/jobs')).json()) as { jobs: Job[] };
    expect(listed.jobs.find((item) => item.id === job.id)?.nextRunAt).toBe(NOW);
    await patchedJob(actor, job.id, { enabled: false });
    const refused = await call(actor, `/api/v1/jobs/${job.id}/run`, { method: 'POST' });
    expect(refused.status).toBe(409);
  },
  TIMEOUT_MS,
);

test(
  'delete removes the job',
  async () => {
    const actor = await makeActor();
    const job = await createJob(actor, morning);
    const deleted = await call(actor, `/api/v1/jobs/${job.id}`, { method: 'DELETE' });
    expect(deleted.status).toBe(204);
    const again = await call(actor, `/api/v1/jobs/${job.id}`, { method: 'DELETE' });
    expect(again.status).toBe(404);
    const listed = (await (await call(actor, '/api/v1/jobs')).json()) as { jobs: Job[] };
    expect(listed.jobs).toEqual([]);
  },
  TIMEOUT_MS,
);

test(
  'the heartbeat is listed but managed in settings',
  async () => {
    const actor = await makeActor();
    const rows = await tdb.auth
      .insert(jobs)
      .values({ userId: actor.userId, kind: 'heartbeat', title: 'Heartbeat', everyMinutes: 360 })
      .returning({ id: jobs.id });
    const id = rows[0]?.id ?? '';
    const listed = (await (await call(actor, '/api/v1/jobs')).json()) as { jobs: Job[] };
    expect(listed.jobs.map((job) => job.kind)).toEqual(['heartbeat']);
    expect((await patch(actor, id, { silent: true })).status).toBe(400);
    expect((await call(actor, `/api/v1/jobs/${id}`, { method: 'DELETE' })).status).toBe(400);
  },
  TIMEOUT_MS,
);

test(
  "another user can't see or change a job",
  async () => {
    const owner = await makeActor();
    const other = await makeActor();
    const job = await createJob(owner, morning);
    const listed = (await (await call(other, '/api/v1/jobs')).json()) as { jobs: Job[] };
    expect(listed.jobs).toEqual([]);
    const attempts: [string, string, unknown][] = [
      ['PATCH', `/api/v1/jobs/${job.id}`, { title: 'Mine now' }],
      ['DELETE', `/api/v1/jobs/${job.id}`, undefined],
      ['POST', `/api/v1/jobs/${job.id}/run`, undefined],
    ];
    for (const [method, path, body] of attempts) {
      expect((await call(other, path, { method, body })).status).toBe(404);
    }
    const mine = (await (await call(owner, '/api/v1/jobs')).json()) as { jobs: Job[] };
    expect(mine.jobs).toMatchObject([{ id: job.id, title: 'Morning brief', nextRunAt: job.nextRunAt }]);
  },
  TIMEOUT_MS,
);

test(
  'job routes require a session',
  async () => {
    const actor = await makeActor();
    const res = await actor.app.request('/api/v1/jobs');
    expect(res.status).toBe(401);
  },
  TIMEOUT_MS,
);

async function seedCronJobs(userId: string, count: number): Promise<void> {
  const rows = Array.from({ length: count }, (_, index) => ({
    userId,
    kind: 'cron',
    title: `Seeded ${index}`,
    prompt: 'x',
    schedule: '0 7 * * *',
    nextRunAt: null,
  }));
  await tdb.auth.insert(jobs).values(rows);
}

test(
  'job creation is capped per user, concurrent creates cannot exceed it, and the heartbeat does not count',
  async () => {
    const actor = await makeActor();
    await tdb.auth
      .insert(jobs)
      .values({ userId: actor.userId, kind: 'heartbeat', title: 'Heartbeat', everyMinutes: 360 });
    await seedCronJobs(actor.userId, MAX_JOBS_PER_USER - 1);
    const racing = await Promise.all([
      call(actor, '/api/v1/jobs', { method: 'POST', body: morning }),
      call(actor, '/api/v1/jobs', { method: 'POST', body: kettle }),
    ]);
    expect(racing.map((res) => res.status).sort()).toEqual([201, 409]);
    const rows = await tdb.auth.select({ kind: jobs.kind }).from(jobs).where(eq(jobs.userId, actor.userId));
    expect(rows.filter((row) => row.kind !== 'heartbeat')).toHaveLength(MAX_JOBS_PER_USER);
    const other = await makeActor();
    await createJob(other, morning);
  },
  TIMEOUT_MS,
);

async function createdTainted(id: string): Promise<boolean | undefined> {
  const rows = await tdb.auth.select({ createdTainted: jobs.createdTainted }).from(jobs).where(eq(jobs.id, id));
  return rows[0]?.createdTainted;
}

test(
  'jobs created through the API are untainted and editing a tainted job prompt clears the flag',
  async () => {
    const actor = await makeActor();
    const job = await createJob(actor, morning);
    expect(await createdTainted(job.id)).toBe(false);
    await tdb.auth.update(jobs).set({ createdTainted: true }).where(eq(jobs.id, job.id));
    await patchedJob(actor, job.id, { title: 'Renamed', schedule: '0 8 * * *' });
    expect(await createdTainted(job.id)).toBe(true);
    await patchedJob(actor, job.id, { prompt: 'Summarize my calendar' });
    expect(await createdTainted(job.id)).toBe(false);
  },
  TIMEOUT_MS,
);
