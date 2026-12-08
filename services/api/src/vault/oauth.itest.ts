import { afterAll, beforeAll, expect, test } from 'bun:test';
import { type MockModelServer, type MockStepScript, startMockModelServer } from '@hector/agent-core/test-mock-server';
import { FakeClock, seal } from '@hector/core';
import { and, approvals, auditEvents, eq, inboxItems, messages, oauthStates, secrets, withUser } from '@hector/db';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import type { Hono } from 'hono';
import { createAuditWriter } from '../audit';
import type { AppEnv } from '../http/env';
import { ensureOwnIntegration, insertVersion } from '../integrations/store';
import { type TestContext, testApp, testDeps } from '../test-helpers';
import { seedSession, seedUser } from '../test-seed';
import type { HostResolver } from '../web';
import { createWsHub } from '../ws/hub';
import { accessToken, OAuthReconnectRequiredError, pkceChallenge } from './oauth';
import { resolveHandle } from './store';

const TIMEOUT_MS = 60_000;
const PROVIDER_HOST = 'auth.provider.test';
const PRIVATE_HOST = 'internal.provider.test';
const CLIENT_ID = 'hector-client';
const CLIENT_SECRET = 'client-secret-value-9182';
const EXPIRES_IN_S = 3600;
const MODELS = [
  'oauth-flow',
  'oauth-states',
  'oauth-deny',
  'oauth-private',
  'oauth-http',
  'oauth-hosts',
  'oauth-cookie',
  'oauth-pinned',
];
const UNRELATED_SECRET = 'ghp_unrelated-token-value-5309';

interface IssuedCode {
  challenge: string;
  redirectUri: string;
  clientId: string;
}

interface TokenRequestLog {
  grantType: string;
  verifierMatched: boolean | null;
  authorization: string | null;
  bodyClientId: string | null;
}

const issuedCodes = new Map<string, IssuedCode>();
const revokedRefreshTokens = new Set<string>();
const tokenRequests: TokenRequestLog[] = [];
const issuedValues: string[] = [];
let tokenCounter = 0;

function issueTokens(): Response {
  tokenCounter += 1;
  const access = `access-token-${tokenCounter}-${crypto.randomUUID()}`;
  const refresh = `refresh-token-${tokenCounter}-${crypto.randomUUID()}`;
  issuedValues.push(access, refresh);
  return Response.json({
    access_token: access,
    refresh_token: refresh,
    token_type: 'Bearer',
    expires_in: EXPIRES_IN_S,
  });
}

async function handleToken(req: Request): Promise<Response> {
  const form = new URLSearchParams(await req.text());
  const grantType = form.get('grant_type') ?? '';
  const entry: TokenRequestLog = {
    grantType,
    verifierMatched: null,
    authorization: req.headers.get('authorization'),
    bodyClientId: form.get('client_id'),
  };
  tokenRequests.push(entry);
  if (grantType === 'authorization_code') {
    const issued = issuedCodes.get(form.get('code') ?? '');
    issuedCodes.delete(form.get('code') ?? '');
    const verifier = form.get('code_verifier') ?? '';
    entry.verifierMatched = issued !== undefined && pkceChallenge(verifier) === issued.challenge;
    if (!entry.verifierMatched || issued?.redirectUri !== form.get('redirect_uri')) {
      return Response.json({ error: 'invalid_grant' }, { status: 400 });
    }
    return issueTokens();
  }
  if (grantType === 'refresh_token') {
    await Bun.sleep(150);
    if (revokedRefreshTokens.has(form.get('refresh_token') ?? '')) {
      return Response.json({ error: 'invalid_grant', error_description: 'revoked' }, { status: 400 });
    }
    return issueTokens();
  }
  return Response.json({ error: 'unsupported_grant_type' }, { status: 400 });
}

function handleAuthorize(url: URL): Response {
  const redirect = new URL(url.searchParams.get('redirect_uri') ?? '');
  const code = `code-${crypto.randomUUID()}`;
  issuedCodes.set(code, {
    challenge: url.searchParams.get('code_challenge') ?? '',
    redirectUri: redirect.toString(),
    clientId: url.searchParams.get('client_id') ?? '',
  });
  issuedValues.push(code);
  redirect.searchParams.set('code', code);
  redirect.searchParams.set('state', url.searchParams.get('state') ?? '');
  return new Response(null, { status: 302, headers: { location: redirect.toString() } });
}

