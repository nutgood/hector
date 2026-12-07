import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { FakeClock } from '@hector/core';
import { eq, users } from '@hector/db';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import type { Hono } from 'hono';
import type { AppEnv } from '../http/env';
import { type TestContext, testApp, testDeps } from '../test-helpers';
import { seedSession, seedUser } from '../test-seed';

const TEST_TIMEOUT_MS = 60_000;

let tdb: TestDatabase;

beforeAll(async () => {
  tdb = await createTestDatabase();
}, TEST_TIMEOUT_MS);

afterAll(async () => {
  await tdb.close();
}, TEST_TIMEOUT_MS);

interface Harness {
  ctx: TestContext;
  app: Hono<AppEnv>;
  userId: string;
  access: string;
}

async function makeActor(role: 'admin' | 'member'): Promise<Harness> {
  const clock = new FakeClock();
  const ctx = testDeps({ clock, db: { app: tdb.app, auth: tdb.auth } });
  const app = testApp(ctx, { peer: '203.0.113.40' });
  const userId = await seedUser(tdb.auth, { role });
  const session = await seedSession(tdb.auth, { userId, now: clock.now() });
  return { ctx, app, userId, access: session.accessToken };
}

function bearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

function jsonBearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}`, 'content-type': 'application/json' };
}

async function errorBody(res: Response): Promise<{ code: string; message: string }> {
  const body = (await res.json()) as { error?: { code?: string; message?: string } };
  return { code: body.error?.code ?? '', message: body.error?.message ?? '' };
}

interface ProviderJson {
  id: string;
  name: string;
  hasApiKey: boolean;
}

async function createProvider(admin: Harness, body: Record<string, unknown>): Promise<ProviderJson> {
  const res = await admin.app.request('/api/v1/admin/providers', {
    method: 'POST',
    headers: jsonBearer(admin.access),
    body: JSON.stringify(body),
  });
  expect(res.status).toBe(201);
  return ((await res.json()) as { provider: ProviderJson }).provider;
}

async function getChain(actor: Harness): Promise<{ status: number; chain: string[] }> {
  const res = await actor.app.request('/api/v1/me/model-chain', { headers: bearer(actor.access) });
  const body = (await res.json()) as { chain?: string[] };
  return { status: res.status, chain: body.chain ?? [] };
}

async function putChain(actor: Harness, chain: unknown): Promise<Response> {
  return actor.app.request('/api/v1/me/model-chain', {
    method: 'PUT',
    headers: jsonBearer(actor.access),
    body: JSON.stringify({ chain }),
  });
}

const adminProvider = {
  enabled: { name: 'Primary', kind: 'openai', models: ['gpt-a', 'gpt-b'], enabled: true },
  disabled: { name: 'Retired', kind: 'anthropic', models: ['claude-x'], enabled: false },
};

let enabledProviderId = '';
let disabledProviderId = '';

beforeAll(async () => {
  const admin = await makeActor('admin');
  enabledProviderId = (await createProvider(admin, adminProvider.enabled)).id;
  disabledProviderId = (await createProvider(admin, adminProvider.disabled)).id;
}, TEST_TIMEOUT_MS);

describe('models list', () => {
  test(
    'lists only the models of enabled providers',
    async () => {
      const member = await makeActor('member');
      const res = await member.app.request('/api/v1/models', { headers: bearer(member.access) });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { items: { id: string; providerName: string; modelId: string }[] };
      expect(body.items).toEqual([
        { id: `${enabledProviderId}/gpt-a`, providerName: 'Primary', modelId: 'gpt-a' },
        { id: `${enabledProviderId}/gpt-b`, providerName: 'Primary', modelId: 'gpt-b' },
      ]);
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'an anonymous caller gets 401',
    async () => {
      const member = await makeActor('member');
      const res = await member.app.request('/api/v1/models');
      expect(res.status).toBe(401);
    },
    TEST_TIMEOUT_MS,
  );
});

describe('model chain', () => {
  test(
    'a user without a stored chain gets an empty list',
    async () => {
      const member = await makeActor('member');
      const got = await getChain(member);
      expect(got).toEqual({ status: 200, chain: [] });
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'a stored chain persists per user and other settings survive',
    async () => {
      const admin = await makeActor('admin');
      const extra = await createProvider(admin, { name: 'Extra', kind: 'openai', models: ['gpt-c'], enabled: true });
      const alice = await makeActor('member');
      const bob = await makeActor('member');
      await tdb.auth
        .update(users)
        .set({ settings: { theme: 'dark' } })
        .where(eq(users.id, bob.userId));

      const stored = await putChain(alice, [`${enabledProviderId}/gpt-a`]);
      expect(stored.status).toBe(200);
      expect(await stored.json()).toEqual({ chain: [`${enabledProviderId}/gpt-a`] });
      expect(await getChain(alice)).toEqual({ status: 200, chain: [`${enabledProviderId}/gpt-a`] });

      expect(await getChain(bob)).toEqual({ status: 200, chain: [] });
      const bobStored = await putChain(bob, [`${enabledProviderId}/gpt-b`, `${extra.id}/gpt-c`]);
      expect(bobStored.status).toBe(200);
      expect(await getChain(bob)).toEqual({
        status: 200,
        chain: [`${enabledProviderId}/gpt-b`, `${extra.id}/gpt-c`],
      });
      expect(await getChain(alice)).toEqual({ status: 200, chain: [`${enabledProviderId}/gpt-a`] });

      const rows = await tdb.auth.select({ settings: users.settings }).from(users).where(eq(users.id, bob.userId));
      expect(rows[0]?.settings).toEqual({
        theme: 'dark',
        modelChain: [`${enabledProviderId}/gpt-b`, `${extra.id}/gpt-c`],
      });
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'entries that are not currently enabled get 400 validation_failed',
    async () => {
      const member = await makeActor('member');
      const cases: [string, string[]][] = [
        ['an unknown provider', [`${crypto.randomUUID()}/gpt-a`]],
        ['a model the provider does not offer', [`${enabledProviderId}/gpt-z`]],
        ['a disabled provider model', [`${disabledProviderId}/claude-x`]],
      ];
      for (const [name, chain] of cases) {
        const res = await putChain(member, chain);
        expect([name, res.status]).toEqual([name, 400]);
        expect([name, (await errorBody(res)).code]).toEqual([name, 'validation_failed']);
      }
      expect(await getChain(member)).toEqual({ status: 200, chain: [] });
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'six entries and malformed ids get 400 validation_failed',
    async () => {
      const member = await makeActor('member');
      const six = Array.from({ length: 6 }, (_, i) => `${enabledProviderId}/gpt-${i % 2 === 0 ? 'a' : 'b'}`);
      const cases: [string, unknown][] = [
        ['six entries', six],
        ['an empty chain', []],
        ['a malformed entry', ['primary/gpt-a']],
        ['an uppercase provider id', [`${enabledProviderId.toUpperCase()}/gpt-a`]],
      ];
      for (const [name, chain] of cases) {
        const res = await putChain(member, chain);
        expect([name, res.status]).toEqual([name, 400]);
        expect([name, (await errorBody(res)).code]).toEqual([name, 'validation_failed']);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
