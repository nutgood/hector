import { HttpError } from '@hector/core';
import { RefreshRequest, RefreshResponse } from '@hector/protocol';
import { Hono } from 'hono';
import { enforce, RATE_RULES } from '../auth/rate-limit';
import { requireSession } from '../auth/require-session';
import { clearSessionCookies, readRefreshCookie, sessionInfo, setSessionCookies } from '../auth/sessions';
import { revokeDevice, rotateRefresh } from '../auth/store';
import type { Deps } from '../deps';
import { rateLimitKey } from '../http/client-ip';
import type { AppEnv } from '../http/env';
import { readJson } from '../http/validate';
import { defineRoutes } from '../openapi/route-spec';

export const authSessionRouteSpecs = defineRoutes([
  {
    method: 'post',
    path: '/api/v1/auth/refresh',
    operationId: 'authRefresh',
    summary: 'Rotate a refresh token into a new session',
    tag: 'auth',
    auth: 'refresh',
    request: { body: RefreshRequest },
    responses: { 200: { description: 'Rotated session', schema: RefreshResponse } },
    errors: [400, 401, 429],
  },
  {
    method: 'post',
    path: '/api/v1/auth/logout',
    operationId: 'authLogout',
    summary: 'Revoke the current device and clear session cookies',
    tag: 'auth',
    auth: 'session',
    responses: { 204: { description: 'Signed out' } },
    errors: [401],
  },
]);

export function authSessionRoutes(deps: Deps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.post('/api/v1/auth/refresh', async (c) => {
    const now = deps.clock.now();
    enforce(await deps.rateLimiter.take(`auth:ip:${rateLimitKey(c.var.clientIp)}`, RATE_RULES.authIp));
    const body = await readJson(c, RefreshRequest);
    const token = body.refreshToken ?? readRefreshCookie(c, deps.config);
    if (token === null) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }
    const outcome = await rotateRefresh(deps.db.auth, token, { ip: c.var.clientIp, now });
    if (outcome.kind === 'unknown') {
      throw new HttpError(401, 'unauthorized', 'Invalid refresh token');
    }
    if (outcome.kind === 'expired') {
      clearSessionCookies(c, deps.config);
      throw new HttpError(401, 'session_expired', 'Session expired');
    }
    if (outcome.kind === 'reused') {
      clearSessionCookies(c, deps.config);
      await deps.audit.write({
        action: 'auth.refresh_reused',
        actorUserId: outcome.userId,
        subjectUserId: outcome.userId,
        deviceId: outcome.deviceId,
        ip: c.var.clientIp,
        userAgent: c.req.header('User-Agent') ?? null,
        notify: true,
      });
      throw new HttpError(401, 'refresh_reused', 'Refresh token reuse detected; device signed out');
    }
    if (outcome.session.client === 'web') {
      setSessionCookies(c, deps.config, outcome.session, now);
    }
    return c.json({ session: sessionInfo(outcome.session) });
  });

  routes.use('/api/v1/auth/logout', requireSession(deps));
  routes.post('/api/v1/auth/logout', async (c) => {
    const auth = c.var.auth;
    if (auth === undefined) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }
    await revokeDevice(deps.db.auth, auth.deviceId, 'logout', deps.clock.now());
    clearSessionCookies(c, deps.config);
    await deps.audit.write({
      action: 'auth.logout',
      actorUserId: auth.userId,
      subjectUserId: auth.userId,
      deviceId: auth.deviceId,
      ip: c.var.clientIp,
      userAgent: c.req.header('User-Agent') ?? null,
    });
    return c.body(null, 204);
  });

  return routes;
}
