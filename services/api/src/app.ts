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
import { mountRoutes } from './routes';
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
  app.use(
    bodyLimit({
      maxSize: deps.config.bodyLimitBytes,
      onError: () => {
        throw new HttpError(413, 'payload_too_large', 'Request body too large');
      },
    }),
  );
  app.use(csrf(deps.config));
  mountRoutes(app, deps, { ws: opts.ws });
  app.onError(errorHandler);
  app.notFound(notFoundHandler);
  return app;
}
