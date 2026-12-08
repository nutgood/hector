import { HttpError } from '@hector/core';
import { eq, pushTargets, withUser } from '@hector/db';
import {
  IdParam,
  InboxItemResponse,
  InboxListQuery,
  InboxPage,
  InboxPatch,
  PushTargetRegister,
} from '@hector/protocol';
import { type Context, Hono } from 'hono';
import { requireSession } from '../auth/require-session';
import type { Deps } from '../deps';
import type { AppEnv, AuthContext } from '../http/env';
import { readJson, readQuery } from '../http/validate';
import { listInbox, markAllRead, patchInboxItem } from '../inbox/store';
import { defineRoutes } from '../openapi/route-spec';

export const inboxRouteSpecs = defineRoutes([
  {
    method: 'get',
    path: '/api/v1/inbox',
    operationId: 'inboxList',
    summary: 'List unarchived inbox items, unread blockers first, then newest first',
    tag: 'inbox',
    auth: 'session',
    request: { query: InboxListQuery },
    responses: { 200: { description: 'Inbox page with the unread count', schema: InboxPage } },
    errors: [400, 401],
  },
  {
    method: 'post',
    path: '/api/v1/inbox/read-all',
    operationId: 'inboxReadAll',
    summary: 'Mark every unarchived inbox item as read',
    tag: 'inbox',
    auth: 'session',
    responses: { 204: { description: 'Items marked read' } },
    errors: [401],
  },
  {
    method: 'patch',
    path: '/api/v1/inbox/:id',
    operationId: 'inboxPatch',
    summary: 'Mark an inbox item read or archived, or set its feedback',
    tag: 'inbox',
    auth: 'session',
    request: { params: IdParam, body: InboxPatch },
    responses: { 200: { description: 'The updated item', schema: InboxItemResponse } },
    errors: [400, 401, 404],
  },
  {
    method: 'post',
    path: '/api/v1/me/push-targets',
    operationId: 'meRegisterPushTarget',
    summary: 'Register or replace the push target of the current device',
    tag: 'me',
    auth: 'session',
    request: { body: PushTargetRegister },
    responses: { 204: { description: 'Push target registered' } },
    errors: [400, 401],
  },
  {
    method: 'delete',
    path: '/api/v1/me/push-targets',
    operationId: 'meDeletePushTargets',
    summary: 'Remove every push target of the current device',
    tag: 'me',
    auth: 'session',
    responses: { 204: { description: 'Push targets removed' } },
    errors: [401],
  },
]);

function requireAuth(c: Context<AppEnv>): AuthContext {
  const auth = c.var.auth;
  if (auth === undefined) throw new HttpError(401, 'unauthorized', 'Authentication required');
  return auth;
}

export function inboxRoutes(deps: Deps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  routes.use('/api/v1/inbox', requireSession(deps));
  routes.use('/api/v1/inbox/*', requireSession(deps));
  routes.use('/api/v1/me/push-targets', requireSession(deps));

  routes.get('/api/v1/inbox', async (c) => {
    const auth = requireAuth(c);
    const query = readQuery(c, InboxListQuery);
    return c.json(InboxPage.parse(await withUser(deps.db.app, auth, (tx) => listInbox(tx, query))));
  });

  routes.post('/api/v1/inbox/read-all', async (c) => {
    const auth = requireAuth(c);
    await withUser(deps.db.app, auth, (tx) => markAllRead(tx, deps.clock.now()));
    return c.body(null, 204);
  });

  routes.patch('/api/v1/inbox/:id', async (c) => {
    const auth = requireAuth(c);
    const { id } = IdParam.parse(c.req.param());
    const patch = await readJson(c, InboxPatch);
    const item = await withUser(deps.db.app, auth, (tx) => patchInboxItem(tx, id, patch, deps.clock.now()));
    return c.json(InboxItemResponse.parse({ item }));
  });

  routes.post('/api/v1/me/push-targets', async (c) => {
    const auth = requireAuth(c);
    const target = await readJson(c, PushTargetRegister);
    const values =
      target.kind === 'expo'
        ? { token: target.token, subscription: null }
        : { token: null, subscription: target.subscription };
    await withUser(deps.db.app, auth, (tx) =>
      tx
        .insert(pushTargets)
        .values({ userId: auth.userId, deviceId: auth.deviceId, kind: target.kind, ...values })
        .onConflictDoUpdate({
          target: [pushTargets.deviceId, pushTargets.kind],
          set: { ...values, createdAt: deps.clock.now() },
        }),
    );
    return c.body(null, 204);
  });

  routes.delete('/api/v1/me/push-targets', async (c) => {
    const auth = requireAuth(c);
    await withUser(deps.db.app, auth, (tx) => tx.delete(pushTargets).where(eq(pushTargets.deviceId, auth.deviceId)));
    return c.body(null, 204);
  });

  return routes;
}
