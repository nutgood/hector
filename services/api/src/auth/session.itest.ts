import { afterAll, beforeAll, expect, test } from 'bun:test';
import { FakeClock } from '@hector/core';
import { and, devices, eq, sessionTokens, users } from '@hector/db';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import { Hono } from 'hono';
import { clientIp } from '../http/client-ip';
import type { AppEnv } from '../http/env';
import { errorHandler } from '../http/errors';
import { type TestContext, testApp, testDeps } from '../test-helpers';
import { ACCESS_TTL_MS, DEVICE_TTL_MS, REFRESH_TTL_MS } from './constants';
import { createPgRateLimiter } from './rate-limit';
import { requireAdmin, requireSession } from './require-session';
import { createDeviceSession, type IssuedSession, revokeDevice, rotateRefresh } from './store';
import { generateToken, hashToken } from './tokens';

const TEST_TIMEOUT_MS = 60_000;

let tdb: TestDatabase;

beforeAll(async () => {
  tdb = await createTestDatabase();
}, TEST_TIMEOUT_MS);

afterAll(async () => {
  await tdb.close();
}, TEST_TIMEOUT_MS);

async function seedUser(role: 'admin' | 'member', status: 'active' | 'disabled' = 'active'): Promise<string> {
  const rows = await tdb.auth
    .insert(users)
    .values({ displayName: 'Test User', email: null, role, status })
    .returning({ id: users.id });
  const row = rows[0];
  if (row === undefined) {
    throw new Error('user insert returned no row');
  }
  return row.id;
}

function makeCtx(clock: FakeClock, rateLimiter?: TestContext['deps']['rateLimiter']): TestContext {
  return testDeps({ clock, db: { app: tdb.app, auth: tdb.auth }, rateLimiter });
}

function newSession(ctx: TestContext, userId: string, client: 'web' | 'native' | 'cli'): Promise<IssuedSession> {
  return createDeviceSession(tdb.auth, {
    userId,
    name: 'Test device',
    client,
    userAgent: 'itest-agent',
    ip: '203.0.113.7',
    now: ctx.clock.now(),
  });
}

function probeApp(ctx: TestContext): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  app.use(clientIp(ctx.deps.config, () => '203.0.113.9'));
  app.get('/probe', requireSession(ctx.deps), (c) => c.json(c.var.auth ?? null));
  app.get('/admin-probe', requireAdmin(ctx.deps), (c) => c.json(c.var.auth ?? null));
  app.onError(errorHandler);
  return app;
}

async function errorBody(res: Response): Promise<Record<string, string>> {
  const body = (await res.json()) as { error?: { code?: string; message?: string } };
  return { code: body.error?.code ?? '', message: body.error?.message ?? '' };
}

async function refreshRequest(
  app: Hono<AppEnv>,
  token: string | null,
  headers: Record<string, string> = {},
): Promise<Response> {
  return app.request('/api/v1/auth/refresh', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(token === null ? {} : { refreshToken: token }),
  });
}

test(
  'createDeviceSession writes the device and two token rows with correct expiries',
  async () => {
    const clock = new FakeClock();
    const ctx = makeCtx(clock);
    const userId = await seedUser('member');
    const session = await newSession(ctx, userId, 'native');
    const now = clock.now().getTime();

    const deviceRows = await tdb.auth.select().from(devices).where(eq(devices.id, session.deviceId));
    expect(deviceRows.length).toBe(1);
    const device = deviceRows[0];
    if (device === undefined) {
      throw new Error('missing device row');
    }
    expect(device.userId).toBe(userId);
    expect(device.client).toBe('native');
    expect(device.expiresAt.getTime()).toBe(now + DEVICE_TTL_MS);
    expect(device.lastSeenAt.getTime()).toBe(now);
    expect(device.lastSeenIp).toBe('203.0.113.7');

    const tokenRows = await tdb.auth.select().from(sessionTokens).where(eq(sessionTokens.deviceId, session.deviceId));
    expect(tokenRows.length).toBe(2);
    const access = tokenRows.find((row) => row.kind === 'access');
    const refresh = tokenRows.find((row) => row.kind === 'refresh');
    if (access === undefined || refresh === undefined) {
      throw new Error('missing token row');
    }
    expect(Array.from(access.tokenHash)).toEqual(Array.from(hashToken(session.accessToken)));
    expect(Array.from(refresh.tokenHash)).toEqual(Array.from(hashToken(session.refreshToken)));
    expect(access.expiresAt.getTime()).toBe(now + ACCESS_TTL_MS);
    expect(access.userId).toBe(userId);
    expect(refresh.userId).toBe(userId);
    expect(refresh.expiresAt.getTime()).toBe(now + REFRESH_TTL_MS);
    expect(access.usedAt).toBeNull();

    const dump = JSON.stringify({ device, tokenRows: tokenRows.map((row) => ({ ...row, tokenHash: null })) });
    expect(dump).not.toContain(session.accessToken);
    expect(dump).not.toContain(session.refreshToken);
  },
  TEST_TIMEOUT_MS,
);

