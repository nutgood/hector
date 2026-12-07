import { HttpError } from '@hector/core';
import {
  AddPasskeyOptionsRequest,
  AddPasskeyOptionsResponse,
  AddPasskeyVerifyRequest,
  PasskeyResponse,
  RecoveryCodesResponse,
  RegenerateRecoveryCodesRequest,
} from '@hector/protocol';
import { Hono } from 'hono';
import { RECOVERY_CODE_COUNT } from '../auth/constants';
import { enforce, RATE_RULES } from '../auth/rate-limit';
import { requireSession } from '../auth/require-session';
import {
  addPasskey,
  consumeChallenge,
  findUser,
  listPasskeyDescriptors,
  regenerateRecoveryCodes,
  storeChallenge,
} from '../auth/store';
import { generateRecoveryCode, hashRecoveryCode, normalizeRecoveryCode } from '../auth/tokens';
import { registrationOptions, verifyRegistration } from '../auth/webauthn';
import type { Deps } from '../deps';
import { rateLimitKey } from '../http/client-ip';
import type { AppEnv } from '../http/env';
import { readJson } from '../http/validate';
import { defineRoutes } from '../openapi/route-spec';

export const meCredentialRouteSpecs = defineRoutes([
  {
    method: 'post',
    path: '/api/v1/me/passkeys/options',
    operationId: 'mePasskeyAddOptions',
    summary: 'Start adding a passkey for the signed-in user',
    tag: 'me',
    auth: 'session',
    request: { body: AddPasskeyOptionsRequest },
    responses: {
      200: { description: 'Registration options excluding existing passkeys', schema: AddPasskeyOptionsResponse },
    },
    errors: [400, 401, 429],
  },
  {
    method: 'post',
    path: '/api/v1/me/passkeys/verify',
    operationId: 'mePasskeyAddVerify',
    summary: 'Verify a registration response and store the new passkey',
    tag: 'me',
    auth: 'session',
    request: { body: AddPasskeyVerifyRequest },
    responses: { 200: { description: 'The stored passkey', schema: PasskeyResponse } },
    errors: [400, 401, 409, 429],
  },
  {
    method: 'post',
    path: '/api/v1/me/recovery-codes',
    operationId: 'meRecoveryCodesRegenerate',
    summary: 'Replace all recovery codes with a fresh set',
    tag: 'me',
    auth: 'session',
    request: { body: RegenerateRecoveryCodesRequest },
    responses: { 200: { description: 'Ten new recovery codes', schema: RecoveryCodesResponse } },
    errors: [400, 401, 429],
  },
]);

function generateCodeSet(): { display: string[]; hashes: Uint8Array[] } {
  const display: string[] = [];
  const hashes: Uint8Array[] = [];
  for (let index = 0; index < RECOVERY_CODE_COUNT; index += 1) {
    const code = generateRecoveryCode();
    const normalized = normalizeRecoveryCode(code);
    if (normalized === null) {
      throw new Error('generated recovery code failed normalization');
    }
    display.push(code);
    hashes.push(hashRecoveryCode(normalized));
  }
  return { display, hashes };
}

export function meCredentialRoutes(deps: Deps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.use('/api/v1/me/passkeys/options', requireSession(deps));
  routes.post('/api/v1/me/passkeys/options', async (c) => {
    const now = deps.clock.now();
    enforce(await deps.rateLimiter.take(`auth:ip:${rateLimitKey(c.var.clientIp)}`, RATE_RULES.authIp));
    await readJson(c, AddPasskeyOptionsRequest);
    const auth = c.var.auth;
    if (auth === undefined) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }
    const userId = auth.userId;
    const user = await findUser(deps.db.auth, userId);
    if (user === null) {
      throw new HttpError(401, 'unauthorized', 'Invalid session');
    }
    const exclude = await listPasskeyDescriptors(deps.db.auth, userId);
    const challengeId = crypto.randomUUID();
    const options = await registrationOptions(deps.config, {
      userId,
      userName: user.email ?? user.displayName,
      displayName: user.displayName,
      exclude,
    });
    await storeChallenge(deps.db.auth, {
      id: challengeId,
      challenge: options.challenge,
      purpose: 'add_passkey',
      userId,
      now,
    });
    return c.json({ challengeId, options });
  });

  routes.use('/api/v1/me/passkeys/verify', requireSession(deps));
  routes.post('/api/v1/me/passkeys/verify', async (c) => {
    const ip = c.var.clientIp;
    const now = deps.clock.now();
    const ua = c.req.header('User-Agent') ?? '';
    enforce(await deps.rateLimiter.take(`auth:ip:${rateLimitKey(ip)}`, RATE_RULES.authIp));
    const body = await readJson(c, AddPasskeyVerifyRequest);
    const auth = c.var.auth;
    if (auth === undefined) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }
    const challenge = await consumeChallenge(deps.db.auth, body.challengeId, 'add_passkey', now);
    if (challenge === null || challenge.userId !== auth.userId) {
      throw new HttpError(400, 'challenge_invalid', 'Challenge is invalid or expired');
    }
    const verified = await verifyRegistration(deps.config, body.response, challenge.challenge);
    if (verified === null) {
      throw new HttpError(400, 'passkey_invalid', 'Passkey verification failed');
    }
    const passkey = await addPasskey(deps.db.auth, {
      userId: auth.userId,
      passkey: { ...verified, name: body.name ?? 'Passkey' },
      now,
    });
    await deps.audit.write({
      action: 'auth.passkey_added',
      actorUserId: auth.userId,
      subjectUserId: auth.userId,
      deviceId: auth.deviceId,
      ip,
      userAgent: ua,
      notify: true,
    });
    return c.json({ passkey });
  });

  routes.use('/api/v1/me/recovery-codes', requireSession(deps));
  routes.post('/api/v1/me/recovery-codes', async (c) => {
    const now = deps.clock.now();
    enforce(await deps.rateLimiter.take(`auth:ip:${rateLimitKey(c.var.clientIp)}`, RATE_RULES.authIp));
    await readJson(c, RegenerateRecoveryCodesRequest);
    const auth = c.var.auth;
    if (auth === undefined) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }
    const codes = generateCodeSet();
    await regenerateRecoveryCodes(deps.db.auth, { userId: auth.userId, codeHashes: codes.hashes, now });
    await deps.audit.write({
      action: 'auth.recovery_regenerated',
      actorUserId: auth.userId,
      subjectUserId: auth.userId,
      deviceId: auth.deviceId,
      ip: c.var.clientIp,
      userAgent: c.req.header('User-Agent') ?? '',
      notify: true,
    });
    return c.json({ recoveryCodes: codes.display });
  });

  return routes;
}
