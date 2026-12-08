import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeClock, systemClock } from '@hector/core';
import { eq, providers, runners } from '@hector/db';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import { type MockModelServer, startMockModelServer } from '../../../packages/agent-core/src/test-mock-server';
import { loadProviderConfigs } from '../../../services/api/src/chat/providers';
import { type RunningBroker, startBroker } from '../../../services/api/src/runners/broker';
import { createBrokerClient } from '../../../services/api/src/runners/broker-client';
import { testApp, testDeps, testInternalToken } from '../../../services/api/src/test-helpers';
import { seedSession, seedUser } from '../../../services/api/src/test-seed';
import { type ResolvedConfig, readConfig } from './config';
import { addModel, removeModel } from './models';
import { pair } from './pair';
import { runRunner } from './runner/loop';

const TIMEOUT_MS = 60_000;
const LOCAL_MODEL = 'qwen3.8-flash';
const CLOUD_MODEL = 'cloud-model';

interface Actor {
  userId: string;
  access: string;
}

interface ChatEvent {
  type: string;
  text?: string;
  model?: string;
  message?: string;
}

interface Detail {
  messages: { role: string; content: string; status: string; model: string | null }[];
}

let tdb: TestDatabase;
let broker: RunningBroker;
let brokerPort = 0;
let api: ReturnType<typeof Bun.serve>;
let app: ReturnType<typeof testApp>;
let apiDeps: ReturnType<typeof testDeps>['deps'];
let root: string;
let home: string;
let configPath: string;
let config: ResolvedConfig;
let owner: Actor;
let other: Actor;
let cloudProviderId = '';
let stopRunner: AbortController | undefined;
let runnerDone: Promise<void> | undefined;
const mock: MockModelServer = startMockModelServer();
const logs: string[] = [];
const localBaseUrl = () => `${mock.baseUrl}/v1`;

const brokerClient = () => createBrokerClient({ url: `http://127.0.0.1:${brokerPort}`, token: testInternalToken });

async function eventually(check: () => boolean | Promise<boolean>, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('condition did not hold in time');
    await Bun.sleep(20);
  }
}

function headers(actor: Actor): Record<string, string> {
  return { Authorization: `Bearer ${actor.access}`, 'content-type': 'application/json' };
}

async function makeActor(role: 'admin' | 'member'): Promise<Actor> {
  const userId = await seedUser(tdb.auth, { role });
  const session = await seedSession(tdb.auth, { userId, now: new FakeClock().now() });
  return { userId, access: session.accessToken };
}

async function stopRunnerLoop(): Promise<void> {
  stopRunner?.abort();
  await runnerDone?.catch(() => undefined);
  stopRunner = undefined;
  runnerDone = undefined;
  await eventually(() => !broker.online().includes(config.runnerId));
}

async function startRunnerLoop(models: { id: string; baseUrl: string }[]): Promise<void> {
  config = { ...config, models };
  stopRunner = new AbortController();
  runnerDone = runRunner({
    config,
    configPath,
    sandbox: false,
    version: '9.9.9-test',
    platform: 'test-os',
    signal: stopRunner.signal,
    log: (line) => logs.push(line),
    home,
    processEnv: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: home, LANG: 'C' },
    reconnect: { minMs: 50, maxMs: 200 },
  });
  await eventually(() => broker.online().includes(config.runnerId));
}

async function runnerProvider() {
  const rows = await tdb.auth.select().from(providers).where(eq(providers.runnerId, config.runnerId));
  return rows[0];
}

async function listModels(actor: Actor): Promise<{ id: string; providerName: string; modelId: string }[]> {
  const res = await app.request('/api/v1/models', { headers: headers(actor) });
  expect(res.status).toBe(200);
  return ((await res.json()) as { items: { id: string; providerName: string; modelId: string }[] }).items;
}

async function putChain(actor: Actor, chain: string[]): Promise<Response> {
  return app.request('/api/v1/me/model-chain', {
    method: 'PUT',
    headers: headers(actor),
    body: JSON.stringify({ chain }),
  });
}

async function createThread(actor: Actor, body: Record<string, unknown> = {}): Promise<string> {
  const res = await app.request('/api/v1/threads', {
    method: 'POST',
    headers: headers(actor),
    body: JSON.stringify(body),
  });
  expect(res.status).toBe(201);
  return ((await res.json()) as { thread: { id: string } }).thread.id;
}

