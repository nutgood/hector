import { afterAll, beforeAll, expect, test } from 'bun:test';
import { FakeClock } from '@hector/core';
import { and, devices, eq, invites, isNotNull, isNull, passkeys, recoveryCodes, users } from '@hector/db';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import { SoftAuthenticator } from '@hector/testkit';
import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/server';
import type { Hono } from 'hono';
import type { AppEnv } from '../http/env';
import { type TestContext, testApp, testDeps } from '../test-helpers';
import { CHALLENGE_TTL_MS } from './constants';
import { createPgRateLimiter } from './rate-limit';
import { CounterRegressionError, completeLogin, UserInactiveError } from './store';
import { generateRecoveryCode, generateToken, hashRecoveryCode, hashToken, normalizeRecoveryCode } from './tokens';
import { uuidToBytes } from './webauthn';

const TEST_TIMEOUT_MS = 120_000;
const ORIGIN = 'https://hector.test';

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
  invite: { name: string; role: string };
}

interface LoginOptionsBody {
  challengeId: string;
  options: PublicKeyCredentialRequestOptionsJSON;
}

interface VerifyBody {
  user: { id: string; displayName: string; email: string | null; role: string; status: string };
  session: { deviceId: string; accessToken?: string; refreshToken?: string };
}

interface RecoveryVerifyBody extends VerifyBody {
  remainingRecoveryCodes: number;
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

function normalized(code: string): string {
  const value = normalizeRecoveryCode(code);
  if (value === null) {
    throw new Error(`recovery code rejected normalization: ${code}`);
  }
  return value;
}

function b64u(uuid: string): string {
  return Buffer.from(uuidToBytes(uuid)).toString('base64url');
}

async function seedInvite(
  clock: FakeClock,
  input: { name: string; email: string | null; role: 'admin' | 'member'; ttlMs?: number },
): Promise<{ id: string; token: string }> {
  const token = generateToken('invite');
  const now = clock.now();
  const rows = await tdb.auth
    .insert(invites)
    .values({
      tokenHash: hashToken(token),
      name: input.name,
      email: input.email,
      role: input.role,
      createdAt: now,
      expiresAt: new Date(now.getTime() + (input.ttlMs ?? 24 * 60 * 60 * 1000)),
    })
    .returning({ id: invites.id });
  const row = rows[0];
  if (row === undefined) {
    throw new Error('invite insert returned no row');
  }
  return { id: row.id, token };
}

async function inviteOptions(f: Flow, token: string): Promise<InviteOptionsBody> {
  const res = await post(f.app, '/api/v1/auth/invite/options', { token });
  expect(res.status).toBe(200);
  return (await res.json()) as InviteOptionsBody;
}

async function redeem(
  f: Flow,
  token: string,
  auth: SoftAuthenticator,
  device: { name: string; client: 'web' | 'native' | 'cli' } = { name: 'Phone', client: 'native' },
  headers: Record<string, string> = {},
): Promise<Response> {
  const { challengeId, options } = await inviteOptions(f, token);
  const response = await auth.register(options);
  return post(f.app, '/api/v1/auth/invite/verify', { challengeId, token, response, device }, headers);
}

async function loginOptions(f: Flow): Promise<LoginOptionsBody> {
  const res = await post(f.app, '/api/v1/auth/login/options', {});
  expect(res.status).toBe(200);
  return (await res.json()) as LoginOptionsBody;
}

async function loginWith(
  f: Flow,
  auth: SoftAuthenticator,
  overrides: Parameters<SoftAuthenticator['authenticate']>[1] = {},
): Promise<Response> {
  const { challengeId, options } = await loginOptions(f);
  const response = await auth.authenticate(options, overrides);
  return post(f.app, '/api/v1/auth/login/verify', {
    challengeId,
    response,
    device: { name: 'Phone', client: 'native' },
  });
}

async function loginVerify(f: Flow, challengeId: string, response: AuthenticationResponseJSON): Promise<Response> {
  return post(f.app, '/api/v1/auth/login/verify', {
    challengeId,
    response,
    device: { name: 'Phone', client: 'native' },
  });
}

async function passkeyRows(userId: string) {
  return tdb.auth.select().from(passkeys).where(eq(passkeys.userId, userId));
}

function hashEquals(a: Uint8Array, b: Uint8Array): boolean {
  return Array.from(a).join(',') === Array.from(b).join(',');
}

test(
  'invite happy path (native): user, passkey, device, codes and audit order',
  async () => {
    const f = flow('192.0.2.1');
    const invite = await seedInvite(f.clock, { name: 'Ada Lovelace', email: 'Ada@Example.COM', role: 'member' });
    const auth = new SoftAuthenticator({ origin: ORIGIN });
    const { challengeId, options } = await inviteOptions(f, invite.token);
    expect(options.rp.id).toBe('hector.test');
    expect(options.user.id).toBe(b64u(challengeId));
    expect(options.user.name).toBe('Ada@Example.COM');
    expect(options.user.displayName).toBe('Ada Lovelace');
    expect(options.excludeCredentials).toEqual([]);
    const response = await auth.register(options);
    const res = await post(f.app, '/api/v1/auth/invite/verify', {
      challengeId,
      token: invite.token,
      response,
      device: { name: 'Pixel', client: 'native' },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as VerifyBody & { recoveryCodes: string[] };
    expect(body.user.id).toBe(challengeId);
    expect(body.user.displayName).toBe('Ada Lovelace');
    expect(body.user.email).toBe('ada@example.com');
    expect(body.user.role).toBe('member');
    expect(body.user.status).toBe('active');
    expect(body.recoveryCodes.length).toBe(10);
    expect(new Set(body.recoveryCodes).size).toBe(10);
    for (const code of body.recoveryCodes) {
      expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}$/);
    }
    expect(body.session.accessToken).toMatch(/^hct_a_/);
    expect(body.session.refreshToken).toMatch(/^hct_r_/);
    expect(res.headers.getSetCookie().length).toBe(0);

    const deviceRows = await tdb.auth.select().from(devices).where(eq(devices.id, body.session.deviceId));
    expect(deviceRows.length).toBe(1);
    expect(deviceRows[0]?.userId).toBe(challengeId);
    expect(deviceRows[0]?.client).toBe('native');

    const stored = await passkeyRows(challengeId);
    expect(stored.length).toBe(1);
    expect(stored[0]?.credentialId).toBe(auth.credentials()[0]?.id);
    expect(stored[0]?.signCount).toBe(0);
    expect(stored[0]?.name).toBe('Passkey');
    expect(stored[0]?.lastUsedAt).toBeNull();

    const codeRows = await tdb.auth.select().from(recoveryCodes).where(eq(recoveryCodes.userId, challengeId));
    expect(codeRows.length).toBe(10);
    for (const code of body.recoveryCodes) {
      expect(codeRows.some((row) => hashEquals(row.codeHash, hashRecoveryCode(normalized(code))))).toBe(true);
    }

    expect(f.ctx.auditEvents.map((event) => event.action)).toEqual([
      'invite.redeemed',
      'auth.passkey_added',
      'auth.session_created',
    ]);
    const [redeemed, added, created] = f.ctx.auditEvents;
    expect(redeemed?.actorUserId).toBe(challengeId);
    expect(redeemed?.subjectUserId).toBe(challengeId);
    expect(redeemed?.data).toEqual({ inviteId: invite.id });
    expect(added?.notify).toBe(true);
    expect(created?.notify).toBe(true);
    expect(created?.deviceId).toBe(body.session.deviceId);
    expect(created?.ip).toBe('192.0.2.1');

    const inviteRows = await tdb.auth.select().from(invites).where(eq(invites.id, invite.id));
    expect(inviteRows[0]?.usedBy).toBe(challengeId);
    expect(inviteRows[0]?.usedAt).not.toBeNull();
  },
  TEST_TIMEOUT_MS,
);

test(
  'invite happy path (web): cookies set and no tokens in body',
  async () => {
    const f = flow('192.0.2.2');
    const invite = await seedInvite(f.clock, { name: 'Web Ada', email: 'web@example.test', role: 'member' });
    const auth = new SoftAuthenticator({ origin: ORIGIN });
    const res = await redeem(f, invite.token, auth, { name: 'Browser', client: 'web' }, { Origin: ORIGIN });
    expect(res.status).toBe(200);
    const body = (await res.json()) as VerifyBody;
    expect('accessToken' in body.session).toBe(false);
    expect('refreshToken' in body.session).toBe(false);
    const cookies = res.headers.getSetCookie();
    expect(cookies.length).toBe(2);
    const access = cookies.find((cookie) => cookie.startsWith('__Host-hector_at='));
    const refresh = cookies.find((cookie) => cookie.startsWith('__Host-hector_rt='));
    expect(access).toBeDefined();
    expect(refresh).toBeDefined();
    expect(access).toContain('Max-Age=900');
    expect(refresh).toContain('Max-Age=2592000');
    for (const cookie of [access, refresh]) {
      expect(cookie).toContain('HttpOnly');
      expect(cookie).toContain('Secure');
      expect(cookie).toContain('SameSite=Strict');
      expect(cookie).toContain('Path=/');
    }
  },
  TEST_TIMEOUT_MS,
);

test(
  'invite reused after redemption is rejected at options',
  async () => {
    const f = flow('192.0.2.3');
    const invite = await seedInvite(f.clock, { name: 'Once', email: 'once@example.test', role: 'member' });
    const res = await redeem(f, invite.token, new SoftAuthenticator({ origin: ORIGIN }));
    expect(res.status).toBe(200);
    const again = await post(f.app, '/api/v1/auth/invite/options', { token: invite.token });
    expect(again.status).toBe(400);
    expect(await errorCode(again)).toBe('invite_invalid');
  },
  TEST_TIMEOUT_MS,
);

test(
  'invite expired after 25 hours is rejected at options',
  async () => {
    const f = flow('192.0.2.4');
    const invite = await seedInvite(f.clock, { name: 'Late', email: 'late@example.test', role: 'member' });
    f.clock.advance(25 * 60 * 60 * 1000);
    const res = await post(f.app, '/api/v1/auth/invite/options', { token: invite.token });
    expect(res.status).toBe(400);
    expect(await errorCode(res)).toBe('invite_invalid');
  },
  TEST_TIMEOUT_MS,
);

test(
  'revoked invite is rejected at options',
  async () => {
    const f = flow('192.0.2.5');
    const invite = await seedInvite(f.clock, { name: 'Revoked', email: null, role: 'member' });
    await tdb.auth.update(invites).set({ revokedAt: f.clock.now() }).where(eq(invites.id, invite.id));
    const res = await post(f.app, '/api/v1/auth/invite/options', { token: invite.token });
    expect(res.status).toBe(400);
    expect(await errorCode(res)).toBe('invite_invalid');
  },
  TEST_TIMEOUT_MS,
);

test(
  'malformed invite token fails schema validation',
  async () => {
    const f = flow('192.0.2.6');
    const res = await post(f.app, '/api/v1/auth/invite/options', { token: 'hci_not-a-valid-invite-token' });
    expect(res.status).toBe(400);
    expect(await errorCode(res)).toBe('validation_failed');
  },
  TEST_TIMEOUT_MS,
);

test(
  'invite race: two concurrent verifies, exactly one wins',
  async () => {
    const f = flow('192.0.2.7');
    const invite = await seedInvite(f.clock, { name: 'Race', email: 'race@example.test', role: 'member' });
    const first = new SoftAuthenticator({ origin: ORIGIN });
    const second = new SoftAuthenticator({ origin: ORIGIN });
    const o1 = await inviteOptions(f, invite.token);
    const o2 = await inviteOptions(f, invite.token);
    expect(o1.challengeId).not.toBe(o2.challengeId);
    const r1 = await first.register(o1.options);
    const r2 = await second.register(o2.options);
    const [res1, res2] = await Promise.all([
      post(f.app, '/api/v1/auth/invite/verify', {
        challengeId: o1.challengeId,
        token: invite.token,
        response: r1,
        device: { name: 'Phone A', client: 'native' },
      }),
      post(f.app, '/api/v1/auth/invite/verify', {
        challengeId: o2.challengeId,
        token: invite.token,
        response: r2,
        device: { name: 'Phone B', client: 'native' },
      }),
    ]);
    const statuses = [res1.status, res2.status].sort();
    expect(statuses).toEqual([200, 400]);
    const loser = res1.status === 200 ? res2 : res1;
    expect(await errorCode(loser)).toBe('invite_invalid');
    const userRows = await tdb.auth.select().from(users).where(eq(users.email, 'race@example.test'));
    expect(userRows.length).toBe(1);
  },
  TEST_TIMEOUT_MS,
);

test(
  'challenge cannot be reused; second verify gets challenge_invalid',
  async () => {
    const f = flow('192.0.2.8');
    const invite = await seedInvite(f.clock, { name: 'Twice', email: 'twice@example.test', role: 'member' });
    const auth = new SoftAuthenticator({ origin: ORIGIN });
    const { challengeId, options } = await inviteOptions(f, invite.token);
    const response = await auth.register(options);
    const body = { challengeId, token: invite.token, response, device: { name: 'Phone', client: 'native' as const } };
    const first = await post(f.app, '/api/v1/auth/invite/verify', body);
    expect(first.status).toBe(200);
    const second = await post(f.app, '/api/v1/auth/invite/verify', body);
    expect(second.status).toBe(400);
    expect(await errorCode(second)).toBe('challenge_invalid');
  },
  TEST_TIMEOUT_MS,
);

test(
  'challenge expired after 5 minutes gets challenge_invalid',
  async () => {
    const f = flow('192.0.2.9');
    const invite = await seedInvite(f.clock, { name: 'Stale', email: 'stale@example.test', role: 'member' });
    const auth = new SoftAuthenticator({ origin: ORIGIN });
    const { challengeId, options } = await inviteOptions(f, invite.token);
    const response = await auth.register(options);
    f.clock.advance(CHALLENGE_TTL_MS + 1_000);
    const res = await post(f.app, '/api/v1/auth/invite/verify', {
      challengeId,
      token: invite.token,
      response,
      device: { name: 'Phone', client: 'native' },
    });
    expect(res.status).toBe(400);
    expect(await errorCode(res)).toBe('challenge_invalid');
  },
  TEST_TIMEOUT_MS,
);

test(
  'a login challenge used at invite verify gets challenge_invalid',
  async () => {
    const f = flow('192.0.2.10');
    const invite = await seedInvite(f.clock, { name: 'Mix', email: null, role: 'member' });
    const { challengeId } = await loginOptions(f);
    const res = await post(f.app, '/api/v1/auth/invite/verify', {
      challengeId,
      token: invite.token,
      response: {},
      device: { name: 'Phone', client: 'native' },
    });
    expect(res.status).toBe(400);
    expect(await errorCode(res)).toBe('challenge_invalid');
  },
  TEST_TIMEOUT_MS,
);

test(
  'registration with a wrong origin or without user verification is rejected',
  async () => {
    const f = flow('192.0.2.11');
    const invite = await seedInvite(f.clock, { name: 'Evil', email: null, role: 'member' });
    const auth = new SoftAuthenticator({ origin: ORIGIN });
    const badOrigin = await inviteOptions(f, invite.token);
    const evilResponse = await auth.register(badOrigin.options, { origin: 'https://evil.test' });
    const evilRes = await post(f.app, '/api/v1/auth/invite/verify', {
      challengeId: badOrigin.challengeId,
      token: invite.token,
      response: evilResponse,
      device: { name: 'Phone', client: 'native' },
    });
    expect(evilRes.status).toBe(400);
    expect(await errorCode(evilRes)).toBe('passkey_invalid');

    const noUv = await inviteOptions(f, invite.token);
    const noUvResponse = await new SoftAuthenticator({ origin: ORIGIN }).register(noUv.options, {
      userVerified: false,
    });
    const noUvRes = await post(f.app, '/api/v1/auth/invite/verify', {
      challengeId: noUv.challengeId,
      token: invite.token,
      response: noUvResponse,
      device: { name: 'Phone', client: 'native' },
    });
    expect(noUvRes.status).toBe(400);
    expect(await errorCode(noUvRes)).toBe('passkey_invalid');
  },
  TEST_TIMEOUT_MS,
);

test(
  'web client without Origin gets bad_request and the challenge survives',
  async () => {
    const f = flow('192.0.2.12');
    const invite = await seedInvite(f.clock, { name: 'NoOrigin', email: null, role: 'member' });
    const auth = new SoftAuthenticator({ origin: ORIGIN });
    const { challengeId, options } = await inviteOptions(f, invite.token);
    const response = await auth.register(options);
    const body = { challengeId, token: invite.token, response, device: { name: 'Browser', client: 'web' as const } };
    const blocked = await post(f.app, '/api/v1/auth/invite/verify', body);
    expect(blocked.status).toBe(400);
    const error = (await blocked.json()) as { error: { code: string; message: string } };
    expect(error.error.code).toBe('bad_request');
    expect(error.error.message).toBe('Web clients must send Origin');

    const retry = await post(f.app, '/api/v1/auth/invite/verify', body, { Origin: ORIGIN });
    expect(retry.status).toBe(200);
  },
  TEST_TIMEOUT_MS,
);

test(
  'login happy path: authenticate, session, sign count updated and notified audit',
  async () => {
    const f = flow('192.0.2.13');
    const invite = await seedInvite(f.clock, { name: 'Login Ada', email: 'login@example.test', role: 'member' });
    const auth = new SoftAuthenticator({ origin: ORIGIN });
    const redeemed = await redeem(f, invite.token, auth);
    expect(redeemed.status).toBe(200);
    const redeemedBody = (await redeemed.json()) as VerifyBody;

    const { challengeId, options } = await loginOptions(f);
    expect(options.userVerification).toBe('required');
    expect(options.allowCredentials).toEqual([]);
    const assertion = await auth.authenticate(options);
    const res = await loginVerify(f, challengeId, assertion);
    expect(res.status).toBe(200);
    const body = (await res.json()) as VerifyBody;
    expect(body.user.id).toBe(redeemedBody.user.id);
    expect(body.session.accessToken).toMatch(/^hct_a_/);

    const stored = await passkeyRows(redeemedBody.user.id);
    expect(stored[0]?.signCount).toBe(1);
    expect(stored[0]?.lastUsedAt).not.toBeNull();

    const last = f.ctx.auditEvents.at(-1);
    expect(last?.action).toBe('auth.session_created');
    expect(last?.notify).toBe(true);
    expect(last?.deviceId).toBe(body.session.deviceId);
    expect(f.ctx.auditEvents.map((event) => event.action)).toEqual([
      'invite.redeemed',
      'auth.passkey_added',
      'auth.session_created',
      'auth.session_created',
    ]);
  },
  TEST_TIMEOUT_MS,
);

test(
  'login with an unknown credential is audited as unknown_credential',
  async () => {
    const f = flow('198.51.100.11');
    const invite = await seedInvite(f.clock, { name: 'Ghost', email: 'ghost@example.test', role: 'member' });
    const auth = new SoftAuthenticator({ origin: ORIGIN });
    const redeemed = await redeem(f, invite.token, auth);
    const redeemedBody = (await redeemed.json()) as VerifyBody;
    await tdb.auth.delete(users).where(eq(users.id, redeemedBody.user.id));

    const res = await loginWith(f, auth);
    expect(res.status).toBe(401);
    expect(await errorCode(res)).toBe('passkey_invalid');
    const failure = f.ctx.auditEvents.find((event) => event.action === 'auth.login_failed');
    expect(failure?.data).toEqual({ reason: 'unknown_credential' });
    expect(failure?.subjectUserId ?? null).toBeNull();
  },
  TEST_TIMEOUT_MS,
);

test(
  'login for a disabled user is audited as user_disabled',
  async () => {
    const f = flow('198.51.100.12');
    const invite = await seedInvite(f.clock, { name: 'Banned', email: 'banned@example.test', role: 'member' });
    const auth = new SoftAuthenticator({ origin: ORIGIN });
    const redeemed = await redeem(f, invite.token, auth);
    const redeemedBody = (await redeemed.json()) as VerifyBody;
    await tdb.auth.update(users).set({ status: 'disabled' }).where(eq(users.id, redeemedBody.user.id));

    const res = await loginWith(f, auth);
    expect(res.status).toBe(401);
    expect(await errorCode(res)).toBe('passkey_invalid');
    const failure = f.ctx.auditEvents.find((event) => event.action === 'auth.login_failed');
    expect(failure?.data).toEqual({ reason: 'user_disabled' });
    expect(failure?.subjectUserId).toBe(redeemedBody.user.id);
  },
  TEST_TIMEOUT_MS,
);

test(
  'counter regression is rejected with reason counter_regression',
  async () => {
    const f = flow('198.51.100.13');
    const invite = await seedInvite(f.clock, { name: 'Rollback', email: 'rollback@example.test', role: 'member' });
    const auth = new SoftAuthenticator({ origin: ORIGIN });
    const redeemed = await redeem(f, invite.token, auth);
    const redeemedBody = (await redeemed.json()) as VerifyBody;
    const firstLogin = await loginWith(f, auth);
    expect(firstLogin.status).toBe(200);

    const credentialId = auth.credentials()[0]?.id;
    if (credentialId === undefined) {
      throw new Error('missing soft credential');
    }
    auth.setSignCount(credentialId, 0);
    const res = await loginWith(f, auth);
    expect(res.status).toBe(401);
    expect(await errorCode(res)).toBe('passkey_invalid');
    const failure = f.ctx.auditEvents.filter((event) => event.action === 'auth.login_failed').at(-1);
    expect(failure?.data).toEqual({ reason: 'counter_regression' });
    expect(failure?.subjectUserId).toBe(redeemedBody.user.id);
  },
  TEST_TIMEOUT_MS,
);

test(
  'two logins started in parallel: the slower assertion with a lower counter is rejected',
  async () => {
    const f = flow('198.51.100.18');
    const invite = await seedInvite(f.clock, {
      name: 'Counter Race',
      email: 'counter-race@example.test',
      role: 'member',
    });
    const auth = new SoftAuthenticator({ origin: ORIGIN });
    const redeemed = await redeem(f, invite.token, auth);
    const redeemedBody = (await redeemed.json()) as VerifyBody;
    const credentialId = auth.credentials()[0]?.id;
    if (credentialId === undefined) {
      throw new Error('missing soft credential');
    }
    auth.setSignCount(credentialId, 0);
    const ahead = await loginOptions(f);
    const behind = await loginOptions(f);
    const slowAssertion = await auth.authenticate(behind.options);
    const fastAssertion = await auth.authenticate(ahead.options);
    const winner = await loginVerify(f, ahead.challengeId, fastAssertion);
    expect(winner.status).toBe(200);
    const loser = await loginVerify(f, behind.challengeId, slowAssertion);
    expect(loser.status).toBe(401);
    expect(await errorCode(loser)).toBe('passkey_invalid');
    const failure = f.ctx.auditEvents.filter((event) => event.action === 'auth.login_failed').at(-1);
    expect(failure?.data).toEqual({ reason: 'counter_regression' });
    expect(failure?.subjectUserId).toBe(redeemedBody.user.id);
    const stored = await passkeyRows(redeemedBody.user.id);
    expect(stored[0]?.signCount).toBe(2);
  },
  TEST_TIMEOUT_MS,
);

test(
  'an authenticator that never advances its counter keeps signing in at 0/0',
  async () => {
    const f = flow('198.51.100.19');
    const invite = await seedInvite(f.clock, {
      name: 'Static Counter',
      email: 'static-counter@example.test',
      role: 'member',
    });
    const auth = new SoftAuthenticator({ origin: ORIGIN });
    const redeemed = await redeem(f, invite.token, auth);
    const redeemedBody = (await redeemed.json()) as VerifyBody;
    const first = await loginWith(f, auth, { signCount: 0 });
    expect(first.status).toBe(200);
    const second = await loginWith(f, auth, { signCount: 0 });
    expect(second.status).toBe(200);
    const stored = await passkeyRows(redeemedBody.user.id);
    expect(stored[0]?.signCount).toBe(0);
    expect(stored[0]?.lastUsedAt).not.toBeNull();
    const advanced = await loginWith(f, auth);
    expect(advanced.status).toBe(200);
    const after = await passkeyRows(redeemedBody.user.id);
    expect(after[0]?.signCount).toBe(1);
  },
  TEST_TIMEOUT_MS,
);

test(
  'completeLogin refuses a regressed counter and creates no session',
  async () => {
    const f = flow('198.51.100.20');
    const invite = await seedInvite(f.clock, { name: 'Guard', email: 'guard@example.test', role: 'member' });
    const auth = new SoftAuthenticator({ origin: ORIGIN });
    const redeemed = await redeem(f, invite.token, auth);
    const redeemedBody = (await redeemed.json()) as VerifyBody;
    const rows = await passkeyRows(redeemedBody.user.id);
    const passkeyId = rows[0]?.id;
    if (passkeyId === undefined) {
      throw new Error('missing stored passkey');
    }
    const device = {
      userId: redeemedBody.user.id,
      name: 'Phone',
      client: 'native' as const,
      userAgent: 'itest',
      ip: '198.51.100.20',
      now: f.clock.now(),
    };
    await expect(completeLogin(tdb.auth, { passkeyId, newCounter: 5, device })).resolves.toBeDefined();
    await expect(completeLogin(tdb.auth, { passkeyId, newCounter: 3, device })).rejects.toBeInstanceOf(
      CounterRegressionError,
    );
    const stored = await passkeyRows(redeemedBody.user.id);
    expect(stored[0]?.signCount).toBe(5);
    const userDevices = await tdb.auth
      .select({ id: devices.id })
      .from(devices)
      .where(eq(devices.userId, redeemedBody.user.id));
    expect(userDevices.length).toBe(2);
  },
  TEST_TIMEOUT_MS,
);

test(
  'tampered signature is rejected with reason invalid',
  async () => {
    const f = flow('198.51.100.14');
    const invite = await seedInvite(f.clock, { name: 'Tamper', email: 'tamper@example.test', role: 'member' });
    const auth = new SoftAuthenticator({ origin: ORIGIN });
    const redeemed = await redeem(f, invite.token, auth);
    const redeemedBody = (await redeemed.json()) as VerifyBody;
    const res = await loginWith(f, auth, { tamperSignature: true });
    expect(res.status).toBe(401);
    expect(await errorCode(res)).toBe('passkey_invalid');
    const failure = f.ctx.auditEvents.find((event) => event.action === 'auth.login_failed');
    expect(failure?.data).toEqual({ reason: 'invalid' });
    expect(failure?.subjectUserId).toBe(redeemedBody.user.id);
  },
  TEST_TIMEOUT_MS,
);

test(
  'a mismatched userHandle is rejected with reason user_handle_mismatch',
  async () => {
    const f = flow('198.51.100.15');
    const invite = await seedInvite(f.clock, { name: 'Handle', email: 'handle@example.test', role: 'member' });
    const auth = new SoftAuthenticator({ origin: ORIGIN });
    const redeemed = await redeem(f, invite.token, auth);
    const redeemedBody = (await redeemed.json()) as VerifyBody;

    const { challengeId, options } = await loginOptions(f);
    const assertion = await auth.authenticate(options);
    assertion.response.userHandle = b64u(crypto.randomUUID());
    const res = await loginVerify(f, challengeId, assertion);
    expect(res.status).toBe(401);
    expect(await errorCode(res)).toBe('passkey_invalid');
    const failure = f.ctx.auditEvents.find((event) => event.action === 'auth.login_failed');
    expect(failure?.data).toEqual({ reason: 'user_handle_mismatch' });
    expect(failure?.subjectUserId).toBe(redeemedBody.user.id);
  },
  TEST_TIMEOUT_MS,
);

test(
  'authfail backoff: the 11th attempt from one user and IP is 429, another IP still works',
  async () => {
    const f = flow('198.51.100.16');
    const invite = await seedInvite(f.clock, { name: 'Backoff', email: 'backoff@example.test', role: 'member' });
    const auth = new SoftAuthenticator({ origin: ORIGIN });
    const redeemed = await redeem(f, invite.token, auth);
    expect(redeemed.status).toBe(200);

    for (let attempt = 1; attempt <= 10; attempt += 1) {
      const failed = await loginWith(f, auth, { tamperSignature: true });
      expect(failed.status).toBe(401);
    }

    const blocked = await loginWith(f, auth);
    expect(blocked.status).toBe(429);
    expect(await errorCode(blocked)).toBe('rate_limited');
    const retryAfter = Number(blocked.headers.get('Retry-After') ?? '0');
    expect(Number.isInteger(retryAfter)).toBe(true);
    expect(retryAfter).toBeGreaterThanOrEqual(1);

    const otherIp = flow('198.51.100.17');
    const allowed = await loginWith(otherIp, auth);
    expect(allowed.status).toBe(200);
  },
  TEST_TIMEOUT_MS,
);

test(
  'auth:ip limit: the 31st login options call from one IP is 429 with Retry-After',
  async () => {
    const f = flow('203.0.113.31');
    for (let call = 1; call <= 30; call += 1) {
      const res = await post(f.app, '/api/v1/auth/login/options', {});
      expect(res.status).toBe(200);
    }
    const denied = await post(f.app, '/api/v1/auth/login/options', {});
    expect(denied.status).toBe(429);
    expect(await errorCode(denied)).toBe('rate_limited');
    expect(denied.headers.get('Retry-After')).toBe('20');
  },
  TEST_TIMEOUT_MS,
);

test(
  'recovery: code grants a registration excluding existing passkeys, consumes the code and audits',
  async () => {
    const f = flow('198.51.100.41');
    const invite = await seedInvite(f.clock, { name: 'Wiper', email: 'wipe@example.test', role: 'member' });
    const oldAuth = new SoftAuthenticator({ origin: ORIGIN });
    const redeemed = await redeem(f, invite.token, oldAuth);
    const redeemedBody = (await redeemed.json()) as VerifyBody & { recoveryCodes: string[] };
    const code = redeemedBody.recoveryCodes[0];
    if (code === undefined) {
      throw new Error('missing recovery code');
    }
    const messy = code.toLowerCase().replace(/-/g, '');

    const optionsRes = await post(f.app, '/api/v1/auth/recovery/options', { code: messy });
    expect(optionsRes.status).toBe(200);
    const optionsBody = (await optionsRes.json()) as {
      challengeId: string;
      options: PublicKeyCredentialCreationOptionsJSON;
    };
    expect(optionsBody.options.user.id).toBe(b64u(redeemedBody.user.id));
    expect(optionsBody.options.user.name).toBe('wipe@example.test');
    const oldCredentialId = oldAuth.credentials()[0]?.id;
    if (oldCredentialId === undefined) {
      throw new Error('missing old soft credential');
    }
    expect(optionsBody.options.excludeCredentials).toEqual([
      { id: oldCredentialId, type: 'public-key', transports: ['internal'] },
    ]);

    const newAuth = new SoftAuthenticator({ origin: ORIGIN });
    const response = await newAuth.register(optionsBody.options);
    const newCredentialId = newAuth.credentials()[0]?.id;
    if (newCredentialId === undefined) {
      throw new Error('missing new soft credential');
    }
    const verifyRes = await post(f.app, '/api/v1/auth/recovery/verify', {
      challengeId: optionsBody.challengeId,
      code: messy,
      response,
      device: { name: 'New Phone', client: 'native' },
    });
    expect(verifyRes.status).toBe(200);
    const body = (await verifyRes.json()) as RecoveryVerifyBody;
    expect(body.user.id).toBe(redeemedBody.user.id);
    expect(body.remainingRecoveryCodes).toBe(9);
    expect(body.session.accessToken).toMatch(/^hct_a_/);

    const stored = await passkeyRows(redeemedBody.user.id);
    expect(stored.length).toBe(2);
    expect(stored.some((row) => row.credentialId === newCredentialId)).toBe(true);

    const unusedRows = await tdb.auth
      .select()
      .from(recoveryCodes)
      .where(and(eq(recoveryCodes.userId, redeemedBody.user.id), isNull(recoveryCodes.usedAt)));
    expect(unusedRows.length).toBe(9);
    const usedRows = await tdb.auth
      .select()
      .from(recoveryCodes)
      .where(and(eq(recoveryCodes.userId, redeemedBody.user.id), isNotNull(recoveryCodes.usedAt)));
    expect(usedRows.length).toBe(1);

    expect(f.ctx.auditEvents.map((event) => event.action)).toEqual([
      'invite.redeemed',
      'auth.passkey_added',
      'auth.session_created',
      'auth.recovery_used',
      'auth.passkey_added',
    ]);
    const used = f.ctx.auditEvents.find((event) => event.action === 'auth.recovery_used');
    expect(used?.notify).toBe(true);
    expect(used?.deviceId).toBe(body.session.deviceId);
    expect(used?.actorUserId).toBe(redeemedBody.user.id);

    const reuse = await post(f.app, '/api/v1/auth/recovery/options', { code: messy });
    expect(reuse.status).toBe(400);
    expect(await errorCode(reuse)).toBe('recovery_invalid');
  },
  TEST_TIMEOUT_MS,
);

test(
  'recovery with an unknown code is rejected and audited without a user',
  async () => {
    const f = flow('198.51.100.42');
    const unknown = generateRecoveryCode();
    const res = await post(f.app, '/api/v1/auth/recovery/options', { code: unknown });
    expect(res.status).toBe(400);
    expect(await errorCode(res)).toBe('recovery_invalid');
    const failure = f.ctx.auditEvents.find((event) => event.action === 'auth.recovery_failed');
    expect(failure).toBeDefined();
    expect(failure?.actorUserId ?? null).toBeNull();
    expect(failure?.subjectUserId ?? null).toBeNull();
  },
  TEST_TIMEOUT_MS,
);

test(
  'recovery code of a disabled user is rejected',
  async () => {
    const f = flow('198.51.100.43');
    const code = generateRecoveryCode();
    const userRows = await tdb.auth
      .insert(users)
      .values({ displayName: 'Frozen', email: null, role: 'member', status: 'disabled' })
      .returning({ id: users.id });
    const userRow = userRows[0];
    if (userRow === undefined) {
      throw new Error('user insert returned no row');
    }
    await tdb.auth.insert(recoveryCodes).values({ userId: userRow.id, codeHash: hashRecoveryCode(normalized(code)) });

    const res = await post(f.app, '/api/v1/auth/recovery/options', { code });
    expect(res.status).toBe(400);
    expect(await errorCode(res)).toBe('recovery_invalid');
  },
  TEST_TIMEOUT_MS,
);

test(
  'recovery verify for a user disabled after options is rejected and leaves the code unused',
  async () => {
    const f = flow('198.51.100.44');
    const invite = await seedInvite(f.clock, { name: 'Frozen Mid', email: 'frozen-mid@example.test', role: 'member' });
    const oldAuth = new SoftAuthenticator({ origin: ORIGIN });
    const redeemed = await redeem(f, invite.token, oldAuth);
    const redeemedBody = (await redeemed.json()) as VerifyBody & { recoveryCodes: string[] };
    const code = redeemedBody.recoveryCodes[0];
    if (code === undefined) {
      throw new Error('missing recovery code');
    }
    const optionsRes = await post(f.app, '/api/v1/auth/recovery/options', { code });
    expect(optionsRes.status).toBe(200);
    const optionsBody = (await optionsRes.json()) as {
      challengeId: string;
      options: PublicKeyCredentialCreationOptionsJSON;
    };
    const response = await new SoftAuthenticator({ origin: ORIGIN }).register(optionsBody.options);
    await tdb.auth.update(users).set({ status: 'disabled' }).where(eq(users.id, redeemedBody.user.id));

    const verifyRes = await post(f.app, '/api/v1/auth/recovery/verify', {
      challengeId: optionsBody.challengeId,
      code,
      response,
      device: { name: 'New Phone', client: 'native' },
    });
    expect(verifyRes.status).toBe(400);
    expect(await errorCode(verifyRes)).toBe('recovery_invalid');

    const unused = await tdb.auth
      .select({ id: recoveryCodes.id })
      .from(recoveryCodes)
      .where(and(eq(recoveryCodes.userId, redeemedBody.user.id), isNull(recoveryCodes.usedAt)));
    expect(unused.length).toBe(10);
    const stored = await passkeyRows(redeemedBody.user.id);
    expect(stored.length).toBe(1);
  },
  TEST_TIMEOUT_MS,
);

test(
  'login verify for a user disabled after options is rejected and completeLogin refuses the session',
  async () => {
    const f = flow('198.51.100.45');
    const invite = await seedInvite(f.clock, { name: 'Late Ban', email: 'late-ban@example.test', role: 'member' });
    const auth = new SoftAuthenticator({ origin: ORIGIN });
    const redeemed = await redeem(f, invite.token, auth);
    const redeemedBody = (await redeemed.json()) as VerifyBody;
    const { challengeId, options } = await loginOptions(f);
    const assertion = await auth.authenticate(options);
    await tdb.auth.update(users).set({ status: 'disabled' }).where(eq(users.id, redeemedBody.user.id));

    const res = await loginVerify(f, challengeId, assertion);
    expect(res.status).toBe(401);
    expect(await errorCode(res)).toBe('passkey_invalid');

    const rows = await passkeyRows(redeemedBody.user.id);
    const passkeyId = rows[0]?.id;
    if (passkeyId === undefined) {
      throw new Error('missing stored passkey');
    }
    const device = {
      userId: redeemedBody.user.id,
      name: 'Phone',
      client: 'native' as const,
      userAgent: 'itest',
      ip: '198.51.100.45',
      now: f.clock.now(),
    };
    await expect(completeLogin(tdb.auth, { passkeyId, newCounter: 99, device })).rejects.toBeInstanceOf(
      UserInactiveError,
    );
    const userDevices = await tdb.auth
      .select({ id: devices.id })
      .from(devices)
      .where(eq(devices.userId, redeemedBody.user.id));
    expect(userDevices.length).toBe(1);
  },
  TEST_TIMEOUT_MS,
);

test(
  'two IPv6 peers in the same /64 share the auth:ip bucket',
  async () => {
    const first = flow('2001:db8:1234:abcd::1');
    const second = flow('2001:db8:1234:abcd::2');
    for (let call = 1; call <= 15; call += 1) {
      expect((await post(first.app, '/api/v1/auth/login/options', {})).status).toBe(200);
      expect((await post(second.app, '/api/v1/auth/login/options', {})).status).toBe(200);
    }
    const denied = await post(second.app, '/api/v1/auth/login/options', {});
    expect(denied.status).toBe(429);
    expect(denied.headers.get('Retry-After')).toBe('20');

    const otherSubnet = flow('2001:db8:4321:abcd::1');
    expect((await post(otherSubnet.app, '/api/v1/auth/login/options', {})).status).toBe(200);
  },
  TEST_TIMEOUT_MS,
);