test(
  'refresh expiry is capped at the device expiry when rotating near the device end',
  async () => {
    const clock = new FakeClock();
    const ctx = makeCtx(clock);
    const userId = await seedUser('member');
    const session = await newSession(ctx, userId, 'native');
    const deviceRows = await tdb.auth.select().from(devices).where(eq(devices.id, session.deviceId));
    const deviceExpiresAt = deviceRows[0]?.expiresAt;
    if (deviceExpiresAt === undefined) {
      throw new Error('missing device row');
    }
    await tdb.auth
      .update(sessionTokens)
      .set({ expiresAt: deviceExpiresAt })
      .where(and(eq(sessionTokens.deviceId, session.deviceId), eq(sessionTokens.kind, 'refresh')));
    clock.advance(61 * 24 * 60 * 60 * 1000);
    const outcome = await rotateRefresh(tdb.auth, session.refreshToken, { ip: '203.0.113.7', now: clock.now() });
    expect(outcome.kind).toBe('rotated');
    if (outcome.kind !== 'rotated') {
      throw new Error('expected rotation');
    }
    expect(outcome.session.refreshExpiresAt.getTime()).toBe(deviceExpiresAt.getTime());
  },
  TEST_TIMEOUT_MS,
);

test(
  'requireSession probe: bearer, cookie, missing, garbage, expired, revoked, disabled, expired device',
  async () => {
    const clock = new FakeClock();
    const ctx = makeCtx(clock);
    const app = probeApp(ctx);
    const userId = await seedUser('member');
    const session = await newSession(ctx, userId, 'native');

    const bearerRes = await app.request('/probe', { headers: { Authorization: `Bearer ${session.accessToken}` } });
    expect(bearerRes.status).toBe(200);
    expect(await bearerRes.json()).toEqual({ userId, role: 'member', deviceId: session.deviceId, via: 'bearer' });

    const cookieRes = await app.request('/probe', { headers: { Cookie: `__Host-hector_at=${session.accessToken}` } });
    expect(cookieRes.status).toBe(200);
    const cookieBody = (await cookieRes.json()) as { via: string };
    expect(cookieBody.via).toBe('cookie');

    const missingRes = await app.request('/probe');
    expect(missingRes.status).toBe(401);
    expect(await errorBody(missingRes)).toEqual({ code: 'unauthorized', message: 'Authentication required' });

    const garbageRes = await app.request('/probe', { headers: { Authorization: 'Bearer totally-not-a-token' } });
    expect(garbageRes.status).toBe(401);
    expect((await errorBody(garbageRes)).code).toBe('unauthorized');

    clock.advance(ACCESS_TTL_MS);
    const expiredRes = await app.request('/probe', { headers: { Authorization: `Bearer ${session.accessToken}` } });
    expect(expiredRes.status).toBe(401);
    expect(await errorBody(expiredRes)).toEqual({ code: 'session_expired', message: 'Session expired' });
    clock.set(new Date(clock.now().getTime() - ACCESS_TTL_MS));

    expect(await revokeDevice(tdb.auth, session.deviceId, 'logout', clock.now())).toBe(true);
    const revokedRes = await app.request('/probe', { headers: { Authorization: `Bearer ${session.accessToken}` } });
    expect(revokedRes.status).toBe(401);
    expect((await errorBody(revokedRes)).code).toBe('unauthorized');

    const disabledId = await seedUser('member', 'disabled');
    const disabledSession = await newSession(ctx, disabledId, 'native');
    const disabledRes = await app.request('/probe', {
      headers: { Authorization: `Bearer ${disabledSession.accessToken}` },
    });
    expect(disabledRes.status).toBe(401);
    expect((await errorBody(disabledRes)).code).toBe('unauthorized');

    const freshUser = await seedUser('member');
    const freshSession = await newSession(ctx, freshUser, 'native');
    clock.advance(DEVICE_TTL_MS);
    const deviceExpiredRes = await app.request('/probe', {
      headers: { Authorization: `Bearer ${freshSession.accessToken}` },
    });
    expect(deviceExpiredRes.status).toBe(401);
    expect((await errorBody(deviceExpiredRes)).code).toBe('session_expired');
  },
  TEST_TIMEOUT_MS,
);