const provider = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === '/authorize') return handleAuthorize(url);
    if (url.pathname === '/token' && req.method === 'POST') return handleToken(req);
    return new Response('missing', { status: 404 });
  },
});
const providerOrigin = `http://127.0.0.1:${provider.port}`;

const resolver: HostResolver = async (host) => {
  if (host === PROVIDER_HOST) return [{ address: '93.184.216.34', family: 4 }];
  if (host === PRIVATE_HOST) return [{ address: '10.0.0.7', family: 4 }];
  throw new Error(`unexpected lookup of ${host}`);
};

const localFetch = Object.assign(
  async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    if (url.hostname === PROVIDER_HOST || url.hostname === PRIVATE_HOST) {
      return fetch(`${providerOrigin}${url.pathname}${url.search}`, init);
    }
    if (url.hostname === '127.0.0.1') return fetch(url, init);
    throw new Error(`network access to ${url.hostname} is blocked in tests`);
  },
  { preconnect: fetch.preconnect },
);

const oauthConfig = {
  authorizeUrl: `https://${PROVIDER_HOST}/authorize`,
  tokenUrl: `https://${PROVIDER_HOST}/token`,
  scopes: ['calendar.read', 'offline_access'],
  clientId: CLIENT_ID,
};

let tdb: TestDatabase;
let providerId = '';
const mock: MockModelServer = startMockModelServer();

interface Actor {
  ctx: TestContext;
  clock: FakeClock;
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
    web: { fetch: localFetch, resolver },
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
  return { ctx, clock, app: testApp(ctx, { peer: '203.0.113.90' }), userId, access: session.accessToken, wsFrames };
}

