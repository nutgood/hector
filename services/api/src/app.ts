import { HttpError } from '@hector/core';
import type { Context } from 'hono';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { Deps } from './deps';
import { clientIp } from './http/client-ip';
import { csrf } from './http/csrf';
import type { AppEnv } from './http/env';
import { errorHandler, notFoundHandler } from './http/errors';
import { IpRateLimiter, ipRateLimit } from './http/ip-rate-limit';
import { requestId } from './http/request-id';
import { securityHeaders } from './http/security-headers';
import { webRoutes } from './http/static-web';
import { mountRoutes } from './routes';
import { ATTACHMENT_UPLOAD_BODY_LIMIT_BYTES, ATTACHMENT_UPLOAD_PATH } from './routes/attachments';
import type { WsRouteOptions } from './routes/ws';

export interface AppOptions {
  peerAddress: (c: Context<AppEnv>) => string;
  ipRateLimiter?: IpRateLimiter;
  ws?: WsRouteOptions;
}

export function createApp(deps: Deps, opts: AppOptions): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  app.use(requestId(deps.logger));
  app.use(securityHeaders(deps.config));
  app.use(clientIp(deps.config, opts.peerAddress));
  const limiter = opts.ipRateLimiter ?? new IpRateLimiter({ perMinute: deps.config.rateIpPerMin, clock: deps.clock });
  app.use(ipRateLimit(limiter));
  const onTooLarge = (): never => {
    throw new HttpError(413, 'payload_too_large', 'Request body too large');
  };
  const globalLimit = bodyLimit({ maxSize: deps.config.bodyLimitBytes, onError: onTooLarge });
  const uploadLimit = bodyLimit({ maxSize: ATTACHMENT_UPLOAD_BODY_LIMIT_BYTES, onError: onTooLarge });
  app.use('*', async (c, next) => {
    const uploading = c.req.method === 'POST' && c.req.path === ATTACHMENT_UPLOAD_PATH;
    return (uploading ? uploadLimit : globalLimit)(c, next);
  });
  app.use(csrf(deps.config));
  mountRoutes(app, deps, { ws: opts.ws });
  if (deps.config.webDir !== undefined) {
    app.route('/', webRoutes(deps.config));
  }
  app.onError(errorHandler);
  app.notFound(notFoundHandler);
  return app;
}
