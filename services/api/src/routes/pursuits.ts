import { HttpError } from '@hector/core';
import { withUser } from '@hector/db';
import {
  AdminPursuitList,
  IdParam,
  PursuitDetail,
  PursuitList,
  PursuitListQuery,
  PursuitResponse,
} from '@hector/protocol';
import { type Context, Hono } from 'hono';
import { listAllPursuits } from '../admin/store';
import { requireAdmin, requireSession } from '../auth/require-session';
import type { Deps } from '../deps';
import type { AppEnv, AuthContext } from '../http/env';
import { readQuery } from '../http/validate';
import { defineRoutes } from '../openapi/route-spec';
import { getPursuitDetail, listPursuits, stopPursuit } from '../pursuits/store';

export const pursuitsRouteSpecs = defineRoutes([
  {
    method: 'get',
    path: '/api/v1/pursuits',
    operationId: 'pursuitsList',
    summary: 'List your Pursuits, newest first, with usage',
    tag: 'pursuits',
    auth: 'session',
    request: { query: PursuitListQuery },
    responses: { 200: { description: 'The newest 100 Pursuits', schema: PursuitList } },
    errors: [400, 401],
  },
  {
    method: 'get',
    path: '/api/v1/pursuits/:id',
    operationId: 'pursuitsGet',
    summary: 'Get a Pursuit with its follow-ups and deliverable',
    tag: 'pursuits',
    auth: 'session',
    request: { params: IdParam },
    responses: { 200: { description: 'The Pursuit', schema: PursuitDetail } },
    errors: [400, 401, 404],
  },
  {
    method: 'post',
    path: '/api/v1/pursuits/:id/stop',
    operationId: 'pursuitsStop',
    summary: 'Stop a Pursuit; a queued one stops at once, a running one aborts its turn',
    tag: 'pursuits',
    auth: 'session',
    request: { params: IdParam },
    responses: { 200: { description: 'The Pursuit', schema: PursuitResponse } },
    errors: [400, 401, 404, 409],
  },
  {
    method: 'get',
    path: '/api/v1/admin/pursuits',
    operationId: 'adminListPursuits',
    summary: "List everyone's Pursuits, newest first, with usage",
    tag: 'admin',
    auth: 'admin',
    request: { query: PursuitListQuery },
    responses: { 200: { description: 'The newest 100 Pursuits', schema: AdminPursuitList } },
    errors: [400, 401, 403],
  },
]);

function requireAuth(c: Context<AppEnv>): AuthContext {
  const auth = c.var.auth;
  if (auth === undefined) throw new HttpError(401, 'unauthorized', 'Authentication required');
  return auth;
}

export function pursuitsRoutes(deps: Deps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  routes.use('/api/v1/pursuits', requireSession(deps));
  routes.use('/api/v1/pursuits/*', requireSession(deps));
  routes.use('/api/v1/admin/pursuits', requireAdmin(deps));

  routes.get('/api/v1/pursuits', async (c) => {
    const auth = requireAuth(c);
    const { status } = readQuery(c, PursuitListQuery);
    const pursuits = await withUser(deps.db.app, auth, (tx) => listPursuits(tx, status));
    return c.json(PursuitList.parse({ pursuits }));
  });

  routes.get('/api/v1/pursuits/:id', async (c) => {
    const auth = requireAuth(c);
    const { id } = IdParam.parse(c.req.param());
    const detail = await withUser(deps.db.app, auth, (tx) => getPursuitDetail(tx, id));
    return c.json(PursuitDetail.parse(detail));
  });

  routes.post('/api/v1/pursuits/:id/stop', async (c) => {
    const auth = requireAuth(c);
    const { id } = IdParam.parse(c.req.param());
    const pursuit = await withUser(deps.db.app, auth, (tx) => stopPursuit(tx, id, deps.clock.now()));
    return c.json(PursuitResponse.parse({ pursuit }));
  });

  routes.get('/api/v1/admin/pursuits', async (c) => {
    requireAuth(c);
    const { status } = readQuery(c, PursuitListQuery);
    const pursuits = await listAllPursuits(deps.db.auth, status);
    return c.json(AdminPursuitList.parse({ pursuits }));
  });

  return routes;
}
