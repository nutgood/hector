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
let extraProviderId = '';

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
      extraProviderId = extra.id;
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

const implicitChain = () => [`${enabledProviderId}/gpt-a`, `${enabledProviderId}/gpt-b`, `${extraProviderId}/gpt-c`];

async function getModels(actor: Harness): Promise<{ items: unknown[]; defaultChain: string[] }> {
  const res = await actor.app.request('/api/v1/models', { headers: bearer(actor.access) });
  expect(res.status).toBe(200);
  return (await res.json()) as { items: unknown[]; defaultChain: string[] };
}

async function getAdminSettings(admin: Harness): Promise<{ status: number; defaultModelChain: string[] }> {
  const res = await admin.app.request('/api/v1/admin/settings', { headers: bearer(admin.access) });
  const body = (await res.json()) as { defaultModelChain?: string[] };
  return { status: res.status, defaultModelChain: body.defaultModelChain ?? [] };
}

async function putAdminSettings(admin: Harness, body: unknown): Promise<Response> {
  return admin.app.request('/api/v1/admin/settings', {
    method: 'PUT',
    headers: jsonBearer(admin.access),
    body: JSON.stringify(body),
  });
}

describe('admin default model chain', () => {
  test(
    'with no setting stored the models list resolves the implicit chain',
    async () => {
      const member = await makeActor('member');
      const admin = await makeActor('admin');
      expect(await getAdminSettings(admin)).toEqual({ status: 200, defaultModelChain: [] });
      expect((await getModels(member)).defaultChain).toEqual(implicitChain());
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'a stored default chain replaces the implicit one for every user',
    async () => {
      const admin = await makeActor('admin');
      const stored = await putAdminSettings(admin, { defaultModelChain: [`${extraProviderId}/gpt-c`] });
      expect(stored.status).toBe(200);
      expect(((await stored.json()) as { defaultModelChain: string[] }).defaultModelChain).toEqual([
        `${extraProviderId}/gpt-c`,
      ]);
      expect(await getAdminSettings(admin)).toEqual({ status: 200, defaultModelChain: [`${extraProviderId}/gpt-c`] });
      expect((await getModels(await makeActor('member'))).defaultChain).toEqual([`${extraProviderId}/gpt-c`]);
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'entries that are not currently enabled and malformed or oversized chains get 400',
    async () => {
      const admin = await makeActor('admin');
      const six = Array.from({ length: 6 }, (_, i) => `${enabledProviderId}/gpt-${i % 2 === 0 ? 'a' : 'b'}`);
      const cases: [string, unknown][] = [
        ['an unknown provider', [`${crypto.randomUUID()}/gpt-a`]],
        ['a model the provider does not offer', [`${enabledProviderId}/gpt-z`]],
        ['a disabled provider model', [`${disabledProviderId}/claude-x`]],
        ['a malformed entry', ['primary/gpt-a']],
        ['six entries', six],
      ];
      for (const [name, chain] of cases) {
        const res = await putAdminSettings(admin, { defaultModelChain: chain });
        expect([name, res.status]).toEqual([name, 400]);
        expect([name, (await errorBody(res)).code]).toEqual([name, 'validation_failed']);
      }
      expect(await getAdminSettings(admin)).toEqual({ status: 200, defaultModelChain: [`${extraProviderId}/gpt-c`] });
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'an empty chain clears the setting and the implicit chain returns',
    async () => {
      const admin = await makeActor('admin');
      const cleared = await putAdminSettings(admin, { defaultModelChain: [] });
      expect(cleared.status).toBe(200);
      expect(((await cleared.json()) as { defaultModelChain: string[] }).defaultModelChain).toEqual([]);
      expect((await getModels(await makeActor('member'))).defaultChain).toEqual(implicitChain());
    },
    TEST_TIMEOUT_MS,
  );
});
