import { HttpError } from '@hector/core';
import {
  type ClientKind,
  InviteOptionsRequest,
  InviteOptionsResponse,
  InviteVerifyRequest,
  InviteVerifyResponse,
  LoginOptionsRequest,
  LoginOptionsResponse,
  LoginVerifyRequest,
  LoginVerifyResponse,
  RecoveryOptionsRequest,
  RecoveryOptionsResponse,
  RecoveryVerifyRequest,
  RecoveryVerifyResponse,
} from '@hector/protocol';
import { type Context, Hono } from 'hono';
import { RECOVERY_CODE_COUNT } from '../auth/constants';
import { enforce, RATE_RULES } from '../auth/rate-limit';
import { sessionInfo, setSessionCookies } from '../auth/sessions';
import {
  CounterRegressionError,
  completeLogin,
  consumeChallenge,
  findPasskeyByCredentialId,
  findRecoveryUser,
  findRedeemableInvite,
  listPasskeyDescriptors,
  recoverWithCode,
  redeemInvite,
  storeChallenge,
  UserInactiveError,
} from '../auth/store';
import { generateRecoveryCode, hashRecoveryCode, hashToken, normalizeRecoveryCode } from '../auth/tokens';
import {
  authenticationOptions,
  registrationOptions,
  uuidToBytes,
  verifyAuthentication,
  verifyRegistration,
} from '../auth/webauthn';
import type { Deps } from '../deps';
import { rateLimitKey } from '../http/client-ip';
import type { AppEnv } from '../http/env';
import { readJson } from '../http/validate';
import { defineRoutes } from '../openapi/route-spec';

export const authFlowRouteSpecs = defineRoutes([
  {
    method: 'post',
    path: '/api/v1/auth/invite/options',
    operationId: 'authInviteOptions',
    summary: 'Start invite redemption with registration options for the new user',
    tag: 'auth',
    auth: 'none',
    request: { body: InviteOptionsRequest },
    responses: { 200: { description: 'Registration options and the invite preview', schema: InviteOptionsResponse } },
    errors: [400, 429],
  },
  {
    method: 'post',
    path: '/api/v1/auth/invite/verify',
    operationId: 'authInviteVerify',
    summary: 'Redeem an invite with a verified registration response',
    tag: 'auth',
    auth: 'none',
    request: { body: InviteVerifyRequest },
    responses: { 200: { description: 'New user, recovery codes and session', schema: InviteVerifyResponse } },
    errors: [400, 429],
  },
  {
    method: 'post',
    path: '/api/v1/auth/login/options',
    operationId: 'authLoginOptions',
    summary: 'Start a login with discoverable-credential authentication options',
    tag: 'auth',
    auth: 'none',
    request: { body: LoginOptionsRequest },
    responses: { 200: { description: 'Authentication options', schema: LoginOptionsResponse } },
    errors: [400, 429],
  },
  {
    method: 'post',
    path: '/api/v1/auth/login/verify',
    operationId: 'authLoginVerify',
    summary: 'Complete a login with a verified authentication response',
    tag: 'auth',
    auth: 'none',
    request: { body: LoginVerifyRequest },
    responses: { 200: { description: 'Authenticated user and session', schema: LoginVerifyResponse } },
    errors: [400, 401, 429],
  },
  {
    method: 'post',
    path: '/api/v1/auth/recovery/options',
    operationId: 'authRecoveryOptions',
    summary: 'Start passkey recovery with registration options for the code owner',
    tag: 'auth',
    auth: 'none',
    request: { body: RecoveryOptionsRequest },
    responses: { 200: { description: 'Registration options', schema: RecoveryOptionsResponse } },
    errors: [400, 429],
  },
  {
    method: 'post',
    path: '/api/v1/auth/recovery/verify',
    operationId: 'authRecoveryVerify',
    summary: 'Consume a recovery code and register a replacement passkey',
    tag: 'auth',
    auth: 'none',
    request: { body: RecoveryVerifyRequest },
    responses: {
      200: { description: 'Recovered user, session and remaining code count', schema: RecoveryVerifyResponse },
    },
    errors: [400, 429],
  },
]);

