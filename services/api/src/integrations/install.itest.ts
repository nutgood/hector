import { afterAll, beforeAll, expect, test } from 'bun:test';
import { threads, withUser } from '@hector/db';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import type { IntegrationManifest, StreamEvent } from '@hector/protocol';
import type { UserContext } from '../http/env';
import type { BrokerClient } from '../runners/broker-client';
import type { IntegrationLaunch, IntegrationPods, IntegrationPodTarget } from '../runners/integration-pods';
import { type TestContext, testDeps } from '../test-helpers';
import { seedUser } from '../test-seed';
import { loadInstalledTools } from '../tools/installed-integrations';
import { integrationTools } from '../tools/integrations';
import type { ToolContext } from '../tools/registry';
import type { CatalogEntry } from './catalog';
import { applyInstall, installPayload, resolveTarget } from './install';
import {
  currentInstall,
  ensureOwnIntegration,
  insertVersion,
  setInstallEnabled,
  setPublished,
  upsertInstall,
} from './store';

let tdb: TestDatabase;

beforeAll(async () => {
  tdb = await createTestDatabase();
});

afterAll(async () => {
  await tdb.close();
});

function manifest(name: string, version: string, tier: 1 | 2 | 3 | 4 = 1): IntegrationManifest {
  return {
    name,
    version,
    description: `${name} ${version}`,
    author: 'agent',
    tools: [{ name: 'read', tier, description: 'Read' }],
    allowedHosts: ['api.example.com'],
    secrets: [],
    runtime: { command: 'bun', entry: 'server.ts' },
    runsOn: 'sandbox',
  };
}

interface FakePods extends IntegrationPods {
  stopped: IntegrationPodTarget[];
  ensured: IntegrationLaunch[];
}

function fakePods(): FakePods {
  const stopped: IntegrationPodTarget[] = [];
  const ensured: IntegrationLaunch[] = [];
  return {
    stopped,
    ensured,
    async ensure(launch) {
      ensured.push(launch);
      return 'runner-1';
    },
    async stop(target) {
      stopped.push(target);
    },
  };
}

const answeringBroker: BrokerClient = {
  rpc: async (_runnerId, request) => ({
    v: 1,
    type: 'result',
    id: 'rpc-1',
    ok: true,
    value: { content: [{ type: 'text', text: `called ${request.type}` }] },
  }),
  online: async () => new Set(['runner-1']),
  waitForOnline: async (runnerId) => runnerId === 'runner-1',
};

interface Harness {
  ctx: TestContext;
  pods: FakePods;
}

function harness(catalog: CatalogEntry[] = []): Harness {
  const pods = fakePods();
  return {
    ctx: testDeps({ db: { app: tdb.app, auth: tdb.auth }, integrationPods: pods, broker: answeringBroker, catalog }),
    pods,
  };
}

async function member(): Promise<UserContext> {
  return { userId: await seedUser(tdb.auth, { role: 'member' }), role: 'member' };
}

async function writeVersions(h: Harness, auth: UserContext, name: string, versions: IntegrationManifest[]) {
  return withUser(tdb.app, auth, async (tx) => {
    const integration = await ensureOwnIntegration(tx, auth.userId, name, h.ctx.clock.now());
    for (const item of versions) {
      await insertVersion(tx, {
        integrationId: integration.id,
        manifest: item,
        files: { 'server.ts': item.version },
        createdBy: 'agent',
        now: h.ctx.clock.now(),
      });
    }
    return integration;
  });
}

function toolContext(h: Harness, auth: UserContext, events: StreamEvent[]): ToolContext {
  const controller = new AbortController();
  return {
    deps: h.ctx.deps,
    auth,
    callId: 'call-1',
    threadId: crypto.randomUUID(),
    messageId: crypto.randomUUID(),
    background: null,
    tainted: false,
    signal: controller.signal,
    emit: (event) => {
      events.push(event);
      if (event.type === 'approval-request') controller.abort();
    },
    secretsChanged: () => undefined,
  };
}

