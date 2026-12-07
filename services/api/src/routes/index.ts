import type { Hono } from 'hono';
import type { Deps } from '../deps';
import type { AppEnv } from '../http/env';
import type { RouteSpec } from '../openapi/route-spec';
import { healthRouteSpecs, healthRoutes } from './health';

export const routeSpecs: RouteSpec[] = [...healthRouteSpecs];

export function mountRoutes(app: Hono<AppEnv>, deps: Deps): void {
  app.route('/', healthRoutes(deps));
}
