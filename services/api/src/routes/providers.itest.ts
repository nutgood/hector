import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { FakeClock, importSecretKey, open } from '@hector/core';
import { eq, providers, users, withUser } from '@hector/db';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import type { Hono } from 'hono';
import { loadProviderConfigs } from '../chat/providers';
import type { AppEnv } from '../http/env';
import { type TestContext, testApp, testDeps } from '../test-helpers';
import { seedSession, seedUser } from '../test-seed';

const TEST_TIMEOUT_MS = 60_000;
const apiKey = 'sk-proj-V2hLZmFrZUtleUZvclRlc3RpbmdPbmx5';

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

function errorCode(err: unknown): string | undefined {
  if (typeof err !== 'object' || err === null) {
    return undefined;
  }
  const withCode = err as { code?: unknown; cause?: unknown };
  if (typeof withCode.code === 'string') {
    return withCode.code;
  }
  return errorCode(withCode.cause);
}

async function expectPgError(query: PromiseLike<unknown>, code: string): Promise<void> {
  let error: unknown;
  try {
    await query;
  } catch (err) {
    error = err;
  }
  if (error === undefined) {
    throw new Error(`expected Postgres error ${code}, but the query succeeded`);
  }
  expect(errorCode(error)).toBe(code);
}

interface ProviderJson {
  id: string;
  name: string;
  kind: string;
  baseUrl: string | null;
  models: string[];
  enabled: boolean;
  hasApiKey: boolean;
  createdAt: string;
}

async function createProvider(
  admin: Harness,
  body: Record<string, unknown>,
): Promise<{ res: Response; text: string; provider: ProviderJson }> {
  const res = await admin.app.request('/api/v1/admin/providers', {
    method: 'POST',
    headers: jsonBearer(admin.access),
    body: JSON.stringify(body),
  });
  const text = await res.text();
  const parsed = JSON.parse(text) as { provider: ProviderJson };
  return { res, text, provider: parsed.provider };
}

async function patchProvider(
  admin: Harness,
  id: string,
  body: Record<string, unknown>,
): Promise<{ res: Response; text: string }> {
  const res = await admin.app.request(`/api/v1/admin/providers/${id}`, {
    method: 'PATCH',
    headers: jsonBearer(admin.access),
    body: JSON.stringify(body),
  });
  return { res, text: await res.text() };
}

async function storedKeyEnc(id: string): Promise<Uint8Array | null> {
  const rows = await tdb.auth.select({ apiKeyEnc: providers.apiKeyEnc }).from(providers).where(eq(providers.id, id));
  return rows[0]?.apiKeyEnc ?? null;
}

describe('provider admin authorization', () => {
  test(
    'a member gets 403 on every provider route and an anonymous caller gets 401',
    async () => {
      const member = await makeActor('member');
      const requests: [string, string, RequestInit][] = [
        ['GET', '/api/v1/admin/providers', { method: 'GET' }],
        ['POST', '/api/v1/admin/providers', { method: 'POST', body: '{}' }],
        ['PATCH', `/api/v1/admin/providers/${crypto.randomUUID()}`, { method: 'PATCH', body: '{}' }],
        ['DELETE', `/api/v1/admin/providers/${crypto.randomUUID()}`, { method: 'DELETE' }],
      ];
      for (const [name, path, init] of requests) {
        const res = await member.app.request(path, {
          ...init,
          headers: { ...bearer(member.access), 'content-type': 'application/json' },
        });
        expect([name, res.status]).toEqual([name, 403]);
        expect((await errorBody(res)).code).toBe('forbidden');
      }
      const anon = await member.app.request('/api/v1/admin/providers');
      expect(anon.status).toBe(401);
    },
    TEST_TIMEOUT_MS,
  );
});

