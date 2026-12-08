import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test';
import { type MockModelServer, type MockStepScript, startMockModelServer } from '@hector/agent-core/test-mock-server';
import { FakeClock } from '@hector/core';
import { and, asc, eq, jobs, memoryFiles, pursuits, withUser } from '@hector/db';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import type { Hono } from 'hono';
import { loadTurnTools } from '../chat/engine';
import type { AppEnv } from '../http/env';
import { writeAgentFile } from '../memory/store';
import { MAX_QUEUED_OR_RUNNING } from '../pursuits/limits';
import { type TestContext, testApp, testDeps } from '../test-helpers';
import { seedSession, seedUser } from '../test-seed';
import type { BackgroundTurn } from '../tools/registry';
import { runHeartbeatJob } from './heartbeat';
import { runBackgroundTurn, scopedTools } from './job-run';
import { syncHeartbeat } from './jobs';
import { type ClaimedJob, createScheduler } from './scheduler';

const TIMEOUT_MS = 60_000;
const HOUR_MS = 60 * 60 * 1000;
const NOW = '2026-03-07T15:00:00.000Z';
const MODEL_COUNT = 50;

let tdb: TestDatabase;
let providerId = '';
let admin: Actor;
const mock: MockModelServer = startMockModelServer();
let modelCounter = 0;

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
  return { ctx, clock, app: testApp(ctx, { peer: '203.0.113.93' }), userId, access: session.accessToken };
}