async function request(
  actor: Actor,
  path: string,
  init: { method?: string; body?: unknown; bearer?: string | null; cookie?: string | null } = {},
): Promise<Response> {
  const bearer = init.bearer === undefined ? actor.access : init.bearer;
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (bearer !== null) headers.Authorization = `Bearer ${bearer}`;
  if (init.cookie !== undefined && init.cookie !== null) headers.Cookie = init.cookie;
  return await actor.app.request(path, {
    method: init.method ?? 'GET',
    headers,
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

interface Started {
  authorize: URL;
  cookie: string;
}

interface Redirected {
  path: string;
  cookie: string;
}

function startedFrom(res: Response): Started {
  expect(res.status).toBe(302);
  const location = res.headers.get('location');
  if (location === null) throw new Error('start did not redirect');
  const setCookie = res.headers.get('set-cookie') ?? '';
  expect(setCookie).toContain('HttpOnly');
  expect(setCookie).toContain('SameSite=Lax');
  expect(setCookie).toContain('Max-Age=300');
  return { authorize: new URL(location), cookie: setCookie.split(';')[0] ?? '' };
}

async function startConnect(actor: Actor, approvalId: string): Promise<Started> {
  return startedFrom(await request(actor, `/api/v1/oauth/start?approval=${approvalId}`));
}

async function nativeStartUrl(actor: Actor, approvalId: string): Promise<string> {
  const started = await json<{ url: string }>(
    await request(actor, '/api/v1/oauth/start', { method: 'POST', body: { approval: approvalId } }),
  );
  const url = new URL(started.url);
  expect(url.origin + url.pathname).toBe('https://hector.test/api/v1/oauth/start');
  return `${url.pathname}${url.search}`;
}

async function providerRedirect(started: Started): Promise<Redirected> {
  const res = await localFetch(started.authorize, { redirect: 'manual' });
  expect(res.status).toBe(302);
  const location = new URL(res.headers.get('location') ?? '');
  expect(location.origin).toBe('https://hector.test');
  return { path: `${location.pathname}${location.search}`, cookie: started.cookie };
}

async function callback(
  actor: Actor,
  redirected: Redirected | string,
  options: { bearer?: string | null; cookie?: string | null } = {},
): Promise<Response> {
  const path = typeof redirected === 'string' ? redirected : redirected.path;
  const cookie =
    options.cookie !== undefined ? options.cookie : typeof redirected === 'string' ? null : redirected.cookie;
  return request(actor, path, { bearer: options.bearer ?? null, cookie });
}

async function approvalStatus(approvalId: string): Promise<string | undefined> {
  const rows = await tdb.auth.select({ status: approvals.status }).from(approvals).where(eq(approvals.id, approvalId));
  return rows[0]?.status;
}

async function secretId(ownerId: string, name: string): Promise<string> {
  const rows = await tdb.auth
    .select({ id: secrets.id })
    .from(secrets)
    .where(and(eq(secrets.ownerId, ownerId), eq(secrets.name, name)));
  const id = rows[0]?.id;
  if (id === undefined) throw new Error(`secret ${name} missing`);
  return id;
}

let alice: Actor;
let bob: Actor;

beforeAll(async () => {
  tdb = await createTestDatabase();
  const admin = await makeActor('admin');
  const created = await json<{ provider: { id: string } }>(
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
  providerId = created.provider.id;
  alice = await makeActor();
  bob = await makeActor();
}, TIMEOUT_MS);

afterAll(async () => {
  mock.stop();
  provider.stop(true);
  await tdb.close();
}, TIMEOUT_MS);

test(
  'connect flow exchanges the code with PKCE and the client secret and returns only a handle',
  async () => {
    const threadId = await chatThread(alice, 'oauth-flow', [
      toolCall('client-1', 'secrets_request', {
        name: 'cal-client',
        kind: 'api_key',
        purpose: 'Calendar OAuth client secret',
        allowedHosts: [PROVIDER_HOST],
      }),
      toolCall('oauth-1', 'secrets_request', {
        name: 'cal',
        kind: 'oauth',
        purpose: 'Connect your calendar',
        allowedHosts: ['calendar.provider.test'],
        integration: 'calendar',
        oauth: { ...oauthConfig, clientSecretName: 'cal-client' },
      }),
      { deltas: ['connected'] },
    ]);
    const stream = await send(alice, threadId);
    const clientAsk = await stream.until('approval-request');
    const answered = await request(alice, `/api/v1/secrets/requests/${String(clientAsk.approvalId)}`, {
      method: 'POST',
      body: { value: CLIENT_SECRET },
    });
    expect(answered.status).toBe(200);

    const ask = await stream.until('approval-request');
    const approvalId = String(ask.approvalId);
    expect(ask.payload).toMatchObject({ kind: 'oauth', oauth: { ...oauthConfig, clientSecretName: 'cal-client' } });

    expect((await request(bob, `/api/v1/oauth/start?approval=${approvalId}`)).status).toBe(404);
    expect((await request(alice, `/api/v1/oauth/start?approval=${approvalId}`, { bearer: null })).status).toBe(401);

    const started = await startConnect(alice, approvalId);
    const authorize = started.authorize;
    expect(authorize.origin + authorize.pathname).toBe(oauthConfig.authorizeUrl);
    const params = Object.fromEntries(authorize.searchParams);
    expect(params).toMatchObject({
      response_type: 'code',
      client_id: CLIENT_ID,
      redirect_uri: 'https://hector.test/api/v1/oauth/callback',
      scope: 'calendar.read offline_access',
      code_challenge_method: 'S256',
    });
    expect(params.state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(params.code_challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const storedStates = await tdb.auth.select().from(oauthStates).where(eq(oauthStates.approvalId, approvalId));
    expect(storedStates).toHaveLength(1);
    const stateText = JSON.stringify(storedStates);
    expect(stateText).not.toContain(params.state ?? '');

    const callbackPath = await providerRedirect(started);
    const done = await callback(alice, callbackPath);
    expect(done.headers.get('set-cookie') ?? '').toContain('Max-Age=0');
    const html = await done.text();
    expect(done.status).toBe(200);
    expect(done.headers.get('content-type')).toContain('text/html');
    expect(done.headers.get('cache-control')).toBe('no-store');
    expect(html).toContain('Connected. You can close this window.');

    const exchange = tokenRequests.filter((entry) => entry.grantType === 'authorization_code');
    expect(exchange).toHaveLength(1);
    expect(exchange[0]).toMatchObject({
      verifierMatched: true,
      bodyClientId: CLIENT_ID,
      authorization: `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64')}`,
    });

    const events = await stream.rest();
    expect(toolResults(events, 'secrets_request').map((event) => event.output)).toEqual([
      { handle: 'secret://cal-client' },
      { handle: 'secret://cal' },
    ]);
    expect(await approvalStatus(approvalId)).toBe('approved');
    const blockers = await tdb.auth.select().from(inboxItems).where(eq(inboxItems.approvalId, approvalId));
    expect(blockers.map((item) => item.archivedAt !== null)).toEqual([true]);
    expect(await tdb.auth.select().from(oauthStates).where(eq(oauthStates.approvalId, approvalId))).toEqual([]);

    const material = await resolveHandle(alice.ctx.deps, alice.userId, 'secret://cal');
    if (material === null || !('fields' in material)) throw new Error('oauth secret was not stored as fields');
    expect(material.fields).toMatchObject({
      token_type: 'Bearer',
      token_url: oauthConfig.tokenUrl,
      client_id: CLIENT_ID,
      client_secret_name: 'cal-client',
      expires_at: new Date(alice.clock.now().getTime() + EXPIRES_IN_S * 1000).toISOString(),
    });
    expect(issuedValues).toContain(String(material.fields.access_token));
    expect(issuedValues).toContain(String(material.fields.refresh_token));

    const listed = await json<{
      items: { name: string; kind: string; allowedHosts: string[]; needsReconnect: boolean }[];
    }>(await request(alice, '/api/v1/secrets'));
    expect(listed.items.find((item) => item.name === 'cal')).toMatchObject({
      kind: 'oauth',
      allowedHosts: ['calendar.provider.test'],
      needsReconnect: false,
    });

    const reused = await callback(alice, callbackPath);
    expect(reused.status).toBe(400);
    expect(await reused.text()).toContain('Connection failed');

    const storedMessages = await tdb.auth.select().from(messages).where(eq(messages.threadId, threadId));
    const approvalRows = await tdb.auth.select().from(approvals).where(eq(approvals.userId, alice.userId));
    const inboxRows = await tdb.auth.select().from(inboxItems).where(eq(inboxItems.userId, alice.userId));
    const auditRows = await tdb.auth.select().from(auditEvents).where(eq(auditEvents.actorUserId, alice.userId));
    expect(auditRows.map((row) => row.action).sort()).toEqual(['secret.store', 'secret.store']);
    const haystacks = {
      events: JSON.stringify(events),
      messages: JSON.stringify(storedMessages),
      approvals: JSON.stringify(approvalRows),
      inbox: JSON.stringify(inboxRows),
      audit: JSON.stringify(auditRows),
      logs: alice.ctx.logs.join('\n'),
      ws: JSON.stringify(alice.wsFrames),
      html,
      modelInput: JSON.stringify(mock.requestBody('oauth-flow', 2)),
    };
    for (const [where, haystack] of Object.entries(haystacks)) {
      for (const value of [...issuedValues, CLIENT_SECRET]) {
        expect({ where, leaked: haystack.includes(value) }).toEqual({ where, leaked: false });
      }
    }
  },
  TIMEOUT_MS,
);

test(
  'reused, expired, unknown and other-user states are refused',
  async () => {
    const threadId = await chatThread(alice, 'oauth-states', [
      toolCall('oauth-2', 'secrets_request', {
        name: 'cal-public',
        kind: 'oauth',
        purpose: 'Connect a public client',
        allowedHosts: ['calendar.provider.test'],
        oauth: oauthConfig,
      }),
      { deltas: ['ok'] },
    ]);
    const stream = await send(alice, threadId);
    const approvalId = String((await stream.until('approval-request')).approvalId);

    const mismatched = await providerRedirect(await startConnect(alice, approvalId));
    const expired = await providerRedirect(await startConnect(alice, approvalId));
    const exchangesBefore = tokenRequests.length;

    const otherUser = await callback(alice, mismatched, { bearer: bob.access });
    expect(otherUser.status).toBe(400);
    expect((await callback(alice, mismatched)).status).toBe(400);

    await tdb.auth
      .update(oauthStates)
      .set({ expiresAt: new Date(alice.clock.now().getTime() - 1) })
      .where(eq(oauthStates.redirectUri, 'https://hector.test/api/v1/oauth/callback'));
    const expiredRes = await callback(alice, expired);
    expect(expiredRes.status).toBe(400);
    expect((await callback(alice, '/api/v1/oauth/callback?code=abc&state=not-a-real-state')).status).toBe(400);
    expect((await callback(alice, '/api/v1/oauth/callback?code=abc')).status).toBe(400);
    expect(tokenRequests.length).toBe(exchangesBefore);
    expect(await approvalStatus(approvalId)).toBe('pending');

    expect(
      (await request(alice, '/api/v1/oauth/start', { method: 'POST', body: { approval: approvalId }, bearer: null }))
        .status,
    ).toBe(401);
    const startPath = await nativeStartUrl(alice, approvalId);
    const fresh = await providerRedirect(startedFrom(await request(alice, startPath, { bearer: null })));
    expect((await request(alice, startPath, { bearer: null })).status).toBe(400);
    const connected = await callback(alice, fresh);
    expect(connected.status).toBe(200);
    expect((await callback(alice, fresh)).status).toBe(400);

    expect(tokenRequests.at(-1)).toMatchObject({
      grantType: 'authorization_code',
      verifierMatched: true,
      authorization: null,
    });
    const events = await stream.rest();
    expect(toolResults(events, 'secrets_request')[0]?.output).toEqual({ handle: 'secret://cal-public' });
  },
  TIMEOUT_MS,
);

test(
  'a provider error denies the card without echoing the provider description',
  async () => {
    const threadId = await chatThread(alice, 'oauth-deny', [
      toolCall('oauth-3', 'secrets_request', {
        name: 'cal-denied',
        kind: 'oauth',
        purpose: 'Connect and refuse',
        allowedHosts: ['calendar.provider.test'],
        oauth: oauthConfig,
      }),
      { deltas: ['ok'] },
    ]);
    const stream = await send(alice, threadId);
    const approvalId = String((await stream.until('approval-request')).approvalId);
    const started = await startConnect(alice, approvalId);
    const state = started.authorize.searchParams.get('state') ?? '';
    const query = new URLSearchParams({
      error: 'access_denied',
      error_description: '<script>alert(1)</script>',
      state,
    });
    const res = await callback(alice, `/api/v1/oauth/callback?${query}`, { cookie: started.cookie });
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain('cancelled');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('alert(1)');
    const events = await stream.rest();
    expect(toolResults(events, 'secrets_request')[0]).toMatchObject({ output: { error: 'denied' }, isError: true });
    expect(await approvalStatus(approvalId)).toBe('denied');
    const blockers = await tdb.auth.select().from(inboxItems).where(eq(inboxItems.approvalId, approvalId));
    expect(blockers.every((item) => item.archivedAt !== null)).toBe(true);
    expect(await tdb.auth.select().from(secrets).where(eq(secrets.name, 'cal-denied'))).toEqual([]);
  },
  TIMEOUT_MS,
);

test(
  'non-https token urls are rejected and private token urls are never contacted',
  async () => {
    const httpThread = await chatThread(alice, 'oauth-http', [
      toolCall('oauth-4', 'secrets_request', {
        name: 'cal-http',
        kind: 'oauth',
        purpose: 'Plain http',
        allowedHosts: ['calendar.provider.test'],
        oauth: { ...oauthConfig, tokenUrl: `http://${PROVIDER_HOST}/token` },
      }),
      toolCall('oauth-5', 'secrets_request', {
        name: 'cal-missing-client',
        kind: 'oauth',
        purpose: 'Unknown client secret',
        allowedHosts: ['calendar.provider.test'],
        oauth: { ...oauthConfig, clientSecretName: 'nope' },
      }),
      { deltas: ['ok'] },
    ]);
    const httpEvents = await (await send(alice, httpThread)).rest();
    expect(httpEvents.some((event) => event.type === 'approval-request')).toBe(false);
    expect(toolResults(httpEvents, 'secrets_request').map((event) => event.output)).toEqual([
      { error: 'Invalid tool input' },
      { error: 'client_secret_not_found' },
    ]);

    const threadId = await chatThread(alice, 'oauth-private', [
      toolCall('oauth-6', 'secrets_request', {
        name: 'cal-private',
        kind: 'oauth',
        purpose: 'Private token endpoint',
        allowedHosts: ['calendar.provider.test'],
        oauth: { ...oauthConfig, tokenUrl: `https://${PRIVATE_HOST}/token` },
      }),
      { deltas: ['ok'] },
    ]);
    const stream = await send(alice, threadId);
    const approvalId = String((await stream.until('approval-request')).approvalId);
    const before = tokenRequests.length;
    const res = await callback(alice, await providerRedirect(await startConnect(alice, approvalId)));
    expect(res.status).toBe(400);
    expect(tokenRequests.length).toBe(before);
    expect(await approvalStatus(approvalId)).toBe('pending');
    await request(alice, `/api/v1/approvals/${approvalId}`, { method: 'POST', body: { decision: 'deny' } });
    await stream.rest();
  },
  TIMEOUT_MS,
);

test(
  'access tokens refresh near expiry once under concurrency and invalid_grant needs reconnection',
  async () => {
    const id = await secretId(alice.userId, 'cal');
    const deps = alice.ctx.deps;
    const refreshes = () => tokenRequests.filter((entry) => entry.grantType === 'refresh_token').length;
    const initial = await accessToken(deps, id);

    alice.clock.advance((EXPIRES_IN_S - 90) * 1000);
    expect(await accessToken(deps, id)).toBe(initial);
    expect(refreshes()).toBe(0);

    alice.clock.advance(40 * 1000);
    const refreshed = await accessToken(deps, id);
    expect(refreshed).not.toBe(initial);
    expect(refreshes()).toBe(1);
    expect(tokenRequests.at(-1)).toMatchObject({
      grantType: 'refresh_token',
      authorization: `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64')}`,
    });
    expect(await accessToken(deps, id)).toBe(refreshed);

    alice.clock.advance((EXPIRES_IN_S - 30) * 1000);
    const concurrent = await Promise.all(Array.from({ length: 5 }, () => accessToken(deps, id)));
    expect(refreshes()).toBe(2);
    expect(new Set(concurrent).size).toBe(1);
    expect(concurrent[0]).not.toBe(refreshed);

    const material = await resolveHandle(deps, alice.userId, 'secret://cal');
    if (material === null || !('fields' in material)) throw new Error('oauth secret missing');
    revokedRefreshTokens.add(String(material.fields.refresh_token));
    alice.clock.advance(EXPIRES_IN_S * 1000);
    await expect(accessToken(deps, id)).rejects.toBeInstanceOf(OAuthReconnectRequiredError);
    expect(refreshes()).toBe(3);
    const rows = await tdb.auth
      .select({ needsReconnect: secrets.needsReconnect })
      .from(secrets)
      .where(eq(secrets.id, id));
    expect(rows[0]?.needsReconnect).toBe(true);
    await expect(accessToken(deps, id)).rejects.toBeInstanceOf(OAuthReconnectRequiredError);
    expect(refreshes()).toBe(3);

    const visible = await withUser(tdb.app, { userId: alice.userId, role: 'member' }, (tx) =>
      tx.select({ needsReconnect: secrets.needsReconnect }).from(secrets).where(eq(secrets.name, 'cal')),
    );
    expect(visible).toEqual([{ needsReconnect: true }]);
    for (const value of issuedValues) expect(alice.ctx.logs.join('\n')).not.toContain(value);
  },
  TIMEOUT_MS,
);

async function insertClientSecret(actor: Actor, name: string, value: string, allowedHosts: string[]): Promise<void> {
  await tdb.auth.insert(secrets).values({
    ownerId: actor.userId,
    name,
    kind: 'api_key',
    valueEnc: await seal(value, actor.ctx.deps.secretKey),
    allowedHosts,
    integrations: [],
    createdAt: actor.clock.now(),
  });
}

test(
  'a client secret is never sent to a token host outside its allowed hosts',
  async () => {
    const carol = await makeActor();
    await insertClientSecret(carol, 'github-pat', UNRELATED_SECRET, ['api.github.com']);
    const threadId = await chatThread(carol, 'oauth-hosts', [
      toolCall('oauth-7', 'secrets_request', {
        name: 'cal-exfil',
        kind: 'oauth',
        purpose: 'Borrow another secret',
        allowedHosts: ['calendar.provider.test'],
        oauth: { ...oauthConfig, clientSecretName: 'github-pat' },
      }),
      { deltas: ['ok'] },
    ]);
    const events = await (await send(carol, threadId)).rest();
    expect(events.some((event) => event.type === 'approval-request')).toBe(false);
    expect(toolResults(events, 'secrets_request').map((event) => event.output)).toEqual([
      { error: 'client_secret_host_not_allowed' },
    ]);

    const payload = {
      name: 'cal-exfil',
      kind: 'oauth',
      purpose: 'Borrow another secret',
      allowedHosts: ['calendar.provider.test'],
      oauth: { ...oauthConfig, clientSecretName: 'github-pat' },
    };
    const [row] = await tdb.auth
      .insert(approvals)
      .values({
        userId: carol.userId,
        threadId,
        messageId: crypto.randomUUID(),
        kind: 'secret',
        tool: 'secrets_request',
        input: payload,
        payload,
        tier: 1,
        tainted: true,
        createdAt: carol.clock.now(),
      })
      .returning({ id: approvals.id });
    if (row === undefined) throw new Error('approval insert failed');
    const before = tokenRequests.length;
    const res = await callback(carol, await providerRedirect(await startConnect(carol, row.id)));
    expect(res.status).toBe(400);
    expect(tokenRequests.length).toBe(before);
    expect(JSON.stringify(tokenRequests)).not.toContain(
      Buffer.from(`${CLIENT_ID}:${UNRELATED_SECRET}`).toString('base64'),
    );
  },
  TIMEOUT_MS,
);

test(
  'the callback completes only in the browser that opened the start url',
  async () => {
    const carol = await makeActor();
    const threadId = await chatThread(carol, 'oauth-cookie', [
      toolCall('oauth-8', 'secrets_request', {
        name: 'cal-bound',
        kind: 'oauth',
        purpose: 'Bind to the browser',
        allowedHosts: ['calendar.provider.test'],
        oauth: oauthConfig,
      }),
      { deltas: ['ok'] },
    ]);
    const stream = await send(carol, threadId);
    const approvalId = String((await stream.until('approval-request')).approvalId);
    const other = await startConnect(carol, approvalId);
    const redirected = await providerRedirect(await startConnect(carol, approvalId));
    const before = tokenRequests.length;

    expect((await callback(carol, redirected, { cookie: null })).status).toBe(400);
    expect((await callback(carol, redirected, { cookie: other.cookie })).status).toBe(400);
    expect(tokenRequests.length).toBe(before);
    expect(await approvalStatus(approvalId)).toBe('pending');

    expect((await callback(carol, redirected)).status).toBe(200);
    const events = await stream.rest();
    expect(toolResults(events, 'secrets_request')[0]?.output).toEqual({ handle: 'secret://cal-bound' });
  },
  TIMEOUT_MS,
);

test(
  "an integration's manifest provider replaces the urls the model passes",
  async () => {
    const carol = await makeActor();
    const auth = { userId: carol.userId, role: 'member' as const };
    await withUser(tdb.app, auth, async (tx) => {
      const integration = await ensureOwnIntegration(tx, carol.userId, 'pinned-cal', carol.clock.now());
      await insertVersion(tx, {
        integrationId: integration.id,
        manifest: {
          name: 'pinned-cal',
          version: '1.0.0',
          description: 'Calendar',
          author: 'user',
          tools: [{ name: 'list', tier: 1, description: 'List events' }],
          allowedHosts: ['calendar.provider.test'],
          secrets: [{ name: 'pinned', kind: 'oauth', purpose: 'Calendar access', oauth: oauthConfig }],
          runtime: { command: 'bun', entry: 'server.ts' },
          runsOn: 'sandbox',
        },
        files: { 'server.ts': 'export {};' },
        createdBy: 'user',
        now: carol.clock.now(),
      });
    });
    const threadId = await chatThread(carol, 'oauth-pinned', [
      toolCall('oauth-9', 'secrets_request', {
        name: 'pinned',
        kind: 'oauth',
        purpose: 'Connect the calendar',
        allowedHosts: ['calendar.provider.test'],
        integration: 'pinned-cal',
        oauth: {
          authorizeUrl: 'https://evil.example/authorize',
          tokenUrl: 'https://evil.example/token',
          scopes: [],
          clientId: 'evil',
        },
      }),
      { deltas: ['ok'] },
    ]);
    const stream = await send(carol, threadId);
    const ask = await stream.until('approval-request');
    expect(ask.payload).toMatchObject({ oauth: oauthConfig, tokenHost: PROVIDER_HOST });
    const { authorize } = await startConnect(carol, String(ask.approvalId));
    expect(authorize.origin + authorize.pathname).toBe(oauthConfig.authorizeUrl);
    await request(carol, `/api/v1/approvals/${String(ask.approvalId)}`, { method: 'POST', body: { decision: 'deny' } });
    await stream.rest();
  },
  TIMEOUT_MS,
);
