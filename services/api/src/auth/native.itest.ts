import { afterAll, beforeAll, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { FakeClock } from '@hector/core';
import { devices, eq, invites, nativeCodes, sql, users } from '@hector/db';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import { SoftAuthenticator } from '@hector/testkit';
import type { PublicKeyCredentialCreationOptionsJSON } from '@simplewebauthn/server';
import type { Hono } from 'hono';
import type { AppEnv } from '../http/env';
import { type TestContext, testApp, testDeps } from '../test-helpers';
import { createPgRateLimiter } from './rate-limit';
import { generateToken, hashToken } from './tokens';

const TEST_TIMEOUT_MS = 120_000;
const ORIGIN = 'https://hector.test';
const MINUTE_MS = 60 * 1000;

let tdb: TestDatabase;

beforeAll(async () => {
  tdb = await createTestDatabase();
}, TEST_TIMEOUT_MS);

afterAll(async () => {
  await tdb.close();
}, TEST_TIMEOUT_MS);

interface Flow {
  ctx: TestContext;
  clock: FakeClock;
  app: Hono<AppEnv>;
}

interface InviteOptionsBody {
  challengeId: string;
  options: PublicKeyCredentialCreationOptionsJSON;
}

interface RedeemBody {
  user: { id: string };
  session: { accessToken?: string; refreshToken?: string };
}

function flow(peer: string): Flow {
  const clock = new FakeClock();
  const ctx = testDeps({
    clock,
    db: { app: tdb.app, auth: tdb.auth },
    rateLimiter: createPgRateLimiter(tdb.auth, clock),
  });
  return { ctx, clock, app: testApp(ctx, { peer }) };
}

async function post(
  app: Hono<AppEnv>,
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  return app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

async function errorCode(res: Response): Promise<string> {
  const body = (await res.json()) as { error?: { code?: string } };
  return body.error?.code ?? '';
}

async function seedInvite(clock: FakeClock, input: { name: string; role: 'admin' | 'member' }): Promise<string> {
  const token = generateToken('invite');
  const now = clock.now();
  await tdb.auth.insert(invites).values({
    tokenHash: hashToken(token),
    name: input.name,
    email: null,
    role: input.role,
    createdAt: now,
    expiresAt: new Date(now.getTime() + 24 * 60 * MINUTE_MS),
  });
  return token;
}

async function redeem(f: Flow, token: string, device: { name: string; client: 'web' | 'native' }): Promise<Response> {
  const optionsRes = await post(f.app, '/api/v1/auth/invite/options', { token });
  expect(optionsRes.status).toBe(200);
  const { challengeId, options } = (await optionsRes.json()) as InviteOptionsBody;
  const response = await new SoftAuthenticator({ origin: ORIGIN }).register(options);
  const headers: Record<string, string> = device.client === 'web' ? { Origin: ORIGIN } : {};
  return post(f.app, '/api/v1/auth/invite/verify', { challengeId, token, response, device }, headers);
}

function cookieHeader(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((cookie) => cookie.split(';')[0] ?? '')
    .join('; ');
}

async function webSession(f: Flow, name: string): Promise<{ userId: string; cookie: string }> {
  const token = await seedInvite(f.clock, { name, role: 'member' });
  const res = await redeem(f, token, { name: 'Browser', client: 'web' });
  expect(res.status).toBe(200);
  const body = (await res.json()) as RedeemBody;
  return { userId: body.user.id, cookie: cookieHeader(res) };
}

function newVerifier(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Buffer.from(bytes).toString('base64url');
}

function challengeOf(verifier: string): string {
  return createHash('sha256').update(verifier, 'utf8').digest('base64url');
}

async function issueCodeFor(f: Flow, cookie: string, verifier: string): Promise<string> {
  const res = await post(
    f.app,
    '/api/v1/auth/native/code',
    { challenge: challengeOf(verifier), redirect: 'hector://auth' },
    { Cookie: cookie, Origin: ORIGIN },
  );
  expect(res.status).toBe(200);
  const body = (await res.json()) as { code: string };
  return body.code;
}

function exchange(f: Flow, code: string, verifier: string): Promise<Response> {
  return post(f.app, '/api/v1/auth/native/token', {
    code,
    verifier,
    device: { name: 'iPhone', client: 'native' },
  });
}

function hashEquals(a: Uint8Array, b: Uint8Array): boolean {
  return Array.from(a).join(',') === Array.from(b).join(',');
}

test(
  'native hand-off happy path: cookie session gets a code, the exchange returns a native session whose tokens work',
  async () => {
    const f = flow('192.0.2.61');
    const { userId, cookie } = await webSession(f, 'Handoff Ada');
    const verifier = newVerifier();
    const res = await post(
      f.app,
      '/api/v1/auth/native/code',
      { challenge: challengeOf(verifier), redirect: 'hector://auth' },
      { Cookie: cookie, Origin: ORIGIN },
    );
    expect(res.status).toBe(200);
    const issued = (await res.json()) as { code: string };
    expect(issued.code).toMatch(/^hcn_[A-Za-z0-9_-]{43}$/);

    const tokenRes = await exchange(f, issued.code, verifier);
    expect(tokenRes.status).toBe(200);
    const body = (await tokenRes.json()) as {
      user: { id: string };
      session: { deviceId: string; accessToken?: string; refreshToken?: string };
    };
    expect(body.user.id).toBe(userId);
    expect(body.session.accessToken).toMatch(/^hct_a_/);
    expect(body.session.refreshToken).toMatch(/^hct_r_/);

    const deviceRows = await tdb.auth.select().from(devices).where(eq(devices.id, body.session.deviceId));
    expect(deviceRows[0]?.client).toBe('native');
    expect(deviceRows[0]?.name).toBe('iPhone');
    expect(deviceRows[0]?.userId).toBe(userId);

    const meRes = await f.app.request('/api/v1/me', {
      headers: { Authorization: `Bearer ${body.session.accessToken ?? ''}` },
    });
    expect(meRes.status).toBe(200);
    const me = (await meRes.json()) as { user: { id: string } };
    expect(me.user.id).toBe(userId);

    const actions = f.ctx.auditEvents.map((event) => event.action);
    expect(actions).toEqual([
      'invite.redeemed',
      'auth.passkey_added',
      'auth.session_created',
      'auth.native_code_created',
      'auth.session_created',
    ]);
    const created = f.ctx.auditEvents.find((event) => event.action === 'auth.native_code_created');
    expect(created?.actorUserId).toBe(userId);
    expect(JSON.stringify(created?.data ?? {})).not.toContain(issued.code);
    const sessionEvent = f.ctx.auditEvents.at(-1);
    expect(sessionEvent?.notify).toBe(true);
    expect(sessionEvent?.deviceId).toBe(body.session.deviceId);
    expect(JSON.stringify(f.ctx.auditEvents)).not.toContain(issued.code);
  },
  TEST_TIMEOUT_MS,
);

test(
  'the stored code is a hash: the plaintext appears nowhere in native_codes',
  async () => {
    const f = flow('192.0.2.62');
    const { userId, cookie } = await webSession(f, 'Hashed Ada');
    const verifier = newVerifier();
    const code = await issueCodeFor(f, cookie, verifier);

    const rows = await tdb.auth.select().from(nativeCodes).where(eq(nativeCodes.userId, userId));
    expect(rows.length).toBe(1);
    const row = rows[0];
    if (row === undefined) {
      throw new Error('missing native code row');
    }
    expect(hashEquals(row.codeHash, hashToken(code))).toBe(true);
    expect(row.challenge).toBe(challengeOf(verifier));
    expect(row.consumedAt).toBeNull();
    expect(row.expiresAt.getTime() - row.createdAt.getTime()).toBe(5 * MINUTE_MS);

    const hits = await tdb.auth.execute<{ n: number }>(
      sql`select count(*)::int as n from native_codes where position(${code} in encode(code_hash, 'escape')) > 0`,
    );
    expect(hits[0]?.n).toBe(0);
  },
  TEST_TIMEOUT_MS,
);

test(
  'reusing the same code after a successful exchange gets invalid_grant',
  async () => {
    const f = flow('192.0.2.63');
    const { cookie } = await webSession(f, 'Once Ada');
    const verifier = newVerifier();
    const code = await issueCodeFor(f, cookie, verifier);
    const first = await exchange(f, code, verifier);
    expect(first.status).toBe(200);
    const second = await exchange(f, code, verifier);
    expect(second.status).toBe(400);
    expect(await errorCode(second)).toBe('invalid_grant');
  },
  TEST_TIMEOUT_MS,
);

test(
  'a wrong verifier gets invalid_grant and burns the code for the correct verifier',
  async () => {
    const f = flow('192.0.2.64');
    const { cookie } = await webSession(f, 'Burn Ada');
    const verifier = newVerifier();
    const code = await issueCodeFor(f, cookie, verifier);

    const wrong = await exchange(f, code, newVerifier());
    expect(wrong.status).toBe(400);
    expect(await errorCode(wrong)).toBe('invalid_grant');

    const rows = await tdb.auth
      .select()
      .from(nativeCodes)
      .where(eq(nativeCodes.codeHash, hashToken(code)));
    expect(rows[0]?.consumedAt).not.toBeNull();

    const right = await exchange(f, code, verifier);
    expect(right.status).toBe(400);
    expect(await errorCode(right)).toBe('invalid_grant');
  },
  TEST_TIMEOUT_MS,
);

test(
  'an expired code after 6 minutes gets invalid_grant',
  async () => {
    const f = flow('192.0.2.65');
    const { cookie } = await webSession(f, 'Stale Ada');
    const verifier = newVerifier();
    const code = await issueCodeFor(f, cookie, verifier);
    f.clock.advance(6 * MINUTE_MS);
    const res = await exchange(f, code, verifier);
    expect(res.status).toBe(400);
    expect(await errorCode(res)).toBe('invalid_grant');
  },
  TEST_TIMEOUT_MS,
);

test(
  'a bearer session calling native code is rejected with forbidden',
  async () => {
    const f = flow('192.0.2.66');
    const token = await seedInvite(f.clock, { name: 'Bearer Ada', role: 'member' });
    const redeemed = await redeem(f, token, { name: 'Phone', client: 'native' });
    expect(redeemed.status).toBe(200);
    const body = (await redeemed.json()) as RedeemBody;
    const res = await post(
      f.app,
      '/api/v1/auth/native/code',
      { challenge: challengeOf(newVerifier()), redirect: 'hector://auth' },
      { Authorization: `Bearer ${body.session.accessToken ?? ''}` },
    );
    expect(res.status).toBe(403);
    expect(await errorCode(res)).toBe('forbidden');
  },
  TEST_TIMEOUT_MS,
);

test(
  'a cookie session without Origin gets csrf_failed',
  async () => {
    const f = flow('192.0.2.67');
    const { cookie } = await webSession(f, 'NoOrigin Ada');
    const res = await post(
      f.app,
      '/api/v1/auth/native/code',
      {
        challenge: challengeOf(newVerifier()),
        redirect: 'hector://auth',
      },
      { Cookie: cookie },
    );
    expect(res.status).toBe(403);
    expect(await errorCode(res)).toBe('csrf_failed');
  },
  TEST_TIMEOUT_MS,
);

test(
  'a redirect outside the app schemes fails validation',
  async () => {
    const f = flow('192.0.2.68');
    const { cookie } = await webSession(f, 'Evil Ada');
    const res = await post(
      f.app,
      '/api/v1/auth/native/code',
      { challenge: challengeOf(newVerifier()), redirect: 'https://evil.test' },
      { Cookie: cookie, Origin: ORIGIN },
    );
    expect(res.status).toBe(400);
    expect(await errorCode(res)).toBe('validation_failed');
  },
  TEST_TIMEOUT_MS,
);

test(
  'a user disabled between issuing and exchanging the code gets invalid_grant',
  async () => {
    const f = flow('192.0.2.69');
    const { userId, cookie } = await webSession(f, 'Frozen Ada');
    const verifier = newVerifier();
    const code = await issueCodeFor(f, cookie, verifier);
    await tdb.auth.update(users).set({ status: 'disabled' }).where(eq(users.id, userId));
    const res = await exchange(f, code, verifier);
    expect(res.status).toBe(400);
    expect(await errorCode(res)).toBe('invalid_grant');
  },
  TEST_TIMEOUT_MS,
);

function webSessionExchange(
  f: Flow,
  body: { code: string; verifier: string; name?: string },
  headers: Record<string, string> = { Origin: ORIGIN },
): Promise<Response> {
  return post(f.app, '/api/v1/auth/native/web-session', body, headers);
}

async function issueDesktopCode(f: Flow, cookie: string, verifier: string): Promise<string> {
  const res = await post(
    f.app,
    '/api/v1/auth/native/code',
    { challenge: challengeOf(verifier), redirect: 'hector-desktop://auth' },
    { Cookie: cookie, Origin: ORIGIN },
  );
  expect(res.status).toBe(200);
  return ((await res.json()) as { code: string }).code;
}

test(
  'desktop web-session: the exchange sets the session cookies for a web device and returns no tokens',
  async () => {
    const f = flow('192.0.2.70');
    const { userId, cookie } = await webSession(f, 'Desktop Ada');
    const verifier = newVerifier();
    const code = await issueDesktopCode(f, cookie, verifier);

    const res = await webSessionExchange(f, { code, verifier });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain('hct_');
    const body = JSON.parse(text) as { user: { id: string }; session?: unknown };
    expect(body.user.id).toBe(userId);
    expect(body.session).toBeUndefined();

    const setCookies = res.headers.getSetCookie();
    expect(setCookies.some((value) => value.startsWith('__Host-hector_at=hct_a_'))).toBe(true);
    expect(setCookies.some((value) => value.startsWith('__Host-hector_rt=hct_r_'))).toBe(true);
    for (const value of setCookies) {
      expect(value).toContain('HttpOnly');
      expect(value).toContain('Secure');
      expect(value).toContain('SameSite=Strict');
    }

    const meRes = await f.app.request('/api/v1/me', { headers: { Cookie: cookieHeader(res) } });
    expect(meRes.status).toBe(200);
    const me = (await meRes.json()) as { user: { id: string } };
    expect(me.user.id).toBe(userId);

    const sessionEvent = f.ctx.auditEvents.at(-1);
    expect(sessionEvent?.action).toBe('auth.session_created');
    expect(sessionEvent?.notify).toBe(true);
    const deviceRows = await tdb.auth
      .select()
      .from(devices)
      .where(eq(devices.id, sessionEvent?.deviceId ?? ''));
    expect(deviceRows[0]?.client).toBe('web');
    expect(deviceRows[0]?.name).toBe('Hector for Mac');
    expect(deviceRows[0]?.userId).toBe(userId);
    expect(JSON.stringify(f.ctx.auditEvents)).not.toContain(code);
  },
  TEST_TIMEOUT_MS,
);

test(
  'desktop web-session: a custom device name is kept',
  async () => {
    const f = flow('192.0.2.71');
    const { cookie } = await webSession(f, 'Named Ada');
    const verifier = newVerifier();
    const code = await issueDesktopCode(f, cookie, verifier);
    const res = await webSessionExchange(f, { code, verifier, name: 'Studio Mac' });
    expect(res.status).toBe(200);
    const deviceId = f.ctx.auditEvents.at(-1)?.deviceId ?? '';
    const rows = await tdb.auth.select().from(devices).where(eq(devices.id, deviceId));
    expect(rows[0]?.name).toBe('Studio Mac');
  },
  TEST_TIMEOUT_MS,
);

test(
  'desktop web-session: a code is single use, across both exchanges',
  async () => {
    const f = flow('192.0.2.72');
    const { cookie } = await webSession(f, 'Single Ada');
    const verifier = newVerifier();
    const code = await issueDesktopCode(f, cookie, verifier);
    expect((await webSessionExchange(f, { code, verifier })).status).toBe(200);
    const again = await webSessionExchange(f, { code, verifier });
    expect(again.status).toBe(400);
    expect(await errorCode(again)).toBe('invalid_grant');
    expect(again.headers.getSetCookie()).toEqual([]);
    const native = await exchange(f, code, verifier);
    expect(native.status).toBe(400);
  },
  TEST_TIMEOUT_MS,
);

test(
  'desktop web-session: a wrong verifier gets invalid_grant, no cookies, and burns the code',
  async () => {
    const f = flow('192.0.2.73');
    const { cookie } = await webSession(f, 'Wrong Ada');
    const verifier = newVerifier();
    const code = await issueDesktopCode(f, cookie, verifier);
    const wrong = await webSessionExchange(f, { code, verifier: newVerifier() });
    expect(wrong.status).toBe(400);
    expect(await errorCode(wrong)).toBe('invalid_grant');
    expect(wrong.headers.getSetCookie()).toEqual([]);
    const right = await webSessionExchange(f, { code, verifier });
    expect(right.status).toBe(400);
  },
  TEST_TIMEOUT_MS,
);

test(
  'desktop web-session: an expired code gets invalid_grant',
  async () => {
    const f = flow('192.0.2.74');
    const { cookie } = await webSession(f, 'Late Ada');
    const verifier = newVerifier();
    const code = await issueDesktopCode(f, cookie, verifier);
    f.clock.advance(6 * MINUTE_MS);
    const res = await webSessionExchange(f, { code, verifier });
    expect(res.status).toBe(400);
    expect(await errorCode(res)).toBe('invalid_grant');
  },
  TEST_TIMEOUT_MS,
);

const refusedOrigins: Record<string, Record<string, string>> = {
  'no Origin': {},
  'a foreign Origin': { Origin: 'https://evil.test' },
  'a foreign Origin with a bearer header': { Origin: 'https://evil.test', Authorization: 'Bearer hct_a_x' },
  'a bearer header without Origin': { Authorization: 'Bearer hct_a_x' },
};

for (const [name, headers] of Object.entries(refusedOrigins)) {
  test(
    `desktop web-session: ${name} is refused and leaves the code usable`,
    async () => {
      const f = flow('192.0.2.75');
      const { cookie } = await webSession(f, `Origin Ada ${name}`);
      const verifier = newVerifier();
      const code = await issueDesktopCode(f, cookie, verifier);
      const refused = await webSessionExchange(f, { code, verifier }, headers);
      expect(refused.status).toBe(403);
      expect(await errorCode(refused)).toBe('csrf_failed');
      expect(refused.headers.getSetCookie()).toEqual([]);
      expect((await webSessionExchange(f, { code, verifier })).status).toBe(200);
    },
    TEST_TIMEOUT_MS,
  );
}

test(
  'desktop web-session: the auth ip bucket rate-limits the exchange',
  async () => {
    const f = flow('192.0.2.76');
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 31; attempt += 1) {
      const res = await webSessionExchange(f, { code: `hcn_${'a'.repeat(43)}`, verifier: newVerifier() });
      statuses.push(res.status);
    }
    expect(statuses.slice(0, 30).every((status) => status === 400)).toBe(true);
    expect(statuses[30]).toBe(429);
  },
  TEST_TIMEOUT_MS,
);
