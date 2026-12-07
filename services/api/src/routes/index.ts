import type { Hono } from 'hono';
import type { Deps } from '../deps';
import type { AppEnv } from '../http/env';
import type { RouteSpec } from '../openapi/route-spec';
import { authFlowRouteSpecs, authFlowRoutes } from './auth-flows';
import { authSessionRouteSpecs, authSessionRoutes } from './auth-session';
import { healthRouteSpecs, healthRoutes } from './health';
import type { WsRouteOptions } from './ws';
import { wsRouteSpecs, wsRoutes, wsUpgradeRequiredRoutes } from './ws';

export interface MountOptions {
  ws?: WsRouteOptions;
}

export const routeSpecs: RouteSpec[] = [
  ...healthRouteSpecs,
  ...authSessionRouteSpecs,
  ...wsRouteSpecs,
  ...authFlowRouteSpecs,
];

export function mountRoutes(app: Hono<AppEnv>, deps: Deps, opts?: MountOptions): void {
  app.route('/', healthRoutes(deps));
  app.route('/', authSessionRoutes(deps));
  if (opts?.ws === undefined) {
    app.route('/', wsUpgradeRequiredRoutes());
  } else {
    app.route('/', wsRoutes(deps, opts.ws));
  }
  app.route('/', authFlowRoutes(deps));
}
