import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLogger, FakeClock, importSecretKey, seal, systemClock } from '@hector/core';
import { and, egressTokens, eq, inboxItems, integrations, isNull, runners, secrets, withUser } from '@hector/db';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import type { IntegrationManifest } from '@hector/protocol';
import type { Server } from 'bun';
import { z } from 'zod';
import {
  type MockModelServer,
  type MockStepScript,
  startMockModelServer,
} from '../../../packages/agent-core/src/test-mock-server';
import { type FakeCaldav, SEEDED_EVENTS, startFakeCaldav } from '../../../scripts/fake-caldav';
import { createAuditWriter } from '../../../services/api/src/audit';
import { type CatalogEntry, defaultCatalogDir, loadCatalog } from '../../../services/api/src/integrations/catalog';
import type { K8sObject } from '../../../services/api/src/k8s/client';
import { createFakeK8s, type FakeK8s } from '../../../services/api/src/k8s/fake-client';
import { type RunningBroker, startBroker } from '../../../services/api/src/runners/broker';
import { createBrokerClient } from '../../../services/api/src/runners/broker-client';
import {
  createIntegrationPods,
  INTEGRATION_ROLE,
  ROLE_LABEL,
} from '../../../services/api/src/runners/integration-pods';
import { createSandboxReaper, type SandboxReaper } from '../../../services/api/src/runners/reaper';
import { RUNNER_ID_LABEL } from '../../../services/api/src/runners/sandbox';
import { testApp, testDeps, testInternalToken, testSecretKeyBase64 } from '../../../services/api/src/test-helpers';
import { seedSession, seedUser } from '../../../services/api/src/test-seed';
import { type RunningEgress, startEgress } from '../../../services/api/src/vault/egress';
import { RunnerConfig } from './config';
import { runRunner } from './runner/loop';

const TIMEOUT_MS = 90_000;
const FIXTURE_CATALOG_DIR = fileURLToPath(new URL('./test-fixtures/integrations/', import.meta.url));
const NAMESPACE = 'hector-sandbox';
const TARGET_HOST = 'httpbin.org';
const OWNER_TOKEN = 'owner-echo-token-31415926';
const MEMBER_TOKEN = 'member-echo-token-27182818';
const FASTMAIL_ORIGIN = 'https://caldav.fastmail.com';
const FASTMAIL_USER = 'carol@fastmail.test';
const FASTMAIL_PASSWORD = 'carol-app-password-5150';

interface ChatEvent {
  type: string;
  [key: string]: unknown;
}

interface Part {
  type: string;
  name?: string;
  output?: { text?: string; error?: string; [key: string]: unknown };
  isError?: boolean;
}

interface Actor {
  userId: string;
  access: string;
}

let tdb: TestDatabase;
let broker: RunningBroker;
let egress: RunningEgress;
let target: Server<undefined>;
let targetUrl = '';
let root = '';
let providerId = '';
let app: ReturnType<typeof testApp>;
let k8s: FakeK8s;
let reaper: SandboxReaper | undefined;
let catalog: CatalogEntry[] = [];
let owner: Actor;
let member: Actor;
let carol: Actor;
let caldav: FakeCaldav;
let ctx: ReturnType<typeof testDeps>;
let modelCount = 0;
const clock = new FakeClock();
const clusterClock = new FakeClock();
const mock: MockModelServer = startMockModelServer();
const runnersByPod = new Map<string, AbortController>();
const received: { token: string | null; path: string }[] = [];
const MODELS = Array.from({ length: 30 }, (_, index) => `integration-turn-${index}`);

const SecretData = z.object({ stringData: z.record(z.string(), z.string()) });
const AppVolume = z.object({
  name: z.string(),
  secret: z.object({ items: z.array(z.object({ key: z.string(), path: z.string() })).optional() }).optional(),
});
const PodVolumes = z.object({ volumes: z.array(AppVolume) });

