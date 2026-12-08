import { afterAll, beforeAll, expect, test } from 'bun:test';
import { type MockModelServer, type MockStepScript, startMockModelServer } from '@hector/agent-core/test-mock-server';
import { FakeClock, systemClock } from '@hector/core';
import {
  and,
  approvals,
  asc,
  attachments,
  eq,
  inboxItems,
  memoryFiles,
  messages,
  pursuits,
  runners,
  threads,
  withUser,
} from '@hector/db';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import type { InboxPage, RunnerRequest } from '@hector/protocol';
import type { Hono } from 'hono';
import { z } from 'zod';
import { generateToken, hashToken } from '../auth/tokens';
import type { AppEnv } from '../http/env';
import { createScheduler, type PursuitRun, sweepCrashedPursuits } from '../inbox/scheduler';
import type { K8sObject } from '../k8s/client';
import { createFakeK8s, type FakeK8s } from '../k8s/fake-client';
import { type RunningBroker, startBroker } from '../runners/broker';
import { createBrokerClient } from '../runners/broker-client';
import { createSandboxManager, RUNNER_ID_LABEL, sandboxName } from '../runners/sandbox';
import { connectTestRunner, type TestRunner } from '../runners/test-runner';
import { writeSetting } from '../settings/instance';
import { type TestContext, testApp, testDeps, testInternalToken } from '../test-helpers';
import { seedSession, seedUser } from '../test-seed';
import { queuePursuit } from './queue';
import { runPursuit } from './run';
import { pursuitSettingKeys } from './settings';

const TIMEOUT_MS = 60_000;
const NAMESPACE = 'hector-sandbox';
const NOW = '2026-03-07T15:00:00.000Z';
const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0x00, 0x7f]);
const MODELS = ['p-attach', 'p-steps', 'p-minutes', 'p-stop', 'p-personal', 'p-taint', 'p-swept', 'p-gone'] as const;

let tdb: TestDatabase;
let broker: RunningBroker;
let brokerUrl: string;
let providerId = '';
let k8s: FakeK8s;
const mock: MockModelServer = startMockModelServer();
const pods = new Map<string, TestRunner>();
const openRunners: TestRunner[] = [];

const RunnerJson = z.object({ server: z.string(), runnerId: z.uuid(), token: z.string() });

function workspaceFs(request: Extract<RunnerRequest, { type: 'fs.read' | 'fs.write' | 'fs.list' }>): unknown {
  if (request.type === 'fs.read' && request.encoding === 'base64') return PNG;
  if (request.type === 'fs.list') return { entries: [{ name: 'notes.md', type: 'file' }] };
  return { ok: true };
}

function heldExec(request: Extract<RunnerRequest, { type: 'exec' }>) {
  return request.command === 'sleep'
    ? { chunks: [], hold: true }
    : { chunks: [{ stream: 'stdout' as const, data: 'ok\n' }], value: { exitCode: 0 } };
}

function bootPod(secret: K8sObject | undefined): void {
  const raw = z.object({ stringData: z.object({ 'runner.json': z.string() }) }).parse(secret);
  const config = RunnerJson.parse(JSON.parse(raw.stringData['runner.json']));
  const runner = connectTestRunner({
    url: `${config.server.replace(/^http/, 'ws')}/runner/ws`,
    token: config.token,
    runnerId: config.runnerId,
    capabilities: ['shell', 'fs'],
    allowedDirs: ['/workspace'],
    exec: heldExec,
    fs: workspaceFs,
  });
  pods.set(config.runnerId, runner);
}

interface Actor {
  ctx: TestContext;
  clock: FakeClock;
  app: Hono<AppEnv>;
  userId: string;
  access: string;
}