async function request(actor: Actor, path: string, init: { method?: string; body?: unknown } = {}): Promise<Response> {
  return actor.app.request(path, {
    method: init.method ?? 'GET',
    headers: { Authorization: `Bearer ${actor.access}`, 'content-type': 'application/json' },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

async function putOk(actor: Actor, path: string, body: unknown): Promise<void> {
  expect((await request(actor, path, { method: 'PUT', body })).status).toBe(200);
}

async function useModel(actor: Actor, steps: MockStepScript[]): Promise<string> {
  modelCounter += 1;
  const model = `ps-model-${modelCounter}`;
  mock.setScript(model, { deltas: [], steps });
  await putOk(actor, '/api/v1/me/model-chain', { chain: [`${providerId}/${model}`] });
  return model;
}

function toolCall(id: string, name: string, input: unknown): MockStepScript {
  return { toolCalls: [{ id, name, args: [JSON.stringify(input)] }] };
}

const startInput = {
  title: 'Compare e-bike chargers',
  goal: 'Find three chargers and compare.',
  why: 'You asked about e-bikes',
};

function startThenFinish(input: unknown = startInput): MockStepScript[] {
  return [toolCall('start-1', 'pursuit_start', input), { deltas: ['Done.'] }];
}

function asUser<T>(actor: Actor, fn: Parameters<typeof withUser<T>>[2]): Promise<T> {
  return withUser(tdb.app, { userId: actor.userId, role: 'member' }, fn);
}

async function pursuitsFor(actor: Actor) {
  return asUser(actor, (tx) => tx.select().from(pursuits).orderBy(asc(pursuits.createdAt), asc(pursuits.title)));
}

async function seedPursuit(
  actor: Actor,
  values: Partial<typeof pursuits.$inferInsert> = {},
): Promise<typeof pursuits.$inferSelect> {
  const rows = await tdb.auth
    .insert(pursuits)
    .values({ userId: actor.userId, title: 'Seeded', goal: 'g', why: 'w', ...values })
    .returning();
  const row = rows[0];
  if (row === undefined) throw new Error('pursuit insert returned no row');
  return row;
}

async function seedDueHeartbeat(actor: Actor): Promise<void> {
  await asUser(actor, (tx) => syncHeartbeat(tx, actor.userId, 6, actor.clock.now()));
  await tdb.auth
    .update(jobs)
    .set({ nextRunAt: new Date(Date.parse(NOW) - HOUR_MS) })
    .where(and(eq(jobs.userId, actor.userId), eq(jobs.kind, 'heartbeat')));
}

async function runHeartbeat(actor: Actor): Promise<void> {
  await seedDueHeartbeat(actor);
  await createScheduler(actor.ctx.deps, { runners: { heartbeat: runHeartbeatJob } }).tick();
}

function lastToolResult(model: string): string {
  const messages = mock.requestBody(model, 1).messages as { role: string; content: string }[];
  const tool = messages.findLast((message) => message.role === 'tool');
  return tool?.content ?? '';
}

function toolNames(model: string): string[] {
  const tools = (mock.requestBody(model, 0).tools ?? []) as { function: { name: string } }[];
  return tools.map((tool) => tool.function.name).sort();
}

async function claimedHeartbeat(actor: Actor): Promise<ClaimedJob> {
  await seedDueHeartbeat(actor);
  const rows = await tdb.auth
    .select()
    .from(jobs)
    .where(and(eq(jobs.userId, actor.userId), eq(jobs.kind, 'heartbeat')));
  const row = rows[0];
  if (row === undefined) throw new Error('no heartbeat job');
  return { ...row, role: 'member', claimedAt: actor.clock.now() };
}

beforeAll(async () => {
  tdb = await createTestDatabase();
  admin = await makeActor('admin');
  const models = Array.from({ length: MODEL_COUNT }, (_, index) => `ps-model-${index + 1}`);
  const res = await request(admin, '/api/v1/admin/providers', {
    method: 'POST',
    body: {
      name: 'Mock',
      kind: 'openai_compatible',
      baseUrl: `${mock.baseUrl}/v1`,
      apiKey: 'mock-key',
      models,
      enabled: true,
    },
  });
  expect(res.status).toBe(201);
  providerId = ((await res.json()) as { provider: { id: string } }).provider.id;
}, TIMEOUT_MS);

beforeEach(async () => {
  await tdb.auth.delete(jobs);
  await tdb.auth.delete(pursuits);
  await putOk(admin, '/api/v1/admin/settings', { pursuitsPaused: false });
}, TIMEOUT_MS);

afterAll(async () => {
  mock.stop();
  await tdb.close();
}, TIMEOUT_MS);

test(
  'a heartbeat turn calling pursuit_start queues a Pursuit and reports it',
  async () => {
    const actor = await makeActor();
    const model = await useModel(actor, startThenFinish());
    await runHeartbeat(actor);
    const rows = await pursuitsFor(actor);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ ...startInput, status: 'queued', parentId: null, depth: 0 });
    expect(lastToolResult(model)).toContain(rows[0]?.id ?? 'missing');
    expect(lastToolResult(model)).toContain('queued');
  },
  TIMEOUT_MS,
);

interface RefusalCase {
  reason: string;
  setup(actor: Actor, admin: Actor): Promise<void>;
}

const startedToday = (actor: Actor, count: number) =>
  Promise.all(
    Array.from({ length: count }, (_, index) =>
      seedPursuit(actor, {
        title: `Earlier ${index}`,
        status: 'done',
        createdAt: new Date('2026-03-07T10:00:00.000Z'),
      }),
    ),
  );

const refusalCases: Record<string, RefusalCase> = {
  'disabled for the user': {
    reason: 'disabled',
    setup: (actor) => putOk(actor, '/api/v1/me/settings', { pursuits: { enabled: false } }),
  },
  'paused by the admin': {
    reason: 'paused',
    setup: (_actor, admin) => putOk(admin, '/api/v1/admin/settings', { pursuitsPaused: true }),
  },
  'the queue is full': {
    reason: 'queue_full',
    async setup(actor) {
      await Promise.all(
        Array.from({ length: MAX_QUEUED_OR_RUNNING }, (_, index) =>
          seedPursuit(actor, { title: `Waiting ${index}`, status: index % 2 === 0 ? 'queued' : 'running' }),
        ),
      );
    },
  },
  'the daily limit is reached': {
    reason: 'daily_limit',
    async setup(actor) {
      await putOk(actor, '/api/v1/me/settings', { pursuits: { perDay: 2 } });
      await startedToday(actor, 2);
    },
  },
  'the daily limit is reached in the user timezone': {
    reason: 'daily_limit',
    async setup(actor) {
      await putOk(actor, '/api/v1/me/settings', {
        pursuits: { perDay: 1 },
        notifications: { timezone: 'America/Los_Angeles' },
      });
      await seedPursuit(actor, { status: 'done', createdAt: new Date('2026-03-07T09:00:00.000Z') });
    },
  },
};

for (const [name, tc] of Object.entries(refusalCases)) {
  test(
    `a refused pursuit_start returns ${tc.reason} and queues nothing: ${name}`,
    async () => {
      const actor = await makeActor();
      await tc.setup(actor, admin);
      const before = (await pursuitsFor(actor)).length;
      const model = await useModel(actor, startThenFinish());
      await runHeartbeat(actor);
      expect(lastToolResult(model)).toContain(tc.reason);
      expect(await pursuitsFor(actor)).toHaveLength(before);
    },
    TIMEOUT_MS,
  );
}

test(
  'pursuits started before local midnight do not count against the daily limit',
  async () => {
    const actor = await makeActor();
    await putOk(actor, '/api/v1/me/settings', {
      pursuits: { perDay: 1 },
      notifications: { timezone: 'America/Los_Angeles' },
    });
    await seedPursuit(actor, { status: 'done', createdAt: new Date('2026-03-07T03:00:00.000Z') });
    const model = await useModel(actor, startThenFinish());
    await runHeartbeat(actor);
    expect(lastToolResult(model)).toContain('queued');
    expect(await pursuitsFor(actor)).toHaveLength(2);
  },
  TIMEOUT_MS,
);

test(
  'finished Pursuits do not count against the queue cap',
  async () => {
    const actor = await makeActor();
    await putOk(actor, '/api/v1/me/settings', { pursuits: { perDay: 10 } });
    await Promise.all(
      Array.from({ length: MAX_QUEUED_OR_RUNNING }, (_, index) =>
        seedPursuit(actor, { title: `Old ${index}`, status: 'done', createdAt: new Date('2026-03-01T10:00:00.000Z') }),
      ),
    );
    const model = await useModel(actor, startThenFinish());
    await runHeartbeat(actor);
    expect(lastToolResult(model)).toContain('queued');
  },
  TIMEOUT_MS,
);

test(
  'pursuit_start is offered to heartbeat turns but not to normal chat or job turns',
  async () => {
    const actor = await makeActor();
    const auth = { userId: actor.userId, role: 'member' as const };
    const options = { runner: { runnerId: null, cwd: null }, bypassApprovals: false, tainted: false };
    const names = async (background: BackgroundTurn | null) =>
      (await loadTurnTools(actor.ctx.deps, auth, { ...options, background })).definitions.map((tool) => tool.spec.name);
    const cases: [string, BackgroundTurn | null, boolean][] = [
      ['normal chat', null, false],
      ['a cron job', { itemKind: 'job', jobId: 'job-1', posted: 0 }, false],
      ['a heartbeat', { itemKind: 'heartbeat', jobId: 'job-1', posted: 0 }, true],
      ['a Pursuit run', { itemKind: 'job', jobId: 'job-1', posted: 0, pursuitId: 'pursuit-1' }, true],
    ];
    for (const [name, background, offered] of cases) {
      expect((await names(background)).includes('pursuit_start'), name).toBe(offered);
    }
  },
  TIMEOUT_MS,
);

interface DepthCase {
  parentDepth: number;
  childDepth: number | null;
}

const depthCases: Record<string, DepthCase> = {
  'a root parent': { parentDepth: 0, childDepth: 1 },
  'a first follow-up parent': { parentDepth: 1, childDepth: 2 },
  'a second follow-up parent is too deep': { parentDepth: 2, childDepth: null },
};

for (const [name, tc] of Object.entries(depthCases)) {
  test(
    `a Pursuit run takes parent and depth from the server: ${name}`,
    async () => {
      const actor = await makeActor();
      const other = await makeActor();
      const otherParent = await seedPursuit(other, { title: 'Not mine' });
      const parent = await seedPursuit(actor, {
        title: 'Parent',
        status: 'running',
        depth: tc.parentDepth,
        createdAt: new Date('2026-03-01T10:00:00.000Z'),
      });
      const model = await useModel(actor, startThenFinish({ ...startInput, parentId: otherParent.id, depth: 0 }));
      const job = await claimedHeartbeat(actor);
      const background: BackgroundTurn = { itemKind: 'job', jobId: job.id, posted: 0, pursuitId: parent.id };
      await runBackgroundTurn(actor.ctx.deps, job, {
        prompt: 'follow up',
        query: '',
        loadTools: () =>
          scopedTools(actor.ctx.deps, { userId: actor.userId, role: 'member' }, ['pursuit_start'], background),
      });
      const children = (await pursuitsFor(actor)).filter((row) => row.title === startInput.title);
      if (tc.childDepth === null) {
        expect(children).toEqual([]);
        expect(lastToolResult(model)).toContain('too_deep');
      } else {
        expect(children).toHaveLength(1);
        expect(children[0]).toMatchObject({ parentId: parent.id, depth: tc.childDepth, status: 'queued' });
      }
      expect(await pursuitsFor(other)).toHaveLength(1);
    },
    TIMEOUT_MS,
  );
}

test(
  'a Pursuit run whose parent is gone cannot start a follow-up',
  async () => {
    const actor = await makeActor();
    const model = await useModel(actor, startThenFinish());
    const job = await claimedHeartbeat(actor);
    const background: BackgroundTurn = {
      itemKind: 'job',
      jobId: job.id,
      posted: 0,
      pursuitId: '00000000-0000-4000-8000-000000000000',
    };
    await runBackgroundTurn(actor.ctx.deps, job, {
      prompt: 'follow up',
      query: '',
      loadTools: () =>
        scopedTools(actor.ctx.deps, { userId: actor.userId, role: 'member' }, ['pursuit_start'], background),
    });
    expect(lastToolResult(model)).toContain('not_found');
    expect(await pursuitsFor(actor)).toEqual([]);
  },
  TIMEOUT_MS,
);

test(
  'pursuit_start rejects oversized input',
  async () => {
    const actor = await makeActor();
    const cases: Record<string, unknown> = {
      'a long title': { ...startInput, title: 'x'.repeat(121) },
      'a long goal': { ...startInput, goal: 'x'.repeat(2001) },
      'a long why': { ...startInput, why: 'x'.repeat(301) },
      'a missing why': { title: 'T', goal: 'G' },
    };
    for (const [name, input] of Object.entries(cases)) {
      const model = await useModel(actor, startThenFinish(input));
      await runHeartbeat(actor);
      expect(lastToolResult(model), name).toContain('Invalid tool input');
      await tdb.auth.delete(jobs);
    }
    expect(await pursuitsFor(actor)).toEqual([]);
  },
  TIMEOUT_MS,
);

test(
  'the heartbeat prompt carries the interests, the Pursuit instructions and the current interests.md',
  async () => {
    const actor = await makeActor();
    await asUser(actor, (tx) =>
      writeAgentFile(tx, {
        scope: 'personal',
        path: 'interests.md',
        userId: actor.userId,
        content: '- Sourdough baking\n- E-bike conversions\n',
        mode: 'replace',
        now: actor.clock.now(),
      }),
    );
    const model = await useModel(actor, [{ deltas: ['Nothing.'] }]);
    await runHeartbeat(actor);
    const sent = JSON.stringify(mock.requestBody(model, 0).messages);
    for (const expected of [
      'Sourdough baking',
      'E-bike conversions',
      'maintain personal/interests.md',
      'Edit it with memory_write',
      'pursuit_start',
      'at most one per heartbeat',
      'Prefer doing nothing',
      'external actions',
    ]) {
      expect(sent).toContain(expected);
    }
    expect(toolNames(model)).toEqual(['inbox_post', 'memory_read', 'memory_search', 'memory_write', 'pursuit_start']);
  },
  TIMEOUT_MS,
);

test(
  'a heartbeat without interests.md shows none and creates the file on its first memory_write',
  async () => {
    const actor = await makeActor();
    const model = await useModel(actor, [
      toolCall('write-1', 'memory_write', {
        scope: 'personal',
        path: 'interests.md',
        content: '- Bread\n',
        mode: 'replace',
      }),
      { deltas: ['Noted.'] },
    ]);
    const files = () =>
      asUser(actor, (tx) => tx.select().from(memoryFiles).where(eq(memoryFiles.path, 'interests.md')));
    expect(await files()).toEqual([]);
    await runHeartbeat(actor);
    expect(JSON.stringify(mock.requestBody(model, 0).messages)).toContain('Current personal/interests.md\\n(none)');
    expect((await files()).map((file) => file.content)).toEqual(['- Bread\n']);
  },
  TIMEOUT_MS,
);