async function sendMessage(actor: Actor, threadId: string): Promise<Response> {
  return app.request(`/api/v1/threads/${threadId}/messages`, {
    method: 'POST',
    headers: headers(actor),
    body: JSON.stringify({ content: 'hi', attachmentIds: [] }),
  });
}

async function turnEvents(actor: Actor, threadId: string): Promise<ChatEvent[]> {
  const res = await sendMessage(actor, threadId);
  expect(res.status).toBe(200);
  const events: ChatEvent[] = [];
  for (const line of (await res.text()).split('\n')) {
    if (line.startsWith('data: ')) events.push(JSON.parse(line.slice('data: '.length)) as ChatEvent);
  }
  return events;
}

async function assistantMessage(actor: Actor, threadId: string) {
  const res = await app.request(`/api/v1/threads/${threadId}`, { headers: headers(actor) });
  const detail = (await res.json()) as Detail;
  const message = detail.messages.filter((item) => item.role === 'assistant').at(-1);
  if (message === undefined) throw new Error('no assistant message');
  return message;
}

const text = (events: ChatEvent[]) =>
  events
    .filter((event) => event.type === 'delta')
    .map((event) => event.text)
    .join('');

beforeAll(async () => {
  tdb = await createTestDatabase();
  root = await mkdtemp(join(tmpdir(), 'hector-infer-itest-'));
  home = join(root, 'home');
  configPath = join(home, '.config', 'hector', 'runner.json');
  broker = startBroker({
    db: tdb.auth,
    clock: systemClock,
    logger: testDeps().deps.logger,
    internalToken: testInternalToken,
    port: 0,
  });
  brokerPort = broker.port;
  const ctx = testDeps({ clock: new FakeClock(), db: { app: tdb.app, auth: tdb.auth }, broker: brokerClient() });
  apiDeps = ctx.deps;
  app = testApp(ctx, { peer: '203.0.113.80' });
  api = Bun.serve({ port: 0, fetch: (req) => app.fetch(req) });
  owner = await makeActor('member');
  other = await makeActor('member');
  const cloud = await tdb.auth
    .insert(providers)
    .values({
      name: 'Cloud',
      kind: 'openai_compatible',
      baseUrl: localBaseUrl(),
      models: [CLOUD_MODEL],
      enabled: true,
    })
    .returning({ id: providers.id });
  cloudProviderId = cloud[0]?.id ?? '';
  mock.setScript(LOCAL_MODEL, { deltas: ['Hello ', 'from the Mac'], usage: { input: 3, output: 4 } });
  mock.setScript(CLOUD_MODEL, { deltas: ['cloud ', 'answer'] });
}, TIMEOUT_MS);

afterAll(async () => {
  stopRunner?.abort();
  await runnerDone?.catch(() => undefined);
  await broker.stop();
  await api.stop(true);
  mock.stop();
  await tdb.close();
  await rm(root, { recursive: true, force: true });
}, TIMEOUT_MS);

test(
  'a paired runner that announces models gets a provider only its owner can see',
  async () => {
    let approved: Promise<Response> | undefined;
    const paired = await pair({
      server: `http://127.0.0.1:${api.port}`,
      configPath,
      name: 'Itest Mac',
      platform: 'test-os',
      home,
      pollIntervalMs: 20,
      print: (line) => {
        const code = /[0-9A-Z]{4}-[0-9A-Z]{4}/.exec(line)?.[0];
        if (code === undefined || approved !== undefined) return;
        approved = fetch(`http://127.0.0.1:${api.port}/api/v1/runners/pair/approve`, {
          method: 'POST',
          headers: headers(owner),
          body: JSON.stringify({ userCode: code }),
        });
      },
    });
    expect((await approved)?.status).toBe(204);
    await addModel(configPath, { id: LOCAL_MODEL, baseUrl: localBaseUrl() });
    config = { ...(await readConfig(configPath, { sandbox: false, home })), server: `http://127.0.0.1:${brokerPort}` };
    expect(config.runnerId).toBe(paired.runnerId);
    expect(await runnerProvider()).toBeUndefined();

    await startRunnerLoop(config.models);
    await eventually(async () => (await runnerProvider()) !== undefined);

    expect(await runnerProvider()).toMatchObject({
      name: 'Itest Mac (local)',
      kind: 'openai_compatible',
      baseUrl: localBaseUrl(),
      models: [LOCAL_MODEL],
      enabled: true,
      runnerId: config.runnerId,
    });
    const runner = await tdb.auth.select().from(runners).where(eq(runners.id, config.runnerId));
    expect(runner[0]?.capabilities).toEqual(['shell', 'fs', 'models']);

    const ownerModels = await listModels(owner);
    expect(ownerModels.map((model) => model.modelId).sort()).toEqual([CLOUD_MODEL, LOCAL_MODEL]);
    expect((await listModels(other)).map((model) => model.modelId)).toEqual([CLOUD_MODEL]);
  },
  TIMEOUT_MS,
);