async function makeActor(
  role: 'admin' | 'member' = 'member',
  approvalTiming?: TestContext['deps']['approvalTiming'],
): Promise<Actor> {
  const clock = new FakeClock(NOW);
  const brokerClient = createBrokerClient({ url: brokerUrl, token: testInternalToken });
  const ctx = testDeps({
    clock,
    approvalTiming,
    db: { app: tdb.app, auth: tdb.auth },
    broker: brokerClient,
    sandbox: createSandboxManager({
      db: tdb.auth,
      k8s,
      broker: brokerClient,
      clock,
      logger: testDeps().deps.logger,
      namespace: NAMESPACE,
      image: 'hector-sandbox:test',
      storageClass: undefined,
      serverUrl: brokerUrl,
      pollMs: 20,
      connectTimeoutMs: 5000,
    }),
  });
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

async function json<T>(res: Response, status = 200): Promise<T> {
  expect(res.status).toBe(status);
  return (await res.json()) as T;
}

function toolCall(id: string, name: string, input: unknown): MockStepScript {
  return { toolCalls: [{ id, name, args: [JSON.stringify(input)] }] };
}

async function useModel(actor: Actor, model: (typeof MODELS)[number], steps: MockStepScript[], usage?: number) {
  mock.setScript(model, {
    deltas: [],
    steps,
    ...(usage === undefined ? {} : { usage: { input: usage, output: usage } }),
  });
  const res = await request(actor, '/api/v1/me/model-chain', {
    method: 'PUT',
    body: { chain: [`${providerId}/${model}`] },
  });
  expect(res.status).toBe(200);
}

async function setInstance(key: string, value: unknown): Promise<void> {
  await tdb.auth.transaction((tx) => writeSetting(tx, key, value, new Date(NOW)));
}

async function seedPursuit(userId: string, values: Partial<typeof pursuits.$inferInsert> = {}): Promise<string> {
  const rows = await tdb.auth
    .insert(pursuits)
    .values({
      userId,
      title: 'Compare sourdough hydration',
      goal: 'Bake-off the hydration levels and chart the crumb',
      why: 'You keep asking about sourdough hydration',
      createdAt: new Date(NOW),
      ...values,
    })
    .returning({ id: pursuits.id });
  const id = rows[0]?.id;
  if (id === undefined) throw new Error('pursuit insert returned no row');
  return id;
}

async function pursuitRow(id: string) {
  const rows = await tdb.auth.select().from(pursuits).where(eq(pursuits.id, id));
  const row = rows[0];
  if (row === undefined) throw new Error(`no pursuit ${id}`);
  return row;
}

async function deliverable(id: string) {
  const itemId = (await pursuitRow(id)).deliverableItemId;
  if (itemId === null) throw new Error(`pursuit ${id} has no deliverable`);
  const rows = await tdb.auth.select().from(inboxItems).where(eq(inboxItems.id, itemId));
  const row = rows[0];
  if (row === undefined) throw new Error(`no inbox item ${itemId}`);
  return row;
}

const fastRun: PursuitRun = (deps, pursuit) => runPursuit(deps, pursuit, { pollMs: 10 });

function scheduler(actor: Actor, run: PursuitRun = fastRun) {
  return createScheduler(actor.ctx.deps, { runners: {}, runPursuit: run });
}

async function eventually(check: () => boolean | Promise<boolean>, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('condition did not hold in time');
    await Bun.sleep(10);
  }
}

function podRunner(runnerId: string | null): TestRunner {
  const runner = runnerId === null ? undefined : pods.get(runnerId);
  if (runner === undefined) throw new Error(`no pod for runner ${runnerId}`);
  return runner;
}

async function runningPursuitRunner(id: string): Promise<TestRunner> {
  let runnerId: string | null = null;
  await eventually(async () => {
    runnerId = (await pursuitRow(id)).runnerId;
    return runnerId !== null && pods.has(runnerId);
  });
  return podRunner(runnerId);
}

