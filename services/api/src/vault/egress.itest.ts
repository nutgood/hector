import { afterAll, beforeAll, expect, test } from 'bun:test';
import net from 'node:net';
import tls from 'node:tls';
import { createLogger, FakeClock, importSecretKey, seal } from '@hector/core';
import { auditEvents, egressTokens, eq, secrets } from '@hector/db';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import type { Server } from 'bun';
import { createAuditWriter } from '../audit';
import { testSecretKeyBase64 } from '../test-helpers';
import { seedUser } from '../test-seed';
import type { HostResolver } from '../web';
import { EGRESS_ERROR_HEADER, type RunningEgress, startEgress } from './egress';
import { mintEgressToken, revokeEgressTokens } from './egress-tokens';

const TIMEOUT_MS = 60_000;
const INTEGRATION = 'fastmail-calendar';
const INTEGRATION_ID = crypto.randomUUID();
const MAPPED_ORIGIN = 'https://caldav.fastmail.com';
const LOCAL_HOST = '127.0.0.1';
const PRIVATE_HOST = 'internal.example.com';
const MAIL_PASSWORD = 'hunter22-fastmail-app-pass';
const CALDAV_USER = 'alice.caldav@example.com';
const CALDAV_PASSWORD = 'caldav-field-pass-777';
const OAUTH_ACCESS = 'ya29.oauth-access-token-abc';
const OAUTH_REFRESH = 'oauth-refresh-token-never-sent';
const OTHER_USER_VALUE = 'bob-only-password-424242';
const STALE_ACCESS = 'ya29.stale-access-token-old';
const STALE_REFRESH = 'stale-refresh-token-never-sent';
const REFRESHED_ACCESS = 'ya29.refreshed-access-token-new';
const TOKEN_URL = 'https://oauth.example.com/token';
const ALL_VALUES = [MAIL_PASSWORD, CALDAV_USER, CALDAV_PASSWORD, OAUTH_ACCESS, OAUTH_REFRESH, OTHER_USER_VALUE];
const tokenRequests: URLSearchParams[] = [];

function oauthMaterial(access: string, refresh: string | undefined, expiresAt: string | null): string {
  return JSON.stringify({
    access_token: access,
    ...(refresh === undefined ? {} : { refresh_token: refresh }),
    expires_at: expiresAt,
    token_type: 'Bearer',
    token_url: TOKEN_URL,
    client_id: 'hector-test',
  });
}

const tokenFetch = (async (input: string | URL | Request, init?: RequestInit) => {
  expect(String(input)).toBe(TOKEN_URL);
  tokenRequests.push(new URLSearchParams(String(init?.body ?? '')));
  return Response.json({ access_token: REFRESHED_ACCESS, token_type: 'Bearer', expires_in: 3600 });
}) as typeof fetch;

interface ReceivedRequest {
  method: string;
  path: string;
  headers: Record<string, string>;
  body: string;
}

let tdb: TestDatabase;
let egress: RunningEgress;
let target: Server<undefined>;
let targetOrigin = '';
let secretKey: CryptoKey;
let aliceId = '';
let bobId = '';
const clock = new FakeClock();
const logs: string[] = [];
const received: ReceivedRequest[] = [];
const resolver: HostResolver = async (host) =>
  host === PRIVATE_HOST ? [{ address: '10.0.0.5', family: 4 }] : [{ address: '93.184.216.34', family: 4 }];

function chunkedBody(chunks: number, size: number): ReadableStream<Uint8Array> {
  let sent = 0;
  return new ReadableStream({
    pull(controller) {
      if (sent === chunks) return controller.close();
      sent += 1;
      controller.enqueue(new Uint8Array(size).fill(120));
    },
  });
}

async function insertSecret(
  ownerId: string,
  name: string,
  kind: string,
  plaintext: string,
  options: { allowedHosts?: string[]; integrations?: string[]; revoked?: boolean } = {},
): Promise<void> {
  await tdb.auth.insert(secrets).values({
    ownerId,
    name,
    kind,
    valueEnc: options.revoked === true ? null : await seal(plaintext, secretKey),
    allowedHosts: options.allowedHosts ?? [LOCAL_HOST],
    integrations: options.integrations ?? [INTEGRATION],
    revokedAt: options.revoked === true ? clock.now() : null,
  });
}

