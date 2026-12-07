import { HealthResponse, ReadyResponse } from '@hector/protocol';
import { Hono } from 'hono';
import type { Deps } from '../deps';
import type { AppEnv } from '../http/env';
import { defineRoutes } from '../openapi/route-spec';

export const healthRouteSpecs = defineRoutes([
  {
    method: 'get',
    path: '/healthz',
    operationId: 'healthz',
    summary: 'Liveness probe',
    tag: 'health',
    auth: 'none',
    responses: { 200: { description: 'Service is alive', schema: HealthResponse } },
  },
  {
    method: 'get',
    path: '/readyz',
    operationId: 'readyz',
    summary: 'Readiness probe',
    tag: 'health',
    auth: 'none',
    responses: {
      200: { description: 'Service is ready', schema: ReadyResponse },
      503: { description: 'Service is not ready', schema: ReadyResponse },
    },
  },
]);

export function healthRoutes(deps: Deps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  routes.get('/healthz', (c) => c.json({ ok: true }));
  routes.get('/readyz', async (c) =>
    (await deps.readiness.check()) ? c.json({ ok: true }) : c.json({ ok: false }, 503),
  );
  return routes;
}