test(
  'another user cannot chain, pin or load the local model, until the runner is shared',
  async () => {
    const provider = await runnerProvider();
    const ref = `${provider?.id}/${LOCAL_MODEL}`;
    expect((await putChain(other, [ref])).status).toBe(400);
    const pin = await app.request('/api/v1/threads', {
      method: 'POST',
      headers: headers(other),
      body: JSON.stringify({ model: ref }),
    });
    expect(pin.status).toBe(400);
    const otherConfigs = await loadProviderConfigs(apiDeps, { userId: other.userId, role: 'member' });
    expect(otherConfigs.has(provider?.id ?? '')).toBe(false);
    expect(otherConfigs.has(cloudProviderId)).toBe(true);
    const ownerConfigs = await loadProviderConfigs(apiDeps, { userId: owner.userId, role: 'member' });
    expect(ownerConfigs.get(provider?.id ?? '')?.runnerId).toBe(config.runnerId);
    const systemConfigs = await loadProviderConfigs(apiDeps, null);
    expect(systemConfigs.has(provider?.id ?? '')).toBe(false);

    await putChain(other, [`${cloudProviderId}/${CLOUD_MODEL}`]);
    const threadId = await createThread(other);
    const events = await turnEvents(other, threadId);
    expect(text(events)).toBe('cloud answer');
    expect(mock.requestCount(LOCAL_MODEL)).toBe(0);

    const share = (shared: boolean) =>
      app.request(`/api/v1/runners/${config.runnerId}`, {
        method: 'PATCH',
        headers: headers(owner),
        body: JSON.stringify({ sharedWithHousehold: shared }),
      });
    expect((await share(true)).status).toBe(200);
    expect((await listModels(other)).map((model) => model.modelId)).toContain(LOCAL_MODEL);
    expect((await putChain(other, [ref])).status).toBe(200);
    expect((await share(false)).status).toBe(200);
    expect((await listModels(other)).map((model) => model.modelId)).not.toContain(LOCAL_MODEL);
    await putChain(other, [`${cloudProviderId}/${CLOUD_MODEL}`]);
  },
  TIMEOUT_MS,
);

test(
  'a chat turn streams through the runner and records the runner provider as the model',
  async () => {
    const provider = await runnerProvider();
    expect(
      (await putChain(owner, [`${provider?.id}/${LOCAL_MODEL}`, `${cloudProviderId}/${CLOUD_MODEL}`])).status,
    ).toBe(200);
    const threadId = await createThread(owner);
    const before = mock.requestCount(LOCAL_MODEL);

    const events = await turnEvents(owner, threadId);

    expect(events.map((event) => event.type)).toEqual(['start', 'delta', 'delta', 'finish']);
    expect(text(events)).toBe('Hello from the Mac');
    expect(events[0]?.model).toBe(`${provider?.id}/${LOCAL_MODEL}`);
    expect(mock.requestCount(LOCAL_MODEL)).toBe(before + 1);
    expect(mock.requestBody(LOCAL_MODEL, before).stream).toBe(true);
    expect(logs.some((line) => /request id=\S+ type=infer ms=\d+ status=ok$/.test(line))).toBe(true);
    await eventually(async () => (await assistantMessage(owner, threadId)).status === 'complete');
    expect(await assistantMessage(owner, threadId)).toMatchObject({
      content: 'Hello from the Mac',
      status: 'complete',
      model: `${provider?.id}/${LOCAL_MODEL}`,
    });
  },
  TIMEOUT_MS,
);

