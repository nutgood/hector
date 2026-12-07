import type { Config } from '@hector/core';
import type { MiddlewareHandler } from 'hono';
import type { AppEnv } from './env';

export function securityHeaders(config: Config): MiddlewareHandler<AppEnv> {
  const useHsts = config.publicUrl.startsWith('https:');
  return async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('X-Frame-Options', 'DENY');
    c.header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    c.header('Cross-Origin-Resource-Policy', 'same-origin');
    if (useHsts) {
      c.header('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
    }
    if (c.req.path.startsWith('/api/')) {
      c.header('Cache-Control', 'no-store');
    }
  };
}