async function personalRunner(ownerId: string) {
  const token = generateToken('runner');
  const rows = await tdb.auth
    .insert(runners)
    .values({ ownerId, name: 'laptop', kind: 'personal', platform: 'linux', tokenHash: hashToken(token) })
    .returning({ id: runners.id });
  const id = rows[0]?.id;
  if (id === undefined) throw new Error('runner insert returned no row');
  const runner = connectTestRunner({
    url: `ws://127.0.0.1:${broker.port}/runner/ws`,
    token,
    runnerId: id,
    capabilities: ['shell', 'fs'],
    allowedDirs: ['/home/me'],
    exec: heldExec,
    fs: workspaceFs,
  });
  openRunners.push(runner);
  await eventually(async () =>
    (await createBrokerClient({ url: brokerUrl, token: testInternalToken }).online()).has(id),
  );
  return { id, runner };
}

async function usePersonalRunnerWithBypass(actor: Actor): Promise<TestRunner> {
  const { id, runner } = await personalRunner(actor.userId);
  const settings = await request(actor, '/api/v1/me/settings', {
    method: 'PUT',
    body: { bypassApprovals: true, pursuits: { pursuitRunner: id } },
  });
  expect(settings.status).toBe(200);
  return runner;
}

beforeAll(async () => {
  tdb = await createTestDatabase();
  k8s = createFakeK8s(new FakeClock(NOW), {
    onCreate: (resource, object) => {
      if (resource === 'pods') bootPod(k8s.find('secrets', object.metadata.name));
    },
    onDelete: (resource, object) => {
      const runnerId = object.metadata.labels?.[RUNNER_ID_LABEL];
      if (resource !== 'pods' || runnerId === undefined) return;
      pods.get(runnerId)?.close();
      pods.delete(runnerId);
    },
  });
  broker = startBroker({
    db: tdb.auth,
    clock: systemClock,
    logger: testDeps().deps.logger,
    internalToken: testInternalToken,
    port: 0,
  });
  brokerUrl = `http://127.0.0.1:${broker.port}`;
  const admin = await makeActor('admin');
  const provider = await json<{ provider: { id: string } }>(
    await request(admin, '/api/v1/admin/providers', {
      method: 'POST',
      body: {
        name: 'Mock',
        kind: 'openai_compatible',
        baseUrl: `${mock.baseUrl}/v1`,
        apiKey: 'mock-key',
        models: [...MODELS],
        enabled: true,
      },
    }),
    201,
  );
  providerId = provider.provider.id;
}, TIMEOUT_MS);

afterAll(async () => {
  for (const runner of [...pods.values(), ...openRunners]) runner.close();
  await broker.stop();
  mock.stop();
  await tdb.close();
}, TIMEOUT_MS);

