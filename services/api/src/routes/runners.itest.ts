import { afterAll, beforeAll, expect, test } from 'bun:test';
import { FakeClock } from '@hector/core';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import type { Hono } from 'hono';
import type { AppEnv } from '../http/env';
import type { SandboxManager } from '../runners/sandbox';
import { testApp, testDeps } from '../test-helpers';
import { seedSession, seedUser } from '../test-seed';

const TEST_TIMEOUT_MS = 60_000;

let tdb: TestDatabase;

beforeAll(async () => {
  tdb = await createTestDatabase();
}, TEST_TIMEOUT_MS);

afterAll(async () => {
  await tdb.close();
}, TEST_TIMEOUT_MS);

function fakeSandbox(): SandboxManager {
  return {
    async bind() {
      return crypto.randomUUID();
    },
    async ensureRunning() {},
    async destroyForThread() {},
    async stopPod() {},
  };
}

async function makeActor(sandbox?: SandboxManager): Promise<{ app: Hono<AppEnv>; access: string }> {
  const clock = new FakeClock();
  const ctx = testDeps({ clock, db: { app: tdb.app, auth: tdb.auth }, sandbox });
  const app = testApp(ctx, { peer: '203.0.113.41' });
  const userId = await seedUser(tdb.auth, { role: 'member' });
  const session = await seedSession(tdb.auth, { userId, now: clock.now() });
  return { app, access: session.accessToken };
}

function bearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

interface RunnerListBody {
  items: unknown[];
  sandboxEnabled: boolean;
}

async function listRunnersBody(app: Hono<AppEnv>, access: string): Promise<RunnerListBody> {
  const res = await app.request('/api/v1/runners', { headers: bearer(access) });
  expect(res.status).toBe(200);
  return (await res.json()) as RunnerListBody;
}

test('runner list reports sandboxEnabled false without a sandbox manager', async () => {
  const actor = await makeActor();
  const body = await listRunnersBody(actor.app, actor.access);
  expect(body.items).toEqual([]);
  expect(body.sandboxEnabled).toBe(false);
});

test('runner list reports sandboxEnabled true with a sandbox manager', async () => {
  const actor = await makeActor(fakeSandbox());
  const body = await listRunnersBody(actor.app, actor.access);
  expect(body.items).toEqual([]);
  expect(body.sandboxEnabled).toBe(true);
});