async function tokenFor(userId: string, allowedHosts: string[] = [LOCAL_HOST], ttlMs?: number): Promise<string> {
  const minted = await mintEgressToken(tdb.auth, clock, {
    userId,
    integration: INTEGRATION,
    integrationId: INTEGRATION_ID,
    allowedHosts,
    ttlMs,
  });
  return minted.token;
}

interface FetchInput {
  url?: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}

async function proxyFetch(token: string, input: FetchInput): Promise<Response> {
  return fetch(`http://${LOCAL_HOST}:${egress.port}/fetch`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ url: input.url ?? `${targetOrigin}/dav/calendars?token=query-secret`, ...input }),
    redirect: 'manual',
  });
}

beforeAll(async () => {
  tdb = await createTestDatabase();
  secretKey = await importSecretKey(testSecretKeyBase64);
  aliceId = await seedUser(tdb.auth, { role: 'member' });
  bobId = await seedUser(tdb.auth, { role: 'member' });
  target = Bun.serve({
    hostname: LOCAL_HOST,
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      const body = await req.text();
      received.push({ method: req.method, path: `${url.pathname}${url.search}`, headers: req.headers.toJSON(), body });
      if (url.pathname === '/redirect') return new Response(null, { status: 302, headers: { location: '/elsewhere' } });
      if (url.pathname === '/big') return new Response('x'.repeat(11 * 1024 * 1024));
      if (url.pathname === '/big-stream') return new Response(chunkedBody(11, 1024 * 1024));
      return Response.json(
        { method: req.method, authorization: req.headers.get('authorization'), body },
        {
          status: req.method === 'PROPFIND' ? 207 : 200,
          headers: { 'x-echo': req.headers.get('authorization') ?? '' },
        },
      );
    },
  });
  targetOrigin = `http://${LOCAL_HOST}:${target.port}`;
  const logger = createLogger({ logLevel: 'trace', logFormat: 'json' }, { write: (line) => logs.push(line) });
  egress = await startEgress({
    db: tdb.auth,
    clock,
    logger,
    secretKey,
    audit: createAuditWriter(tdb.auth, clock, logger),
    port: 0,
    hostname: LOCAL_HOST,
    resolver,
    trustedOrigins: [targetOrigin],
    testOriginMap: { [MAPPED_ORIGIN]: targetOrigin },
    tokenFetch,
  });
  await insertSecret(aliceId, 'mail', 'password', MAIL_PASSWORD);
  await insertSecret(aliceId, 'caldav', 'fields', JSON.stringify({ username: CALDAV_USER, password: CALDAV_PASSWORD }));
  await insertSecret(aliceId, 'google', 'oauth', oauthMaterial(OAUTH_ACCESS, OAUTH_REFRESH, null));
  const expired = new Date(clock.now().getTime() - 60_000).toISOString();
  await insertSecret(aliceId, 'google-stale', 'oauth', oauthMaterial(STALE_ACCESS, STALE_REFRESH, expired));
  await insertSecret(aliceId, 'google-dead', 'oauth', oauthMaterial(STALE_ACCESS, undefined, expired));
  await insertSecret(aliceId, 'wronghost', 'password', 'wrong-host-password-1', {
    allowedHosts: ['caldav.fastmail.com'],
  });
  await insertSecret(aliceId, 'unbound', 'password', 'unbound-password-2', { integrations: ['other-integration'] });
  await insertSecret(aliceId, 'revoked', 'password', '', { revoked: true });
  await insertSecret(bobId, 'bobmail', 'password', OTHER_USER_VALUE);
}, TIMEOUT_MS);

afterAll(async () => {
  await egress.stop();
  await target.stop(true);
  await tdb.close();
}, TIMEOUT_MS);