function requireWebOrigin(c: Context<AppEnv>, client: ClientKind): void {
  if (client === 'web' && c.req.header('Origin') === undefined) {
    throw new HttpError(400, 'bad_request', 'Web clients must send Origin');
  }
}

function credentialIdOf(response: unknown): unknown {
  if (typeof response !== 'object' || response === null) {
    return undefined;
  }
  return (response as Record<string, unknown>).id;
}

function userHandleOf(response: unknown): unknown {
  if (typeof response !== 'object' || response === null) {
    return undefined;
  }
  const inner = (response as Record<string, unknown>).response;
  if (typeof inner !== 'object' || inner === null) {
    return undefined;
  }
  return (inner as Record<string, unknown>).userHandle;
}

export function authFlowRoutes(deps: Deps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  const loginFailure = async (input: {
    failKey: string;
    userId: string;
    reason: string;
    ip: string;
    ua: string;
  }): Promise<never> => {
    await deps.rateLimiter.take(input.failKey, RATE_RULES.authFail);
    await deps.audit.write({
      action: 'auth.login_failed',
      subjectUserId: input.userId,
      ip: input.ip,
      userAgent: input.ua,
      data: { reason: input.reason },
    });
    throw new HttpError(401, 'passkey_invalid', 'Passkey verification failed');
  };

  routes.post('/api/v1/auth/invite/options', async (c) => {
    const now = deps.clock.now();
    enforce(await deps.rateLimiter.take(`invite:ip:${rateLimitKey(c.var.clientIp)}`, RATE_RULES.inviteIp));
    const body = await readJson(c, InviteOptionsRequest);
    const invite = await findRedeemableInvite(deps.db.auth, hashToken(body.token), now);
    if (invite === null) {
      throw new HttpError(400, 'invite_invalid', 'Invite is invalid or expired');
    }
    const challengeId = crypto.randomUUID();
    const options = await registrationOptions(deps.config, {
      userId: challengeId,
      userName: invite.email ?? invite.name,
      displayName: invite.name,
      exclude: [],
    });
    await storeChallenge(deps.db.auth, {
      id: challengeId,
      challenge: options.challenge,
      purpose: 'invite',
      inviteId: invite.id,
      now,
    });
    return c.json({ challengeId, options, invite: { name: invite.name, role: invite.role } });
  });

  routes.post('/api/v1/auth/invite/verify', async (c) => {
    const ip = c.var.clientIp;
    const now = deps.clock.now();
    const ua = c.req.header('User-Agent') ?? '';
    enforce(await deps.rateLimiter.take(`invite:ip:${rateLimitKey(ip)}`, RATE_RULES.inviteIp));
    const body = await readJson(c, InviteVerifyRequest);
    requireWebOrigin(c, body.device.client);
    const challenge = await consumeChallenge(deps.db.auth, body.challengeId, 'invite', now);
    if (challenge === null || challenge.inviteId === null) {
      throw new HttpError(400, 'challenge_invalid', 'Challenge is invalid or expired');
    }
    const verified = await verifyRegistration(deps.config, body.response, challenge.challenge);
    if (verified === null) {
      throw new HttpError(400, 'passkey_invalid', 'Passkey verification failed');
    }
    const recoveryCodes: string[] = [];
    const recoveryCodeHashes: Uint8Array[] = [];
    for (let index = 0; index < RECOVERY_CODE_COUNT; index += 1) {
      const code = generateRecoveryCode();
      const normalized = normalizeRecoveryCode(code);
      if (normalized === null) {
        throw new Error('generated recovery code failed normalization');
      }
      recoveryCodes.push(code);
      recoveryCodeHashes.push(hashRecoveryCode(normalized));
    }
    const userId = challenge.id;
    const result = await redeemInvite(deps.db.auth, {
      inviteId: challenge.inviteId,
      tokenHash: hashToken(body.token),
      userId,
      passkey: { ...verified, name: 'Passkey' },
      recoveryCodeHashes,
      device: { userId, name: body.device.name, client: body.device.client, userAgent: ua, ip, now },
    });
    if (result === null) {
      throw new HttpError(400, 'invite_invalid', 'Invite is invalid or expired');
    }
    await deps.audit.write({
      action: 'invite.redeemed',
      actorUserId: result.user.id,
      subjectUserId: result.user.id,
      ip,
      userAgent: ua,
      data: { inviteId: challenge.inviteId },
    });
    await deps.audit.write({
      action: 'auth.passkey_added',
      actorUserId: result.user.id,
      subjectUserId: result.user.id,
      ip,
      userAgent: ua,
      notify: true,
    });
    await deps.audit.write({
      action: 'auth.session_created',
      actorUserId: result.user.id,
      subjectUserId: result.user.id,
      deviceId: result.session.deviceId,
      ip,
      userAgent: ua,
      notify: true,
    });
    if (result.session.client === 'web') {
      setSessionCookies(c, deps.config, result.session, now);
    }
    return c.json({ user: result.user, recoveryCodes, session: sessionInfo(result.session) });
  });

  routes.post('/api/v1/auth/login/options', async (c) => {
    const now = deps.clock.now();
    enforce(await deps.rateLimiter.take(`auth:ip:${rateLimitKey(c.var.clientIp)}`, RATE_RULES.authIp));
    await readJson(c, LoginOptionsRequest);
    const challengeId = crypto.randomUUID();
    const options = await authenticationOptions(deps.config);
    await storeChallenge(deps.db.auth, { id: challengeId, challenge: options.challenge, purpose: 'login', now });
    return c.json({ challengeId, options });
  });

  routes.post('/api/v1/auth/login/verify', async (c) => {
    const ip = c.var.clientIp;
    const key = rateLimitKey(ip);
    const now = deps.clock.now();
    const ua = c.req.header('User-Agent') ?? '';
    enforce(await deps.rateLimiter.take(`auth:ip:${key}`, RATE_RULES.authIp));
    const body = await readJson(c, LoginVerifyRequest);
    requireWebOrigin(c, body.device.client);
    const challenge = await consumeChallenge(deps.db.auth, body.challengeId, 'login', now);
    if (challenge === null) {
      throw new HttpError(400, 'challenge_invalid', 'Challenge is invalid or expired');
    }
    const credentialId = credentialIdOf(body.response);
    if (typeof credentialId !== 'string') {
      throw new HttpError(401, 'passkey_invalid', 'Passkey verification failed');
    }
    const passkey = await findPasskeyByCredentialId(deps.db.auth, credentialId);
    if (passkey === null) {
      await deps.audit.write({
        action: 'auth.login_failed',
        ip,
        userAgent: ua,
        data: { reason: 'unknown_credential' },
      });
      throw new HttpError(401, 'passkey_invalid', 'Passkey verification failed');
    }
    if (passkey.userStatus === 'disabled') {
      await deps.audit.write({
        action: 'auth.login_failed',
        subjectUserId: passkey.userId,
        ip,
        userAgent: ua,
        data: { reason: 'user_disabled' },
      });
      throw new HttpError(401, 'passkey_invalid', 'Passkey verification failed');
    }
    const failKey = `authfail:${passkey.userId}:${key}`;
    enforce(await deps.rateLimiter.peek(failKey, RATE_RULES.authFail));
    const expectedHandle = Buffer.from(uuidToBytes(passkey.userId)).toString('base64url');
    if (userHandleOf(body.response) !== expectedHandle) {
      return await loginFailure({ failKey, userId: passkey.userId, reason: 'user_handle_mismatch', ip, ua });
    }
    const check = await verifyAuthentication(deps.config, body.response, challenge.challenge, {
      id: passkey.credentialId,
      publicKey: passkey.publicKey,
      counter: passkey.signCount,
      transports: passkey.transports,
    });
    if (!check.ok) {
      return await loginFailure({ failKey, userId: passkey.userId, reason: check.reason, ip, ua });
    }
    const result = await completeLogin(deps.db.auth, {
      passkeyId: passkey.id,
      newCounter: check.newCounter,
      device: { userId: passkey.userId, name: body.device.name, client: body.device.client, userAgent: ua, ip, now },
    }).catch((err: unknown) => {
      if (err instanceof CounterRegressionError) {
        return null;
      }
      if (err instanceof UserInactiveError) {
        return 'inactive' as const;
      }
      throw err;
    });
    if (result === 'inactive') {
      return await loginFailure({ failKey, userId: passkey.userId, reason: 'user_disabled', ip, ua });
    }
    if (result === null) {
      return await loginFailure({ failKey, userId: passkey.userId, reason: 'counter_regression', ip, ua });
    }
    await deps.audit.write({
      action: 'auth.session_created',
      actorUserId: result.user.id,
      subjectUserId: result.user.id,
      deviceId: result.session.deviceId,
      ip,
      userAgent: ua,
      notify: true,
    });
    if (result.session.client === 'web') {
      setSessionCookies(c, deps.config, result.session, now);
    }
    return c.json({ user: result.user, session: sessionInfo(result.session) });
  });

  routes.post('/api/v1/auth/recovery/options', async (c) => {
    const ip = c.var.clientIp;
    const now = deps.clock.now();
    const ua = c.req.header('User-Agent') ?? '';
    enforce(await deps.rateLimiter.take(`recovery:ip:${rateLimitKey(ip)}`, RATE_RULES.recoveryIp));
    const body = await readJson(c, RecoveryOptionsRequest);
    const normalized = normalizeRecoveryCode(body.code);
    const found = normalized === null ? null : await findRecoveryUser(deps.db.auth, hashRecoveryCode(normalized));
    if (found === null) {
      await deps.audit.write({ action: 'auth.recovery_failed', ip, userAgent: ua });
      throw new HttpError(400, 'recovery_invalid', 'Recovery code is invalid');
    }
    enforce(await deps.rateLimiter.take(`recovery:user:${found.userId}`, RATE_RULES.recoveryUser));
    const challengeId = crypto.randomUUID();
    const exclude = await listPasskeyDescriptors(deps.db.auth, found.userId);
    const options = await registrationOptions(deps.config, {
      userId: found.userId,
      userName: found.email ?? found.displayName,
      displayName: found.displayName,
      exclude,
    });
    await storeChallenge(deps.db.auth, {
      id: challengeId,
      challenge: options.challenge,
      purpose: 'recovery',
      userId: found.userId,
      now,
    });
    return c.json({ challengeId, options });
  });

  routes.post('/api/v1/auth/recovery/verify', async (c) => {
    const ip = c.var.clientIp;
    const now = deps.clock.now();
    const ua = c.req.header('User-Agent') ?? '';
    enforce(await deps.rateLimiter.take(`recovery:ip:${rateLimitKey(ip)}`, RATE_RULES.recoveryIp));
    const body = await readJson(c, RecoveryVerifyRequest);
    requireWebOrigin(c, body.device.client);
    const challenge = await consumeChallenge(deps.db.auth, body.challengeId, 'recovery', now);
    if (challenge === null || challenge.userId === null) {
      throw new HttpError(400, 'challenge_invalid', 'Challenge is invalid or expired');
    }
    const userId = challenge.userId;
    const normalized = normalizeRecoveryCode(body.code);
    if (normalized === null) {
      throw new HttpError(400, 'recovery_invalid', 'Recovery code is invalid');
    }
    const verified = await verifyRegistration(deps.config, body.response, challenge.challenge);
    if (verified === null) {
      throw new HttpError(400, 'passkey_invalid', 'Passkey verification failed');
    }
    const result = await recoverWithCode(deps.db.auth, {
      userId,
      codeHash: hashRecoveryCode(normalized),
      passkey: { ...verified, name: 'Passkey' },
      device: { userId, name: body.device.name, client: body.device.client, userAgent: ua, ip, now },
    });
    if (result === null) {
      await deps.audit.write({ action: 'auth.recovery_failed', subjectUserId: userId, ip, userAgent: ua });
      throw new HttpError(400, 'recovery_invalid', 'Recovery code is invalid');
    }
    await deps.audit.write({
      action: 'auth.recovery_used',
      actorUserId: result.user.id,
      subjectUserId: result.user.id,
      deviceId: result.session.deviceId,
      ip,
      userAgent: ua,
      notify: true,
    });
    await deps.audit.write({
      action: 'auth.passkey_added',
      actorUserId: result.user.id,
      subjectUserId: result.user.id,
      ip,
      userAgent: ua,
      notify: true,
    });
    if (result.session.client === 'web') {
      setSessionCookies(c, deps.config, result.session, now);
    }
    return c.json({
      user: result.user,
      session: sessionInfo(result.session),
      remainingRecoveryCodes: result.remainingRecoveryCodes,
    });
  });

  return routes;
}
