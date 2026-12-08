import { afterAll, beforeAll, expect, test } from 'bun:test';
import { type MockModelServer, type MockStepScript, startMockModelServer } from '@hector/agent-core/test-mock-server';
import { FakeClock } from '@hector/core';
import { approvals, auditEvents, eq, inboxItems, messages, secrets, sql, withUser } from '@hector/db';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import type { Hono } from 'hono';
import { createAuditWriter } from '../audit';
import type { AppEnv } from '../http/env';
import { type TestContext, testApp, testDeps } from '../test-helpers';
import { seedSession, seedUser } from '../test-seed';
import { createWsHub } from '../ws/hub';
import { loadRedactor, resolveHandle } from './store';

const TIMEOUT_MS = 60_000;
const MAIL_PASSWORD = 'hunter22-fastmail-app-pass';
const ROTATED_PASSWORD = 'rotated-app-pass-31337';
const CALDAV_USER = 'alice.caldav@example.com';
const CALDAV_PASSWORD = 'caldav-field-pass-777';
const MODELS = ['secure-card', 'secure-deny', 'oauth-card', 'b-turn'];

let tdb: TestDatabase;
let providerId = '';
const mock: MockModelServer = startMockModelServer();

interface Actor {
  ctx: TestContext;
  app: Hono<AppEnv>;
  userId: string;
  access: string;
  wsFrames: unknown[];
}

interface ChatEvent {
  type: string;
  [key: string]: unknown;
}

async function makeActor(role: 'admin' | 'member' = 'member'): Promise<Actor> {
  const clock = new FakeClock();
  const wsHub = createWsHub();
  const ctx = testDeps({
    clock,
    wsHub,
    db: { app: tdb.app, auth: tdb.auth },
    approvalTiming: { pollMs: 20, timeoutMs: 60_000 },
  });
  ctx.deps.audit = createAuditWriter(tdb.auth, clock, ctx.deps.logger);
  const userId = await seedUser(tdb.auth, { role });
  const session = await seedSession(tdb.auth, { userId, now: clock.now() });
  const wsFrames: unknown[] = [];
  wsHub.add({
    session: { userId, deviceId: 'ws-device', tokenHash: new Uint8Array(), via: 'bearer' },
    send: (data) => wsFrames.push(JSON.parse(data)),
    close: () => undefined,
  });
  return { ctx, app: testApp(ctx, { peer: '203.0.113.80' }), userId, access: session.accessToken, wsFrames };
}