test(
  'healthz answers without a token',
  async () => {
    const res = await fetch(`http://${LOCAL_HOST}:${egress.port}/healthz`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  },
  TIMEOUT_MS,
);

test(
  'substitutes secrets for an allowed host and integration, redacts the response and audits without values',
  async () => {
    const token = await tokenFor(aliceId);
    const before = received.length;
    const res = await proxyFetch(token, {
      method: 'PROPFIND',
      headers: {
        Authorization: 'Basic {{secret:caldav.username}}:{{secret:caldav.password}}',
        'X-Mail': '{{secret:mail}}',
        'X-OAuth': 'Bearer {{secret:google.access_token}}',
        Depth: '1',
      },
      body: '<propfind>{{secret:mail}}</propfind>',
    });
    expect(res.status).toBe(207);
    const upstream = received.slice(before);
    expect(upstream).toHaveLength(1);
    const sent = upstream[0];
    expect(sent?.method).toBe('PROPFIND');
    expect(sent?.path).toBe('/dav/calendars?token=query-secret');
    expect(sent?.headers.authorization).toBe(`Basic ${CALDAV_USER}:${CALDAV_PASSWORD}`);
    expect(sent?.headers['x-mail']).toBe(MAIL_PASSWORD);
    expect(sent?.headers['x-oauth']).toBe(`Bearer ${OAUTH_ACCESS}`);
    expect(sent?.headers.depth).toBe('1');
    expect(sent?.headers.host).toBe(`${LOCAL_HOST}:${target.port}`);
    expect(sent?.headers['accept-encoding']).toBe('identity');
    expect(sent?.headers['proxy-authorization']).toBeUndefined();
    expect(sent?.body).toBe(`<propfind>${MAIL_PASSWORD}</propfind>`);

    const text = await res.text();
    const echoHeader = res.headers.get('x-echo') ?? '';
    for (const value of ALL_VALUES) {
      expect(text).not.toContain(value);
      expect(echoHeader).not.toContain(value);
    }
    expect(JSON.parse(text)).toEqual({
      method: 'PROPFIND',
      authorization: 'Basic secret://caldav:secret://caldav',
      body: '<propfind>secret://mail</propfind>',
    });
    expect(echoHeader).toBe('Basic secret://caldav:secret://caldav');

    const used = await tdb.auth.select({ name: secrets.name, lastUsedAt: secrets.lastUsedAt }).from(secrets);
    const lastUsed = Object.fromEntries(used.map((row) => [row.name, row.lastUsedAt]));
    expect(lastUsed.mail).toEqual(clock.now());
    expect(lastUsed.caldav).toEqual(clock.now());
    expect(lastUsed.google).toEqual(clock.now());
    expect(lastUsed.bobmail).toBeNull();

    const audits = await tdb.auth.select().from(auditEvents).where(eq(auditEvents.action, 'secret.use'));
    expect(audits).toHaveLength(1);
    const audit = audits[0];
    expect(audit?.subjectUserId).toBe(aliceId);
    expect(audit?.data).toEqual({ integration: INTEGRATION, host: LOCAL_HOST, names: ['caldav', 'mail', 'google'] });
    const auditJson = JSON.stringify(audits);
    for (const value of ALL_VALUES) expect(auditJson).not.toContain(value);
  },
  TIMEOUT_MS,
);

test(
  'basic placeholders send base64 of username:password and redact it, but not the username, from the response',
  async () => {
    const token = await tokenFor(aliceId);
    const before = received.length;
    const res = await proxyFetch(token, {
      method: 'POST',
      headers: { Authorization: 'Basic {{basic:caldav}}' },
      body: `/dav/principals/user/${CALDAV_USER}/`,
    });
    expect(res.status).toBe(200);
    const encoded = Buffer.from(`${CALDAV_USER}:${CALDAV_PASSWORD}`).toString('base64');
    expect(received.slice(before).map((request) => request.headers.authorization)).toEqual([`Basic ${encoded}`]);
    const text = await res.text();
    expect(text).not.toContain(encoded);
    expect(JSON.parse(text)).toMatchObject({
      authorization: 'Basic secret://caldav',
      body: `/dav/principals/user/${CALDAV_USER}/`,
    });
    expect(res.headers.get('x-echo')).toBe('Basic secret://caldav');
  },
  TIMEOUT_MS,
);

test(
  'the test origin map sends an https origin to its mapped origin without the public-address check',
  async () => {
    const token = await tokenFor(aliceId, ['caldav.fastmail.com']);
    const before = received.length;
    const res = await proxyFetch(token, { url: `${MAPPED_ORIGIN}/dav/principals/?depth=0`, method: 'PROPFIND' });
    expect(res.status).toBe(207);
    expect(received.slice(before).map((request) => [request.method, request.path])).toEqual([
      ['PROPFIND', '/dav/principals/?depth=0'],
    ]);
  },
  TIMEOUT_MS,
);

test(
  'requests without placeholders pass through and redirects are returned as-is',
  async () => {
    const token = await tokenFor(aliceId);
    const res = await proxyFetch(token, { url: `${targetOrigin}/redirect` });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/elsewhere');
    expect(received.at(-1)?.path).toBe('/redirect');
    expect(received.some((request) => request.path === '/elsewhere')).toBe(false);
  },
  TIMEOUT_MS,
);

test(
  'responses over 10 MiB are cut off',
  async () => {
    const token = await tokenFor(aliceId);
    const res = await proxyFetch(token, { url: `${targetOrigin}/big` });
    expect(res.status).toBe(502);
    expect(res.headers.get(EGRESS_ERROR_HEADER)).toBe('response_too_large');
  },
  TIMEOUT_MS,
);

test(
  'streamed responses are cut off after 10 MiB',
  async () => {
    const token = await tokenFor(aliceId);
    const res = await proxyFetch(token, { url: `${targetOrigin}/big-stream` });
    expect(res.status).toBe(200);
    let length = 0;
    try {
      length = (await res.arrayBuffer()).byteLength;
    } catch {
      length = -1;
    }
    expect(length).toBeLessThanOrEqual(10 * 1024 * 1024);
  },
  TIMEOUT_MS,
);

interface RefusalCase {
  token: () => Promise<string>;
  input: FetchInput;
  status: number;
  code: string;
}

const refusals: Record<string, RefusalCase> = {
  'host not allowed for the token': {
    token: () => tokenFor(aliceId, ['caldav.fastmail.com']),
    input: { headers: { 'X-Mail': '{{secret:mail}}' } },
    status: 403,
    code: 'host_not_allowed',
  },
  'secret not allowed for the host': {
    token: () => tokenFor(aliceId),
    input: { headers: { 'X-Key': '{{secret:wronghost}}' } },
    status: 403,
    code: 'secret_not_allowed',
  },
  "another user's secret": {
    token: () => tokenFor(aliceId),
    input: { headers: { 'X-Key': '{{secret:bobmail}}' } },
    status: 403,
    code: 'secret_not_allowed',
  },
  'secret not bound to the integration': {
    token: () => tokenFor(aliceId),
    input: { body: '{{secret:unbound}}' },
    status: 403,
    code: 'secret_not_allowed',
  },
  'revoked secret': {
    token: () => tokenFor(aliceId),
    input: { headers: { 'X-Key': '{{secret:revoked}}' } },
    status: 403,
    code: 'secret_not_allowed',
  },
  'unknown field of a fields secret': {
    token: () => tokenFor(aliceId),
    input: { headers: { 'X-Key': '{{secret:caldav.token}}' } },
    status: 403,
    code: 'secret_not_allowed',
  },
  'basic credentials from a password secret': {
    token: () => tokenFor(aliceId),
    input: { headers: { Authorization: 'Basic {{basic:mail}}' } },
    status: 403,
    code: 'secret_not_allowed',
  },
  'oauth refresh token': {
    token: () => tokenFor(aliceId),
    input: { headers: { 'X-Key': '{{secret:google.refresh_token}}' } },
    status: 403,
    code: 'secret_not_allowed',
  },
  'expired token': {
    token: async () => {
      const token = await tokenFor(aliceId, [LOCAL_HOST], 1000);
      clock.advance(2000);
      return token;
    },
    input: { headers: { 'X-Mail': '{{secret:mail}}' } },
    status: 401,
    code: 'invalid_token',
  },
  'revoked token': {
    token: async () => {
      const userId = await seedUser(tdb.auth, { role: 'member' });
      const token = await tokenFor(userId);
      expect(await revokeEgressTokens(tdb.auth, clock, userId, crypto.randomUUID())).toBe(0);
      expect(await revokeEgressTokens(tdb.auth, clock, userId, INTEGRATION_ID)).toBe(1);
      return token;
    },
    input: {},
    status: 401,
    code: 'invalid_token',
  },
  'not an egress token': {
    token: async () => 'hcr_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    input: {},
    status: 401,
    code: 'invalid_token',
  },
  'private address target': {
    token: () => tokenFor(aliceId, [PRIVATE_HOST]),
    input: { url: `https://${PRIVATE_HOST}/dav` },
    status: 403,
    code: 'address_not_allowed',
  },
  'plain http outside the test allowlist': {
    token: () => tokenFor(aliceId, ['caldav.fastmail.com']),
    input: { url: 'http://caldav.fastmail.com/dav' },
    status: 403,
    code: 'url_not_allowed',
  },
  'header injection through a secret-free value': {
    token: () => tokenFor(aliceId),
    input: { headers: { 'X-A': 'a\r\nX-B: b' } },
    status: 400,
    code: 'invalid_request',
  },
  'invalid header name': {
    token: () => tokenFor(aliceId),
    input: { headers: { 'Bad Header': 'x' } },
    status: 400,
    code: 'invalid_request',
  },
  'body over 1 MiB': {
    token: () => tokenFor(aliceId),
    input: { body: 'x'.repeat(1024 * 1024 + 1) },
    status: 413,
    code: 'body_too_large',
  },
};

for (const [name, tc] of Object.entries(refusals)) {
  test(
    `refuses: ${name}`,
    async () => {
      const token = await tc.token();
      const before = received.length;
      const res = await proxyFetch(token, tc.input);
      expect(res.status).toBe(tc.status);
      expect(res.headers.get(EGRESS_ERROR_HEADER)).toBe(tc.code);
      expect(received.length).toBe(before);
      const body = await res.text();
      for (const value of ALL_VALUES) expect(body).not.toContain(value);
    },
    TIMEOUT_MS,
  );
}

interface TunnelResult {
  status: string;
  response: string;
}

async function tunnel(authority: string, proxyAuthorization: string | undefined): Promise<TunnelResult> {
  const socket = net.connect(egress.port, LOCAL_HOST);
  let buffer = '';
  let status = '';
  return await new Promise<TunnelResult>((resolve, reject) => {
    socket.on('error', reject);
    socket.on('connect', () => {
      const auth = proxyAuthorization === undefined ? '' : `Proxy-Authorization: ${proxyAuthorization}\r\n`;
      socket.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n${auth}\r\n`);
    });
    socket.on('data', (data) => {
      buffer += data.toString('utf8');
      if (status === '' && buffer.includes('\r\n\r\n')) {
        status = buffer.split('\r\n')[0] ?? '';
        buffer = buffer.slice(buffer.indexOf('\r\n\r\n') + 4);
        if (status.includes(' 200 ')) {
          socket.write(`GET /tunnelled HTTP/1.1\r\nHost: ${authority}\r\nConnection: close\r\n\r\n`);
        }
      }
    });
    socket.on('close', () => resolve({ status, response: buffer }));
  });
}

test(
  'CONNECT tunnels to an allowed host without injecting anything',
  async () => {
    const token = await tokenFor(aliceId);
    const result = await tunnel(`${LOCAL_HOST}:${target.port}`, `Bearer ${token}`);
    expect(result.status).toBe('HTTP/1.1 200 Connection Established');
    expect(result.response).toContain('HTTP/1.1 200');
    expect(received.at(-1)?.path).toBe('/tunnelled');
  },
  TIMEOUT_MS,
);

test(
  'CONNECT accepts the token as the Basic password of a proxy URL',
  async () => {
    const token = await tokenFor(aliceId);
    const basic = Buffer.from(`hector:${token}`).toString('base64');
    const result = await tunnel(`${LOCAL_HOST}:${target.port}`, `Basic ${basic}`);
    expect(result.status).toBe('HTTP/1.1 200 Connection Established');
  },
  TIMEOUT_MS,
);

async function capturedClientHello(servername: string): Promise<Buffer> {
  return await new Promise<Buffer>((resolve, reject) => {
    const capture = net.createServer((socket) => {
      socket.once('data', (data: Buffer) => {
        socket.destroy();
        capture.close();
        resolve(data);
      });
    });
    capture.on('error', reject);
    capture.listen(0, LOCAL_HOST, () => {
      const address = capture.address();
      if (address === null || typeof address === 'string') return reject(new Error('no port'));
      tls.connect({ host: LOCAL_HOST, port: address.port, servername }).on('error', () => undefined);
    });
  });
}

async function tunnelWith(authority: string, token: string, payload: Buffer): Promise<TunnelResult> {
  const socket = net.connect(egress.port, LOCAL_HOST);
  let buffer = '';
  let status = '';
  return await new Promise<TunnelResult>((resolve, reject) => {
    socket.on('error', reject);
    socket.on('connect', () => {
      socket.write(
        `CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\nProxy-Authorization: Bearer ${token}\r\n\r\n`,
      );
    });
    socket.on('data', (data) => {
      buffer += data.toString('latin1');
      if (status === '' && buffer.includes('\r\n\r\n')) {
        status = buffer.split('\r\n')[0] ?? '';
        buffer = buffer.slice(buffer.indexOf('\r\n\r\n') + 4);
        if (status.includes(' 200 ')) socket.write(payload);
      }
    });
    socket.on('close', () => resolve({ status, response: buffer }));
  });
}

const TLS_HOST = 'tls.example.com';

const sniRefusals: Record<string, () => Promise<Buffer>> = {
  'a ClientHello naming another host': () => capturedClientHello('evil.example.net'),
  'a ClientHello without a server name': () => capturedClientHello(''),
  'plain http instead of tls': async () => Buffer.from(`GET / HTTP/1.1\r\nHost: ${TLS_HOST}\r\n\r\n`),
};

for (const [name, payload] of Object.entries(sniRefusals)) {
  test(
    `CONNECT closes the tunnel before dialling upstream on ${name}`,
    async () => {
      const token = await tokenFor(aliceId, [TLS_HOST]);
      const logsBefore = logs.length;
      const result = await tunnelWith(`${TLS_HOST}:443`, token, await payload());
      expect(result).toEqual({ status: 'HTTP/1.1 200 Connection Established', response: '' });
      const written = logs.slice(logsBefore).map((line) => JSON.parse(line) as { msg: string; host?: string });
      expect(written.filter((line) => line.host === TLS_HOST).map((line) => line.msg)).toEqual([
        'egress tunnel refused: tls server name',
      ]);
    },
    TIMEOUT_MS,
  );
}

const tunnelRefusals: Record<
  string,
  { allowedHosts: string[]; authority: () => string; auth: boolean; status: string }
> = {
  'host not allowed': {
    allowedHosts: ['caldav.fastmail.com'],
    authority: () => `${LOCAL_HOST}:${target.port}`,
    auth: true,
    status: 'HTTP/1.1 403 Forbidden',
  },
  'port other than 443': {
    allowedHosts: ['caldav.fastmail.com'],
    authority: () => 'caldav.fastmail.com:8443',
    auth: true,
    status: 'HTTP/1.1 403 Forbidden',
  },
  'private address': {
    allowedHosts: [PRIVATE_HOST],
    authority: () => `${PRIVATE_HOST}:443`,
    auth: true,
    status: 'HTTP/1.1 403 Forbidden',
  },
  'missing token': {
    allowedHosts: [LOCAL_HOST],
    authority: () => `${LOCAL_HOST}:${target.port}`,
    auth: false,
    status: 'HTTP/1.1 407 Proxy Authentication Required',
  },
};

for (const [name, tc] of Object.entries(tunnelRefusals)) {
  test(
    `CONNECT refuses: ${name}`,
    async () => {
      const token = await tokenFor(aliceId, tc.allowedHosts);
      const before = received.length;
      const result = await tunnel(tc.authority(), tc.auth ? `Bearer ${token}` : undefined);
      expect(result.status).toBe(tc.status);
      expect(received.length).toBe(before);
    },
    TIMEOUT_MS,
  );
}

test(
  'tokens are stored hashed with the integration and hosts',
  async () => {
    const minted = await mintEgressToken(tdb.auth, clock, {
      userId: aliceId,
      integration: INTEGRATION,
      integrationId: INTEGRATION_ID,
      allowedHosts: ['caldav.fastmail.com'],
    });
    expect(minted.token).toMatch(/^hce_[A-Za-z0-9_-]{43}$/);
    const rows = await tdb.auth.select().from(egressTokens).where(eq(egressTokens.id, minted.id));
    expect(rows[0]?.integration).toBe(INTEGRATION);
    expect(rows[0]?.integrationId).toBe(INTEGRATION_ID);
    expect(rows[0]?.versionId).toBeNull();
    expect(rows[0]?.allowedHosts).toEqual(['caldav.fastmail.com']);
    expect(Buffer.from(rows[0]?.tokenHash ?? new Uint8Array()).toString('utf8')).not.toContain(minted.token);
  },
  TIMEOUT_MS,
);

test(
  'logs never contain secret values, query strings or request headers',
  () => {
    const joined = logs.join('\n');
    expect(joined).toContain('egress fetch');
    for (const value of ALL_VALUES) expect(joined).not.toContain(value);
    expect(joined).not.toContain('query-secret');
    expect(joined).not.toContain('hce_');
    expect(joined).not.toContain('propfind');
  },
  TIMEOUT_MS,
);

test(
  'an OAuth placeholder refreshes an expiring access token before it is sent, then reuses it',
  async () => {
    const token = await tokenFor(aliceId);
    const send = async () => {
      const before = received.length;
      const res = await proxyFetch(token, {
        headers: { Authorization: 'Bearer {{secret:google-stale.access_token}}' },
      });
      expect(res.status).toBe(200);
      const body = await res.text();
      expect(body).not.toContain(REFRESHED_ACCESS);
      return received[before]?.headers.authorization;
    };
    expect(await send()).toBe(`Bearer ${REFRESHED_ACCESS}`);
    expect(tokenRequests).toHaveLength(1);
    expect(tokenRequests[0]?.get('grant_type')).toBe('refresh_token');
    expect(tokenRequests[0]?.get('refresh_token')).toBe(STALE_REFRESH);
    expect(await send()).toBe(`Bearer ${REFRESHED_ACCESS}`);
    expect(tokenRequests).toHaveLength(1);
  },
  TIMEOUT_MS,
);

test(
  'an OAuth secret that cannot refresh answers secret_needs_reconnect without reaching the target',
  async () => {
    const token = await tokenFor(aliceId);
    const before = received.length;
    const res = await proxyFetch(token, { headers: { Authorization: 'Bearer {{secret:google-dead.access_token}}' } });
    expect(res.status).toBe(403);
    expect(res.headers.get(EGRESS_ERROR_HEADER)).toBe('secret_needs_reconnect');
    expect(received.length).toBe(before);
    const rows = await tdb.auth
      .select({ needsReconnect: secrets.needsReconnect })
      .from(secrets)
      .where(eq(secrets.name, 'google-dead'));
    expect(rows[0]?.needsReconnect).toBe(true);
  },
  TIMEOUT_MS,
);