function tool(name: string) {
  const found = integrationTools.find((candidate) => candidate.spec.name === name);
  if (found === undefined) throw new Error(`${name} missing`);
  return found;
}

async function installedOf(auth: UserContext, integrationId: string) {
  const row = await withUser(tdb.app, auth, (tx) => currentInstall(tx, auth.userId, integrationId));
  return row === null ? null : { version: row.version.version, enabled: row.enabled };
}

test('a code-only update asks instead of silently re-enabling a disabled integration', async () => {
  const h = harness();
  const auth = await member();
  const integration = await writeVersions(h, auth, 'notes', [manifest('notes', '1.0.0'), manifest('notes', '1.0.1')]);
  const first = await resolveTarget(h.ctx.deps, auth, 'notes', { version: '1.0.0' });
  if (first === null) throw new Error('target missing');
  await applyInstall(h.ctx.deps, auth, first, { enable: true });
  await withUser(tdb.app, auth, (tx) => setInstallEnabled(tx, auth.userId, integration.id, false));

  const events: StreamEvent[] = [];
  const [thread] = await withUser(tdb.app, auth, (tx) =>
    tx.insert(threads).values({ userId: auth.userId }).returning({ id: threads.id }),
  );
  if (thread === undefined) throw new Error('thread insert failed');
  const result = await tool('integration_install').execute(
    { ...toolContext(h, auth, events), threadId: thread.id },
    {
      name: 'notes',
      version: '1.0.1',
    },
  );

  expect(events.map((event) => event.type)).toContain('approval-request');
  expect(result).toMatchObject({ isError: true, output: { error: 'cancelled' } });
  expect(await installedOf(auth, integration.id)).toEqual({ version: '1.0.0', enabled: false });
});

test('upserting an install keeps a disabled install disabled unless asked to enable it', async () => {
  const h = harness();
  const auth = await member();
  const integration = await writeVersions(h, auth, 'notes', [
    manifest('notes', '1.0.0'),
    manifest('notes', '1.0.1'),
    manifest('notes', '1.0.2'),
  ]);
  const target = async (version: string) => {
    const found = await resolveTarget(h.ctx.deps, auth, 'notes', { version });
    if (found === null) throw new Error('target missing');
    return found;
  };
  await applyInstall(h.ctx.deps, auth, await target('1.0.0'), { enable: true });
  await withUser(tdb.app, auth, (tx) => setInstallEnabled(tx, auth.userId, integration.id, false));
  const quiet = await target('1.0.1');
  await withUser(tdb.app, auth, (tx) =>
    upsertInstall(tx, {
      userId: auth.userId,
      integrationId: integration.id,
      versionId: quiet.version.id,
      now: h.ctx.clock.now(),
      enable: false,
    }),
  );
  expect(await installedOf(auth, integration.id)).toEqual({ version: '1.0.1', enabled: false });
  await applyInstall(h.ctx.deps, auth, await target('1.0.2'), { enable: true });
  expect(await installedOf(auth, integration.id)).toEqual({ version: '1.0.2', enabled: true });
});

