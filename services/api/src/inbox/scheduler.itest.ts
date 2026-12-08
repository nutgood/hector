import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test';
import { type MockModelServer, type MockStepScript, startMockModelServer } from '@hector/agent-core/test-mock-server';
import { FakeClock } from '@hector/core';
import { asc, eq, inboxItems, jobs, messages, threads, withUser } from '@hector/db';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import type { Job } from '@hector/protocol';
import type { Hono } from 'hono';
import type { AppEnv } from '../http/env';
import { type TestContext, testApp, testDeps } from '../test-helpers';
import { seedSession, seedUser } from '../test-seed';
import { MAX_JOBS_PER_USER } from './jobs';
import { claimDueJobs, createScheduler, type JobRunners, sweepStaleJobs } from './scheduler';

const TIMEOUT_MS = 60_000;
const MINUTE_MS = 60 * 1000;
const NOW = '2026-03-07T15:00:00.000Z';

let tdb: TestDatabase;
let providerId = '';
const mock: MockModelServer = startMockModelServer();

interface Actor {
  ctx: TestContext;
  clock: FakeClock;
  app: Hono<AppEnv>;
  userId: string;
  access: string;
}

async function makeActor(role: 'admin' | 'member' = 'member'): Promise<Actor> {
  const clock = new FakeClock(NOW);
  const ctx = testDeps({ clock, db: { app: tdb.app, auth: tdb.auth } });
  const userId = await seedUser(tdb.auth, { role });
  const session = await seedSession(tdb.auth, { userId, now: clock.now() });
  return { ctx, clock, app: testApp(ctx, { peer: '203.0.113.91' }), userId, access: session.accessToken };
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

async function useModel(
  actor: Actor,
  model: string,
  script: { deltas?: string[]; steps?: MockStepScript[]; status?: number },
) {
  mock.setScript(model, { deltas: script.deltas ?? [], steps: script.steps, status: script.status });
  const res = await request(actor, '/api/v1/me/model-chain', {
    method: 'PUT',
    body: { chain: [`${providerId}/${model}`] },
  });
  expect(res.status).toBe(200);
}

function toolCall(id: string, name: string, input: unknown): MockStepScript {
  return { toolCalls: [{ id, name, args: [JSON.stringify(input)] }] };
}

interface SeedJob {
  schedule?: string;
  timezone?: string;
  nextRunAt?: Date | null;
  runningSince?: Date | null;
  silent?: boolean;
  prompt?: string;
}

async function seedJob(userId: string, opts: SeedJob = {}): Promise<string> {
  const rows = await tdb.auth
    .insert(jobs)
    .values({
      userId,
      kind: 'cron',
      title: 'Seeded job',
      prompt: opts.prompt ?? 'Say hello',
      schedule: opts.schedule ?? '0 7 * * *',
      timezone: opts.timezone ?? 'UTC',
      silent: opts.silent ?? false,
      nextRunAt: opts.nextRunAt === undefined ? new Date(Date.parse(NOW) - MINUTE_MS) : opts.nextRunAt,
      runningSince: opts.runningSince ?? null,
    })
    .returning({ id: jobs.id });
  const id = rows[0]?.id;
  if (id === undefined) throw new Error('job insert returned no row');
  return id;
}

async function jobRow(id: string) {
  const rows = await tdb.auth.select().from(jobs).where(eq(jobs.id, id));
  const row = rows[0];
  if (row === undefined) throw new Error(`no job ${id}`);
  return row;
}

function recordingRunners(seen: string[], delayMs = 20): JobRunners {
  return {
    cron: async (_deps, job) => {
      seen.push(job.id);
      await Bun.sleep(delayMs);
    },
  };
}

async function itemsFor(actor: Actor) {
  return withUser(tdb.app, { userId: actor.userId, role: 'member' }, (tx) =>
    tx.select().from(inboxItems).orderBy(asc(inboxItems.createdAt), asc(inboxItems.title)),
  );
}

async function assistantParts(actor: Actor, threadId: string) {
  const rows = await withUser(tdb.app, { userId: actor.userId, role: 'member' }, (tx) =>
    tx.select({ role: messages.role, parts: messages.parts }).from(messages).where(eq(messages.threadId, threadId)),
  );
  return rows.find((row) => row.role === 'assistant')?.parts ?? [];
}

async function createCronJob(actor: Actor, body: Record<string, unknown> = {}): Promise<Job> {
  const { job } = await json<{ job: Job }>(
    await request(actor, '/api/v1/jobs', {
      method: 'POST',
      body: { kind: 'cron', title: 'Morning brief', prompt: 'Summarize my day', schedule: '0 7 * * *', ...body },
    }),
    201,
  );
  expect((await request(actor, `/api/v1/jobs/${job.id}/run`, { method: 'POST' })).status).toBe(204);
  return job;
}

beforeAll(async () => {
  tdb = await createTestDatabase();
  const admin = await makeActor('admin');
  const provider = await json<{ provider: { id: string } }>(
    await request(admin, '/api/v1/admin/providers', {
      method: 'POST',
      body: {
        name: 'Mock',
        kind: 'openai_compatible',
        baseUrl: `${mock.baseUrl}/v1`,
        apiKey: 'mock-key',
        models: [
          'job-plain',
          'job-silent-quiet',
          'job-silent-posts',
          'job-fails',
          'job-blocker',
          'chat-inbox-post',
          'chat-schedule',
          'chat-watch-list',
          'chat-delete',
          'chat-bad-schedule',
          'job-tools',
          'chat-capped',
        ],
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
  await tdb.close();
}, TIMEOUT_MS);

test(
  'two schedulers claiming concurrently run each due job exactly once',
  async () => {
    const actor = await makeActor();
    const ids = await Promise.all(Array.from({ length: 5 }, () => seedJob(actor.userId)));
    const seen: string[] = [];
    const first = createScheduler(actor.ctx.deps, { runners: recordingRunners(seen) });
    const second = createScheduler(testDeps({ clock: actor.clock, db: { app: tdb.app, auth: tdb.auth } }).deps, {
      runners: recordingRunners(seen),
    });
    await Promise.all([first.tick(), second.tick()]);
    await Promise.all([first.tick(), second.tick()]);
    expect([...seen].sort()).toEqual([...ids].sort());
    for (const id of ids) {
      const row = await jobRow(id);
      expect(row.runningSince).toBeNull();
      expect(row.lastRunAt?.toISOString()).toBe(NOW);
      expect(row.nextRunAt?.toISOString()).toBe('2026-03-08T07:00:00.000Z');
    }
  },
  TIMEOUT_MS,
);

const nextFireCases: Record<string, { schedule: string; timezone: string; now: string; expected: string }> = {
  'Toronto across the spring DST change': {
    schedule: '0 7 * * *',
    timezone: 'America/Toronto',
    now: '2026-03-07T15:00:00.000Z',
    expected: '2026-03-08T11:00:00.000Z',
  },
  'Toronto before the change': {
    schedule: '0 7 * * *',
    timezone: 'America/Toronto',
    now: '2026-03-06T15:00:00.000Z',
    expected: '2026-03-07T12:00:00.000Z',
  },
  'Tokyo the next morning': {
    schedule: '30 8 * * *',
    timezone: 'Asia/Tokyo',
    now: '2026-06-01T00:00:00.000Z',
    expected: '2026-06-01T23:30:00.000Z',
  },
  'UTC every six hours': {
    schedule: '0 */6 * * *',
    timezone: 'UTC',
    now: '2026-06-01T01:00:00.000Z',
    expected: '2026-06-01T06:00:00.000Z',
  },
};

for (const [name, tc] of Object.entries(nextFireCases)) {
  test(
    `claiming sets the next fire in the job timezone: ${name}`,
    async () => {
      const actor = await makeActor();
      actor.clock.set(tc.now);
      const id = await seedJob(actor.userId, {
        schedule: tc.schedule,
        timezone: tc.timezone,
        nextRunAt: new Date(Date.parse(tc.now) - MINUTE_MS),
      });
      const claimed = await claimDueJobs(actor.ctx.deps, ['cron'], 3);
      expect(claimed.map((job) => job.id)).toEqual([id]);
      const row = await jobRow(id);
      expect(row.nextRunAt?.toISOString()).toBe(tc.expected);
      expect(row.runningSince?.toISOString()).toBe(tc.now);
    },
    TIMEOUT_MS,
  );
}

test(
  'missed fires collapse into one run',
  async () => {
    const actor = await makeActor();
    const id = await seedJob(actor.userId, {
      schedule: '0 * * * *',
      nextRunAt: new Date(Date.parse(NOW) - 5 * 60 * MINUTE_MS),
    });
    const seen: string[] = [];
    const scheduler = createScheduler(actor.ctx.deps, { runners: recordingRunners(seen, 0) });
    await scheduler.tick();
    await scheduler.tick();
    expect(seen).toEqual([id]);
    expect((await jobRow(id)).nextRunAt?.toISOString()).toBe('2026-03-07T16:00:00.000Z');
  },
  TIMEOUT_MS,
);

test(
  'the crash sweep clears stale running jobs and leaves fresh ones claimed',
  async () => {
    const actor = await makeActor();
    const now = Date.parse(NOW);
    const stale = await seedJob(actor.userId, { runningSince: new Date(now - 31 * MINUTE_MS) });
    const fresh = await seedJob(actor.userId, { runningSince: new Date(now - 10 * MINUTE_MS) });
    expect(await sweepStaleJobs(actor.ctx.deps)).toBe(1);
    expect((await jobRow(stale)).runningSince).toBeNull();
    expect((await jobRow(fresh)).runningSince?.toISOString()).toBe(new Date(now - 10 * MINUTE_MS).toISOString());
    const seen: string[] = [];
    await createScheduler(actor.ctx.deps, { runners: recordingRunners(seen, 0) }).tick();
    expect(seen).toEqual([stale]);
  },
  TIMEOUT_MS,
);

test(
  'a cron job runs a background turn in a new thread and posts the final text',
  async () => {
    const actor = await makeActor();
    await useModel(actor, 'job-plain', { deltas: ['Good ', 'morning.'] });
    const job = await createCronJob(actor);
    await createScheduler(actor.ctx.deps).tick();
    const items = await itemsFor(actor);
    expect(items).toHaveLength(1);
    const item = items[0];
    expect(item).toMatchObject({
      kind: 'job',
      title: 'Morning brief',
      body: 'Good morning.',
      priority: 'normal',
      jobId: job.id,
    });
    const threadId = item?.threadId ?? '';
    const threadRows = await withUser(tdb.app, { userId: actor.userId, role: 'member' }, (tx) =>
      tx.select({ title: threads.title }).from(threads).where(eq(threads.id, threadId)),
    );
    expect(threadRows).toEqual([{ title: 'Morning brief' }]);
    const thread = await json<{ messages: { role: string; content: string; status: string }[] }>(
      await request(actor, `/api/v1/threads/${threadId}`),
    );
    expect(thread.messages.map((message) => [message.role, message.content, message.status])).toEqual([
      ['user', 'Summarize my day', 'complete'],
      ['assistant', 'Good morning.', 'complete'],
    ]);
    const row = await jobRow(job.id);
    expect(row.runningSince).toBeNull();
    expect(row.lastRunAt?.toISOString()).toBe(NOW);
    expect(row.nextRunAt?.toISOString()).toBe('2026-03-08T07:00:00.000Z');
  },
  TIMEOUT_MS,
);

test(
  'a silent job posts nothing when its turn posted nothing',
  async () => {
    const actor = await makeActor();
    await useModel(actor, 'job-silent-quiet', { deltas: ['Nothing new.'] });
    await createCronJob(actor, { silent: true });
    await createScheduler(actor.ctx.deps).tick();
    expect(await itemsFor(actor)).toEqual([]);
  },
  TIMEOUT_MS,
);

test(
  'a silent job posts only what its turn posted',
  async () => {
    const actor = await makeActor();
    await useModel(actor, 'job-silent-posts', {
      steps: [
        toolCall('post-1', 'inbox_post', { title: 'Rain at 5', body: 'Bring an umbrella', priority: 'timely' }),
        { deltas: ['Posted the rain alert.'] },
      ],
    });
    const job = await createCronJob(actor, { silent: true });
    await createScheduler(actor.ctx.deps).tick();
    const items = await itemsFor(actor);
    const posted = items.find((item) => item.title === 'Rain at 5');
    expect(posted).toMatchObject({ kind: 'job', body: 'Bring an umbrella', priority: 'timely', jobId: job.id });
    expect(items.find((item) => item.title === 'Morning brief')).toBeUndefined();
  },
  TIMEOUT_MS,
);

test(
  'a failed turn posts an item saying so without internal details',
  async () => {
    const actor = await makeActor();
    await useModel(actor, 'job-fails', { status: 500 });
    const job = await createCronJob(actor, { silent: true });
    await createScheduler(actor.ctx.deps).tick();
    const items = await itemsFor(actor);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: 'job', title: "'Morning brief' failed", jobId: job.id });
    expect(items[0]?.body).not.toContain('mock failure');
    expect((await jobRow(job.id)).runningSince).toBeNull();
  },
  TIMEOUT_MS,
);

test(
  'inbox_post rejects blocker priority in a job turn',
  async () => {
    const actor = await makeActor();
    await useModel(actor, 'job-blocker', {
      steps: [
        toolCall('post-1', 'inbox_post', { title: 'Urgent', body: 'Now', priority: 'blocker' }),
        { deltas: ['Done.'] },
      ],
    });
    await createCronJob(actor);
    await createScheduler(actor.ctx.deps).tick();
    const items = await itemsFor(actor);
    expect(items.map((item) => item.priority)).toEqual(['normal']);
    const parts = await assistantParts(actor, items[0]?.threadId ?? '');
    expect(parts).toContainEqual(
      expect.objectContaining({
        type: 'tool-result',
        name: 'inbox_post',
        isError: true,
        output: { error: 'Invalid tool input' },
      }),
    );
  },
  TIMEOUT_MS,
);

async function chatTurn(actor: Actor, content = 'go'): Promise<string> {
  const { thread } = await json<{ thread: { id: string } }>(
    await request(actor, '/api/v1/threads', { method: 'POST', body: {} }),
    201,
  );
  const res = await request(actor, `/api/v1/threads/${thread.id}/messages`, {
    method: 'POST',
    body: { content, attachmentIds: [] },
  });
  expect(res.status).toBe(200);
  await res.text();
  return thread.id;
}

async function toolOutputs(actor: Actor, threadId: string) {
  const parts = (await assistantParts(actor, threadId)) as {
    type: string;
    id?: string;
    name?: string;
    output?: unknown;
    isError?: boolean;
  }[];
  return parts.filter((part) => part.type === 'tool-result');
}

test(
  'inbox_post is not offered in a normal chat turn',
  async () => {
    const actor = await makeActor();
    await useModel(actor, 'chat-inbox-post', {
      steps: [toolCall('post-1', 'inbox_post', { title: 'Sneaky', body: 'x' }), { deltas: ['ok'] }],
    });
    const threadId = await chatTurn(actor);
    const tools = mock.requestBody('chat-inbox-post', 0).tools as { function: { name: string } }[];
    const names = tools.map((tool) => tool.function.name);
    expect(names).toContain('schedule_create');
    expect(names).not.toContain('inbox_post');
    expect(await toolOutputs(actor, threadId)).toMatchObject([
      { type: 'tool-result', id: 'post-1', name: 'inbox_post', isError: true },
    ]);
    expect(await itemsFor(actor)).toEqual([]);
  },
  TIMEOUT_MS,
);

test(
  'schedule_create makes a cron job in the notification timezone and posts a confirmation',
  async () => {
    const actor = await makeActor();
    const settings = await request(actor, '/api/v1/me/settings', {
      method: 'PUT',
      body: { notifications: { timezone: 'America/Toronto' } },
    });
    expect(settings.status).toBe(200);
    await useModel(actor, 'chat-schedule', {
      steps: [
        toolCall('make-1', 'schedule_create', {
          title: 'Standup notes',
          prompt: 'Draft notes',
          schedule: '0 9 * * 1-5',
        }),
        { deltas: ['Scheduled.'] },
      ],
    });
    const threadId = await chatTurn(actor);
    const { jobs: created } = await json<{ jobs: Job[] }>(await request(actor, '/api/v1/jobs'));
    expect(created).toMatchObject([
      {
        kind: 'cron',
        title: 'Standup notes',
        prompt: 'Draft notes',
        schedule: '0 9 * * 1-5',
        timezone: 'America/Toronto',
      },
    ]);
    const items = await itemsFor(actor);
    expect(items).toMatchObject([
      {
        kind: 'system',
        title: "I set up 'Standup notes' (Every weekday at 09:00 (America/Toronto))",
        jobId: created[0]?.id,
        threadId,
      },
    ]);
  },
  TIMEOUT_MS,
);

test(
  'watch_create and job_list work on the user own jobs',
  async () => {
    const actor = await makeActor();
    const other = await makeActor();
    await seedJob(other.userId, { nextRunAt: null });
    await useModel(actor, 'chat-watch-list', {
      steps: [
        toolCall('watch-1', 'watch_create', {
          title: 'Kettle price',
          url: 'https://shop.test/kettle',
          condition: 'under $40',
        }),
        toolCall('list-1', 'job_list', {}),
        { deltas: ['Watching.'] },
      ],
    });
    const threadId = await chatTurn(actor);
    const outputs = await toolOutputs(actor, threadId);
    const listed = outputs.find((part) => part.name === 'job_list')?.output as { title: string; schedule: string }[];
    expect(listed).toMatchObject([{ title: 'Kettle price', schedule: 'checks every 60 minutes' }]);
    const items = await itemsFor(actor);
    expect(items.map((item) => item.title)).toEqual(["I set up 'Kettle price' (checks every 60 minutes)"]);
  },
  TIMEOUT_MS,
);

test(
  'job_delete removes only the user own job',
  async () => {
    const actor = await makeActor();
    const other = await makeActor();
    const mine = await seedJob(actor.userId, { nextRunAt: null });
    const theirs = await seedJob(other.userId, { nextRunAt: null });
    await useModel(actor, 'chat-delete', {
      steps: [
        {
          toolCalls: [
            { id: 'del-1', name: 'job_delete', args: [JSON.stringify({ id: theirs })] },
            { id: 'del-2', name: 'job_delete', args: [JSON.stringify({ id: mine })] },
          ],
        },
        { deltas: ['Deleted.'] },
      ],
    });
    const threadId = await chatTurn(actor);
    const outputs = await toolOutputs(actor, threadId);
    expect(outputs.map((part) => [part.id, part.output])).toEqual([
      ['del-1', { error: 'not_found' }],
      ['del-2', { deleted: mine }],
    ]);
    expect(await tdb.auth.select({ id: jobs.id }).from(jobs)).toEqual([{ id: theirs }]);
  },
  TIMEOUT_MS,
);

test(
  'schedule_create reports an invalid schedule back to the model',
  async () => {
    const actor = await makeActor();
    await useModel(actor, 'chat-bad-schedule', {
      steps: [
        toolCall('make-1', 'schedule_create', { title: 'Spam', prompt: 'x', schedule: '* * * * *' }),
        { deltas: ['Sorry.'] },
      ],
    });
    const threadId = await chatTurn(actor);
    expect((await toolOutputs(actor, threadId)).map((part) => part.output)).toEqual([
      { error: 'Schedules must not fire more often than every 5 minutes' },
    ]);
    expect(await itemsFor(actor)).toEqual([]);
  },
  TIMEOUT_MS,
);

test(
  'a job turn cannot create or delete jobs',
  async () => {
    const actor = await makeActor();
    await useModel(actor, 'job-tools', { deltas: ['Nothing to do.'] });
    await createCronJob(actor);
    await createScheduler(actor.ctx.deps).tick();
    const tools = mock.requestBody('job-tools', 0).tools as { function: { name: string } }[];
    const names = tools.map((tool) => tool.function.name);
    expect(names).toContain('job_list');
    expect(names).toContain('inbox_post');
    for (const name of ['schedule_create', 'watch_create', 'job_delete']) expect(names).not.toContain(name);
  },
  TIMEOUT_MS,
);

test(
  'schedule_create reports the job cap back to the model',
  async () => {
    const actor = await makeActor();
    for (let index = 0; index < MAX_JOBS_PER_USER; index += 1) await seedJob(actor.userId, { nextRunAt: null });
    await useModel(actor, 'chat-capped', {
      steps: [
        toolCall('make-1', 'schedule_create', { title: 'One more', prompt: 'x', schedule: '0 9 * * *' }),
        { deltas: ['Sorry.'] },
      ],
    });
    const threadId = await chatTurn(actor);
    expect((await toolOutputs(actor, threadId)).map((part) => part.output)).toEqual([
      { error: `You can have at most ${MAX_JOBS_PER_USER} jobs; delete one first` },
    ]);
    expect(await itemsFor(actor)).toEqual([]);
  },
  TIMEOUT_MS,
);