test(
  'requireSession: an expired access cookie dropped by the browser with a refresh cookie left asks for a refresh',
  async () => {
    const clock = new FakeClock();
    const ctx = makeCtx(clock);
    const app = probeApp(ctx);
    const userId = await seedUser('member');
    const session = await newSession(ctx, userId, 'web');

    const refreshOnlyRes = await app.request('/probe', {
      headers: { Cookie: `__Host-hector_rt=${session.refreshToken}` },
    });
    expect(refreshOnlyRes.status).toBe(401);
    expect(await errorBody(refreshOnlyRes)).toEqual({ code: 'session_expired', message: 'Session expired' });

    const bearerWithCookieRes = await app.request('/probe', {
      headers: { Authorization: 'Basic nope', Cookie: `__Host-hector_rt=${session.refreshToken}` },
    });
    expect(bearerWithCookieRes.status).toBe(401);
    expect((await errorBody(bearerWithCookieRes)).code).toBe('unauthorized');
  },
  TEST_TIMEOUT_MS,
);

test(
  'requireAdmin: member 403 forbidden, admin 200',
  async () => {
    const clock = new FakeClock();
    const ctx = makeCtx(clock);
    const app = probeApp(ctx);
    const memberId = await seedUser('member');
    const memberSession = await newSession(ctx, memberId, 'native');
    const memberRes = await app.request('/admin-probe', {
      headers: { Authorization: `Bearer ${memberSession.accessToken}` },
    });
    expect(memberRes.status).toBe(403);
    expect(await errorBody(memberRes)).toEqual({ code: 'forbidden', message: 'Admin role required' });

    const adminId = await seedUser('admin');
    const adminSession = await newSession(ctx, adminId, 'native');
    const adminRes = await app.request('/admin-probe', {
      headers: { Authorization: `Bearer ${adminSession.accessToken}` },
    });
    expect(adminRes.status).toBe(200);
    expect(await adminRes.json()).toEqual({
      userId: adminId,
      role: 'admin',
      deviceId: adminSession.deviceId,
      via: 'bearer',
    });
  },
  TEST_TIMEOUT_MS,
);

test(
  'last-seen is written only after LAST_SEEN_WRITE_INTERVAL_MS',
  async () => {
    const clock = new FakeClock();
    const ctx = makeCtx(clock);
    const app = probeApp(ctx);
    const userId = await seedUser('member');
    const session = await newSession(ctx, userId, 'native');
    const created = clock.now().getTime();

    await app.request('/probe', { headers: { Authorization: `Bearer ${session.accessToken}` } });
    clock.advance(60_000);
    await app.request('/probe', { headers: { Authorization: `Bearer ${session.accessToken}` } });
    let rows = await tdb.auth.select().from(devices).where(eq(devices.id, session.deviceId));
    expect(rows[0]?.lastSeenAt.getTime()).toBe(created);

    clock.advance(5 * 60_000);
    const probeRes = await app.request('/probe', { headers: { Authorization: `Bearer ${session.accessToken}` } });
    expect(probeRes.status).toBe(200);
    rows = await tdb.auth.select().from(devices).where(eq(devices.id, session.deviceId));
    expect(rows[0]?.lastSeenAt.getTime()).toBe(created + 6 * 60_000);
    expect(rows[0]?.lastSeenIp).toBe('203.0.113.9');
  },
  TEST_TIMEOUT_MS,
);

test(
  'refresh via body (native): rotates tokens, old access stays valid',
  async () => {
    const clock = new FakeClock();
    const ctx = makeCtx(clock);
    const app = testApp(ctx, { peer: '198.51.100.1' });
    const userId = await seedUser('member');
    const session = await newSession(ctx, userId, 'native');

    const res = await refreshRequest(app, session.refreshToken);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { session: { accessToken?: string; refreshToken?: string; deviceId: string } };
    expect(body.session.deviceId).toBe(session.deviceId);
    expect(body.session.accessToken).toBeDefined();
    expect(body.session.accessToken).not.toBe(session.accessToken);
    expect(body.session.refreshToken).toBeDefined();
    expect(body.session.refreshToken).not.toBe(session.refreshToken);

    const probe = probeApp(ctx);
    const oldAccess = await probe.request('/probe', { headers: { Authorization: `Bearer ${session.accessToken}` } });
    expect(oldAccess.status).toBe(200);
    const newAccess = await probe.request('/probe', {
      headers: { Authorization: `Bearer ${body.session.accessToken}` },
    });
    expect(newAccess.status).toBe(200);
  },
  TEST_TIMEOUT_MS,
);

