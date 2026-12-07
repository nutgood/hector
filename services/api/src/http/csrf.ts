import type { Config } from '@hector/core';
import { HttpError } from '@hector/core';
import type { MiddlewareHandler } from 'hono';
import { SESSION_COOKIE_NAMES } from './cookie-names';
import type { AppEnv } from './env';

const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);

function hasSessionCookie(header: string | undefined): boolean {
  if (header === undefined) {
    return false;
  }
  return header
    .split(';')
    .map((part) => part.trim().split('=')[0] ?? '')
    .some((name) => SESSION_COOKIE_NAMES.includes(name));
}

export function csrf(config: Config): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (!c.req.path.startsWith('/api/') || safeMethods.has(c.req.method.toUpperCase())) {
      await next();
      return;
    }
    const authorization = c.req.header('Authorization');
    if (authorization?.startsWith('Bearer ')) {
      await next();
      return;
    }
    const origin = c.req.header('Origin');
    if (origin !== undefined && origin !== config.publicOrigin) {
      throw new HttpError(403, 'csrf_failed', 'CSRF check failed');
    }
    if (origin === undefined && hasSessionCookie(c.req.header('Cookie'))) {
      throw new HttpError(403, 'csrf_failed', 'CSRF check failed');
    }
    await next();
  };
}
