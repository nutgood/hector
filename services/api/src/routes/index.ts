import type { Hono } from 'hono';
import type { Deps } from '../deps';
import type { AppEnv } from '../http/env';
import { healthRoutes } from './health';

export function mountRoutes(app: Hono<AppEnv>, deps: Deps): void {
  app.route('/', healthRoutes(deps));
}