test(
  'a queued Pursuit runs in its own sandbox, attaches a file, posts the deliverable and frees the pod',
  async () => {
    const actor = await makeActor();
    await useModel(
      actor,
      'p-attach',
      [
        toolCall('att-1', 'pursuit_attach', { path: 'out/crumb.png' }),
        { deltas: ['Charted the crumb of five loaves.\n', 'The 75% loaf wins.'] },
      ],
      7,
    );
    const id = await seedPursuit(actor.userId);

    await scheduler(actor).tick();

    const row = await pursuitRow(id);
    expect(row).toMatchObject({
      status: 'done',
      steps: 1,
      usage: { inputTokens: 14, outputTokens: 14 },
      model: `${providerId}/p-attach`,
      startedAt: new Date(NOW),
      finishedAt: new Date(NOW),
      error: null,
    });
    if (row.threadId === null || row.runnerId === null) throw new Error('pursuit has no thread or runner');
    const threadRows = await tdb.auth.select().from(threads).where(eq(threads.id, row.threadId));
    expect(threadRows[0]).toMatchObject({ title: 'Compare sourdough hydration', runnerId: row.runnerId });
    const runnerRows = await tdb.auth.select().from(runners).where(eq(runners.id, row.runnerId));
    expect(runnerRows[0]).toMatchObject({ kind: 'sandbox', ownerId: actor.userId, threadId: row.threadId });

    const system = JSON.stringify(mock.requestBody('p-attach', 0).messages);
    expect(system).toContain('You are running a Pursuit');
    expect(system).toContain('Why you started it: You keep asking about sourdough hydration');

    const item = await deliverable(id);
    expect(item).toMatchObject({
      userId: actor.userId,
      kind: 'pursuit',
      priority: 'normal',
      title: 'Compare sourdough hydration',
      threadId: row.threadId,
    });
    expect(item.body).toBe(
      [
        '**Noticed** You keep asking about sourdough hydration → **did** Charted the crumb of five loaves. → **here it is**',
        'The 75% loaf wins.',
        '**Attachments**\n- crumb.png',
      ].join('\n\n'),
    );

    const assistant = await tdb.auth
      .select({ attachmentIds: messages.attachmentIds, status: messages.status })
      .from(messages)
      .where(and(eq(messages.threadId, row.threadId), eq(messages.role, 'assistant')));
    expect(assistant[0]?.status).toBe('complete');
    const attachmentId = assistant[0]?.attachmentIds[0];
    if (attachmentId === undefined) throw new Error('no attachment on the pursuit thread');
    expect(item.attachmentIds).toEqual([attachmentId]);
    const inbox = await json<InboxPage>(await request(actor, '/api/v1/inbox'));
    expect(inbox.items.find((entry) => entry.id === item.id)?.attachments).toEqual([
      { id: attachmentId, name: 'crumb.png', mediaType: 'image/png', size: PNG.length },
    ]);
    const download = await request(actor, `/api/v1/attachments/${attachmentId}`);
    expect(download.status).toBe(200);
    expect(download.headers.get('content-type')).toBe('image/png');
    expect(new Uint8Array(await download.arrayBuffer())).toEqual(PNG);

    const name = sandboxName(row.runnerId);
    expect(k8s.find('pods', name)).toBeUndefined();
    expect(k8s.find('persistentvolumeclaims', name)).toBeDefined();

    actor.clock.advance(7 * DAY_MS - MINUTE_MS);
    await scheduler(actor).tick();
    expect(k8s.find('persistentvolumeclaims', name)).toBeDefined();

    actor.clock.advance(2 * MINUTE_MS);
    await scheduler(actor).tick();
    expect(k8s.find('persistentvolumeclaims', name)).toBeUndefined();
    expect(await tdb.auth.select().from(runners).where(eq(runners.id, row.runnerId))).toEqual([]);
    expect(await tdb.auth.select({ id: threads.id }).from(threads).where(eq(threads.id, row.threadId))).toHaveLength(1);
    expect(
      await tdb.auth.select({ id: attachments.id }).from(attachments).where(eq(attachments.id, attachmentId)),
    ).toHaveLength(1);
  },
  TIMEOUT_MS,
);

interface LimitCase {
  model: (typeof MODELS)[number];
  setting: { key: string; value: number; reset: number };
  steps: MockStepScript[];
  during(actor: Actor, pursuitId: string): Promise<void>;
  expectedSteps: number;
  summary: string;
}

const limitCases: Record<string, LimitCase> = {
  'the step limit ends the tool loop with a write-up step': {
    model: 'p-steps',
    setting: { key: pursuitSettingKeys.maxSteps, value: 5, reset: 60 },
    steps: [
      ...Array.from({ length: 5 }, (_, index) => toolCall(`sh-${index}`, 'shell_run', { command: 'echo hi' })),
      { deltas: ['Got through five steps.\nMore to do.'] },
    ],
    during: async () => undefined,
    expectedSteps: 5,
    summary: 'Got through five steps.',
  },
  'the minute limit aborts the turn and asks for a write-up': {
    model: 'p-minutes',
    setting: { key: pursuitSettingKeys.maxMinutes, value: 5, reset: 30 },
    steps: [toolCall('sh-sleep', 'shell_run', { command: 'sleep' }), { deltas: ['Ran out of time.\nPartial.'] }],
    during: async (actor, pursuitId) => {
      const runner = await runningPursuitRunner(pursuitId);
      await runner.waitFor((req) => req.type === 'exec' && req.command === 'sleep');
      actor.clock.advance(5 * MINUTE_MS);
    },
    expectedSteps: 1,
    summary: 'Ran out of time.',
  },
};

