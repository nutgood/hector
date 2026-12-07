import { HttpError } from '@hector/core';
import type { Context, MiddlewareHandler } from 'hono';
import type { Deps } from '../deps';
import type { AppEnv, AuthContext } from '../http/env';
import { LAST_SEEN_WRITE_INTERVAL_MS } from './constants';
import { readAccessToken } from './sessions';
import { findAccessSession, touchDevice } from './store';
import { hashToken } from './tokens';

async function authenticate(deps: Deps, c: Context<AppEnv>): Promise<AuthContext> {
  const found = readAccessToken(c, deps.config);
  if (found === null) {
    throw new HttpError(401, 'unauthorized', 'Authentication required');
  }
  const now = deps.clock.now();
  const lookup = await findAccessSession(deps.db.auth, hashToken(found.token), now);
  if (lookup.status === 'expired') {
    throw new HttpError(401, 'session_expired', 'Session expired');
  }
  if (lookup.status === 'invalid') {
    throw new HttpError(401, 'unauthorized', 'Invalid session');
  }
  const auth: AuthContext = {
    userId: lookup.userId,
    role: lookup.role,
    deviceId: lookup.deviceId,
    via: found.via,
  };
  c.set('auth', auth);
  if (now.getTime() - lookup.deviceLastSeenAt.getTime() >= LAST_SEEN_WRITE_INTERVAL_MS) {
    await touchDevice(deps.db.auth, lookup.deviceId, c.var.clientIp, now);
  }
  return auth;
}

export function requireSession(deps: Deps): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    await authenticate(deps, c);
    await next();
  };
}

export function requireAdmin(deps: Deps): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const auth = await authenticate(deps, c);
    if (auth.role !== 'admin') {
      throw new HttpError(403, 'forbidden', 'Admin role required');
    }
    await next();
  };
}
