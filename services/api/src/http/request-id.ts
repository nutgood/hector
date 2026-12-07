import type { Logger } from '@hector/core';
import type { MiddlewareHandler } from 'hono';
import type { AppEnv } from './env';

const validRequestId = /^[A-Za-z0-9-]{8,64}$/;

export function requestId(logger: Logger): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const inbound = c.req.header('X-Request-Id');
    const id = inbound !== undefined && validRequestId.test(inbound) ? inbound : crypto.randomUUID();
    c.set('requestId', id);
    c.set('logger', logger.child({ requestId: id }));
    c.header('X-Request-Id', id);
    await next();
  };
}