for (const [name, tc] of Object.entries(limitCases)) {
  test(
    name,
    async () => {
      const actor = await makeActor();
      await setInstance(tc.setting.key, tc.setting.value);
      try {
        await useModel(actor, tc.model, tc.steps);
        const id = await seedPursuit(actor.userId);
        const tick = scheduler(actor).tick();
        await tc.during(actor, id);
        await tick;

        expect(await pursuitRow(id)).toMatchObject({ status: 'done', steps: tc.expectedSteps });
        const wrapUp = mock.requestBody(tc.model, tc.expectedSteps);
        expect(wrapUp.tool_choice).toBe('none');
        expect(JSON.stringify(wrapUp.messages)).toContain('reached its limit');
        expect(mock.requestCount(tc.model)).toBe(tc.expectedSteps + 1);
        expect((await deliverable(id)).body).toContain(`**did** ${tc.summary} → **here it is**`);
      } finally {
        await setInstance(tc.setting.key, tc.setting.reset);
      }
    },
    TIMEOUT_MS,
  );
}

test(
  'Stop aborts a running Pursuit within a poll and the deliverable says it was stopped',
  async () => {
    const actor = await makeActor();
    await useModel(actor, 'p-stop', [
      toolCall('sh-sleep', 'shell_run', { command: 'sleep' }),
      { deltas: ['never written'] },
    ]);
    const id = await seedPursuit(actor.userId);
    const tick = scheduler(actor).tick();
    const runner = await runningPursuitRunner(id);
    await runner.waitFor((req) => req.type === 'exec' && req.command === 'sleep');
    expect((await request(actor, `/api/v1/pursuits/${id}/stop`, { method: 'POST' })).status).toBe(200);
    await tick;

    const row = await pursuitRow(id);
    expect(row).toMatchObject({ status: 'stopped', steps: 1, error: null });
    expect(mock.requestCount('p-stop')).toBe(1);
    const item = await deliverable(id);
    expect(item.kind).toBe('pursuit');
    expect(item.body).toContain('**did** was stopped before finishing → **here it is**');
    if (row.runnerId === null) throw new Error('no runner');
    expect(k8s.find('pods', sandboxName(row.runnerId))).toBeUndefined();
  },
  TIMEOUT_MS,
);

test(
  'a pursuitRunner set to a personal runner runs there instead of a sandbox',
  async () => {
    const actor = await makeActor();
    const { id: runnerId, runner } = await personalRunner(actor.userId);
    const settings = await request(actor, '/api/v1/me/settings', {
      method: 'PUT',
      body: { pursuits: { pursuitRunner: runnerId } },
    });
    expect(settings.status).toBe(200);
    await useModel(actor, 'p-personal', [
      toolCall('ls-1', 'fs_list', { path: '.' }),
      toolCall('att-1', 'pursuit_attach', { path: 'notes/crumb.png', name: 'Crumb chart.png' }),
      { deltas: ['Looked around the laptop.'] },
    ]);
    const podsBefore = k8s.names('pods');
    const id = await seedPursuit(actor.userId);

    await scheduler(actor).tick();

    const row = await pursuitRow(id);
    expect(row).toMatchObject({ status: 'done', runnerId, steps: 2 });
    expect(runner.received.map((req) => [req.type, 'path' in req ? req.path : null])).toEqual([
      ['fs.list', '/home/me'],
      ['fs.read', '/home/me/notes/crumb.png'],
    ]);
    expect(k8s.names('pods')).toEqual(podsBefore);
    if (row.threadId === null) throw new Error('no thread');
    const sandboxes = await tdb.auth.select().from(runners).where(eq(runners.threadId, row.threadId));
    expect(sandboxes).toEqual([]);
    expect((await deliverable(id)).body).toContain('**Attachments**\n- Crumb chart.png');
  },
  TIMEOUT_MS,
);