test(
  'refresh reuse revokes the device and audits with notify',
  async () => {
    const clock = new FakeClock();
    const ctx = makeCtx(clock);
    const app = testApp(ctx, { peer: '198.51.100.2' });
    const userId = await seedUser('member');
    const session = await newSession(ctx, userId, 'native');

    const first = await refreshRequest(app, session.refreshToken);
    expect(first.status).toBe(200);
    const gen2 = (await first.json()) as { session: { accessToken: string; refreshToken: string } };

    const reuse = await refreshRequest(app, session.refreshToken);
    expect(reuse.status).toBe(401);
    expect(await errorBody(reuse)).toEqual({
      code: 'refresh_reused',
      message: 'Refresh token reuse detected; device signed out',
    });

    const deviceRows = await tdb.auth.select().from(devices).where(eq(devices.id, session.deviceId));
    expect(deviceRows[0]?.revokedReason).toBe('refresh_reuse');
    expect(deviceRows[0]?.revokedAt).not.toBeNull();

    const probe = probeApp(ctx);
    const gen2Access = await probe.request('/probe', {
      headers: { Authorization: `Bearer ${gen2.session.accessToken}` },
    });
    expect(gen2Access.status).toBe(401);
    const gen2Res = await refreshRequest(app, gen2.session.refreshToken);
    expect(gen2Res.status).toBe(401);

    const audit = ctx.auditEvents.find((event) => event.action === 'auth.refresh_reused');
    expect(audit).toBeDefined();
    expect(audit?.notify).toBe(true);
    expect(audit?.deviceId).toBe(session.deviceId);
    expect(audit?.actorUserId).toBe(userId);
    expect(audit?.subjectUserId).toBe(userId);
  },
  TEST_TIMEOUT_MS,
);