describe('provider creation', () => {
  test(
    'stores the key sealed, returns only hasApiKey, and audits without key material',
    async () => {
      const admin = await makeActor('admin');
      const created = await createProvider(admin, {
        name: 'Lab',
        kind: 'openai_compatible',
        baseUrl: 'https://llm.example.test/v1',
        apiKey,
        models: ['gpt-4o-mini', 'o3'],
        enabled: true,
      });
      expect(created.res.status).toBe(201);
      expect(created.provider.hasApiKey).toBe(true);
      expect(created.provider.baseUrl).toBe('https://llm.example.test/v1');
      expect(created.provider.models).toEqual(['gpt-4o-mini', 'o3']);
      expect(created.text).not.toContain(apiKey);
      expect(created.text.toLowerCase()).not.toContain('api_key');

      const enc = await storedKeyEnc(created.provider.id);
      if (enc === null) {
        throw new Error('expected a stored key');
      }
      expect(Buffer.from(enc).equals(Buffer.from(apiKey))).toBe(false);
      expect(Buffer.from(enc).includes(Buffer.from(apiKey))).toBe(false);
      expect(await open(enc, admin.ctx.deps.secretKey)).toBe(apiKey);

      const audit = admin.ctx.auditEvents.find((event) => event.action === 'provider.created');
      expect(audit?.data).toEqual({ providerId: created.provider.id, kind: 'openai_compatible', enabled: true });
      expect(JSON.stringify(admin.ctx.auditEvents)).not.toContain(apiKey);

      const listed = await admin.app.request('/api/v1/admin/providers', { headers: bearer(admin.access) });
      expect(listed.status).toBe(200);
      const listText = await listed.text();
      expect(listText).not.toContain(apiKey);
      const listBody = JSON.parse(listText) as { items: ProviderJson[] };
      expect(listBody.items.map((item) => item.id)).toEqual([created.provider.id]);
      expect(listBody.items[0]?.hasApiKey).toBe(true);
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'a provider without a key has hasApiKey false and a null base url',
    async () => {
      const admin = await makeActor('admin');
      const created = await createProvider(admin, {
        name: 'Anthropic',
        kind: 'anthropic',
        models: ['claude-opus-4'],
        enabled: false,
      });
      expect(created.res.status).toBe(201);
      expect(created.provider.hasApiKey).toBe(false);
      expect(created.provider.baseUrl).toBeNull();
      expect(await storedKeyEnc(created.provider.id)).toBeNull();
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'kind, base url and models combinations are validated',
    async () => {
      const admin = await makeActor('admin');
      const cases: [string, Record<string, unknown>][] = [
        [
          'openai_compatible without a base url',
          { name: 'A', kind: 'openai_compatible', models: ['m'], enabled: true },
        ],
        [
          'openai with a base url',
          { name: 'B', kind: 'openai', baseUrl: 'https://x.test/v1', models: ['m'], enabled: true },
        ],
        [
          'anthropic with a base url',
          { name: 'C', kind: 'anthropic', baseUrl: 'https://x.test/v1', models: ['m'], enabled: true },
        ],
        [
          'a non-http base url',
          { name: 'D', kind: 'openai_compatible', baseUrl: 'ftp://x.test', models: ['m'], enabled: true },
        ],
        ['no models', { name: 'E', kind: 'openai', models: [], enabled: true }],
        ['an empty name', { name: '', kind: 'openai', models: ['m'], enabled: true }],
      ];
      for (const [name, body] of cases) {
        const res = await admin.app.request('/api/v1/admin/providers', {
          method: 'POST',
          headers: jsonBearer(admin.access),
          body: JSON.stringify(body),
        });
        expect([name, res.status]).toEqual([name, 400]);
        expect([name, (await errorBody(res)).code]).toEqual([name, 'validation_failed']);
      }
    },
    TEST_TIMEOUT_MS,
  );
});

describe('provider updates', () => {
  test(
    'an absent apiKey keeps the stored key, a new one replaces it and null clears it',
    async () => {
      const admin = await makeActor('admin');
      const created = await createProvider(admin, {
        name: 'Kept',
        kind: 'openai',
        apiKey,
        models: ['m1'],
        enabled: true,
      });
      const id = created.provider.id;

      const renamed = await patchProvider(admin, id, { name: 'Renamed' });
      expect(renamed.res.status).toBe(200);
      expect(renamed.text).not.toContain(apiKey);
      const renamedBody = JSON.parse(renamed.text) as { provider: ProviderJson };
      expect(renamedBody.provider.name).toBe('Renamed');
      expect(renamedBody.provider.hasApiKey).toBe(true);
      const kept = await storedKeyEnc(id);
      if (kept === null) {
        throw new Error('expected the kept key');
      }
      expect(await open(kept, admin.ctx.deps.secretKey)).toBe(apiKey);

      const replaced = await patchProvider(admin, id, { apiKey: 'sk-replaced' });
      expect(replaced.res.status).toBe(200);
      expect(replaced.text).not.toContain('sk-replaced');
      expect((JSON.parse(replaced.text) as { provider: ProviderJson }).provider.hasApiKey).toBe(true);
      const afterReplace = await storedKeyEnc(id);
      if (afterReplace === null) {
        throw new Error('expected a stored key after replacement');
      }
      expect(await open(afterReplace, admin.ctx.deps.secretKey)).toBe('sk-replaced');

      const cleared = await patchProvider(admin, id, { apiKey: null });
      expect(cleared.res.status).toBe(200);
      expect((JSON.parse(cleared.text) as { provider: ProviderJson }).provider.hasApiKey).toBe(false);
      expect(await storedKeyEnc(id)).toBeNull();

      const audits = admin.ctx.auditEvents.filter((event) => event.action === 'provider.updated');
      expect(audits.length).toBe(3);
      expect(audits[0]?.data).toEqual({ providerId: id });
      expect(JSON.stringify(admin.ctx.auditEvents)).not.toContain(apiKey);
      expect(JSON.stringify(admin.ctx.auditEvents)).not.toContain('sk-replaced');
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'a patch that would leave kind and base url inconsistent gets 400',
    async () => {
      const admin = await makeActor('admin');
      const created = await createProvider(admin, {
        name: 'Compatible',
        kind: 'openai_compatible',
        baseUrl: 'https://llm.example.test/v1',
        models: ['m1'],
        enabled: true,
      });
      const toOpenai = await patchProvider(admin, created.provider.id, { kind: 'openai' });
      expect(toOpenai.res.status).toBe(400);
      expect((JSON.parse(toOpenai.text) as { error: { code: string } }).error.code).toBe('validation_failed');

      const bothFields = await patchProvider(admin, created.provider.id, {
        kind: 'openai_compatible',
        baseUrl: null,
      });
      expect(bothFields.res.status).toBe(400);

      const coherent = await patchProvider(admin, created.provider.id, { kind: 'openai', baseUrl: null });
      expect(coherent.res.status).toBe(200);
      expect((JSON.parse(coherent.text) as { provider: ProviderJson }).provider.baseUrl).toBeNull();

      const missing = await patchProvider(admin, crypto.randomUUID(), { enabled: true });
      expect(missing.res.status).toBe(404);
    },
    TEST_TIMEOUT_MS,
  );
});

describe('provider deletion', () => {
  test(
    'deletes a provider, audits it, and 404s on a second delete',
    async () => {
      const admin = await makeActor('admin');
      const created = await createProvider(admin, {
        name: 'Doomed',
        kind: 'openai',
        models: ['m'],
        enabled: true,
      });
      const deleted = await admin.app.request(`/api/v1/admin/providers/${created.provider.id}`, {
        method: 'DELETE',
        headers: bearer(admin.access),
      });
      expect(deleted.status).toBe(204);
      const again = await admin.app.request(`/api/v1/admin/providers/${created.provider.id}`, {
        method: 'DELETE',
        headers: bearer(admin.access),
      });
      expect(again.status).toBe(404);
      const audit = admin.ctx.auditEvents.find((event) => event.action === 'provider.deleted');
      expect(audit?.data).toEqual({ providerId: created.provider.id });
    },
    TEST_TIMEOUT_MS,
  );
});

describe('provider column grants', () => {
  test(
    'hector_app cannot select api_key_enc but can select every other column',
    async () => {
      const admin = await makeActor('admin');
      const created = await createProvider(admin, {
        name: 'Visible',
        kind: 'openai',
        apiKey,
        models: ['m'],
        enabled: true,
      });
      const [reader] = await tdb.auth
        .insert(users)
        .values({ displayName: 'Reader', role: 'member' })
        .returning({ id: users.id });
      if (reader === undefined) {
        throw new Error('user insert returned no row');
      }
      await expectPgError(
        withUser(tdb.app, { userId: reader.id, role: 'member' }, (tx) =>
          tx.select({ apiKeyEnc: providers.apiKeyEnc }).from(providers),
        ),
        '42501',
      );
      const rows = await withUser(tdb.app, { userId: reader.id, role: 'member' }, (tx) =>
        tx
          .select({ id: providers.id, name: providers.name, models: providers.models, enabled: providers.enabled })
          .from(providers),
      );
      expect(rows.map((row) => row.id)).toContain(created.provider.id);
    },
    TEST_TIMEOUT_MS,
  );
});

describe('loadProviderConfigs', () => {
  test(
    'decrypts stored keys through the auth pool',
    async () => {
      const admin = await makeActor('admin');
      const withKey = await createProvider(admin, {
        name: 'Sealed',
        kind: 'openai',
        apiKey,
        models: ['m1'],
        enabled: true,
      });
      const withoutKey = await createProvider(admin, {
        name: 'Keyless',
        kind: 'anthropic',
        models: ['m2'],
        enabled: true,
      });
      const disabled = await createProvider(admin, {
        name: 'Off',
        kind: 'openai',
        models: ['m3'],
        enabled: false,
      });
      const configs = await loadProviderConfigs(admin.ctx.deps, { userId: admin.userId, role: 'admin' });
      expect(configs.get(withKey.provider.id)).toEqual({
        id: withKey.provider.id,
        kind: 'openai',
        baseUrl: null,
        apiKey,
        models: ['m1'],
        runnerId: null,
      });
      expect(configs.get(withoutKey.provider.id)).toEqual({
        id: withoutKey.provider.id,
        kind: 'anthropic',
        baseUrl: null,
        apiKey: null,
        models: ['m2'],
        runnerId: null,
      });
      expect(configs.has(disabled.provider.id)).toBe(false);
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'a disabled provider is not loaded',
    async () => {
      const admin = await makeActor('admin');
      const off = await createProvider(admin, {
        name: 'Later Off',
        kind: 'openai',
        models: ['m1'],
        enabled: true,
      });
      const enabledBefore = await loadProviderConfigs(admin.ctx.deps, { userId: admin.userId, role: 'admin' });
      expect(enabledBefore.has(off.provider.id)).toBe(true);
      const patched = await admin.app.request(`/api/v1/admin/providers/${off.provider.id}`, {
        method: 'PATCH',
        headers: jsonBearer(admin.access),
        body: JSON.stringify({ enabled: false }),
      });
      expect(patched.status).toBe(200);
      await patched.body?.cancel();
      const configs = await loadProviderConfigs(admin.ctx.deps, { userId: admin.userId, role: 'admin' });
      expect(configs.has(off.provider.id)).toBe(false);
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'a foreign secret key fails to decrypt the stored keys',
    async () => {
      const admin = await makeActor('admin');
      await createProvider(admin, {
        name: 'WrongKey',
        kind: 'openai',
        apiKey,
        models: ['m1'],
        enabled: true,
      });
      const foreignKey = await importSecretKey(Buffer.alloc(32, 9).toString('base64'));
      const foreign = testDeps({ db: { app: tdb.app, auth: tdb.auth }, secretKey: foreignKey });
      let error: unknown;
      try {
        await loadProviderConfigs(foreign.deps, null);
      } catch (err) {
        error = err;
      }
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toBe('sealed secret failed authentication');
    },
    TEST_TIMEOUT_MS,
  );
});