test(
  'per-user maxRunning holds across two schedulers, other users still run',
  async () => {
    const alice = await makeActor();
    const bob = await makeActor();
    const aliceFirst = await seedPursuit(alice.userId, { title: 'alice one' });
    const aliceSecond = await seedPursuit(alice.userId, {
      title: 'alice two',
      createdAt: new Date(Date.parse(NOW) + 1000),
    });
    const bobOnly = await seedPursuit(bob.userId, { title: 'bob one' });
    const started: string[] = [];
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const held: PursuitRun = async (_deps, pursuit) => {
      started.push(pursuit.title);
      await gate;
      await tdb.auth
        .update(pursuits)
        .set({ status: 'done', finishedAt: new Date(NOW) })
        .where(eq(pursuits.id, pursuit.id));
    };

    const ticks = [scheduler(alice, held).tick(), scheduler(bob, held).tick()];
    await eventually(() => started.length === 2);
    await Bun.sleep(50);
    expect(started.sort()).toEqual(['alice one', 'bob one']);
    expect((await pursuitRow(aliceSecond)).status).toBe('queued');
    await Promise.all([scheduler(alice, held).tick(), scheduler(bob, held).tick()]);
    expect(started).toHaveLength(2);

    release();
    await Promise.all(ticks);
    await scheduler(alice, held).tick();
    expect(started).toEqual(['alice one', 'bob one', 'alice two']);
    for (const id of [aliceFirst, aliceSecond, bobOnly]) expect((await pursuitRow(id)).status).toBe('done');
  },
  TIMEOUT_MS,
);

test(
  'nothing is claimed while Pursuits are paused',
  async () => {
    const actor = await makeActor();
    const id = await seedPursuit(actor.userId);
    const started: string[] = [];
    const record: PursuitRun = async (_deps, pursuit) => {
      started.push(pursuit.id);
    };
    await setInstance(pursuitSettingKeys.pursuitsPaused, true);
    try {
      await scheduler(actor, record).tick();
      expect(started).toEqual([]);
      expect((await pursuitRow(id)).status).toBe('queued');
    } finally {
      await setInstance(pursuitSettingKeys.pursuitsPaused, false);
      await tdb.auth.update(pursuits).set({ status: 'stopped' }).where(eq(pursuits.id, id));
    }
  },
  TIMEOUT_MS,
);

test(
  'the crash sweep fails a Pursuit 10 minutes past its own deadline, whatever maxMinutes is now',
  async () => {
    const actor = await makeActor();
    const minutesAgo = (minutes: number) => new Date(Date.parse(NOW) - minutes * MINUTE_MS);
    const crashed = await seedPursuit(actor.userId, {
      status: 'running',
      startedAt: minutesAgo(41),
      deadlineAt: minutesAgo(11),
    });
    const alive = await seedPursuit(actor.userId, {
      status: 'running',
      startedAt: minutesAgo(39),
      deadlineAt: minutesAgo(9),
    });
    await setInstance(pursuitSettingKeys.maxMinutes, 5);
    try {
      expect(await sweepCrashedPursuits(actor.ctx.deps)).toBe(1);
    } finally {
      await setInstance(pursuitSettingKeys.maxMinutes, 30);
    }

    expect(await pursuitRow(crashed)).toMatchObject({
      status: 'failed',
      finishedAt: new Date(NOW),
      error: 'Pursuit crashed',
    });
    expect((await deliverable(crashed)).body).toContain("**did** couldn't finish → **here it is**");
    expect((await pursuitRow(alive)).status).toBe('running');
    await tdb.auth.update(pursuits).set({ status: 'failed' }).where(eq(pursuits.id, alive));
  },
  TIMEOUT_MS,
);

