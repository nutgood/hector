import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeClock, open } from '@hector/core';
import { eq, providers } from '@hector/db';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import { ProvidersFile } from '@hector/protocol';
import type { Hono } from 'hono';
import type { AppEnv } from '../http/env';
import { DEFAULT_MODEL_CHAIN_KEY, readDefaultModelChain, writeSetting } from '../settings/instance';
import { type TestContext, testApp, testDeps } from '../test-helpers';
import { seedSession, seedUser } from '../test-seed';
import { ProvidersSyncError, readProvidersFile, syncProviders } from './config-sync';

const TEST_TIMEOUT_MS = 60_000;
const apiKey = 'sk-cfg-V2hLZmFrZUtleUZvclRlc3RpbmdPbmx5';

let tdb: TestDatabase;

beforeAll(async () => {
  tdb = await createTestDatabase();
}, TEST_TIMEOUT_MS);

afterAll(async () => {
  await tdb.close();
}, TEST_TIMEOUT_MS);

interface FakeProvider {
  baseUrl: string;
  setList(ids: string[]): void;
  requests(): number;
  stop(): void;
}

function startFakeProvider(): FakeProvider {
  let ids: string[] = [];
  let requests = 0;
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: (request) => {
      requests += 1;
      const { pathname } = new URL(request.url);
      if (request.method === 'GET' && pathname === '/v1/models') {
        return Response.json({ object: 'list', data: ids.map((id) => ({ id, object: 'model' })) });
      }
      return new Response('not found', { status: 404 });
    },
  });
  return {
    baseUrl: `http://127.0.0.1:${server.port}`,
    setList: (next) => {
      ids = next;
    },
    requests: () => requests,
    stop: () => {
      server.stop(true);
    },
  };
}

function file(value: unknown): ProvidersFile {
  return ProvidersFile.parse(value);
}

function testCtx(): TestContext {
  return testDeps({ db: { app: tdb.app, auth: tdb.auth } });
}

async function providerRow(name: string): Promise<
  | {
      id: string;
      name: string;
      kind: string;
      baseUrl: string | null;
      apiKeyEnc: Uint8Array | null;
      models: string[];
      enabled: boolean;
      modelsAuto: boolean;
      source: string;
    }
  | undefined
> {
  const rows = await tdb.auth
    .select({
      id: providers.id,
      name: providers.name,
      kind: providers.kind,
      baseUrl: providers.baseUrl,
      apiKeyEnc: providers.apiKeyEnc,
      models: providers.models,
      enabled: providers.enabled,
      modelsAuto: providers.modelsAuto,
      source: providers.source,
    })
    .from(providers)
    .where(eq(providers.name, name));
  return rows[0];
}

async function storedChain(): Promise<string[]> {
  return tdb.auth.transaction((tx) => readDefaultModelChain(tx));
}

function syncedEvents(ctx: TestContext): TestContext['auditEvents'] {
  return ctx.auditEvents.filter((event) => event.action === 'provider.config_synced');
}

async function clearConfigProviders(): Promise<void> {
  await tdb.auth.delete(providers).where(eq(providers.source, 'config'));
}

