import { afterAll, beforeAll, expect, test } from 'bun:test';
import { FakeClock } from '@hector/core';
import { and, eq, invites, isNull, passkeys, recoveryCodes } from '@hector/db';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import { SoftAuthenticator } from '@hector/testkit';
import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/server';
import type { Hono } from 'hono';
import { createPgRateLimiter } from '../auth/rate-limit';
import { generateToken, hashRecoveryCode, hashToken, normalizeRecoveryCode } from '../auth/tokens';
import type { AppEnv } from '../http/env';
import { type TestContext, testApp, testDeps } from '../test-helpers';

const TEST_TIMEOUT_MS = 120_000;
const ORIGIN = 'https://hector.test';
const CODE_PATTERN = /^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}$/;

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

interface SignedInUser {
  userId: string;
  accessToken: string;
  deviceId: string;
  recoveryCodes: string[];
}

interface CeremonyOptionsBody {
  challengeId: string;
  options: PublicKeyCredentialCreationOptionsJSON;
}

interface PasskeyBody {
  passkey: {
    id: string;
    name: string;
    deviceType: string;
    backedUp: boolean;
    transports: string[];
    createdAt: string;
    lastUsedAt: string | null;
  };
}

interface RecoveryVerifyBody {
  user: { id: string };
  remainingRecoveryCodes: number;
  session: { deviceId: string };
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

function bearer(user: SignedInUser): Record<string, string> {
  return { authorization: `Bearer ${user.accessToken}` };
}

function normalized(code: string): string {
  const value = normalizeRecoveryCode(code);
  if (value === null) {
    throw new Error(`recovery code rejected normalization: ${code}`);
  }
  return value;
}

async function seedInvite(
  clock: FakeClock,
  input: { name: string; email: string | null; role: 'admin' | 'member' },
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
      expiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000),
    })
    .returning({ id: invites.id });
  const row = rows[0];
  if (row === undefined) {
    throw new Error('invite insert returned no row');
  }
  return { id: row.id, token };
}

async function redeemUser(f: Flow, inviteToken: string, auth: SoftAuthenticator): Promise<SignedInUser> {
  const optionsRes = await post(f.app, '/api/v1/auth/invite/options', { token: inviteToken });
  expect(optionsRes.status).toBe(200);
  const optionsBody = (await optionsRes.json()) as CeremonyOptionsBody;
  const response = await auth.register(optionsBody.options);
  const res = await post(f.app, '/api/v1/auth/invite/verify', {
    challengeId: optionsBody.challengeId,
    token: inviteToken,
    response,
    device: { name: 'Phone', client: 'native' },
  });
  expect(res.status).toBe(200);
  const body = (await res.json()) as {
    user: { id: string };
    recoveryCodes: string[];
    session: { deviceId: string; accessToken?: string };
  };
  const accessToken = body.session.accessToken;
  if (accessToken === undefined) {
    throw new Error('native session missing access token');
  }
  return { userId: body.user.id, accessToken, deviceId: body.session.deviceId, recoveryCodes: body.recoveryCodes };
}

async function addPasskeyOptions(f: Flow, user: SignedInUser): Promise<CeremonyOptionsBody> {
  const res = await post(f.app, '/api/v1/me/passkeys/options', {}, bearer(user));
  expect(res.status).toBe(200);
  return (await res.json()) as CeremonyOptionsBody;
}

async function loginOnce(f: Flow, auth: SoftAuthenticator): Promise<Response> {
  const optionsRes = await post(f.app, '/api/v1/auth/login/options', {});
  expect(optionsRes.status).toBe(200);
  const optionsBody = (await optionsRes.json()) as {
    challengeId: string;
    options: PublicKeyCredentialRequestOptionsJSON;
  };
  const assertion = await auth.authenticate(optionsBody.options);
  return post(f.app, '/api/v1/auth/login/verify', {
    challengeId: optionsBody.challengeId,
    response: assertion,
    device: { name: 'Phone', client: 'native' },
  });
}

async function passkeyRows(userId: string) {
  return tdb.auth.select().from(passkeys).where(eq(passkeys.userId, userId));
}