test(
  'claiming stores the deadline, and a run the sweep failed aborts instead of finishing',
  async () => {
    const actor = await makeActor();
    const runner = await usePersonalRunnerWithBypass(actor);
    await useModel(actor, 'p-swept', [
      toolCall('sh-sleep', 'shell_run', { command: 'sleep' }),
      { deltas: ['never written'] },
    ]);
    const id = await seedPursuit(actor.userId);
    const tick = scheduler(actor).tick();
    await runner.waitFor((req) => req.type === 'exec' && req.command === 'sleep');
    expect((await pursuitRow(id)).deadlineAt).toEqual(new Date(Date.parse(NOW) + 30 * MINUTE_MS));

    await tdb.auth
      .update(pursuits)
      .set({ deadlineAt: new Date(Date.parse(NOW) - 11 * MINUTE_MS) })
      .where(eq(pursuits.id, id));
    expect(await sweepCrashedPursuits(actor.ctx.deps)).toBe(1);
    await tick;

    expect(await pursuitRow(id)).toMatchObject({ status: 'failed', error: 'Pursuit crashed' });
    expect(mock.requestCount('p-swept')).toBe(1);
    const items = await tdb.auth
      .select({ id: inboxItems.id })
      .from(inboxItems)
      .where(and(eq(inboxItems.userId, actor.userId), eq(inboxItems.kind, 'pursuit')));
    expect(items).toHaveLength(1);
  },
  TIMEOUT_MS,
);

test(
  'a follow-up started from a tainted Pursuit runs tainted and asks before a tier-4 shell',
  async () => {
    const actor = await makeActor('member', { pollMs: 10, timeoutMs: 0 });
    const runner = await usePersonalRunnerWithBypass(actor);
    await useModel(actor, 'p-taint', [
      toolCall('read-1', 'fs_read', { path: 'notes.md' }),
      toolCall('start-1', 'pursuit_start', { title: 'Follow up', goal: 'Dig deeper', why: 'The notes said so' }),
      { deltas: ['Read the notes and queued a follow-up.'] },
      toolCall('sh-1', 'shell_run', { command: 'echo hi' }),
      { deltas: ['Could not run the shell.'] },
    ]);
    const parent = await seedPursuit(actor.userId);

    await scheduler(actor).tick();
    expect((await pursuitRow(parent)).status).toBe('done');
    const children = await tdb.auth.select().from(pursuits).where(eq(pursuits.parentId, parent));
    const child = children[0];
    if (child === undefined) throw new Error('no follow-up queued');
    expect(child).toMatchObject({ status: 'queued', depth: 1, createdTainted: true });

    await scheduler(actor).tick();

    const childRow = await pursuitRow(child.id);
    expect(childRow.status).toBe('done');
    if (childRow.threadId === null) throw new Error('no child thread');
    const asked = await tdb.auth.select().from(approvals).where(eq(approvals.threadId, childRow.threadId));
    expect(asked.map((row) => ({ tool: row.tool, tainted: row.tainted, status: row.status }))).toEqual([
      { tool: 'shell_run', tainted: true, status: 'expired' },
    ]);
    expect(runner.received.some((req) => req.type === 'exec')).toBe(false);
  },
  TIMEOUT_MS,
);

test(
  'deleting a running Pursuit thread then stopping it still stops and posts without a thread',
  async () => {
    const actor = await makeActor();
    const runner = await usePersonalRunnerWithBypass(actor);
    await useModel(actor, 'p-gone', [
      toolCall('sh-sleep', 'shell_run', { command: 'sleep' }),
      { deltas: ['never written'] },
    ]);
    const id = await seedPursuit(actor.userId);
    const tick = scheduler(actor).tick();
    await runner.waitFor((req) => req.type === 'exec' && req.command === 'sleep');
    const threadId = (await pursuitRow(id)).threadId;
    expect((await request(actor, `/api/v1/threads/${threadId}`, { method: 'DELETE' })).status).toBe(204);
    expect((await request(actor, `/api/v1/pursuits/${id}/stop`, { method: 'POST' })).status).toBe(200);
    await tick;

    expect(await pursuitRow(id)).toMatchObject({ status: 'stopped', threadId: null, error: null });
    const item = await deliverable(id);
    expect(item).toMatchObject({ kind: 'pursuit', threadId: null });
    expect(item.body).toContain('**did** was stopped before finishing → **here it is**');
  },
  TIMEOUT_MS,
);