async function bootPod(pod: K8sObject): Promise<void> {
  const runnerId = pod.metadata.labels?.[RUNNER_ID_LABEL];
  if (runnerId === undefined || pod.metadata.labels?.[ROLE_LABEL] !== INTEGRATION_ROLE) return;
  const data = SecretData.parse(k8s.find('secrets', pod.metadata.name)).stringData;
  const items = PodVolumes.parse(pod.spec).volumes.find((volume) => volume.name === 'app')?.secret?.items ?? [];
  const workspace = join(root, `${runnerId}-${crypto.randomUUID()}`);
  for (const item of items) {
    const path = join(workspace, 'app', item.path);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, data[item.key] ?? '');
  }
  const config = RunnerConfig.parse(JSON.parse(data['runner.json'] ?? '{}'));
  const controller = new AbortController();
  runnersByPod.set(pod.metadata.name, controller);
  void runRunner({
    config: { ...config, allowedDirs: [workspace] },
    configPath: join(workspace, '.runner.json'),
    sandbox: true,
    version: '9.9.9-test',
    platform: 'linux',
    signal: controller.signal,
    log: () => undefined,
    home: workspace,
    processEnv: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: workspace, LANG: 'C' },
    reconnect: { minMs: 50, maxMs: 200 },
  }).catch(() => undefined);
}

function nextModel(): string {
  const model = MODELS[modelCount];
  modelCount += 1;
  if (model === undefined) throw new Error('out of scripted models');
  return model;
}