test(
  'cancelling a turn aborts the request against the local server',
  async () => {
    mock.setScript('slow-local', { deltas: Array.from({ length: 200 }, () => 'tick '), chunkDelayMs: 20 });
    const models = [...config.models, { id: 'slow-local', baseUrl: localBaseUrl() }];
    await stopRunnerLoop();
    await startRunnerLoop(models);
    await eventually(async () => (await runnerProvider())?.models.includes('slow-local') === true);
    const provider = await runnerProvider();
    await putChain(owner, [`${provider?.id}/slow-local`]);
    const threadId = await createThread(owner);

    const res = await sendMessage(owner, threadId);
    const reader = res.body?.getReader();
    await reader?.read();
    await eventually(() => mock.requestCount('slow-local') === 1);
    const cancelled = await app.request(`/api/v1/threads/${threadId}/cancel`, {
      method: 'POST',
      headers: headers(owner),
    });
    expect(cancelled.status).toBe(204);
    await reader?.cancel().catch(() => undefined);

    await eventually(() => mock.disconnectCount('slow-local') >= 1);
    await eventually(async () => (await assistantMessage(owner, threadId)).status === 'cancelled');
  },
  TIMEOUT_MS,
);

test(
  'a later hello with fewer models shrinks the provider and an empty one removes it',
  async () => {
    await stopRunnerLoop();
    await startRunnerLoop([{ id: LOCAL_MODEL, baseUrl: localBaseUrl() }]);
    await eventually(async () => (await runnerProvider())?.models.join(',') === LOCAL_MODEL);
    const before = await runnerProvider();

    await stopRunnerLoop();
    await startRunnerLoop([]);
    await eventually(async () => (await runnerProvider()) === undefined);
    expect((await listModels(owner)).map((model) => model.modelId)).toEqual([CLOUD_MODEL]);

    await stopRunnerLoop();
    await startRunnerLoop([{ id: LOCAL_MODEL, baseUrl: localBaseUrl() }]);
    await eventually(async () => (await runnerProvider()) !== undefined);
    const after = await runnerProvider();
    expect(after?.id).not.toBe(before?.id);
    expect(after?.models).toEqual([LOCAL_MODEL]);
  },
  TIMEOUT_MS,
);

test(
  'a disallowed infer path is refused and never reaches the local server',
  async () => {
    const before = mock.requestCount(LOCAL_MODEL);
    const refusals: [string, string][] = [
      ['POST', '/admin'],
      ['POST', '/v1/../admin'],
      ['DELETE', '/v1/models'],
      ['GET', '//evil.example/v1/models'],
    ];
    for (const [method, path] of refusals) {
      const result = await brokerClient().rpc(config.runnerId, {
        type: 'infer',
        method,
        path,
        headers: {},
        body: '',
      });
      expect(result).toMatchObject({ ok: false, error: { code: 'forbidden' } });
    }
    expect(mock.requestCount(LOCAL_MODEL)).toBe(before);
  },
  TIMEOUT_MS,
);

test(
  'with the runner offline the chain falls back to the next model',
  async () => {
    const provider = await runnerProvider();
    await putChain(owner, [`${provider?.id}/${LOCAL_MODEL}`, `${cloudProviderId}/${CLOUD_MODEL}`]);
    await stopRunnerLoop();
    const before = mock.requestCount(LOCAL_MODEL);
    const threadId = await createThread(owner);

    const events = await turnEvents(owner, threadId);

    expect(text(events)).toBe('cloud answer');
    expect(events[0]?.model).toBe(`${cloudProviderId}/${CLOUD_MODEL}`);
    expect(mock.requestCount(LOCAL_MODEL)).toBe(before);
    await eventually(async () => (await assistantMessage(owner, threadId)).status === 'complete');
    expect((await assistantMessage(owner, threadId)).model).toBe(`${cloudProviderId}/${CLOUD_MODEL}`);
  },
  TIMEOUT_MS,
);

test(
  'revoking the runner deletes its provider',
  async () => {
    expect(await runnerProvider()).toBeDefined();
    const res = await app.request(`/api/v1/runners/${config.runnerId}`, { method: 'DELETE', headers: headers(owner) });
    expect(res.status).toBe(204);
    expect(await runnerProvider()).toBeUndefined();
    expect((await listModels(owner)).map((model) => model.modelId)).toEqual([CLOUD_MODEL]);
    await removeModel(configPath, LOCAL_MODEL);
  },
  TIMEOUT_MS,
);
