import { HttpError } from '@hector/core';
import {
  NativeCodeRequest,
  NativeCodeResponse,
  NativeTokenRequest,
  NativeTokenResponse,
  NativeWebSessionRequest,
  NativeWebSessionResponse,
} from '@hector/protocol';
import { Hono } from 'hono';
import { enforce, RATE_RULES } from '../auth/rate-limit';
import { requireSession } from '../auth/require-session';
import { sessionInfo, setSessionCookies } from '../auth/sessions';
import { consumeNativeCode, createNativeCode } from '../auth/store';
import type { Deps } from '../deps';
import { rateLimitKey } from '../http/client-ip';
import type { AppEnv } from '../http/env';
import { readJson } from '../http/validate';
import { defineRoutes } from '../openapi/route-spec';

export const authNativeRouteSpecs = defineRoutes([
  {
    method: 'post',
    path: '/api/v1/auth/native/code',
    operationId: 'authNativeCode',
    summary: 'Issue a one-time native sign-in code for the current cookie session',
    tag: 'auth',
    auth: 'session',
    request: { body: NativeCodeRequest },
    responses: { 200: { description: 'One-time native sign-in code', schema: NativeCodeResponse } },
    errors: [400, 401, 403, 429],
  },
  {
    method: 'post',
    path: '/api/v1/auth/native/token',
    operationId: 'authNativeToken',
    summary: 'Exchange a one-time code and PKCE verifier for a native session',
    tag: 'auth',
    auth: 'none',
    request: { body: NativeTokenRequest },
    responses: { 200: { description: 'Authenticated user and native session', schema: NativeTokenResponse } },
    errors: [400, 429],
  },
  {
    method: 'post',
    path: '/api/v1/auth/native/web-session',
    operationId: 'authNativeWebSession',
    summary: 'Exchange a one-time code and PKCE verifier for a web cookie session (desktop sign-in hand-off)',
    tag: 'auth',
    auth: 'none',
    request: { body: NativeWebSessionRequest },
    responses: {
      200: { description: 'Authenticated user; the session is set as cookies', schema: NativeWebSessionResponse },
    },
    errors: [400, 403, 429],
  },
]);

const DESKTOP_DEVICE_NAME = 'Hector for Mac';

export function authNativeRoutes(deps: Deps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.use('/api/v1/auth/native/code', requireSession(deps));
  routes.post('/api/v1/auth/native/code', async (c) => {
    const auth = c.var.auth;
    if (auth === undefined) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }
    if (auth.via !== 'cookie') {
      throw new HttpError(403, 'forbidden', 'Native codes are only issued to web sign-in sessions');
    }
    const ip = c.var.clientIp;
    const now = deps.clock.now();
    const ua = c.req.header('User-Agent') ?? '';
    enforce(await deps.rateLimiter.take(`auth:ip:${rateLimitKey(ip)}`, RATE_RULES.authIp));
    const body = await readJson(c, NativeCodeRequest);
    const code = await createNativeCode(deps.db.auth, { userId: auth.userId, challenge: body.challenge, now });
    await deps.audit.write({
      action: 'auth.native_code_created',
      actorUserId: auth.userId,
      subjectUserId: auth.userId,
      deviceId: auth.deviceId,
      ip,
      userAgent: ua,
    });
    return c.json({ code });
  });

  routes.post('/api/v1/auth/native/token', async (c) => {
    const ip = c.var.clientIp;
    const now = deps.clock.now();
    const ua = c.req.header('User-Agent') ?? '';
    enforce(await deps.rateLimiter.take(`auth:ip:${rateLimitKey(ip)}`, RATE_RULES.authIp));
    const body = await readJson(c, NativeTokenRequest);
    const result = await consumeNativeCode(deps.db.auth, {
      code: body.code,
      verifier: body.verifier,
      device: { name: body.device.name, client: 'native', userAgent: ua, ip, now },
    });
    if (result === null) {
      throw new HttpError(400, 'invalid_grant', 'Native sign-in code is invalid, expired or already used');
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
    return c.json({ user: result.user, session: sessionInfo(result.session) });
  });

  routes.post('/api/v1/auth/native/web-session', async (c) => {
    if (c.req.header('Origin') !== deps.config.publicOrigin) {
      throw new HttpError(403, 'csrf_failed', 'CSRF check failed');
    }
    const ip = c.var.clientIp;
    const now = deps.clock.now();
    const ua = c.req.header('User-Agent') ?? '';
    enforce(await deps.rateLimiter.take(`auth:ip:${rateLimitKey(ip)}`, RATE_RULES.authIp));
    const body = await readJson(c, NativeWebSessionRequest);
    const result = await consumeNativeCode(deps.db.auth, {
      code: body.code,
      verifier: body.verifier,
      device: { name: body.name ?? DESKTOP_DEVICE_NAME, client: 'web', userAgent: ua, ip, now },
    });
    if (result === null) {
      throw new HttpError(400, 'invalid_grant', 'Native sign-in code is invalid, expired or already used');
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
    setSessionCookies(c, deps.config, result.session, now);
    return c.json({ user: result.user });
  });

  return routes;
}