async function request(actor: Actor, path: string, init: { method?: string; body?: unknown } = {}): Promise<Response> {
  return await actor.app.request(path, {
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

async function chatThread(actor: Actor, model: string, steps: MockStepScript[]): Promise<string> {
  mock.setScript(model, { deltas: [], steps });
  const chain = await request(actor, '/api/v1/me/model-chain', {
    method: 'PUT',
    body: { chain: [`${providerId}/${model}`] },
  });
  expect(chain.status).toBe(200);
  const { thread } = await json<{ thread: { id: string } }>(
    await request(actor, '/api/v1/threads', { method: 'POST', body: {} }),
    201,
  );
  return thread.id;
}

function cursor(res: Response) {
  expect(res.status).toBe(200);
  const body = res.body;
  if (body === null) throw new Error('missing response body');
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const seen: ChatEvent[] = [];
  let buffer = '';
  const next = async (): Promise<ChatEvent | null> => {
    for (;;) {
      const boundary = buffer.indexOf('\n\n');
      if (boundary !== -1) {
        const line = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        if (!line.startsWith('data: ')) continue;
        const event = JSON.parse(line.slice('data: '.length)) as ChatEvent;
        seen.push(event);
        return event;
      }
      const chunk = await reader.read();
      if (chunk.done) return null;
      buffer += decoder.decode(chunk.value, { stream: true });
    }
  };
  return {
    seen,
    async until(type: string): Promise<ChatEvent> {
      for (;;) {
        const event = await next();
        if (event === null) throw new Error(`stream ended before ${type}`);
        if (event.type === type) return event;
      }
    },
    async rest(): Promise<ChatEvent[]> {
      while ((await next()) !== null) {}
      return seen;
    },
  };
}

function send(actor: Actor, threadId: string) {
  return request(actor, `/api/v1/threads/${threadId}/messages`, {
    method: 'POST',
    body: { content: 'connect my calendar', attachmentIds: [] },
  }).then(cursor);
}

function toolResults(events: ChatEvent[], name: string): ChatEvent[] {
  return events.filter((event) => event.type === 'tool-result' && event.name === name);
}

function answer(actor: Actor, approvalId: string, body: unknown): Promise<Response> {
  return request(actor, `/api/v1/secrets/requests/${approvalId}`, { method: 'POST', body });
}

async function writeMemory(actor: Actor, path: string, content: string): Promise<void> {
  const res = await request(actor, `/api/v1/memory/files/personal/${path}`, {
    method: 'PUT',
    body: { content, baseVersion: 0 },
  });
  expect(res.status).toBe(200);
}

const mailRequest = {
  name: 'mail',
  kind: 'password',
  purpose: 'Read your Fastmail calendar',
  allowedHosts: ['caldav.fastmail.com'],
  helpUrl: 'https://app.fastmail.com/settings/security/apppasswords',
  integration: 'fastmail-calendar',
};

const caldavRequest = {
  name: 'caldav',
  kind: 'fields',
  purpose: 'Sign in to CalDAV',
  allowedHosts: ['*.caldav.example.com'],
  fields: [
    { name: 'username', label: 'Username', secret: false },
    { name: 'password', label: 'Password', secret: true },
  ],
};

let alice: Actor;
let bob: Actor;

beforeAll(async () => {
  tdb = await createTestDatabase();
  const admin = await makeActor('admin');
  const provider = await json<{ provider: { id: string } }>(
    await request(admin, '/api/v1/admin/providers', {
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
  alice = await makeActor();
  bob = await makeActor();
}, TIMEOUT_MS);

afterAll(async () => {
  mock.stop();
  await tdb.close();
}, TIMEOUT_MS);

test(
  'secure card round trip stores secrets, returns handles and redacts results without leaking values',
  async () => {
    await writeMemory(alice, 'notes/creds.md', `mail ${MAIL_PASSWORD} dav ${CALDAV_USER} / ${CALDAV_PASSWORD}`);
    const threadId = await chatThread(alice, 'secure-card', [
      toolCall('req-1', 'secrets_request', mailRequest),
      toolCall('req-2', 'secrets_request', caldavRequest),
      toolCall('read-1', 'memory_read', { scope: 'personal', path: 'notes/creds.md' }),
      { deltas: ['connected'] },
    ]);
    const stream = await send(alice, threadId);

    const first = await stream.until('approval-request');
    expect(first).toMatchObject({ kind: 'secret', reason: mailRequest.purpose, tool: 'secrets_request', tier: 1 });
    expect(first.payload).toEqual(mailRequest);
    const firstId = String(first.approvalId);

    const blockers = await tdb.auth.select().from(inboxItems).where(eq(inboxItems.approvalId, firstId));
    expect(blockers).toHaveLength(1);
    expect(blockers[0]).toMatchObject({ priority: 'blocker', title: `Needs a credential: ${mailRequest.purpose}` });

    expect((await answer(bob, firstId, { value: 'bob-tries-this' })).status).toBe(404);
    const generic = await request(alice, `/api/v1/approvals/${firstId}`, {
      method: 'POST',
      body: { decision: 'approve' },
    });
    expect(generic.status).toBe(409);
    expect((await answer(alice, firstId, { fields: { password: MAIL_PASSWORD } })).status).toBe(400);

    const stored = await answer(alice, firstId, { value: MAIL_PASSWORD });
    const storedText = await stored.text();
    expect(stored.status).toBe(200);
    expect(storedText).not.toContain(MAIL_PASSWORD);
    expect(JSON.parse(storedText).secret).toMatchObject({
      name: 'mail',
      kind: 'password',
      handle: 'secret://mail',
      allowedHosts: ['caldav.fastmail.com'],
      integrations: ['fastmail-calendar'],
      rotatedAt: null,
    });
    expect((await answer(alice, firstId, { value: MAIL_PASSWORD })).status).toBe(409);

    const second = await stream.until('approval-request');
    expect(second.payload).toEqual(caldavRequest);
    const secondId = String(second.approvalId);
    expect((await answer(alice, secondId, { fields: { username: CALDAV_USER } })).status).toBe(400);
    expect((await answer(alice, secondId, { value: CALDAV_PASSWORD })).status).toBe(400);
    const fieldsAnswer = await answer(alice, secondId, {
      fields: { username: CALDAV_USER, password: CALDAV_PASSWORD },
    });
    expect(fieldsAnswer.status).toBe(200);

    const events = await stream.rest();
    const handles = toolResults(events, 'secrets_request').map((event) => event.output);
    expect(handles).toEqual([{ handle: 'secret://mail' }, { handle: 'secret://caldav' }]);
    const [memory] = toolResults(events, 'memory_read');
    expect(memory?.output).toMatchObject({
      content: 'mail secret://mail dav secret://caldav / secret://caldav',
    });
    expect(events.at(-1)?.type).toBe('finish');

    const modelInput = JSON.stringify(mock.requestBody('secure-card', 3));
    expect(modelInput).toContain('secret://mail');
    const values = [MAIL_PASSWORD, CALDAV_USER, CALDAV_PASSWORD];
    const storedMessages = await tdb.auth.select().from(messages).where(eq(messages.threadId, threadId));
    const approvalRows = await tdb.auth.select().from(approvals).where(eq(approvals.userId, alice.userId));
    const inboxRows = await tdb.auth.select().from(inboxItems).where(eq(inboxItems.userId, alice.userId));
    const auditRows = await tdb.auth.select().from(auditEvents).where(eq(auditEvents.actorUserId, alice.userId));
    expect(approvalRows.map((row) => row.status).sort()).toEqual(['approved', 'approved']);
    expect(auditRows.map((row) => row.action).sort()).toEqual(['secret.store', 'secret.store']);
    const haystacks = {
      events: JSON.stringify(events),
      messages: JSON.stringify(storedMessages),
      approvals: JSON.stringify(approvalRows),
      inbox: JSON.stringify(inboxRows),
      audit: JSON.stringify(auditRows),
      logs: alice.ctx.logs.join('\n'),
      ws: JSON.stringify(alice.wsFrames),
      modelInput,
    };
    for (const [where, haystack] of Object.entries(haystacks)) {
      for (const value of values) {
        expect({ where, leaked: haystack.includes(value) }).toEqual({ where, leaked: false });
      }
    }

    expect(await resolveHandle(alice.ctx.deps, alice.userId, 'secret://mail')).toEqual({ value: MAIL_PASSWORD });
    expect(await resolveHandle(alice.ctx.deps, alice.userId, 'secret://caldav')).toEqual({
      fields: { username: CALDAV_USER, password: CALDAV_PASSWORD },
    });
    const used = await tdb.auth
      .select({ lastUsedAt: secrets.lastUsedAt })
      .from(secrets)
      .where(eq(secrets.name, 'caldav'));
    expect(used[0]?.lastUsedAt).not.toBeNull();
  },
  TIMEOUT_MS,
);

test(
  'another user cannot see, change, resolve or answer for the owner secrets',
  async () => {
    const listed = await json<{ items: { name: string }[] }>(await request(bob, '/api/v1/secrets'));
    expect(listed.items).toEqual([]);
    expect(await resolveHandle(bob.ctx.deps, bob.userId, 'secret://mail')).toBeNull();
    const bobPut = await request(bob, '/api/v1/secrets/mail', { method: 'PUT', body: { value: 'bob-overwrites' } });
    expect(bobPut.status).toBe(404);
    expect((await request(bob, '/api/v1/secrets/mail', { method: 'DELETE' })).status).toBe(404);
    expect((await loadRedactor(bob.ctx.deps, bob.userId)).text(MAIL_PASSWORD)).toBe(MAIL_PASSWORD);

    const threadId = await chatThread(bob, 'b-turn', [
      toolCall('b-1', 'memory_read', { scope: 'personal', path: 'notes/echo.md' }),
    ]);
    await writeMemory(bob, 'notes/echo.md', `bob pasted ${MAIL_PASSWORD}`);
    const events = await (await send(bob, threadId)).rest();
    expect(toolResults(events, 'memory_read')[0]?.output).toMatchObject({ content: `bob pasted ${MAIL_PASSWORD}` });

    const mine = await json<{ items: { name: string }[] }>(await request(alice, '/api/v1/secrets'));
    expect(mine.items.map((item) => item.name)).toEqual(['caldav', 'mail']);
  },
  TIMEOUT_MS,
);

test(
  'the app role cannot read or write secret values',
  async () => {
    const auth = { userId: alice.userId, role: 'member' as const };
    await expect(withUser(tdb.app, auth, (tx) => tx.execute(sql`select value_enc from secrets`))).rejects.toThrow();
    await expect(
      withUser(tdb.app, auth, (tx) => tx.execute(sql`update secrets set allowed_hosts = '{evil.example}'`)),
    ).rejects.toThrow();
    await expect(
      withUser(tdb.app, auth, (tx) =>
        tx.execute(sql`insert into secrets (owner_id, name, kind) values (${alice.userId}, 'sneaky', 'password')`),
      ),
    ).rejects.toThrow();
    const visible = await withUser(tdb.app, { userId: bob.userId, role: 'member' }, (tx) =>
      tx.execute(sql`select name from secrets`),
    );
    expect(visible).toHaveLength(0);
  },
  TIMEOUT_MS,
);

test(
  'rotate, update and revoke keep values out of responses and audit',
  async () => {
    const rotated = await request(alice, '/api/v1/secrets/mail', { method: 'PUT', body: { value: ROTATED_PASSWORD } });
    const rotatedText = await rotated.text();
    expect(rotated.status).toBe(200);
    expect(rotatedText).not.toContain(ROTATED_PASSWORD);
    expect(JSON.parse(rotatedText).secret.rotatedAt).not.toBeNull();
    expect(await resolveHandle(alice.ctx.deps, alice.userId, 'secret://mail')).toEqual({ value: ROTATED_PASSWORD });
    const redactor = await loadRedactor(alice.ctx.deps, alice.userId);
    expect(redactor.text(`${ROTATED_PASSWORD} ${MAIL_PASSWORD}`)).toBe(`secret://mail ${MAIL_PASSWORD}`);

    const hosts = await json<{ secret: { allowedHosts: string[]; integrations: string[] } }>(
      await request(alice, '/api/v1/secrets/mail', {
        method: 'PUT',
        body: { allowedHosts: ['Caldav.Fastmail.com', '*.fastmail.com'], integrations: [] },
      }),
    );
    expect(hosts.secret).toMatchObject({ allowedHosts: ['caldav.fastmail.com', '*.fastmail.com'], integrations: [] });

    const invalid: Record<string, unknown> = {
      'value for a fields secret': { path: 'caldav', body: { value: 'single-value-here' } },
      'ip host': { path: 'mail', body: { allowedHosts: ['127.0.0.1'] } },
      'localhost host': { path: 'mail', body: { allowedHosts: ['localhost'] } },
      'host with port': { path: 'mail', body: { allowedHosts: ['example.com:8443'] } },
      'empty change': { path: 'mail', body: {} },
      'value and fields': { path: 'mail', body: { value: 'abcdefgh', fields: { a: 'abcdefgh' } } },
    };
    for (const [name, tc] of Object.entries(invalid)) {
      const { path, body } = tc as { path: string; body: unknown };
      const res = await request(alice, `/api/v1/secrets/${path}`, { method: 'PUT', body });
      expect({ name, status: res.status }).toEqual({ name, status: 400 });
    }

    expect((await request(alice, '/api/v1/secrets/mail', { method: 'DELETE' })).status).toBe(204);
    expect(await resolveHandle(alice.ctx.deps, alice.userId, 'secret://mail')).toBeNull();
    const rows = await tdb.auth.select().from(secrets).where(eq(secrets.ownerId, alice.userId));
    const mail = rows.find((row) => row.name === 'mail');
    expect(mail?.valueEnc).toBeNull();
    expect(mail?.revokedAt).not.toBeNull();
    expect((await loadRedactor(alice.ctx.deps, alice.userId)).text(ROTATED_PASSWORD)).toBe(ROTATED_PASSWORD);
    const listed = await json<{ items: { name: string; revokedAt: string | null }[] }>(
      await request(alice, '/api/v1/secrets'),
    );
    expect(listed.items.find((item) => item.name === 'mail')?.revokedAt).not.toBeNull();

    const auditRows = await tdb.auth.select().from(auditEvents).where(eq(auditEvents.actorUserId, alice.userId));
    expect(auditRows.map((row) => row.action).sort()).toEqual([
      'secret.revoke',
      'secret.rotate',
      'secret.store',
      'secret.store',
      'secret.update',
    ]);
    const auditText = JSON.stringify(auditRows);
    expect(auditText).not.toContain(ROTATED_PASSWORD);
    expect(alice.ctx.logs.join('\n')).not.toContain(ROTATED_PASSWORD);
  },
  TIMEOUT_MS,
);

test(
  'denying the card returns a denied tool error and stores nothing',
  async () => {
    const threadId = await chatThread(alice, 'secure-deny', [
      toolCall('deny-1', 'secrets_request', { ...mailRequest, name: 'never-stored' }),
      { deltas: ['ok'] },
    ]);
    const stream = await send(alice, threadId);
    const ask = await stream.until('approval-request');
    const denied = await request(alice, `/api/v1/approvals/${String(ask.approvalId)}`, {
      method: 'POST',
      body: { decision: 'deny' },
    });
    expect(denied.status).toBe(200);
    const events = await stream.rest();
    expect(toolResults(events, 'secrets_request')[0]).toMatchObject({ output: { error: 'denied' }, isError: true });
    const rows = await tdb.auth.select().from(secrets).where(eq(secrets.name, 'never-stored'));
    expect(rows).toEqual([]);
  },
  TIMEOUT_MS,
);

test(
  'an oauth card waits for the OAuth flow and rejects pasted values',
  async () => {
    const threadId = await chatThread(alice, 'oauth-card', [
      toolCall('oauth-1', 'secrets_request', {
        ...mailRequest,
        name: 'calendar-oauth',
        kind: 'oauth',
        oauth: {
          authorizeUrl: 'https://auth.example.com/authorize',
          tokenUrl: 'https://auth.example.com/token',
          scopes: ['calendar'],
          clientId: 'hector',
        },
      }),
      { deltas: ['ok'] },
    ]);
    const stream = await send(alice, threadId);
    const ask = await stream.until('approval-request');
    const approvalId = String(ask.approvalId);
    expect((await answer(alice, approvalId, { value: 'pasted-token-value' })).status).toBe(400);
    const pending = await tdb.auth.select().from(approvals).where(eq(approvals.id, approvalId));
    expect(pending[0]?.status).toBe('pending');
    await request(alice, `/api/v1/approvals/${approvalId}`, { method: 'POST', body: { decision: 'deny' } });
    const events = await stream.rest();
    expect(toolResults(events, 'secrets_request')[0]).toMatchObject({ isError: true });
  },
  TIMEOUT_MS,
);
