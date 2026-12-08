import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { eq, providers, tryAdvisorySessionLock } from '@hector/db';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import { testDeps } from '../test-helpers';
import { refreshAutoModels } from './refresh';

const TEST_TIMEOUT_MS = 60_000;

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
  setFailing(status: number): void;
  requests(): number;
  stop(): void;
}

function startFakeProvider(): FakeProvider {
  let ids: string[] = [];
  let failing: number | null = null;
  let requests = 0;
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: (request) => {
      requests += 1;
      const { pathname } = new URL(request.url);
      if (request.method === 'GET' && pathname === '/v1/models') {
        if (failing !== null) {
          return new Response('provider internals', { status: failing });
        }
        return Response.json({ object: 'list', data: ids.map((id) => ({ id, object: 'model' })) });
      }
      return new Response('not found', { status: 404 });
    },
  });
  return {
    baseUrl: `http://127.0.0.1:${server.port}`,
    setList: (next) => {
      failing = null;
      ids = next;
    },
    setFailing: (status) => {
      failing = status;
    },
    requests: () => requests,
    stop: () => {
      server.stop(true);
    },
  };
}

async function storedModels(id: string): Promise<string[]> {
  const rows = await tdb.auth.select({ models: providers.models }).from(providers).where(eq(providers.id, id));
  return rows[0]?.models ?? [];
}

interface InsertProvider {
  name: string;
  baseUrl: string | null;
  kind: string;
  models: string[];
  enabled: boolean;
  modelsAuto: boolean;
}

async function insertProvider(row: InsertProvider): Promise<string> {
  const rows = await tdb.auth
    .insert(providers)
    .values({
      name: row.name,
      kind: row.kind,
      baseUrl: row.baseUrl,
      models: row.models,
      enabled: row.enabled,
      modelsAuto: row.modelsAuto,
    })
    .returning({ id: providers.id });
  const inserted = rows[0];
  if (inserted === undefined) {
    throw new Error('provider insert returned no row');
  }
  return inserted.id;
}

describe('tryAdvisorySessionLock', () => {
  test(
    'the same key is exclusive across connections and reacquirable after release',
    async () => {
      const key = `hector-test-lock-${crypto.randomUUID()}`;
      const first = await tryAdvisorySessionLock(tdb.auth, key);
      if (first === null) {
        throw new Error('expected to acquire the lock');
      }
      const second = await tryAdvisorySessionLock(tdb.auth, key);
      expect(second).toBeNull();
      await first.release();
      const third = await tryAdvisorySessionLock(tdb.auth, key);
      if (third === null) {
        throw new Error('expected to reacquire after release');
      }
      await third.release();
    },
    TEST_TIMEOUT_MS,
  );
});

describe('refreshAutoModels', () => {
  test(
    're-probes enabled auto providers, keeps the last good list on failure and audits only changes',
    async () => {
      const fake = startFakeProvider();
      const ctx = testDeps({ db: { app: tdb.app, auth: tdb.auth } });
      try {
        fake.setList(['m-b', 'm-a']);
        const auto = await insertProvider({
          name: 'SweepAuto',
          kind: 'openai_compatible',
          baseUrl: `${fake.baseUrl}/v1`,
          models: ['stale'],
          enabled: true,
          modelsAuto: true,
        });
        const manual = await insertProvider({
          name: 'SweepManual',
          kind: 'openai_compatible',
          baseUrl: `${fake.baseUrl}/v1`,
          models: ['keep-me'],
          enabled: true,
          modelsAuto: false,
        });
        const disabled = await insertProvider({
          name: 'SweepDisabled',
          kind: 'openai_compatible',
          baseUrl: `${fake.baseUrl}/v1`,
          models: ['skip-me'],
          enabled: false,
          modelsAuto: true,
        });

        await refreshAutoModels(ctx.deps);
        expect(await storedModels(auto)).toEqual(['m-a', 'm-b']);
        expect(await storedModels(manual)).toEqual(['keep-me']);
        expect(await storedModels(disabled)).toEqual(['skip-me']);
        const audits = ctx.auditEvents.filter((event) => event.action === 'provider.models_refreshed');
        expect(audits.length).toBe(1);
        expect(audits[0]?.data).toEqual({ providerId: auto, added: ['m-a', 'm-b'], removed: ['stale'] });
        expect(audits[0]?.actorUserId).toBeNull();

        const before = fake.requests();
        await refreshAutoModels(ctx.deps);
        expect(fake.requests() - before).toBe(1);
        expect(ctx.auditEvents.filter((event) => event.action === 'provider.models_refreshed').length).toBe(1);

        fake.setFailing(503);
        await refreshAutoModels(ctx.deps);
        expect(await storedModels(auto)).toEqual(['m-a', 'm-b']);
        expect(ctx.auditEvents.filter((event) => event.action === 'provider.models_refreshed').length).toBe(1);
      } finally {
        fake.stop();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
