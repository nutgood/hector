import type { Config } from '@hector/core';
import type { MiddlewareHandler } from 'hono';
import type { AppEnv } from './env';

export const API_CSP = "default-src 'none'; frame-ancestors 'none'";
export const HTML_CSP =
  "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'";

function isServedHtml(config: Config, path: string, contentType: string): boolean {
  if (config.webDir === undefined) {
    return false;
  }
  return !path.startsWith('/api/') && path !== '/healthz' && path !== '/readyz' && contentType.includes('text/html');
}

export function securityHeaders(config: Config): MiddlewareHandler<AppEnv> {
  const useHsts = config.publicUrl.startsWith('https:');
  return async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('X-Frame-Options', 'DENY');
    const contentType = c.res.headers.get('content-type') ?? '';
    c.header('Content-Security-Policy', isServedHtml(config, c.req.path, contentType) ? HTML_CSP : API_CSP);
    c.header('Cross-Origin-Resource-Policy', 'same-origin');
    if (useHsts) {
      c.header('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
    }
    if (c.req.path.startsWith('/api/')) {
      c.header('Cache-Control', 'no-store');
    }
  };
}
