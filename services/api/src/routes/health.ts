import { Hono } from 'hono';
import type { Deps } from '../deps';
import type { AppEnv } from '../http/env';

export function healthRoutes(deps: Deps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  routes.get('/healthz', (c) => c.json({ ok: true }));
  routes.get('/readyz', async (c) =>
    (await deps.readiness.check()) ? c.json({ ok: true }) : c.json({ ok: false }, 503),
  );
  return routes;
}