test(
  'refresh for a web device through the refresh cookie sets cookies and omits tokens',
  async () => {
    const clock = new FakeClock();
    const ctx = makeCtx(clock);
    const app = testApp(ctx, { peer: '198.51.100.3' });
    const userId = await seedUser('member');
    const session = await newSession(ctx, userId, 'web');

    const res = await refreshRequest(app, null, {
      Cookie: `__Host-hector_rt=${session.refreshToken}`,
      Origin: ctx.config.publicOrigin,
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { session: Record<string, unknown> };
    expect('accessToken' in body.session).toBe(false);
    expect('refreshToken' in body.session).toBe(false);
    const cookies = res.headers.getSetCookie();
    expect(cookies.some((cookie) => cookie.startsWith('__Host-hector_at='))).toBe(true);
    expect(cookies.some((cookie) => cookie.startsWith('__Host-hector_rt='))).toBe(true);
    expect(cookies.length).toBe(2);
  },
  TEST_TIMEOUT_MS,
);

test(
  'refresh with expired, unknown, or malformed tokens',
  async () => {
    const clock = new FakeClock();
    const ctx = makeCtx(clock);
    const app = testApp(ctx, { peer: '198.51.100.4' });
    const userId = await seedUser('member');
    const session = await newSession(ctx, userId, 'native');
    clock.advance(31 * 24 * 60 * 60 * 1000);

    const expired = await refreshRequest(app, session.refreshToken);
    expect(expired.status).toBe(401);
    expect((await errorBody(expired)).code).toBe('session_expired');

    const unknownToken = generateToken('refresh');
    const unknown = await refreshRequest(app, unknownToken);
    expect(unknown.status).toBe(401);
    expect((await errorBody(unknown)).code).toBe('unauthorized');

    const malformed = await refreshRequest(app, null, {
      Cookie: '__Host-hector_rt=not-a-refresh-token',
      Origin: ctx.config.publicOrigin,
    });
    expect(malformed.status).toBe(401);
    expect((await errorBody(malformed)).code).toBe('unauthorized');

    const missing = await refreshRequest(app, null);
    expect(missing.status).toBe(401);
    expect((await errorBody(missing)).code).toBe('unauthorized');
  },
  TEST_TIMEOUT_MS,
);

test(
  '20 concurrent refreshes with one token: exactly one wins, device revoked',
  async () => {
    const clock = new FakeClock();
    const ctx = makeCtx(clock);
    const app = testApp(ctx, { peer: '198.51.100.5' });
    const userId = await seedUser('member');
    const session = await newSession(ctx, userId, 'native');

    const results = await Promise.all(
      Array.from({ length: 20 }, () =>
        refreshRequest(app, session.refreshToken).then(async (res) => ({
          status: res.status,
          code: ((await res.json().catch(() => ({}))) as { error?: { code?: string } }).error?.code ?? '',
        })),
      ),
    );
    const successes = results.filter((result) => result.status === 200);
    expect(successes.length).toBe(1);
    const reused = results.filter((result) => result.status === 401 && result.code === 'refresh_reused');
    const unauthorized = results.filter((result) => result.status === 401 && result.code === 'unauthorized');
    expect(reused.length + unauthorized.length).toBe(19);
    expect(unauthorized.length).toBe(0);

    const deviceRows = await tdb.auth.select().from(devices).where(eq(devices.id, session.deviceId));
    expect(deviceRows[0]?.revokedReason).toBe('refresh_reuse');
    expect(deviceRows[0]?.revokedAt).not.toBeNull();
  },
  TEST_TIMEOUT_MS,
);

test(
  'refresh rate limit: authIp rule denies with Retry-After after 30 requests',
  async () => {
    const clock = new FakeClock();
    const limiter = createPgRateLimiter(tdb.auth, clock);
    const ctx = makeCtx(clock, limiter);
    const app = testApp(ctx, { peer: '198.51.100.6' });
    const userId = await seedUser('member');
    const session = await newSession(ctx, userId, 'native');
    let refreshToken = session.refreshToken;

    for (let call = 1; call <= 30; call += 1) {
      const res = await refreshRequest(app, refreshToken);
      expect(res.status).toBe(200);
      const body = (await res.json()) as { session: { refreshToken: string } };
      refreshToken = body.session.refreshToken;
    }

    const denied = await refreshRequest(app, refreshToken);
    expect(denied.status).toBe(429);
    expect((await errorBody(denied)).code).toBe('rate_limited');
    expect(denied.headers.get('Retry-After')).toBe('20');
  },
  TEST_TIMEOUT_MS,
);

test(
  'logout revokes the device, clears cookies and audits',
  async () => {
    const clock = new FakeClock();
    const ctx = makeCtx(clock);
    const app = testApp(ctx, { peer: '198.51.100.7' });
    const userId = await seedUser('member');
    const session = await newSession(ctx, userId, 'native');

    const res = await app.request('/api/v1/auth/logout', {
      method: 'POST',
      headers: { Authorization: `Bearer ${session.accessToken}`, 'user-agent': 'logout-agent' },
    });
    expect(res.status).toBe(204);
    expect(await res.text()).toBe('');
    const cookies = res.headers.getSetCookie();
    expect(cookies.length).toBe(2);
    for (const cookie of cookies) {
      expect(cookie).toContain('Max-Age=0');
    }

    const deviceRows = await tdb.auth.select().from(devices).where(eq(devices.id, session.deviceId));
    expect(deviceRows[0]?.revokedReason).toBe('logout');
    expect(deviceRows[0]?.revokedAt).not.toBeNull();

    const probe = probeApp(ctx);
    const after = await probe.request('/probe', { headers: { Authorization: `Bearer ${session.accessToken}` } });
    expect(after.status).toBe(401);

    const audit = ctx.auditEvents.find((event) => event.action === 'auth.logout');
    expect(audit).toBeDefined();
    expect(audit?.deviceId).toBe(session.deviceId);
    expect(audit?.ip).toBe('198.51.100.7');
    expect(audit?.userAgent).toBe('logout-agent');
  },
  TEST_TIMEOUT_MS,
);

test(
  'cookie logout without Origin fails CSRF',
  async () => {
    const clock = new FakeClock();
    const ctx = makeCtx(clock);
    const app = testApp(ctx, { peer: '198.51.100.8' });
    const userId = await seedUser('member');
    const session = await newSession(ctx, userId, 'native');

    const res = await app.request('/api/v1/auth/logout', {
      method: 'POST',
      headers: { Cookie: `__Host-hector_at=${session.accessToken}` },
    });
    expect(res.status).toBe(403);
    expect((await errorBody(res)).code).toBe('csrf_failed');

    const deviceRows = await tdb.auth.select().from(devices).where(eq(devices.id, session.deviceId));
    expect(deviceRows[0]?.revokedAt).toBeNull();
  },
  TEST_TIMEOUT_MS,
);