test('a version change stops the pod and a draft test pod is stopped after the call', async () => {
  const h = harness();
  const auth = await member();
  const integration = await writeVersions(h, auth, 'notes', [manifest('notes', '1.0.0'), manifest('notes', '1.1.0')]);
  const first = await resolveTarget(h.ctx.deps, auth, 'notes', { version: '1.0.0' });
  if (first === null) throw new Error('target missing');

  await applyInstall(h.ctx.deps, auth, first, { enable: true });
  expect(h.pods.stopped.map((stop) => stop.integrationId)).toEqual([integration.id]);
  await applyInstall(h.ctx.deps, auth, first, { enable: true });
  expect(h.pods.stopped).toHaveLength(1);

  const installed = await tool('integration_test').execute(toolContext(h, auth, []), {
    name: 'notes',
    version: '1.0.0',
    tool: 'read',
  });
  expect(installed.isError).toBe(false);
  expect(h.pods.stopped).toHaveLength(1);

  const draft = await tool('integration_test').execute(toolContext(h, auth, []), {
    name: 'notes',
    version: '1.1.0',
    tool: 'read',
  });
  expect(draft.isError).toBe(false);
  expect(h.pods.ensured.map((launch) => launch.manifest.version)).toEqual(['1.0.0', '1.1.0']);
  expect(h.pods.stopped).toHaveLength(2);

  const rollbackTarget = await resolveTarget(h.ctx.deps, auth, 'notes', { version: '1.1.0' });
  if (rollbackTarget === null) throw new Error('target missing');
  await applyInstall(h.ctx.deps, auth, rollbackTarget, { enable: true });
  await applyInstall(h.ctx.deps, auth, first, { enable: true });
  expect(h.pods.stopped).toHaveLength(4);
});

test('names resolve own, then catalog, then household, and both show up in search', async () => {
  const catalogEntry: CatalogEntry = { manifest: manifest('calendar', '2.0.0'), files: { 'server.ts': 'catalog' } };
  const h = harness([catalogEntry]);
  const owner = await member();
  const reader = await member();
  const published = await writeVersions(h, owner, 'calendar', [manifest('calendar', '9.0.0', 4)]);
  await withUser(tdb.app, owner, (tx) => setPublished(tx, owner.userId, published.id, true));

  const search = await tool('integration_search').execute(toolContext(h, reader, []), { query: 'calendar' });
  const hits = (search.output as { integrations: { name: string; source: string; version: string }[] }).integrations;
  expect(hits.map((hit) => [hit.source, hit.version]).sort()).toEqual([
    ['catalog', '2.0.0'],
    ['household', '9.0.0'],
  ]);

  const household = await resolveTarget(h.ctx.deps, reader, 'calendar', {}, 'household');
  expect(household).toMatchObject({ source: 'household', version: { version: '9.0.0' } });
  if (household === null) throw new Error('household target missing');
  const card = installPayload(household, null);
  expect(card).toMatchObject({ source: 'household', addsPermissions: true });
  expect(card.ownerName).toEqual(expect.any(String));

  const resolved = await resolveTarget(h.ctx.deps, reader, 'calendar');
  expect(resolved).toMatchObject({ source: 'catalog', version: { version: '2.0.0' } });
  expect(resolved?.integration.ownerId).toBe(reader.userId);
  if (resolved === null) throw new Error('catalog target missing');
  expect(installPayload(resolved, null)).toMatchObject({ source: 'catalog', ownerName: null });

  const own = await resolveTarget(h.ctx.deps, reader, 'calendar');
  expect(own).toMatchObject({ source: 'own', version: { version: '2.0.0' } });
});

test('an installed tool whose tier rose since the turn started refuses with tool_changed', async () => {
  const h = harness();
  const auth = await member();
  const integration = await writeVersions(h, auth, 'notes', [
    manifest('notes', '1.0.0', 1),
    manifest('notes', '1.0.1', 3),
  ]);
  const first = await resolveTarget(h.ctx.deps, auth, 'notes', { version: '1.0.0' });
  const raised = await resolveTarget(h.ctx.deps, auth, 'notes', { version: '1.0.1' });
  if (first === null || raised === null) throw new Error('target missing');
  await applyInstall(h.ctx.deps, auth, first, { enable: true });
  const [read] = await loadInstalledTools(h.ctx.deps, auth);
  if (read === undefined) throw new Error('installed tool missing');
  expect(read.tier).toBe(1);

  await applyInstall(h.ctx.deps, auth, raised, { enable: true });
  expect(await read.execute(toolContext(h, auth, []), {})).toMatchObject({
    isError: true,
    output: { error: 'tool_changed' },
  });
  expect(h.pods.ensured).toEqual([]);
  expect(await installedOf(auth, integration.id)).toEqual({ version: '1.0.1', enabled: true });
});
