import { HttpError } from '@hector/core';
import { and, desc, eq, invites, isNull, users, withUser } from '@hector/db';
import {
  CreateInviteRequest,
  CreateInviteResponse,
  IdParam,
  type Invite,
  InviteList,
  type Role,
  type User,
  UserList,
  UserResponse,
} from '@hector/protocol';
import { Hono } from 'hono';
import { revokeAllDevices, setUserStatus } from '../admin/store';
import { requireAdmin } from '../auth/require-session';
import { clearSessionCookies } from '../auth/sessions';
import { generateToken, hashToken } from '../auth/tokens';
import type { Deps } from '../deps';
import type { AppEnv } from '../http/env';
import { readJson } from '../http/validate';
import { defineRoutes } from '../openapi/route-spec';

export const adminRouteSpecs = defineRoutes([
  {
    method: 'get',
    path: '/api/v1/admin/users',
    operationId: 'adminListUsers',
    summary: 'List all users',
    tag: 'admin',
    auth: 'admin',
    responses: { 200: { description: 'Users', schema: UserList } },
    errors: [401, 403],
  },
  {
    method: 'post',
    path: '/api/v1/admin/users/:id/disable',
    operationId: 'adminDisableUser',
    summary: 'Disable a user and revoke their devices',
    tag: 'admin',
    auth: 'admin',
    request: { params: IdParam },
    responses: { 200: { description: 'The disabled user', schema: UserResponse } },
    errors: [401, 403, 404, 409],
  },
  {
    method: 'post',
    path: '/api/v1/admin/users/:id/enable',
    operationId: 'adminEnableUser',
    summary: 'Enable a user',
    tag: 'admin',
    auth: 'admin',
    request: { params: IdParam },
    responses: { 200: { description: 'The enabled user', schema: UserResponse } },
    errors: [401, 403, 404],
  },
  {
    method: 'get',
    path: '/api/v1/admin/invites',
    operationId: 'adminListInvites',
    summary: 'List invites',
    tag: 'admin',
    auth: 'admin',
    responses: { 200: { description: 'Invites', schema: InviteList } },
    errors: [401, 403],
  },
  {
    method: 'post',
    path: '/api/v1/admin/invites',
    operationId: 'adminCreateInvite',
    summary: 'Create an invite',
    tag: 'admin',
    auth: 'admin',
    request: { body: CreateInviteRequest },
    responses: { 201: { description: 'The created invite', schema: CreateInviteResponse } },
    errors: [400, 401, 403],
  },
  {
    method: 'delete',
    path: '/api/v1/admin/invites/:id',
    operationId: 'adminRevokeInvite',
    summary: 'Revoke an invite',
    tag: 'admin',
    auth: 'admin',
    request: { params: IdParam },
    responses: { 204: { description: 'Invite revoked' } },
    errors: [401, 403, 404, 409],
  },
  {
    method: 'post',
    path: '/api/v1/admin/signout-all',
    operationId: 'adminSignoutAll',
    summary: 'Revoke every device of every user',
    tag: 'admin',
    auth: 'admin',
    responses: { 204: { description: 'All devices revoked' } },
    errors: [401, 403],
  },
]);

function mapRole(value: string): Role {
  if (value === 'admin' || value === 'member') {
    return value;
  }
  throw new HttpError(500, 'internal', 'Unexpected role');
}

function mapStatus(value: string): User['status'] {
  if (value === 'active' || value === 'disabled') {
    return value;
  }
  throw new HttpError(500, 'internal', 'Unexpected status');
}

function mapUser(row: {
  id: string;
  displayName: string;
  email: string | null;
  role: string;
  status: string;
  createdAt: Date;
}): User {
  return {
    id: row.id,
    displayName: row.displayName,
    email: row.email,
    role: mapRole(row.role),
    status: mapStatus(row.status),
    createdAt: row.createdAt.toISOString(),
  };
}

const userColumns = {
  id: users.id,
  displayName: users.displayName,
  email: users.email,
  role: users.role,
  status: users.status,
  createdAt: users.createdAt,
};

function mapInvite(row: typeof invites.$inferSelect): Invite {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: mapRole(row.role),
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    usedAt: row.usedAt === null ? null : row.usedAt.toISOString(),
    revokedAt: row.revokedAt === null ? null : row.revokedAt.toISOString(),
    createdBy: row.createdBy,
  };
}