async function recoveryRowCount(userId: string, unusedOnly: boolean): Promise<number> {
  const rows = await tdb.auth
    .select({ id: recoveryCodes.id })
    .from(recoveryCodes)
    .where(
      unusedOnly
        ? and(eq(recoveryCodes.userId, userId), isNull(recoveryCodes.usedAt))
        : eq(recoveryCodes.userId, userId),
    );
  return rows.length;
}

test(
  'add passkey: options exclude the existing credential, verify stores it, audits, and it can sign in',
  async () => {
    const f = flow('192.0.2.101');
    const invite = await seedInvite(f.clock, { name: 'Two Keys', email: 'two-keys@example.test', role: 'member' });
    const first = new SoftAuthenticator({ origin: ORIGIN });
    const user = await redeemUser(f, invite.token, first);
    const existingId = first.credentials()[0]?.id;
    if (existingId === undefined) {
      throw new Error('missing soft credential');
    }

    const { challengeId, options } = await addPasskeyOptions(f, user);
    expect(options.excludeCredentials).toEqual([{ id: existingId, type: 'public-key', transports: ['internal'] }]);
    expect(options.user.id).not.toBe('');
    expect(options.user.name).toBe('two-keys@example.test');
    expect(options.user.displayName).toBe('Two Keys');

    const second = new SoftAuthenticator({ origin: ORIGIN });
    const registration = await second.register(options);
    const verifyRes = await post(
      f.app,
      '/api/v1/me/passkeys/verify',
      { challengeId, response: registration, name: 'Yubikey' },
      bearer(user),
    );
    expect(verifyRes.status).toBe(200);
    const body = (await verifyRes.json()) as PasskeyBody;
    expect(body.passkey.name).toBe('Yubikey');
    expect(body.passkey.id).not.toBe('');
    expect(body.passkey.deviceType).toBe('singleDevice');
    expect(body.passkey.backedUp).toBe(false);
    expect(body.passkey.transports).toEqual(['internal']);
    expect(body.passkey.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
    expect(body.passkey.lastUsedAt).toBeNull();

    const stored = await passkeyRows(user.userId);
    expect(stored.length).toBe(2);
    const newCredentialId = second.credentials()[0]?.id;
    expect(stored.some((row) => row.credentialId === newCredentialId && row.name === 'Yubikey')).toBe(true);

    const added = f.ctx.auditEvents.at(-1);
    expect(added?.action).toBe('auth.passkey_added');
    expect(added?.actorUserId).toBe(user.userId);
    expect(added?.subjectUserId).toBe(user.userId);
    expect(added?.deviceId).toBe(user.deviceId);
    expect(added?.notify).toBe(true);
    expect(added?.ip).toBe('192.0.2.101');

    const login = await loginOnce(f, second);
    expect(login.status).toBe(200);
  },
  TEST_TIMEOUT_MS,
);

test(
  'the authenticator refuses to re-register a credential from excludeCredentials',
  async () => {
    const f = flow('192.0.2.102');
    const invite = await seedInvite(f.clock, { name: 'Refuser', email: 'refuser@example.test', role: 'member' });
    const auth = new SoftAuthenticator({ origin: ORIGIN });
    const user = await redeemUser(f, invite.token, auth);
    const { options } = await addPasskeyOptions(f, user);
    await expect(auth.register(options)).rejects.toThrow('InvalidStateError');
  },
  TEST_TIMEOUT_MS,
);

test(
  'a challenge minted for user A is rejected when user B spends it',
  async () => {
    const f = flow('192.0.2.103');
    const inviteA = await seedInvite(f.clock, { name: 'Owner', email: 'owner@example.test', role: 'member' });
    const inviteB = await seedInvite(f.clock, { name: 'Thief', email: 'thief@example.test', role: 'member' });
    const userA = await redeemUser(f, inviteA.token, new SoftAuthenticator({ origin: ORIGIN }));
    const userB = await redeemUser(f, inviteB.token, new SoftAuthenticator({ origin: ORIGIN }));
    const { challengeId, options } = await addPasskeyOptions(f, userA);
    const thiefAuth = new SoftAuthenticator({ origin: ORIGIN });
    const registration = await thiefAuth.register(options);
    const res = await post(
      f.app,
      '/api/v1/me/passkeys/verify',
      { challengeId, response: registration, name: 'Stolen' },
      bearer(userB),
    );
    expect(res.status).toBe(400);
    expect(await errorCode(res)).toBe('challenge_invalid');
    expect((await passkeyRows(userB.userId)).length).toBe(1);
    expect((await passkeyRows(userA.userId)).length).toBe(1);
  },
  TEST_TIMEOUT_MS,
);

test(
  'a reused challenge, a wrong-origin response and a missing session are rejected',
  async () => {
    const f = flow('192.0.2.104');
    const invite = await seedInvite(f.clock, { name: 'Spiriter', email: 'spiriter@example.test', role: 'member' });
    const user = await redeemUser(f, invite.token, new SoftAuthenticator({ origin: ORIGIN }));

    const { challengeId, options } = await addPasskeyOptions(f, user);
    const second = new SoftAuthenticator({ origin: ORIGIN });
    const registration = await second.register(options);
    const body = { challengeId, response: registration, name: 'Spirited' };
    const first = await post(f.app, '/api/v1/me/passkeys/verify', body, bearer(user));
    expect(first.status).toBe(200);
    const reused = await post(f.app, '/api/v1/me/passkeys/verify', body, bearer(user));
    expect(reused.status).toBe(400);
    expect(await errorCode(reused)).toBe('challenge_invalid');

    const evilRound = await addPasskeyOptions(f, user);
    const evilAuth = new SoftAuthenticator({ origin: ORIGIN });
    const evilRegistration = await evilAuth.register(evilRound.options, { origin: 'https://evil.test' });
    const evilRes = await post(
      f.app,
      '/api/v1/me/passkeys/verify',
      { challengeId: evilRound.challengeId, response: evilRegistration },
      bearer(user),
    );
    expect(evilRes.status).toBe(400);
    expect(await errorCode(evilRes)).toBe('passkey_invalid');

    const noSessionOptions = await post(f.app, '/api/v1/me/passkeys/options', {});
    expect(noSessionOptions.status).toBe(401);
    expect(await errorCode(noSessionOptions)).toBe('unauthorized');

    const noSessionVerify = await post(f.app, '/api/v1/me/passkeys/verify', { challengeId, response: {} });
    expect(noSessionVerify.status).toBe(401);
    expect(await errorCode(noSessionVerify)).toBe('unauthorized');
  },
  TEST_TIMEOUT_MS,
);

test(
  'regenerate recovery codes: old codes die, new codes recover, audit notified',
  async () => {
    const f = flow('192.0.2.105');
    const invite = await seedInvite(f.clock, { name: 'Rotator', email: 'rotator@example.test', role: 'member' });
    const user = await redeemUser(f, invite.token, new SoftAuthenticator({ origin: ORIGIN }));
    const oldCodes = user.recoveryCodes;

    const res = await post(f.app, '/api/v1/me/recovery-codes', {}, bearer(user));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { recoveryCodes: string[] };
    expect(body.recoveryCodes.length).toBe(10);
    for (const code of body.recoveryCodes) {
      expect(code).toMatch(CODE_PATTERN);
    }
    expect(body.recoveryCodes.some((code) => oldCodes.includes(code))).toBe(false);
    expect(await recoveryRowCount(user.userId, false)).toBe(10);
    expect(await recoveryRowCount(user.userId, true)).toBe(10);

    const oldCode = oldCodes[0];
    if (oldCode === undefined) {
      throw new Error('missing old recovery code');
    }
    const staleRes = await post(f.app, '/api/v1/auth/recovery/options', { code: oldCode });
    expect(staleRes.status).toBe(400);
    expect(await errorCode(staleRes)).toBe('recovery_invalid');

    const newCode = body.recoveryCodes[0];
    if (newCode === undefined) {
      throw new Error('missing new recovery code');
    }
    const recoveryOptionsRes = await post(f.app, '/api/v1/auth/recovery/options', { code: newCode });
    expect(recoveryOptionsRes.status).toBe(200);
    const recoveryOptions = (await recoveryOptionsRes.json()) as CeremonyOptionsBody;
    const rescue = new SoftAuthenticator({ origin: ORIGIN });
    const registration = await rescue.register(recoveryOptions.options);
    const recoveryVerifyRes = await post(f.app, '/api/v1/auth/recovery/verify', {
      challengeId: recoveryOptions.challengeId,
      code: newCode,
      response: registration,
      device: { name: 'Rescue Phone', client: 'native' },
    });
    expect(recoveryVerifyRes.status).toBe(200);
    const recoveryBody = (await recoveryVerifyRes.json()) as RecoveryVerifyBody;
    expect(recoveryBody.user.id).toBe(user.userId);
    expect(recoveryBody.remainingRecoveryCodes).toBe(9);

    const regenerated = f.ctx.auditEvents.find((event) => event.action === 'auth.recovery_regenerated');
    expect(regenerated).toBeDefined();
    expect(regenerated?.actorUserId).toBe(user.userId);
    expect(regenerated?.subjectUserId).toBe(user.userId);
    expect(regenerated?.deviceId).toBe(user.deviceId);
    expect(regenerated?.notify).toBe(true);

    const hashes = body.recoveryCodes.map((code) => hashRecoveryCode(normalized(code)));
    const rows = await tdb.auth
      .select({ codeHash: recoveryCodes.codeHash })
      .from(recoveryCodes)
      .where(eq(recoveryCodes.userId, user.userId));
    expect(rows.length).toBe(10);
    for (const hash of hashes) {
      const encoded = Buffer.from(hash).toString('hex');
      expect(rows.some((row) => Buffer.from(row.codeHash).toString('hex') === encoded)).toBe(true);
    }
  },
  TEST_TIMEOUT_MS,
);

test(
  'concurrent recovery-code regeneration keeps exactly the ten codes of one response',
  async () => {
    const f = flow('192.0.2.106');
    const invite = await seedInvite(f.clock, { name: 'Racer', email: 'racer@example.test', role: 'member' });
    const user = await redeemUser(f, invite.token, new SoftAuthenticator({ origin: ORIGIN }));

    const [resA, resB] = await Promise.all([
      post(f.app, '/api/v1/me/recovery-codes', {}, bearer(user)),
      post(f.app, '/api/v1/me/recovery-codes', {}, bearer(user)),
    ]);
    expect(resA.status).toBe(200);
    expect(resB.status).toBe(200);
    const codesA = ((await resA.json()) as { recoveryCodes: string[] }).recoveryCodes;
    const codesB = ((await resB.json()) as { recoveryCodes: string[] }).recoveryCodes;
    expect(codesA.length).toBe(10);
    expect(codesB.length).toBe(10);
    expect(await recoveryRowCount(user.userId, false)).toBe(10);
    expect(await recoveryRowCount(user.userId, true)).toBe(10);

    const stored = await tdb.auth
      .select({ codeHash: recoveryCodes.codeHash })
      .from(recoveryCodes)
      .where(eq(recoveryCodes.userId, user.userId));
    const storedHexes = new Set(stored.map((row) => Buffer.from(row.codeHash).toString('hex')));
    const hexSet = (codes: string[]) =>
      new Set(codes.map((code) => Buffer.from(hashRecoveryCode(normalized(code))).toString('hex')));
    const covers = (codes: string[]) => [...hexSet(codes)].every((hex) => storedHexes.has(hex));
    const winnerIsA = covers(codesA);
    expect(winnerIsA !== covers(codesB)).toBe(true);
    const winnerCodes = winnerIsA ? codesA : codesB;
    const loserCodes = winnerIsA ? codesB : codesA;
    const winnerCode = winnerCodes[0];
    const loserCode = loserCodes[0];
    if (winnerCode === undefined || loserCode === undefined) {
      throw new Error('missing recovery code');
    }

    const rejected = await post(f.app, '/api/v1/auth/recovery/options', { code: loserCode });
    expect(rejected.status).toBe(400);
    expect(await errorCode(rejected)).toBe('recovery_invalid');
    const accepted = await post(f.app, '/api/v1/auth/recovery/options', { code: winnerCode });
    expect(accepted.status).toBe(200);
  },
  TEST_TIMEOUT_MS,
);
