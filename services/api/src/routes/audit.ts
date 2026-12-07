import { HttpError } from '@hector/core';
import { withUser } from '@hector/db';
import { AuditPage, AuditQuery } from '@hector/protocol';
import { Hono } from 'hono';
import { listAuditEvents } from '../audit-query';
import { requireAdmin, requireSession } from '../auth/require-session';
import type { Deps } from '../deps';
import type { AppEnv } from '../http/env';
import { readQuery } from '../http/validate';
import { defineRoutes } from '../openapi/route-spec';

export const auditRouteSpecs = defineRoutes([
  {
    method: 'get',
    path: '/api/v1/audit',
    operationId: 'listAudit',
    summary: 'List audit events visible to the caller',
    tag: 'audit',
    auth: 'session',
    request: { query: AuditQuery },
    responses: { 200: { description: 'A page of audit events', schema: AuditPage } },
    errors: [400, 401],
  },
  {
    method: 'get',
    path: '/api/v1/admin/audit',
    operationId: 'listAdminAudit',
    summary: 'List all audit events',
    tag: 'admin',
    auth: 'admin',
    request: { query: AuditQuery },
    responses: { 200: { description: 'A page of audit events', schema: AuditPage } },
    errors: [400, 401, 403],
  },
]);

export function auditRoutes(deps: Deps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.use('/api/v1/audit', requireSession(deps));
  routes.get('/api/v1/audit', async (c) => {
    const auth = c.var.auth;
    if (auth === undefined) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }
    const query = readQuery(c, AuditQuery);
    const page = await withUser(deps.db.app, { userId: auth.userId, role: auth.role }, (tx) =>
      listAuditEvents(tx, { cursor: query.cursor, limit: query.limit }),
    );
    return c.json(AuditPage.parse(page));
  });

  routes.use('/api/v1/admin/audit', requireAdmin(deps));
  routes.get('/api/v1/admin/audit', async (c) => {
    const auth = c.var.auth;
    if (auth === undefined) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }
    const query = readQuery(c, AuditQuery);
    const page = await withUser(deps.db.app, { userId: auth.userId, role: auth.role }, (tx) =>
      listAuditEvents(tx, { cursor: query.cursor, limit: query.limit }),
    );
    return c.json(AuditPage.parse(page));
  });

  return routes;
}