export function adminRoutes(deps: Deps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.use('/api/v1/admin/users', requireAdmin(deps));
  routes.use('/api/v1/admin/users/*', requireAdmin(deps));
  routes.use('/api/v1/admin/invites', requireAdmin(deps));
  routes.use('/api/v1/admin/invites/*', requireAdmin(deps));
  routes.use('/api/v1/admin/signout-all', requireAdmin(deps));

  routes.get('/api/v1/admin/users', async (c) => {
    const auth = c.var.auth;
    if (auth === undefined) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }
    const rows = await withUser(deps.db.app, { userId: auth.userId, role: auth.role }, (tx) =>
      tx.select(userColumns).from(users).orderBy(users.createdAt),
    );
    return c.json(UserList.parse({ items: rows.map(mapUser) }));
  });

  routes.post('/api/v1/admin/users/:id/disable', async (c) => {
    const auth = c.var.auth;
    if (auth === undefined) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }
    const { id } = IdParam.parse(c.req.param());
    if (id === auth.userId) {
      throw new HttpError(409, 'conflict', 'You cannot disable yourself');
    }
    const user = await setUserStatus(deps.db.auth, { userId: id, status: 'disabled', now: deps.clock.now() });
    if (user === null) {
      throw new HttpError(404, 'not_found', 'User not found');
    }
    await deps.audit.write({
      action: 'user.disabled',
      actorUserId: auth.userId,
      subjectUserId: id,
      ip: c.var.clientIp,
      userAgent: c.req.header('User-Agent') ?? null,
      notify: true,
    });
    return c.json(UserResponse.parse({ user }));
  });

  routes.post('/api/v1/admin/users/:id/enable', async (c) => {
    const auth = c.var.auth;
    if (auth === undefined) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }
    const { id } = IdParam.parse(c.req.param());
    const user = await setUserStatus(deps.db.auth, { userId: id, status: 'active', now: deps.clock.now() });
    if (user === null) {
      throw new HttpError(404, 'not_found', 'User not found');
    }
    await deps.audit.write({
      action: 'user.enabled',
      actorUserId: auth.userId,
      subjectUserId: id,
      ip: c.var.clientIp,
      userAgent: c.req.header('User-Agent') ?? null,
    });
    return c.json(UserResponse.parse({ user }));
  });

  routes.get('/api/v1/admin/invites', async (c) => {
    const auth = c.var.auth;
    if (auth === undefined) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }
    const rows = await withUser(deps.db.app, { userId: auth.userId, role: auth.role }, (tx) =>
      tx.select().from(invites).orderBy(desc(invites.createdAt)),
    );
    return c.json(InviteList.parse({ items: rows.map(mapInvite) }));
  });

  routes.post('/api/v1/admin/invites', async (c) => {
    const auth = c.var.auth;
    if (auth === undefined) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }
    const body = await readJson(c, CreateInviteRequest);
    const now = deps.clock.now();
    const token = generateToken('invite');
    const expiresAt = new Date(now.getTime() + body.ttlHours * 60 * 60 * 1000);
    const rows = await withUser(deps.db.app, { userId: auth.userId, role: auth.role }, (tx) =>
      tx
        .insert(invites)
        .values({
          tokenHash: hashToken(token),
          name: body.name,
          email: body.email === undefined ? null : body.email.toLowerCase(),
          role: body.role,
          createdBy: auth.userId,
          createdAt: now,
          expiresAt,
        })
        .returning(),
    );
    const row = rows[0];
    if (row === undefined) {
      throw new HttpError(500, 'internal', 'Invite insert returned no row');
    }
    const invite = mapInvite(row);
    const payload: CreateInviteResponse = {
      invite,
      token,
      url: `${deps.config.publicUrl}/invite#${token}`,
    };
    await deps.audit.write({
      action: 'invite.created',
      actorUserId: auth.userId,
      ip: c.var.clientIp,
      userAgent: c.req.header('User-Agent') ?? null,
      data: { inviteId: invite.id, role: invite.role },
    });
    return c.json(CreateInviteResponse.parse(payload), 201);
  });

  routes.delete('/api/v1/admin/invites/:id', async (c) => {
    const auth = c.var.auth;
    if (auth === undefined) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }
    const { id } = IdParam.parse(c.req.param());
    const now = deps.clock.now();
    const outcome = await withUser(deps.db.app, { userId: auth.userId, role: auth.role }, async (tx) => {
      const revoked = await tx
        .update(invites)
        .set({ revokedAt: now })
        .where(and(eq(invites.id, id), isNull(invites.usedAt), isNull(invites.revokedAt)))
        .returning({ id: invites.id });
      if (revoked.length > 0) {
        return { kind: 'revoked' as const };
      }
      const existing = await tx
        .select({ usedAt: invites.usedAt, revokedAt: invites.revokedAt })
        .from(invites)
        .where(eq(invites.id, id))
        .limit(1);
      const row = existing[0];
      if (row === undefined) {
        return { kind: 'missing' as const };
      }
      if (row.usedAt !== null) {
        return { kind: 'used' as const };
      }
      return { kind: 'already' as const };
    });
    if (outcome.kind === 'missing') {
      throw new HttpError(404, 'not_found', 'Invite not found');
    }
    if (outcome.kind === 'used') {
      throw new HttpError(409, 'conflict', 'Invite already used');
    }
    if (outcome.kind === 'revoked') {
      await deps.audit.write({
        action: 'invite.revoked',
        actorUserId: auth.userId,
        ip: c.var.clientIp,
        userAgent: c.req.header('User-Agent') ?? null,
        data: { inviteId: id },
      });
    }
    return c.body(null, 204);
  });

  routes.post('/api/v1/admin/signout-all', async (c) => {
    const auth = c.var.auth;
    if (auth === undefined) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }
    const revoked = await revokeAllDevices(deps.db.auth, { reason: 'signout_all', now: deps.clock.now() });
    await deps.audit.write({
      action: 'admin.signout_all',
      actorUserId: auth.userId,
      ip: c.var.clientIp,
      userAgent: c.req.header('User-Agent') ?? null,
      data: { revoked },
    });
    clearSessionCookies(c, deps.config);
    return c.body(null, 204);
  });

  return routes;
}
