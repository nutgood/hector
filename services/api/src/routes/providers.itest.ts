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
  modelsAuto: boolean;
  source: string;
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
        ['POST', '/api/v1/admin/providers/probe', { method: 'POST', body: '{}' }],
        ['POST', `/api/v1/admin/providers/${crypto.randomUUID()}/refresh`, { method: 'POST' }],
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

interface FakeProvider {
  baseUrl: string;
  setList(ids: string[]): void;
  setFailing(status: number): void;
  authHeaders(): (string | null)[];
  stop(): void;
}

function startFakeProvider(): FakeProvider {
  let ids: string[] = [];
  let failing: number | null = null;
  const authHeaders: (string | null)[] = [];
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: (request) => {
      const { pathname } = new URL(request.url);
      if (request.method === 'GET' && pathname === '/v1/models') {
        authHeaders.push(request.headers.get('authorization'));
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
    authHeaders: () => [...authHeaders],
    stop: () => {
      server.stop(true);
    },
  };
}

interface ProbeJson {
  models: { ok: boolean; models?: string[]; latencyMs?: number; error?: string; status?: number };
  chat?: { ok: boolean; latencyMs?: number; error?: string };
}

async function probe(
  admin: Harness,
  body: Record<string, unknown>,
): Promise<{ res: Response; text: string; probe: ProbeJson }> {
  const res = await admin.app.request('/api/v1/admin/providers/probe', {
    method: 'POST',
    headers: jsonBearer(admin.access),
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return { res, text, probe: JSON.parse(text) as ProbeJson };
}

describe('provider probe', () => {
  test(
    'probe with providerId fills in kind, base url and the stored key',
    async () => {
      const fake = startFakeProvider();
      const admin = await makeActor('admin');
      try {
        fake.setList(['zeta', 'alpha', 'alpha']);
        const created = await createProvider(admin, {
          name: 'ProbeStored',
          kind: 'openai_compatible',
          baseUrl: `${fake.baseUrl}/v1`,
          apiKey,
          models: ['placeholder'],
          enabled: true,
        });
        const direct = await probe(admin, {
          kind: 'openai_compatible',
          baseUrl: `${fake.baseUrl}/v1`,
          apiKey: 'sk-direct',
        });
        expect(direct.res.status).toBe(200);
        expect(direct.probe.models?.ok).toBe(true);
        expect(direct.probe.models?.models).toEqual(['alpha', 'zeta']);
        expect(typeof direct.probe.models?.latencyMs).toBe('number');
        expect(fake.authHeaders()).toEqual(['Bearer sk-direct']);

        const stored = await probe(admin, { providerId: created.provider.id });
        expect(stored.res.status).toBe(200);
        expect(stored.probe.models?.ok).toBe(true);
        expect(stored.probe.models?.models).toEqual(['alpha', 'zeta']);
        expect(fake.authHeaders().at(-1)).toBe(`Bearer ${apiKey}`);
        expect(stored.text).not.toContain(apiKey);

        const elsewhere = startFakeProvider();
        try {
          const redirected = await probe(admin, {
            providerId: created.provider.id,
            baseUrl: `${elsewhere.baseUrl}/v1`,
          });
          expect(redirected.res.status).toBe(200);
          expect(elsewhere.authHeaders()).not.toContain(`Bearer ${apiKey}`);
        } finally {
          elsewhere.stop();
        }

        const rejected = await probe(admin, {
          kind: 'openai_compatible',
          baseUrl: `${fake.baseUrl}/v1`,
        });
        fake.setFailing(401);
        const denied = await probe(admin, { providerId: created.provider.id });
        expect(denied.res.status).toBe(200);
        expect(denied.probe.models).toEqual({ ok: false, error: 'unauthorized' });
        expect(rejected.probe.models?.ok).toBe(true);
      } finally {
        fake.stop();
      }
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'probe 404s on an unknown providerId and 400s on an invalid body',
    async () => {
      const admin = await makeActor('admin');
      const missing = await probe(admin, { providerId: crypto.randomUUID() });
      expect(missing.res.status).toBe(404);
      const noKind = await probe(admin, {});
      expect(noKind.res.status).toBe(400);
      expect((JSON.parse(noKind.text) as { error: { code: string } }).error.code).toBe('validation_failed');
      const openaiWithUrl = await probe(admin, { kind: 'openai', baseUrl: 'http://x.test/v1' });
      expect(openaiWithUrl.res.status).toBe(400);
    },
    TEST_TIMEOUT_MS,
  );
});

describe('provider auto models', () => {
  test(
    'create with modelsAuto and empty models stores the discovered list',
    async () => {
      const fake = startFakeProvider();
      const admin = await makeActor('admin');
      try {
        fake.setList(['m-c', 'm-a', 'm-a']);
        const created = await createProvider(admin, {
          name: 'AutoOn',
          kind: 'openai_compatible',
          baseUrl: `${fake.baseUrl}/v1`,
          models: [],
          modelsAuto: true,
          enabled: true,
        });
        expect(created.res.status).toBe(201);
        expect(created.provider.models).toEqual(['m-a', 'm-c']);
        expect(created.provider.modelsAuto).toBe(true);
        expect(created.provider.source).toBe('ui');

        fake.setFailing(500);
        const broken = await createProvider(admin, {
          name: 'AutoBroken',
          kind: 'openai_compatible',
          baseUrl: `${fake.baseUrl}/v1`,
          models: [],
          modelsAuto: true,
          enabled: true,
        });
        expect(broken.res.status).toBe(201);
        expect(broken.provider.models).toEqual([]);
      } finally {
        fake.stop();
      }
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'patching modelsAuto true probes immediately',
    async () => {
      const fake = startFakeProvider();
      const admin = await makeActor('admin');
      try {
        const created = await createProvider(admin, {
          name: 'FlipAuto',
          kind: 'openai_compatible',
          baseUrl: `${fake.baseUrl}/v1`,
          models: ['hand-typed'],
          enabled: true,
        });
        expect(created.provider.modelsAuto).toBe(false);
        fake.setList(['discovered']);
        const patched = await patchProvider(admin, created.provider.id, { modelsAuto: true });
        expect(patched.res.status).toBe(200);
        const body = JSON.parse(patched.text) as { provider: ProviderJson };
        expect(body.provider.modelsAuto).toBe(true);
        expect(body.provider.models).toEqual(['discovered']);
      } finally {
        fake.stop();
      }
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'refresh keeps the last good list on failure and audits only on change',
    async () => {
      const fake = startFakeProvider();
      const admin = await makeActor('admin');
      try {
        const created = await createProvider(admin, {
          name: 'AutoRefresh',
          kind: 'openai_compatible',
          baseUrl: `${fake.baseUrl}/v1`,
          models: [],
          modelsAuto: true,
          enabled: true,
        });
        const id = created.provider.id;
        fake.setList(['one', 'two']);

        const first = await admin.app.request(`/api/v1/admin/providers/${id}/refresh`, {
          method: 'POST',
          headers: bearer(admin.access),
        });
        expect(first.status).toBe(200);
        const firstBody = JSON.parse(await first.text()) as { provider: ProviderJson };
        expect(firstBody.provider.models).toEqual(['one', 'two']);
        const firstAudit = admin.ctx.auditEvents.filter((event) => event.action === 'provider.models_refreshed');
        expect(firstAudit.length).toBe(1);
        expect(firstAudit[0]?.data).toEqual({ providerId: id, added: ['one', 'two'], removed: [] });

        const second = await admin.app.request(`/api/v1/admin/providers/${id}/refresh`, {
          method: 'POST',
          headers: bearer(admin.access),
        });
        expect(second.status).toBe(200);
        await second.body?.cancel();
        const afterNoChange = admin.ctx.auditEvents.filter((event) => event.action === 'provider.models_refreshed');
        expect(afterNoChange.length).toBe(1);

        fake.setFailing(500);
        const failing = await admin.app.request(`/api/v1/admin/providers/${id}/refresh`, {
          method: 'POST',
          headers: bearer(admin.access),
        });
        expect(failing.status).toBe(200);
        const failingBody = JSON.parse(await failing.text()) as { provider: ProviderJson };
        expect(failingBody.provider.models).toEqual(['one', 'two']);
        const afterFailure = admin.ctx.auditEvents.filter((event) => event.action === 'provider.models_refreshed');
        expect(afterFailure.length).toBe(1);

        const missing = await admin.app.request(`/api/v1/admin/providers/${crypto.randomUUID()}/refresh`, {
          method: 'POST',
          headers: bearer(admin.access),
        });
        expect(missing.status).toBe(404);
      } finally {
        fake.stop();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
