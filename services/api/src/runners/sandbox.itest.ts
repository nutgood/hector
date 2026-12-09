import { afterAll, beforeAll, expect, test } from 'bun:test';
import { type MockModelServer, startMockModelServer } from '@hector/agent-core/test-mock-server';
import { FakeClock, systemClock } from '@hector/core';
import { eq, runners } from '@hector/db';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import type { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../http/env';
import type { K8sObject } from '../k8s/client';
import { createFakeK8s, type FakeK8s } from '../k8s/fake-client';
import { type TestContext, testApp, testDeps, testInternalToken } from '../test-helpers';
import { seedSession, seedUser } from '../test-seed';
import { type RunningBroker, startBroker } from './broker';
import { createBrokerClient } from './broker-client';
import { createSandboxReaper, SANDBOX_IDLE_MS, type SandboxReaper } from './reaper';
import { createSandboxManager, RUNNER_ID_LABEL, SANDBOX_BROWSER, SANDBOX_UID, sandboxName } from './sandbox';
import { connectTestRunner, type TestRunner } from './test-runner';

const TIMEOUT_MS = 60_000;
const NAMESPACE = 'hector-sandbox';
const MODELS = ['sandbox-turn-1', 'sandbox-turn-2', 'sandbox-turn-3'];
let turns = 0;

let tdb: TestDatabase;
let broker: RunningBroker;
let brokerUrl: string;
let reaper: SandboxReaper;
let providerId = '';
const clock = new FakeClock();
const clusterClock = new FakeClock();
const mock: MockModelServer = startMockModelServer();
const pods = new Map<string, TestRunner>();
const helloSentAt = new Map<string, number>();
let k8s: FakeK8s;

const RunnerJson = z.object({ server: z.string(), runnerId: z.uuid(), token: z.string() });

function bootPod(secret: K8sObject | undefined): void {
  const raw = z.object({ stringData: z.object({ 'runner.json': z.string() }) }).parse(secret);
  const config = RunnerJson.parse(JSON.parse(raw.stringData['runner.json']));
  const runner = connectTestRunner({
    url: `${config.server.replace(/^http/, 'ws')}/runner/ws`,
    token: config.token,
    runnerId: config.runnerId,
    capabilities: ['shell', 'fs'],
    allowedDirs: ['/workspace'],
    exec: (req) => ({
      chunks: [{ stream: 'stdout', data: `ran ${req.command} in ${req.cwd}\n` }],
      value: { exitCode: 0 },
    }),
  });
  pods.set(config.runnerId, runner);
  void runner.opened.then(
    () => helloSentAt.set(config.runnerId, performance.now()),
    () => undefined,
  );
}

interface Actor {
  ctx: TestContext;
  app: Hono<AppEnv>;
  userId: string;
  access: string;
}

async function makeActor(opts: { sandbox?: boolean; role?: 'admin' | 'member' } = {}): Promise<Actor> {
  const brokerClient = createBrokerClient({ url: brokerUrl, token: testInternalToken });
  const ctx = testDeps({
    clock,
    db: { app: tdb.app, auth: tdb.auth },
    broker: brokerClient,
    sandbox:
      opts.sandbox === false
        ? undefined
        : createSandboxManager({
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
  const userId = await seedUser(tdb.auth, { role: opts.role ?? 'member' });
  const session = await seedSession(tdb.auth, { userId, now: clock.now() });
  return { ctx, app: testApp(ctx, { peer: '203.0.113.80' }), userId, access: session.accessToken };
}

async function request(actor: Actor, path: string, init: { method?: string; body?: unknown } = {}): Promise<Response> {
  return await actor.app.request(path, {
    method: init.method ?? 'GET',
    headers: { Authorization: `Bearer ${actor.access}`, 'content-type': 'application/json' },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

async function json<T>(res: Response, status = 200): Promise<T> {
  expect(res.status).toBe(status);
  return (await res.json()) as T;
}

async function newThread(actor: Actor): Promise<string> {
  const { thread } = await json<{ thread: { id: string } }>(
    await request(actor, '/api/v1/threads', { method: 'POST', body: {} }),
    201,
  );
  return thread.id;
}

async function bindSandbox(actor: Actor, threadId: string): Promise<string> {
  const { thread } = await json<{ thread: { runnerId: string | null } }>(
    await request(actor, `/api/v1/threads/${threadId}`, { method: 'PATCH', body: { runnerId: 'sandbox' } }),
  );
  if (thread.runnerId === null) throw new Error('thread has no runner');
  return thread.runnerId;
}

async function shellTurn(actor: Actor, threadId: string): Promise<{ types: string[]; output: unknown }> {
  const model = MODELS[turns++] ?? 'missing';
  mock.setScript(model, {
    deltas: [],
    steps: [
      { toolCalls: [{ id: 'sh-1', name: 'shell_run', args: [JSON.stringify({ command: 'echo hi' })] }] },
      { deltas: ['done'] },
    ],
  });
  const chain = await request(actor, '/api/v1/me/model-chain', {
    method: 'PUT',
    body: { chain: [`${providerId}/${model}`] },
  });
  expect(chain.status).toBe(200);
  const res = await request(actor, `/api/v1/threads/${threadId}/messages`, {
    method: 'POST',
    body: { content: 'run it', attachmentIds: [] },
  });
  expect(res.status).toBe(200);
  const events = (await res.text())
    .split('\n\n')
    .filter((block) => block.startsWith('data: '))
    .map((block) => JSON.parse(block.slice('data: '.length)) as { type: string; output?: unknown });
  return {
    types: events.map((event) => event.type),
    output: events.find((event) => event.type === 'tool-result')?.output,
  };
}

async function runnerRow(id: string) {
  const rows = await tdb.auth.select().from(runners).where(eq(runners.id, id));
  return rows[0];
}

beforeAll(async () => {
  tdb = await createTestDatabase();
  k8s = createFakeK8s(clusterClock, {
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
  const logger = testDeps().deps.logger;
  reaper = createSandboxReaper({ db: tdb.auth, k8s, clock: clusterClock, logger, namespace: NAMESPACE });
  broker = startBroker({
    db: tdb.auth,
    clock: systemClock,
    logger,
    internalToken: testInternalToken,
    port: 0,
    onRpc: reaper.noteActivity,
  });
  brokerUrl = `http://127.0.0.1:${broker.port}`;
  const admin = await makeActor({ role: 'admin' });
  const provider = await json<{ provider: { id: string } }>(
    await request(admin, '/api/v1/admin/providers', {
      method: 'POST',
      body: {
        name: 'Mock',
        kind: 'openai_compatible',
        baseUrl: `${mock.baseUrl}/v1`,
        apiKey: 'mock-key',
        models: MODELS,
        enabled: true,
      },
    }),
    201,
  );
  providerId = provider.provider.id;
}, TIMEOUT_MS);

afterAll(async () => {
  for (const runner of pods.values()) runner.close();
  await broker.stop();
  mock.stop();
  await tdb.close();
}, TIMEOUT_MS);

test(
  'choosing sandbox mints a sandbox runner and creates its secret, volume and pod',
  async () => {
    const actor = await makeActor();
    const threadId = await newThread(actor);
    const runnerId = await bindSandbox(actor, threadId);
    const name = sandboxName(runnerId);

    expect(await runnerRow(runnerId)).toMatchObject({
      kind: 'sandbox',
      ownerId: actor.userId,
      threadId,
      capabilities: ['shell', 'fs'],
      revokedAt: null,
    });
    const secret = z.object({ stringData: z.object({ 'runner.json': z.string() }) }).parse(k8s.find('secrets', name));
    expect(JSON.parse(secret.stringData['runner.json'])).toMatchObject({
      runnerId,
      browser: { enabled: true, executable: SANDBOX_BROWSER },
    });
    expect(k8s.find('persistentvolumeclaims', name)).toMatchObject({
      spec: { resources: { requests: { storage: '20Gi' } } },
    });
    expect(k8s.find('pods', name)).toMatchObject({
      metadata: {
        namespace: NAMESPACE,
        labels: { 'app.kubernetes.io/part-of': 'hector', [RUNNER_ID_LABEL]: runnerId },
      },
      spec: {
        enableServiceLinks: false,
        automountServiceAccountToken: false,
        securityContext: { runAsNonRoot: true, runAsUser: SANDBOX_UID, seccompProfile: { type: 'RuntimeDefault' } },
        initContainers: [
          {
            name: 'nix-dir',
            image: 'hector-sandbox:test',
            command: ['install', '-d', '/workspace/.nix'],
            volumeMounts: [{ name: 'workspace', mountPath: '/workspace' }],
          },
        ],
        containers: [
          {
            name: 'runner',
            volumeMounts: expect.arrayContaining([
              { name: 'workspace', mountPath: '/workspace' },
              { name: 'workspace', mountPath: '/nix', subPath: '.nix' },
            ]),
          },
        ],
      },
    });

    expect(await bindSandbox(actor, threadId)).toBe(runnerId);
    expect(k8s.calls.filter((call) => call === `create pods ${name}`)).toHaveLength(1);
  },
  TIMEOUT_MS,
);

test(
  'a sandbox turn runs shell_run without approval, and a reaped pod is recreated on the next use',
  async () => {
    const actor = await makeActor();
    const threadId = await newThread(actor);
    const runnerId = await bindSandbox(actor, threadId);
    const name = sandboxName(runnerId);

    const first = await shellTurn(actor, threadId);
    expect(first.types).toEqual(['start', 'tool-call', 'tool-output', 'tool-result', 'delta', 'finish']);
    expect(first.output).toMatchObject({ exitCode: 0, stdout: 'ran echo hi in /workspace\n' });

    clusterClock.advance(SANDBOX_IDLE_MS + 1000);
    const swept = await reaper.sweep();
    expect(swept.stopped).toContain(runnerId);
    expect(k8s.find('pods', name)).toBeUndefined();
    expect(k8s.find('secrets', name)).toBeUndefined();
    expect(k8s.find('persistentvolumeclaims', name)).toBeDefined();
    expect(await runnerRow(runnerId)).toBeDefined();

    const second = await shellTurn(actor, threadId);
    expect(second.types).toEqual(['start', 'tool-call', 'tool-output', 'tool-result', 'delta', 'finish']);
    expect(second.output).toMatchObject({ exitCode: 0 });
    expect(k8s.calls.filter((call) => call === `create pods ${name}`)).toHaveLength(2);
    expect(k8s.calls.filter((call) => call === `create persistentvolumeclaims ${name}`)).toHaveLength(1);
  },
  TIMEOUT_MS,
);

test(
  'the reaper stops pods only after 30 idle minutes and removes resources of deleted runners',
  async () => {
    const actor = await makeActor();
    const threadId = await newThread(actor);
    const runnerId = await bindSandbox(actor, threadId);
    const orphanId = crypto.randomUUID();
    const orphan = {
      metadata: {
        name: sandboxName(orphanId),
        labels: { 'app.kubernetes.io/part-of': 'hector', [RUNNER_ID_LABEL]: orphanId },
      },
    };
    await k8s.create('persistentvolumeclaims', NAMESPACE, orphan);
    await k8s.create('secrets', NAMESPACE, orphan);

    clusterClock.advance(SANDBOX_IDLE_MS - 60_000);
    let swept = await reaper.sweep();
    expect(swept.stopped).not.toContain(runnerId);
    expect(swept.orphaned).toEqual([orphanId]);
    expect(k8s.find('persistentvolumeclaims', sandboxName(orphanId))).toBeUndefined();
    expect(k8s.find('secrets', sandboxName(orphanId))).toBeUndefined();

    reaper.noteActivity(runnerId);
    clusterClock.advance(SANDBOX_IDLE_MS - 60_000);
    swept = await reaper.sweep();
    expect(swept.stopped).not.toContain(runnerId);
    expect(k8s.find('pods', sandboxName(runnerId))).toBeDefined();

    clusterClock.advance(60_000);
    swept = await reaper.sweep();
    expect(swept.stopped).toContain(runnerId);
    expect(k8s.find('pods', sandboxName(runnerId))).toBeUndefined();
  },
  TIMEOUT_MS,
);

test(
  'deleting a thread deletes its sandbox pod, volume, secret and runner row',
  async () => {
    const actor = await makeActor();
    const threadId = await newThread(actor);
    const runnerId = await bindSandbox(actor, threadId);
    const name = sandboxName(runnerId);

    const res = await request(actor, `/api/v1/threads/${threadId}`, { method: 'DELETE' });
    expect(res.status).toBe(204);
    expect(k8s.find('pods', name)).toBeUndefined();
    expect(k8s.find('persistentvolumeclaims', name)).toBeUndefined();
    expect(k8s.find('secrets', name)).toBeUndefined();
    expect(await runnerRow(runnerId)).toBeUndefined();
  },
  TIMEOUT_MS,
);

test(
  'another user cannot bind your sandbox, even when it is shared, and it cannot move to another thread',
  async () => {
    const owner = await makeActor();
    const ownerThread = await newThread(owner);
    const runnerId = await bindSandbox(owner, ownerThread);
    const shared = await request(owner, `/api/v1/runners/${runnerId}`, {
      method: 'PATCH',
      body: { sharedWithHousehold: true },
    });
    expect(shared.status).toBe(200);

    const other = await makeActor();
    const otherThread = await newThread(other);
    const stolen = await request(other, `/api/v1/threads/${otherThread}`, { method: 'PATCH', body: { runnerId } });
    expect(stolen.status).toBe(400);

    const moved = await request(owner, `/api/v1/threads/${await newThread(owner)}`, {
      method: 'PATCH',
      body: { runnerId },
    });
    expect(moved.status).toBe(400);

    const notMine = await request(other, `/api/v1/threads/${ownerThread}`, {
      method: 'PATCH',
      body: { runnerId: 'sandbox' },
    });
    expect(notMine.status).toBe(404);
  },
  TIMEOUT_MS,
);

test(
  'choosing sandbox is rejected when sandboxes are disabled',
  async () => {
    const actor = await makeActor({ sandbox: false });
    const threadId = await newThread(actor);
    const before = k8s.calls.length;
    const res = await request(actor, `/api/v1/threads/${threadId}`, { method: 'PATCH', body: { runnerId: 'sandbox' } });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('validation_failed');
    expect(k8s.calls.length).toBe(before);
  },
  TIMEOUT_MS,
);

test(
  'a failed pod creation removes the minted runner and answers 503',
  async () => {
    const actor = await makeActor();
    const threadId = await newThread(actor);
    k8s.failCreates('pods');
    try {
      const res = await request(actor, `/api/v1/threads/${threadId}`, {
        method: 'PATCH',
        body: { runnerId: 'sandbox' },
      });
      expect(res.status).toBe(503);
    } finally {
      k8s.failCreates(null);
    }
    const rows = await tdb.auth.select().from(runners).where(eq(runners.threadId, threadId));
    expect(rows).toEqual([]);
  },
  TIMEOUT_MS,
);

test(
  'ensureRunning comes back within 200 ms of the recreated runner saying hello',
  async () => {
    const actor = await makeActor();
    const threadId = await newThread(actor);
    const runnerId = await bindSandbox(actor, threadId);
    const sandbox = actor.ctx.deps.sandbox;
    if (sandbox === undefined) throw new Error('sandbox manager is missing');

    clusterClock.advance(SANDBOX_IDLE_MS + 1000);
    expect((await reaper.sweep()).stopped).toContain(runnerId);
    helloSentAt.delete(runnerId);

    await sandbox.ensureRunning(runnerId);
    const helloAt = helloSentAt.get(runnerId);
    if (helloAt === undefined) throw new Error('the recreated runner never said hello');
    expect(performance.now() - helloAt).toBeLessThan(200);
  },
  TIMEOUT_MS,
);