async function memoryFile(userId: string, path: string) {
  const rows = await tdb.auth
    .select({ content: memoryFiles.content })
    .from(memoryFiles)
    .where(and(eq(memoryFiles.ownerId, userId), eq(memoryFiles.path, path)));
  return rows[0]?.content ?? null;
}

test(
  'feedback on a pursuit deliverable goes to interests.md, not preferences.md',
  async () => {
    const actor = await makeActor();
    const rows = await withUser(tdb.app, { userId: actor.userId, role: 'member' }, (tx) =>
      tx
        .insert(inboxItems)
        .values({ userId: actor.userId, kind: 'pursuit', title: 'Sourdough bake-off', body: 'b' })
        .returning({ id: inboxItems.id }),
    );
    const itemId = rows[0]?.id;
    if (itemId === undefined) throw new Error('no item');
    const steps: { feedback: 'up' | 'down'; lines: string[] }[] = [
      { feedback: 'up', lines: ['- More like: Sourdough bake-off'] },
      { feedback: 'up', lines: ['- More like: Sourdough bake-off'] },
      { feedback: 'down', lines: ['- More like: Sourdough bake-off', '- Less like: Sourdough bake-off'] },
    ];
    for (const step of steps) {
      const res = await request(actor, `/api/v1/inbox/${itemId}`, {
        method: 'PATCH',
        body: { feedback: step.feedback },
      });
      expect(res.status).toBe(200);
      const content = (await memoryFile(actor.userId, 'interests.md')) ?? '';
      expect(content.split('\n').filter((line) => line.startsWith('- '))).toEqual(step.lines);
    }
    expect(await memoryFile(actor.userId, 'preferences.md')).toBeNull();
  },
  TIMEOUT_MS,
);

test(
  'queuePursuit queues after canQueue, counting queued and running and the day in the user timezone',
  async () => {
    const actor = await makeActor();
    const user = { userId: actor.userId, role: 'member' as const };
    const settings = await request(actor, '/api/v1/me/settings', {
      method: 'PUT',
      body: { notifications: { timezone: 'America/Los_Angeles' }, pursuits: { perDay: 2 } },
    });
    expect(settings.status).toBe(200);
    const input = { title: 'Find a dentist', goal: 'Shortlist dentists nearby', why: 'You mentioned a toothache' };
    await seedPursuit(actor.userId, { status: 'done', createdAt: new Date('2026-03-07T07:59:00.000Z') });

    const first = await queuePursuit(actor.ctx.deps, user, { ...input, depth: 0 });
    if (!first.ok) throw new Error(`refused: ${first.reason}`);
    expect(first.pursuit).toMatchObject({ status: 'queued', title: 'Find a dentist', depth: 0, parentId: null });
    const child = await queuePursuit(actor.ctx.deps, user, { ...input, parentId: first.pursuit.id, depth: 1 });
    expect(child).toMatchObject({ ok: true, pursuit: { parentId: first.pursuit.id, depth: 1 } });
    expect(await queuePursuit(actor.ctx.deps, user, { ...input, depth: 0 })).toEqual({
      ok: false,
      reason: 'daily_limit',
    });
    expect(await queuePursuit(actor.ctx.deps, user, { ...input, depth: 3 })).toEqual({
      ok: false,
      reason: 'too_deep',
    });
    const mine = await tdb.auth
      .select({ status: pursuits.status })
      .from(pursuits)
      .where(eq(pursuits.userId, actor.userId))
      .orderBy(asc(pursuits.createdAt));
    expect(mine.map((row) => row.status)).toEqual(['done', 'queued', 'queued']);
    await tdb.auth.update(pursuits).set({ status: 'stopped' }).where(eq(pursuits.userId, actor.userId));
  },
  TIMEOUT_MS,
);