describe('syncProviders', () => {
  test(
    'the first sync creates config providers, seals keys, probes auto entries and writes the default chain',
    async () => {
      const fake = startFakeProvider();
      const ctx = testCtx();
      try {
        fake.setList(['m-b', 'm-a']);
        const result = await syncProviders(
          ctx.deps,
          file({
            providers: [
              { name: 'CfgSealed', kind: 'openai', apiKey, models: ['m1'], enabled: true },
              { name: 'CfgAuto', kind: 'openai_compatible', baseUrl: `${fake.baseUrl}/v1`, models: 'auto' },
            ],
            defaultChain: ['CfgSealed/m1', 'CfgAuto/m-a'],
          }),
        );
        expect(result).toEqual({ created: ['CfgSealed', 'CfgAuto'], updated: [], deleted: [] });

        const sealed = await providerRow('CfgSealed');
        const auto = await providerRow('CfgAuto');
        if (sealed === undefined || auto === undefined) {
          throw new Error('the sync stored no providers');
        }
        expect(sealed.source).toBe('config');
        expect(sealed.models).toEqual(['m1']);
        expect(sealed.modelsAuto).toBe(false);
        if (sealed.apiKeyEnc === null) {
          throw new Error('expected a sealed key');
        }
        expect(Buffer.from(sealed.apiKeyEnc).includes(Buffer.from(apiKey))).toBe(false);
        expect(await open(sealed.apiKeyEnc, ctx.deps.secretKey)).toBe(apiKey);

        expect(auto.source).toBe('config');
        expect(auto.modelsAuto).toBe(true);
        expect(auto.models).toEqual(['m-a', 'm-b']);
        expect(fake.requests()).toBe(1);

        expect(await storedChain()).toEqual([`${sealed.id}/m1`, `${auto.id}/m-a`]);

        const synced = syncedEvents(ctx);
        expect(synced.length).toBe(1);
        expect(synced[0]?.data).toEqual({ created: ['CfgSealed', 'CfgAuto'], updated: [], deleted: [] });
        expect(synced[0]?.actorUserId).toBeNull();
        const refreshed = ctx.auditEvents.filter((event) => event.action === 'provider.models_refreshed');
        expect(refreshed.length).toBe(1);
        expect(refreshed[0]?.data).toEqual({ providerId: auto.id, added: ['m-a', 'm-b'], removed: [] });

        expect(ctx.logs.join('\n')).not.toContain(apiKey);
        expect(JSON.stringify(ctx.auditEvents)).not.toContain(apiKey);
      } finally {
        fake.stop();
      }
    },
    TEST_TIMEOUT_MS,
  );

  test(
    're-syncing the same file changes nothing, probes nothing and writes no audit',
    async () => {
      const fake = startFakeProvider();
      const ctx = testCtx();
      try {
        fake.setList(['m-a', 'm-b']);
        await clearConfigProviders();
        const declared = file({
          providers: [
            { name: 'CfgStable', kind: 'openai', apiKey, models: ['x'] },
            { name: 'CfgStableAuto', kind: 'openai_compatible', baseUrl: `${fake.baseUrl}/v1`, models: 'auto' },
          ],
          defaultChain: ['CfgStable/x'],
        });
        await syncProviders(ctx.deps, declared);
        expect(syncedEvents(ctx).length).toBe(1);
        expect(fake.requests()).toBe(1);

        const again = await syncProviders(ctx.deps, declared);
        expect(again).toEqual({ created: [], updated: [], deleted: [] });
        expect(syncedEvents(ctx).length).toBe(1);
        expect(fake.requests()).toBe(1);
        expect((await providerRow('CfgStable'))?.models).toEqual(['x']);
        expect((await providerRow('CfgStableAuto'))?.models).toEqual(['m-a', 'm-b']);
      } finally {
        fake.stop();
      }
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'renaming an entry creates the new provider and deletes the old config one',
    async () => {
      const ctx = testCtx();
      await clearConfigProviders();
      await syncProviders(ctx.deps, file({ providers: [{ name: 'CfgOld', kind: 'openai', models: ['m'] }] }));
      const result = await syncProviders(
        ctx.deps,
        file({ providers: [{ name: 'CfgNew', kind: 'openai', models: ['m'] }] }),
      );
      expect(result).toEqual({ created: ['CfgNew'], updated: [], deleted: ['CfgOld'] });
      expect(await providerRow('CfgOld')).toBeUndefined();
      expect((await providerRow('CfgNew'))?.source).toBe('config');
      const synced = syncedEvents(ctx);
      expect(synced.length).toBe(2);
      expect(synced[1]?.data).toEqual({ created: ['CfgNew'], updated: [], deleted: ['CfgOld'] });
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'a ui provider with the same name is adopted with its id kept',
    async () => {
      const ctx = testCtx();
      await clearConfigProviders();
      const inserted = await tdb.auth
        .insert(providers)
        .values({ name: 'Adopted', kind: 'openai', models: ['keep'], enabled: true })
        .returning({ id: providers.id });
      const uiId = inserted[0]?.id;
      if (uiId === undefined) {
        throw new Error('provider insert returned no row');
      }

      const result = await syncProviders(
        ctx.deps,
        file({ providers: [{ name: 'Adopted', kind: 'openai', models: ['keep'] }] }),
      );
      expect(result).toEqual({ created: [], updated: ['Adopted'], deleted: [] });
      const row = await providerRow('Adopted');
      expect(row?.id).toBe(uiId);
      expect(row?.source).toBe('config');
      expect(syncedEvents(ctx)[0]?.data).toEqual({ created: [], updated: ['Adopted'], deleted: [] });
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'a default chain with an unknown name or model fails the sync and keeps the previous state',
    async () => {
      const ctx = testCtx();
      const inserted = await tdb.auth
        .insert(providers)
        .values({ name: 'ChainManual', kind: 'openai', models: ['real'], enabled: true })
        .returning({ id: providers.id });
      const manualId = inserted[0]?.id;
      if (manualId === undefined) {
        throw new Error('provider insert returned no row');
      }
      const previous = [`${manualId}/real`];
      await tdb.auth.transaction((tx) => writeSetting(tx, DEFAULT_MODEL_CHAIN_KEY, previous, new Date()));

      const cases: [string, unknown][] = [
        ['an unknown provider name', ['Ghost/m']],
        ['a model the provider does not declare', ['ChainManual/nope']],
      ];
      for (const [name, chain] of cases) {
        let error: unknown;
        try {
          await syncProviders(
            ctx.deps,
            file({
              providers: [
                { name: 'ChainManual', kind: 'openai', models: ['real'] },
                { name: 'CfgRollback', kind: 'openai', models: ['m'] },
              ],
              defaultChain: chain,
            }),
          );
        } catch (err) {
          error = err;
        }
        expect([name, error instanceof ProvidersSyncError]).toEqual([name, true]);
        expect((error as Error).message).toContain('unresolvable');
        expect(await storedChain()).toEqual(previous);
        expect((await providerRow('ChainManual'))?.source).toBe('ui');
        expect(await providerRow('CfgRollback')).toBeUndefined();
      }
      expect(syncedEvents(ctx).length).toBe(0);
    },
    TEST_TIMEOUT_MS,
  );
});

interface Harness {
  ctx: TestContext;
  app: Hono<AppEnv>;
  access: string;
}

async function makeAdmin(): Promise<Harness> {
  const clock = new FakeClock();
  const ctx = testDeps({ clock, db: { app: tdb.app, auth: tdb.auth } });
  const app = testApp(ctx, { peer: '203.0.113.40' });
  const userId = await seedUser(tdb.auth, { role: 'admin' });
  const session = await seedSession(tdb.auth, { userId, now: clock.now() });
  return { ctx, app, access: session.accessToken };
}

describe('routes guard config providers', () => {
  test(
    'PATCH and DELETE return 409 provider_managed while refresh stays allowed',
    async () => {
      const fake = startFakeProvider();
      const admin = await makeAdmin();
      try {
        fake.setList(['r-2', 'r-1']);
        await syncProviders(
          admin.ctx.deps,
          file({
            providers: [{ name: 'CfgRoute', kind: 'openai_compatible', baseUrl: `${fake.baseUrl}/v1`, models: 'auto' }],
          }),
        );
        const row = await providerRow('CfgRoute');
        if (row === undefined) {
          throw new Error('the config provider is missing');
        }
        const idPath = `/api/v1/admin/providers/${row.id}`;

        const patched = await admin.app.request(idPath, {
          method: 'PATCH',
          headers: { Authorization: `Bearer ${admin.access}`, 'content-type': 'application/json' },
          body: JSON.stringify({ enabled: false }),
        });
        expect(patched.status).toBe(409);
        expect(((await patched.json()) as { error: { code: string } }).error.code).toBe('provider_managed');

        const deleted = await admin.app.request(idPath, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${admin.access}` },
        });
        expect(deleted.status).toBe(409);
        expect(((await deleted.json()) as { error: { code: string } }).error.code).toBe('provider_managed');

        const refreshed = await admin.app.request(`${idPath}/refresh`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${admin.access}` },
        });
        expect(refreshed.status).toBe(200);
        const body = (await refreshed.json()) as { provider: { source: string; models: string[] } };
        expect(body.provider.source).toBe('config');
        expect(body.provider.models).toEqual(['r-1', 'r-2']);

        expect((await providerRow('CfgRoute'))?.enabled).toBe(true);
      } finally {
        fake.stop();
      }
    },
    TEST_TIMEOUT_MS,
  );
});

describe('readProvidersFile', () => {
  test(
    'errors name the path, never echo the file contents, and a valid file parses with defaults',
    async () => {
      const dir = await mkdtemp(join(tmpdir(), 'hector-providers-'));

      let error: unknown;
      try {
        await readProvidersFile(join(dir, 'missing.json'));
      } catch (err) {
        error = err;
      }
      expect((error as Error).message).toContain(`${dir}/missing.json`);

      const badJson = join(dir, 'bad.json');
      await writeFile(badJson, '{ not json');
      try {
        error = undefined;
        await readProvidersFile(badJson);
      } catch (err) {
        error = err;
      }
      expect((error as Error).message).toContain(badJson);
      expect((error as Error).message).toContain('not valid JSON');

      const badSchema = join(dir, 'schema.json');
      const secretValue = 'sk-never-echo-me';
      await writeFile(
        badSchema,
        JSON.stringify({ providers: [{ name: 'x', kind: 'openai', models: [], apiKey: secretValue }] }),
      );
      try {
        error = undefined;
        await readProvidersFile(badSchema);
      } catch (err) {
        error = err;
      }
      const message = (error as Error).message;
      expect(message).toContain(badSchema);
      expect(message).toContain('is invalid');
      expect(message).not.toContain(secretValue);

      const good = join(dir, 'good.json');
      await writeFile(
        good,
        JSON.stringify({
          providers: [{ name: 'omlx', kind: 'openai_compatible', baseUrl: 'http://omlx.svc:8000/v1', models: 'auto' }],
          defaultChain: ['omlx/qwen'],
        }),
      );
      const parsed = await readProvidersFile(good);
      expect(parsed.providers[0]?.enabled).toBe(true);
      expect(parsed.defaultChain).toEqual(['omlx/qwen']);
    },
    TEST_TIMEOUT_MS,
  );
});