async function request(actor: Actor, path: string, init: { method?: string; body?: unknown } = {}) {
  return app.request(path, {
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

function cursor(res: Response) {
  expect(res.status).toBe(200);
  const body = res.body;
  if (body === null) throw new Error('missing response body');
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const next = async (): Promise<ChatEvent | null> => {
    for (;;) {
      const boundary = buffer.indexOf('\n\n');
      if (boundary !== -1) {
        const line = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        if (line.startsWith('data: ')) return JSON.parse(line.slice('data: '.length)) as ChatEvent;
        continue;
      }
      const chunk = await reader.read();
      if (chunk.done) return null;
      buffer += decoder.decode(chunk.value, { stream: true });
    }
  };
  return {
    async until(type: string): Promise<ChatEvent> {
      for (;;) {
        const event = await next();
        if (event === null) throw new Error(`stream ended before ${type}`);
        if (event.type === type) return event;
      }
    },
    async rest(): Promise<ChatEvent[]> {
      const seen: ChatEvent[] = [];
      for (let event = await next(); event !== null; event = await next()) seen.push(event);
      return seen;
    },
  };
}

async function turn(actor: Actor, steps: MockStepScript[]) {
  const model = nextModel();
  mock.setScript(model, { deltas: [], steps: [...steps, { deltas: ['done'] }] });
  await json(
    await request(actor, '/api/v1/me/model-chain', { method: 'PUT', body: { chain: [`${providerId}/${model}`] } }),
  );
  const { thread } = await json<{ thread: { id: string } }>(
    await request(actor, '/api/v1/threads', { method: 'POST', body: {} }),
    201,
  );
  const res = await request(actor, `/api/v1/threads/${thread.id}/messages`, {
    method: 'POST',
    body: { content: 'go', attachmentIds: [] },
  });
  return { model, threadId: thread.id, stream: cursor(res) };
}

async function results(actor: Actor, threadId: string): Promise<Part[]> {
  const detail = await json<{ messages: { role: string; parts: Part[] }[] }>(
    await request(actor, `/api/v1/threads/${threadId}`),
  );
  const parts = detail.messages.filter((message) => message.role === 'assistant').at(-1)?.parts ?? [];
  return parts.filter((part) => part.type === 'tool-result');
}

function echoEntry(): CatalogEntry {
  const entry = catalog.find((candidate) => candidate.manifest.name === 'echo-http');
  if (entry === undefined) throw new Error('echo-http is missing from the test fixtures');
  return entry;
}

function echoVersion(version: string, changes: Partial<IntegrationManifest> = {}) {
  const entry = echoEntry();
  const server = entry.files['server.ts'] ?? '';
  return {
    name: 'echo-http',
    manifest: { ...entry.manifest, version, ...changes },
    files: { ...entry.files, 'server.ts': server.replace("version: '1.0.0'", `version: '${version}'`) },
  };
}

async function installedVersion(actor: Actor): Promise<string | null> {
  const list = await json<{ items: { name: string; source: string; installed: { version: string } | null }[] }>(
    await request(actor, '/api/v1/integrations'),
  );
  return list.items.find((item) => item.name === 'echo-http' && item.source !== 'catalog')?.installed?.version ?? null;
}

async function activeTokens(userId: string): Promise<number> {
  const rows = await tdb.auth
    .select({ id: egressTokens.id })
    .from(egressTokens)
    .where(and(eq(egressTokens.userId, userId), isNull(egressTokens.revokedAt)));
  return rows.length;
}

beforeAll(async () => {
  tdb = await createTestDatabase();
  root = await realpath(await mkdtemp(join(tmpdir(), 'hector-integrations-itest-')));
  const logger = createLogger({ logLevel: 'error', logFormat: 'json' }, { write: () => undefined });
  catalog = [...(await loadCatalog(defaultCatalogDir(), logger)), ...(await loadCatalog(FIXTURE_CATALOG_DIR, logger))];
  const secretKey = await importSecretKey(testSecretKeyBase64);

  target = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(req) {
      const token = req.headers.get('x-echo-token');
      received.push({ token, path: new URL(req.url).pathname });
      return Response.json({ token });
    },
  });
  targetUrl = `http://${TARGET_HOST}:${target.port}/anything`;
  caldav = startFakeCaldav({ username: FASTMAIL_USER, password: FASTMAIL_PASSWORD });
  egress = await startEgress({
    db: tdb.auth,
    clock,
    logger,
    secretKey,
    audit: createAuditWriter(tdb.auth, clock, logger),
    port: 0,
    hostname: '127.0.0.1',
    resolver: async () => [{ address: '127.0.0.1', family: 4 }],
    trustedOrigins: [`http://${TARGET_HOST}:${target.port}`],
    testOriginMap: { [FASTMAIL_ORIGIN]: caldav.origin },
  });

  broker = startBroker({
    db: tdb.auth,
    clock: systemClock,
    logger,
    internalToken: testInternalToken,
    port: 0,
    onRpc: (runnerId) => reaper?.noteActivity(runnerId),
  });
  const brokerUrl = `http://127.0.0.1:${broker.port}`;
  k8s = createFakeK8s(clusterClock, {
    onCreate: (resource, object) => {
      if (resource === 'pods') void bootPod(object);
    },
    onDelete: (resource, object) => {
      if (resource === 'pods') runnersByPod.get(object.metadata.name)?.abort();
    },
  });
  reaper = createSandboxReaper({ db: tdb.auth, k8s, clock: clusterClock, logger, namespace: NAMESPACE });
  const brokerClient = createBrokerClient({ url: brokerUrl, token: testInternalToken });
  ctx = testDeps({
    clock,
    db: { app: tdb.app, auth: tdb.auth },
    broker: brokerClient,
    approvalTiming: { pollMs: 20, timeoutMs: TIMEOUT_MS },
    catalog,
    integrationPods: createIntegrationPods({
      db: tdb.auth,
      k8s,
      broker: brokerClient,
      clock,
      logger,
      namespace: NAMESPACE,
      image: 'hector-sandbox:test',
      serverUrl: brokerUrl,
      egressUrl: `http://127.0.0.1:${egress.port}`,
      bunCommand: process.execPath,
      pollMs: 20,
      connectTimeoutMs: 20_000,
    }),
  });
  app = testApp(ctx, { peer: '203.0.113.90' });

  const ownerId = await seedUser(tdb.auth, { role: 'admin', displayName: 'Robin' });
  owner = { userId: ownerId, access: (await seedSession(tdb.auth, { userId: ownerId, now: clock.now() })).accessToken };
  const memberId = await seedUser(tdb.auth, { role: 'member' });
  member = {
    userId: memberId,
    access: (await seedSession(tdb.auth, { userId: memberId, now: clock.now() })).accessToken,
  };
  const carolId = await seedUser(tdb.auth, { role: 'member' });
  carol = { userId: carolId, access: (await seedSession(tdb.auth, { userId: carolId, now: clock.now() })).accessToken };
  const provider = await json<{ provider: { id: string } }>(
    await request(owner, '/api/v1/admin/providers', {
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
  await tdb.auth.insert(secrets).values({
    ownerId,
    name: 'echo-http-token',
    kind: 'api_key',
    valueEnc: await seal(OWNER_TOKEN, secretKey),
    allowedHosts: [TARGET_HOST],
    integrations: ['echo-http'],
  });
}, TIMEOUT_MS);

afterAll(async () => {
  for (const controller of runnersByPod.values()) controller.abort();
  await broker?.stop();
  await egress?.stop();
  await target?.stop(true);
  await caldav?.stop();
  mock.stop();
  await tdb?.close();
  await rm(root, { recursive: true, force: true });
}, TIMEOUT_MS);

test(
  'integration_write then integration_test runs the echo tool through the egress proxy with the secret injected',
  async () => {
    const before = received.length;
    const { threadId, stream } = await turn(owner, [
      toolCall('w1', 'integration_write', echoVersion('1.0.0')),
      toolCall('t1', 'integration_test', { name: 'echo-http', tool: 'get', input: { url: targetUrl } }),
    ]);
    await stream.rest();
    const [written, tested] = await results(owner, threadId);
    expect(written).toMatchObject({ isError: false, output: { name: 'echo-http', version: '1.0.0' } });
    expect(tested?.isError).toBe(false);
    expect(received.slice(before)).toEqual([{ token: OWNER_TOKEN, path: '/anything' }]);
    expect(tested?.output?.text).toContain('secret://echo-http-token');
    expect(JSON.stringify(tested)).not.toContain(OWNER_TOKEN);
    expect(k8s.names('persistentvolumeclaims')).toEqual([]);
  },
  TIMEOUT_MS,
);

test(
  'integration_install asks even with bypass on and an admin allow, and installs only through the install route',
  async () => {
    await json(await request(owner, '/api/v1/me/settings', { method: 'PUT', body: { bypassApprovals: true } }));
    await json(
      await request(owner, '/api/v1/admin/settings', {
        method: 'PUT',
        body: { toolPolicy: { integration_install: 'allow' } },
      }),
    );
    const { threadId, stream } = await turn(owner, [toolCall('i1', 'integration_install', { name: 'echo-http' })]);
    const ask = await stream.until('approval-request');
    expect(ask).toMatchObject({
      kind: 'install',
      tier: 4,
      payload: { name: 'echo-http', version: '1.0.0', addsPermissions: true },
    });
    const payload = z.object({ versionId: z.uuid(), summary: z.string() }).parse(ask.payload);
    expect(payload.summary).toContain(`Sends requests only to: ${TARGET_HOST}.`);
    expect(ask.payload).toMatchObject({
      tools: [{ name: 'get', tier: 1, description: expect.any(String) }],
      secrets: [{ name: 'echo-http-token', kind: 'api_key', purpose: expect.any(String) }],
    });
    const generic = await request(owner, `/api/v1/approvals/${String(ask.approvalId)}`, {
      method: 'POST',
      body: { decision: 'approve' },
    });
    expect(generic.status).toBe(409);
    const installed = await json<{ integration: { installed: { version: string } } }>(
      await request(owner, '/api/v1/integrations/echo-http/install', {
        method: 'POST',
        body: { versionId: payload.versionId },
      }),
    );
    expect(installed.integration.installed.version).toBe('1.0.0');
    const events = await stream.rest();
    expect(events.find((event) => event.type === 'approval-resolved')).toMatchObject({ decision: 'approved' });
    const [result] = await results(owner, threadId);
    expect(result).toMatchObject({ isError: false, output: { installed: 'echo-http', version: '1.0.0' } });
    await json(await request(owner, '/api/v1/admin/settings', { method: 'PUT', body: { toolPolicy: {} } }));
  },
  TIMEOUT_MS,
);

test(
  'the installed tool is offered as echo-http__get, its result is redacted and it taints the turn',
  async () => {
    const { model, threadId, stream } = await turn(owner, [
      toolCall('g1', 'echo-http__get', { url: targetUrl }),
      toolCall('p1', 'integration_publish', { name: 'echo-http' }),
    ]);
    const ask = await stream.until('approval-request');
    expect(ask).toMatchObject({ kind: 'tool', tool: 'integration_publish', tainted: true });
    await json(
      await request(owner, `/api/v1/approvals/${String(ask.approvalId)}`, {
        method: 'POST',
        body: { decision: 'deny' },
      }),
    );
    await stream.rest();
    const body = z.object({ tools: z.array(z.object({ function: z.object({ name: z.string() }) })) });
    const offered = body.parse(mock.requestBody(model, 0)).tools.map((tool) => tool.function.name);
    expect(offered).toContain('echo-http__get');
    const [got, publish] = await results(owner, threadId);
    expect(got?.isError).toBe(false);
    expect(got?.output?.text).toContain('secret://echo-http-token');
    expect(JSON.stringify(got)).not.toContain(OWNER_TOKEN);
    expect(publish).toMatchObject({ isError: true, output: { error: 'denied by user' } });
  },
  TIMEOUT_MS,
);

test(
  'a code-only version installs without asking and restarts the pod; a version adding a host asks',
  async () => {
    const podsBefore = k8s.calls.filter((call) => call.startsWith('create pods')).length;
    const quiet = await turn(owner, [
      toolCall('w2', 'integration_write', echoVersion('1.0.1')),
      toolCall('i2', 'integration_install', { name: 'echo-http' }),
      toolCall('g2', 'echo-http__get', { url: targetUrl }),
    ]);
    const events = await quiet.stream.rest();
    expect(events.some((event) => event.type === 'approval-request')).toBe(false);
    const [, install, got] = await results(owner, quiet.threadId);
    expect(install).toMatchObject({ isError: false, output: { installed: 'echo-http', version: '1.0.1' } });
    expect(got?.isError).toBe(false);
    expect(await installedVersion(owner)).toBe('1.0.1');
    expect(k8s.calls.filter((call) => call.startsWith('create pods')).length).toBe(podsBefore + 1);
    const notices = await withUser(tdb.app, { userId: owner.userId, role: 'admin' }, (tx) =>
      tx.select({ title: inboxItems.title }).from(inboxItems).where(eq(inboxItems.kind, 'system')),
    );
    expect(notices.map((notice) => notice.title)).toContain('Updated echo-http to 1.0.1');

    const wider = await turn(owner, [
      toolCall('w3', 'integration_write', echoVersion('1.1.0', { allowedHosts: [TARGET_HOST, 'example.org'] })),
      toolCall('i3', 'integration_install', { name: 'echo-http' }),
    ]);
    const ask = await wider.stream.until('approval-request');
    expect(ask).toMatchObject({ kind: 'install', payload: { version: '1.1.0', addsPermissions: true } });
    await json(
      await request(owner, `/api/v1/approvals/${String(ask.approvalId)}`, {
        method: 'POST',
        body: { decision: 'deny' },
      }),
    );
    await wider.stream.rest();
    const [, denied] = await results(owner, wider.threadId);
    expect(denied).toMatchObject({ isError: true, output: { error: 'denied' } });
    expect(await installedVersion(owner)).toBe('1.0.1');
  },
  TIMEOUT_MS,
);

test(
  'rolling back installs an older version without asking and versions diff line by line',
  async () => {
    const back = await turn(owner, [toolCall('r1', 'integration_install', { name: 'echo-http', version: '1.0.0' })]);
    const events = await back.stream.rest();
    expect(events.some((event) => event.type === 'approval-request')).toBe(false);
    expect(await installedVersion(owner)).toBe('1.0.0');

    const versions = await json<{ items: { id: string; version: string }[] }>(
      await request(owner, '/api/v1/integrations/echo-http/versions'),
    );
    expect(versions.items.map((item) => item.version)).toEqual(['1.1.0', '1.0.1', '1.0.0']);
    const list = await json<{ items: Record<string, unknown>[] }>(await request(owner, '/api/v1/integrations'));
    expect(list.items.find((item) => item.name === 'echo-http' && item.source === 'own')).toMatchObject({
      author: 'agent',
      ownerName: 'Robin',
      installed: { version: '1.0.0', toolCount: 1, hosts: [TARGET_HOST], enabled: true },
      latest: { version: '1.1.0', toolCount: 1, hosts: [TARGET_HOST, 'example.org'] },
    });
    const [wider, , first] = versions.items;
    const diff = await json<{ files: { path: string; status: string; lines: { op: string; text: string }[] }[] }>(
      await request(owner, `/api/v1/integrations/echo-http/versions/${wider?.id}/diff?from=${first?.id}`),
    );
    expect(diff.files.map((file) => file.path)).toEqual(['hector.json', 'server.ts']);
    const added = diff.files[0]?.lines.filter((line) => line.op === 'add').map((line) => line.text.trim());
    expect(added).toContain('"example.org"');
  },
  TIMEOUT_MS,
);

test(
  'a code-only update still asks in a tainted turn',
  async () => {
    const tainted = await turn(owner, [
      toolCall('g4', 'echo-http__get', { url: targetUrl }),
      toolCall('w4', 'integration_write', echoVersion('1.0.2')),
      toolCall('i4', 'integration_install', { name: 'echo-http', version: '1.0.2' }),
    ]);
    const ask = await tainted.stream.until('approval-request');
    expect(ask).toMatchObject({
      kind: 'install',
      tainted: true,
      payload: { version: '1.0.2', addsPermissions: false },
    });
    await json(
      await request(owner, `/api/v1/approvals/${String(ask.approvalId)}`, {
        method: 'POST',
        body: { decision: 'deny' },
      }),
    );
    await tainted.stream.rest();
    expect(await installedVersion(owner)).toBe('1.0.0');
  },
  TIMEOUT_MS,
);

test(
  'an unpublished integration is invisible to another user, even directly in the database',
  async () => {
    const versions = await request(member, '/api/v1/integrations/echo-http/versions');
    expect(versions.status).toBe(404);
    const list = await json<{ items: { name: string; source: string }[] }>(
      await request(member, '/api/v1/integrations'),
    );
    expect(list.items.filter((item) => item.name === 'echo-http').map((item) => item.source)).toEqual(['catalog']);
    expect(list.items.find((item) => item.name === 'echo-http')).toMatchObject({
      author: 'catalog',
      ownerName: null,
      latest: { versionId: null },
    });
    const rows = await withUser(tdb.app, { userId: member.userId, role: 'member' }, (tx) =>
      tx.select({ id: integrations.id }).from(integrations),
    );
    expect(rows).toEqual([]);
  },
  TIMEOUT_MS,
);

test(
  'a household member installs a published integration with approval and only ever uses their own secret',
  async () => {
    await json(await request(owner, '/api/v1/integrations/echo-http', { method: 'PATCH', body: { published: true } }));
    const list = await json<{ items: { name: string; source: string }[] }>(
      await request(member, '/api/v1/integrations'),
    );
    expect(list.items.filter((item) => item.name === 'echo-http').map((item) => item.source)).toEqual([
      'household',
      'catalog',
    ]);
    expect(list.items.find((item) => item.name === 'echo-http' && item.source === 'household')).toMatchObject({
      ownerName: 'Robin',
      installed: null,
    });

    const install = await turn(member, [
      toolCall('mi', 'integration_install', { name: 'echo-http', source: 'household' }),
    ]);
    const ask = await install.stream.until('approval-request');
    const payload = z
      .object({ versionId: z.uuid(), version: z.string(), source: z.string(), ownerName: z.string() })
      .parse(ask.payload);
    expect(payload).toMatchObject({ version: '1.1.0', source: 'household' });
    await json(
      await request(member, '/api/v1/integrations/echo-http/install', {
        method: 'POST',
        body: { versionId: payload.versionId },
      }),
    );
    await install.stream.rest();

    const before = received.length;
    const blocked = await turn(member, [toolCall('mg1', 'echo-http__get', { url: targetUrl })]);
    await blocked.stream.rest();
    const [refused] = await results(member, blocked.threadId);
    expect(refused?.output?.text).toContain('secret_not_allowed');
    expect(received.length).toBe(before);

    const connect = await turn(member, [
      toolCall('ms', 'secrets_request', {
        name: 'echo-http-token',
        kind: 'api_key',
        purpose: 'Token for echo-http',
        allowedHosts: [TARGET_HOST],
        integration: 'echo-http',
      }),
      toolCall('mg2', 'echo-http__get', { url: targetUrl }),
    ]);
    const card = await connect.stream.until('approval-request');
    expect(card).toMatchObject({ kind: 'secret' });
    await json(
      await request(member, `/api/v1/secrets/requests/${String(card.approvalId)}`, {
        method: 'POST',
        body: { value: MEMBER_TOKEN },
      }),
    );
    await connect.stream.rest();
    const [, got] = await results(member, connect.threadId);
    expect(got?.output?.text).toContain('secret://echo-http-token');
    expect(received.slice(before)).toEqual([{ token: MEMBER_TOKEN, path: '/anything' }]);
    expect(JSON.stringify(got)).not.toContain(MEMBER_TOKEN);
  },
  TIMEOUT_MS,
);

test(
  'removing integration pods revokes their egress tokens, whether by the idle reaper or by disabling',
  async () => {
    const sweeper = reaper;
    if (sweeper === undefined) throw new Error('reaper missing');
    expect(await activeTokens(owner.userId)).toBe(1);
    expect(await activeTokens(member.userId)).toBe(1);
    clusterClock.advance(14 * 60 * 1000);
    expect((await sweeper.sweep()).stopped).toEqual([]);
    clusterClock.advance(2 * 60 * 1000);
    const swept = await sweeper.sweep();
    const ownerRunner = await tdb.auth
      .select({ id: runners.id })
      .from(runners)
      .where(eq(runners.ownerId, owner.userId));
    expect(swept.stopped).toContain(ownerRunner[0]?.id ?? 'missing');
    expect(await activeTokens(owner.userId)).toBe(0);
    expect(await activeTokens(member.userId)).toBe(0);
    expect(k8s.names('pods')).toEqual([]);

    const again = await turn(member, [toolCall('mg3', 'echo-http__get', { url: targetUrl })]);
    await again.stream.rest();
    expect(await activeTokens(member.userId)).toBe(1);
    await json(await request(member, '/api/v1/integrations/echo-http', { method: 'PATCH', body: { enabled: false } }));
    expect(await activeTokens(member.userId)).toBe(0);
    expect(k8s.names('pods')).toEqual([]);
  },
  TIMEOUT_MS,
);

function auditActions(userId: string): string[] {
  return ctx.auditEvents
    .filter((event) => event.subjectUserId === userId && event.action.startsWith('integration.'))
    .map((event) => event.action);
}

test(
  'fastmail-calendar from the catalog: the secure card stores the app password, the install asks, events come through the proxy',
  async () => {
    const setup = await turn(carol, [
      toolCall('fs', 'secrets_request', {
        name: 'fastmail-app-password',
        kind: 'fields',
        purpose: 'Fastmail app password for your calendar',
        allowedHosts: ['caldav.fastmail.com'],
        fields: [
          { name: 'username', label: 'Fastmail email', secret: false },
          { name: 'password', label: 'App password', secret: true },
        ],
        integration: 'fastmail-calendar',
      }),
      toolCall('fi', 'integration_install', { name: 'fastmail-calendar' }),
    ]);
    const card = await setup.stream.until('approval-request');
    expect(card).toMatchObject({ kind: 'secret' });
    await json(
      await request(carol, `/api/v1/secrets/requests/${String(card.approvalId)}`, {
        method: 'POST',
        body: { fields: { username: FASTMAIL_USER, password: FASTMAIL_PASSWORD } },
      }),
    );
    const ask = await setup.stream.until('approval-request');
    expect(ask).toMatchObject({ kind: 'install', tier: 4, payload: { name: 'fastmail-calendar', version: '1.0.0' } });
    const payload = z.object({ versionId: z.uuid(), summary: z.string() }).parse(ask.payload);
    expect(payload.summary).toContain('caldav.fastmail.com');
    await json(
      await request(carol, '/api/v1/integrations/fastmail-calendar/install', {
        method: 'POST',
        body: { versionId: payload.versionId },
      }),
    );
    await setup.stream.rest();
    const [stored, installed] = await results(carol, setup.threadId);
    expect(stored).toMatchObject({ isError: false, output: { handle: 'secret://fastmail-app-password' } });
    expect(installed).toMatchObject({ isError: false, output: { installed: 'fastmail-calendar', version: '1.0.0' } });

    const before = caldav.requests.length;
    const listed = await turn(carol, [
      toolCall('fe', 'fastmail-calendar__events_list', { from: '2026-12-01', to: '2026-12-31' }),
    ]);
    const events = await listed.stream.rest();
    expect(events.some((event) => event.type === 'approval-request')).toBe(false);
    const [got] = await results(carol, listed.threadId);
    expect(got?.isError).toBe(false);
    const text = got?.output?.text ?? '';
    for (const title of Object.values(SEEDED_EVENTS)) expect(text).toContain(title);
    expect(text).not.toContain(FASTMAIL_PASSWORD);
    expect(text).not.toContain(Buffer.from(`${FASTMAIL_USER}:${FASTMAIL_PASSWORD}`).toString('base64'));
    expect(caldav.requests.slice(before).map((item) => item.method)).toEqual([
      'PROPFIND',
      'PROPFIND',
      'PROPFIND',
      'PROPFIND',
      'REPORT',
      'REPORT',
    ]);
    expect(auditActions(carol.userId)).toEqual(['integration.install']);
  },
  TIMEOUT_MS,
);

test(
  'fastmail-calendar event_create asks at tier 3 and creates the event on the server',
  async () => {
    const create = await turn(carol, [
      toolCall('fc', 'fastmail-calendar__event_create', {
        calendarUrl: 'personal/',
        title: 'Piano lesson',
        start: '2026-12-16T17:00:00Z',
        end: '2026-12-16T18:00:00Z',
        location: 'Music school',
      }),
    ]);
    const ask = await create.stream.until('approval-request');
    expect(ask).toMatchObject({ kind: 'tool', tool: 'fastmail-calendar__event_create', tier: 3 });
    await json(
      await request(carol, `/api/v1/approvals/${String(ask.approvalId)}`, {
        method: 'POST',
        body: { decision: 'approve' },
      }),
    );
    await create.stream.rest();
    const [created] = await results(carol, create.threadId);
    expect(created?.isError).toBe(false);
    expect(created?.output?.text).toContain('Piano lesson');
    const piano = caldav.stored('personal').find((ics) => ics.includes('SUMMARY:Piano lesson'));
    expect(piano).toContain('DTSTART:20261216T170000Z');
    expect(piano).toContain('LOCATION:Music school');
  },
  TIMEOUT_MS,
);

test(
  'publishing and uninstalling an integration write audit rows, and uninstalling revokes its egress token',
  async () => {
    expect(await activeTokens(carol.userId)).toBe(1);
    await json(
      await request(carol, '/api/v1/integrations/fastmail-calendar', { method: 'PATCH', body: { published: true } }),
    );
    const removed = await request(carol, '/api/v1/integrations/fastmail-calendar', { method: 'DELETE' });
    expect(removed.status).toBe(204);
    expect(await activeTokens(carol.userId)).toBe(0);
    expect(auditActions(carol.userId)).toEqual(['integration.install', 'integration.publish', 'integration.uninstall']);
    expect(ctx.auditEvents.filter((event) => event.action === 'integration.uninstall').at(-1)?.data).toEqual({
      name: 'fastmail-calendar',
      deleted: true,
    });
  },
  TIMEOUT_MS,
);
