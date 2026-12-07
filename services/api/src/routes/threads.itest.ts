import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { FakeClock } from '@hector/core';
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
  const app = testApp(ctx, { peer: '203.0.113.41' });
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

async function createProvider(admin: Harness, body: Record<string, unknown>): Promise<string> {
  const res = await admin.app.request('/api/v1/admin/providers', {
    method: 'POST',
    headers: jsonBearer(admin.access),
    body: JSON.stringify(body),
  });
  expect(res.status).toBe(201);
  return ((await res.json()) as { provider: { id: string } }).provider.id;
}

interface ThreadJson {
  id: string;
  title: string;
  model: string | null;
  createdAt: string;
  updatedAt: string;
}

async function createThread(actor: Harness, body: Record<string, unknown> = {}): Promise<Response> {
  return actor.app.request('/api/v1/threads', {
    method: 'POST',
    headers: jsonBearer(actor.access),
    body: JSON.stringify(body),
  });
}

async function createThreadOk(actor: Harness, body: Record<string, unknown> = {}): Promise<ThreadJson> {
  const res = await createThread(actor, body);
  expect(res.status).toBe(201);
  return ((await res.json()) as { thread: ThreadJson }).thread;
}

let enabledProviderId = '';
let disabledProviderId = '';

beforeAll(async () => {
  const admin = await makeActor('admin');
  enabledProviderId = await createProvider(admin, {
    name: 'Primary',
    kind: 'openai',
    models: ['gpt-a', 'gpt-b'],
    enabled: true,
  });
  disabledProviderId = await createProvider(admin, {
    name: 'Retired',
    kind: 'anthropic',
    models: ['claude-x'],
    enabled: false,
  });
}, TEST_TIMEOUT_MS);

describe('threads CRUD', () => {
  test(
    'create, update, get with messages and delete',
    async () => {
      const actor = await makeActor('member');
      const created = await createThreadOk(actor);
      expect(created.title).toBe('New chat');
      expect(created.model).toBeNull();

      const detailed = await actor.app.request(`/api/v1/threads/${created.id}`, { headers: bearer(actor.access) });
      expect(detailed.status).toBe(200);
      expect(await detailed.json()).toEqual({ thread: created, messages: [] });

      const renamed = await actor.app.request(`/api/v1/threads/${created.id}`, {
        method: 'PATCH',
        headers: jsonBearer(actor.access),
        body: JSON.stringify({ title: 'Groceries', model: `${enabledProviderId}/gpt-a` }),
      });
      expect(renamed.status).toBe(200);
      const thread = ((await renamed.json()) as { thread: ThreadJson }).thread;
      expect(thread.title).toBe('Groceries');
      expect(thread.model).toBe(`${enabledProviderId}/gpt-a`);

      const cleared = await actor.app.request(`/api/v1/threads/${created.id}`, {
        method: 'PATCH',
        headers: jsonBearer(actor.access),
        body: JSON.stringify({ model: null }),
      });
      expect(((await cleared.json()) as { thread: ThreadJson }).thread.model).toBeNull();

      const deleted = await actor.app.request(`/api/v1/threads/${created.id}`, {
        method: 'DELETE',
        headers: bearer(actor.access),
      });
      expect(deleted.status).toBe(204);
      const gone = await actor.app.request(`/api/v1/threads/${created.id}`, { headers: bearer(actor.access) });
      expect(gone.status).toBe(404);
      expect((await errorBody(gone)).code).toBe('not_found');
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'list returns the threads ordered by most recently updated',
    async () => {
      const actor = await makeActor('member');
      const first = await createThreadOk(actor, { title: 'First' });
      await Bun.sleep(20);
      const second = await createThreadOk(actor, { title: 'Second' });

      const res = await actor.app.request('/api/v1/threads', { headers: bearer(actor.access) });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { items: ThreadJson[] };
      expect(body.items.map((item) => item.id)).toEqual([second.id, first.id]);
      expect(body.items.map((item) => item.title)).toEqual(['Second', 'First']);
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'a model that is not enabled gets 400 validation_failed on create and patch',
    async () => {
      const actor = await makeActor('member');
      const cases: [string, Record<string, unknown>][] = [
        ['an unknown provider', { model: `${crypto.randomUUID()}/gpt-a` }],
        ['a model the provider does not offer', { model: `${enabledProviderId}/gpt-z` }],
        ['a disabled provider model', { model: `${disabledProviderId}/claude-x` }],
      ];
      for (const [name, body] of cases) {
        const created = await createThread(actor, body);
        expect([name, created.status]).toEqual([name, 400]);
        expect([name, (await errorBody(created)).code]).toEqual([name, 'validation_failed']);
      }
      const thread = await createThreadOk(actor);
      const patched = await actor.app.request(`/api/v1/threads/${thread.id}`, {
        method: 'PATCH',
        headers: jsonBearer(actor.access),
        body: JSON.stringify({ model: `${disabledProviderId}/claude-x` }),
      });
      expect(patched.status).toBe(400);
      expect((await errorBody(patched)).code).toBe('validation_failed');
    },
    TEST_TIMEOUT_MS,
  );
});

describe('thread isolation', () => {
  test(
    'another user gets 404 on the thread, its messages and its attachment',
    async () => {
      const alice = await makeActor('member');
      const bob = await makeActor('member');
      const thread = await createThreadOk(alice, { title: 'Private' });

      const form = new FormData();
      form.set('file', new File(['secret'], 'note.txt', { type: 'text/plain' }));
      const uploaded = await alice.app.request('/api/v1/attachments', {
        method: 'POST',
        headers: bearer(alice.access),
        body: form,
      });
      expect(uploaded.status).toBe(201);
      const attachmentId = ((await uploaded.json()) as { attachment: { id: string } }).attachment.id;

      const bobHeaders = bearer(bob.access);
      const get = await bob.app.request(`/api/v1/threads/${thread.id}`, { headers: bobHeaders });
      expect(get.status).toBe(404);
      expect((await errorBody(get)).code).toBe('not_found');

      const list = await bob.app.request('/api/v1/threads', { headers: bobHeaders });
      expect(((await list.json()) as { items: ThreadJson[] }).items).toEqual([]);

      const patch = await bob.app.request(`/api/v1/threads/${thread.id}`, {
        method: 'PATCH',
        headers: { ...bobHeaders, 'content-type': 'application/json' },
        body: JSON.stringify({ title: 'Hijacked' }),
      });
      expect(patch.status).toBe(404);

      const remove = await bob.app.request(`/api/v1/threads/${thread.id}`, { method: 'DELETE', headers: bobHeaders });
      expect(remove.status).toBe(404);

      const messages = await bob.app.request(`/api/v1/threads/${thread.id}/messages`, {
        method: 'POST',
        headers: { ...bobHeaders, 'content-type': 'application/json' },
        body: JSON.stringify({ content: 'hello', attachmentIds: [] }),
      });
      expect(messages.status).toBe(404);

      const download = await bob.app.request(`/api/v1/attachments/${attachmentId}`, { headers: bobHeaders });
      expect(download.status).toBe(404);
      expect((await errorBody(download)).code).toBe('not_found');

      const stillMine = await alice.app.request(`/api/v1/threads/${thread.id}`, { headers: bearer(alice.access) });
      expect(stillMine.status).toBe(200);
      const detail = (await stillMine.json()) as { thread: ThreadJson; messages: unknown[] };
      expect(detail.thread.title).toBe('Private');
    },
    TEST_TIMEOUT_MS,
  );
});
