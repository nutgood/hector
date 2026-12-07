import { HttpError } from '@hector/core';
import { and, desc, devices, eq, isNull, passkeys, users, withUser } from '@hector/db';
import {
  type Device,
  DeviceList,
  IdParam,
  MeResponse,
  type Passkey,
  PasskeyList,
  PasskeyResponse,
  RenamePasskeyRequest,
  type Role,
  UpdateMeRequest,
  type User,
  type UserStatus,
} from '@hector/protocol';
import { Hono } from 'hono';
import { requireSession } from '../auth/require-session';
import type { Deps } from '../deps';
import type { AppEnv } from '../http/env';
import { readJson } from '../http/validate';
import { defineRoutes } from '../openapi/route-spec';

export const meRouteSpecs = defineRoutes([
  {
    method: 'get',
    path: '/api/v1/me',
    operationId: 'meGet',
    summary: 'Get the current user',
    tag: 'me',
    auth: 'session',
    responses: { 200: { description: 'The current user', schema: MeResponse } },
    errors: [401],
  },
  {
    method: 'patch',
    path: '/api/v1/me',
    operationId: 'meUpdate',
    summary: 'Update the current user',
    tag: 'me',
    auth: 'session',
    request: { body: UpdateMeRequest },
    responses: { 200: { description: 'The updated user', schema: MeResponse } },
    errors: [400, 401],
  },
  {
    method: 'get',
    path: '/api/v1/me/devices',
    operationId: 'meListDevices',
    summary: 'List the current user devices',
    tag: 'me',
    auth: 'session',
    responses: { 200: { description: 'Devices', schema: DeviceList } },
    errors: [401],
  },
  {
    method: 'delete',
    path: '/api/v1/me/devices/:id',
    operationId: 'meRevokeDevice',
    summary: 'Revoke one of the current user devices',
    tag: 'me',
    auth: 'session',
    request: { params: IdParam },
    responses: { 204: { description: 'Device revoked' } },
    errors: [401, 404],
  },
  {
    method: 'get',
    path: '/api/v1/me/passkeys',
    operationId: 'meListPasskeys',
    summary: 'List the current user passkeys',
    tag: 'me',
    auth: 'session',
    responses: { 200: { description: 'Passkeys', schema: PasskeyList } },
    errors: [401],
  },
  {
    method: 'patch',
    path: '/api/v1/me/passkeys/:id',
    operationId: 'meRenamePasskey',
    summary: 'Rename one of the current user passkeys',
    tag: 'me',
    auth: 'session',
    request: { params: IdParam, body: RenamePasskeyRequest },
    responses: { 200: { description: 'The renamed passkey', schema: PasskeyResponse } },
    errors: [400, 401, 404],
  },
  {
    method: 'delete',
    path: '/api/v1/me/passkeys/:id',
    operationId: 'meDeletePasskey',
    summary: 'Delete one of the current user passkeys',
    tag: 'me',
    auth: 'session',
    request: { params: IdParam },
    responses: { 204: { description: 'Passkey deleted' } },
    errors: [401, 404, 409],
  },
]);

function mapRole(value: string): Role {
  if (value === 'admin' || value === 'member') {
    return value;
  }
  throw new HttpError(500, 'internal', 'Unexpected user role');
}

function mapStatus(value: string): UserStatus {
  if (value === 'active' || value === 'disabled') {
    return value;
  }
  throw new HttpError(500, 'internal', 'Unexpected user status');
}

function mapClientKind(value: string): Device['client'] {
  if (value === 'web' || value === 'native' || value === 'cli') {
    return value;
  }
  throw new HttpError(500, 'internal', 'Unexpected device client');
}

function mapDeviceType(value: string): Passkey['deviceType'] {
  if (value === 'singleDevice' || value === 'multiDevice') {
    return value;
  }
  throw new HttpError(500, 'internal', 'Unexpected passkey device type');
}

interface UserRow {
  id: string;
  displayName: string;
  email: string | null;
  role: string;
  status: string;
  createdAt: Date;
}

function mapUser(row: UserRow): User {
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

export function meRoutes(deps: Deps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.use('/api/v1/me', requireSession(deps));
  routes.use('/api/v1/me/*', requireSession(deps));

  routes.get('/api/v1/me', async (c) => {
    const auth = c.var.auth;
    if (auth === undefined) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }
    const rows = await withUser(deps.db.app, { userId: auth.userId, role: auth.role }, (tx) =>
      tx.select(userColumns).from(users).where(eq(users.id, auth.userId)).limit(1),
    );
    const row = rows[0];
    if (row === undefined) {
      throw new HttpError(404, 'not_found', 'User not found');
    }
    return c.json({ user: mapUser(row) });
  });

  routes.patch('/api/v1/me', async (c) => {
    const auth = c.var.auth;
    if (auth === undefined) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }
    const body = await readJson(c, UpdateMeRequest);
    const rows = await withUser(deps.db.app, { userId: auth.userId, role: auth.role }, (tx) =>
      tx.update(users).set({ displayName: body.displayName }).where(eq(users.id, auth.userId)).returning(userColumns),
    );
    const row = rows[0];
    if (row === undefined) {
      throw new HttpError(404, 'not_found', 'User not found');
    }
    return c.json({ user: mapUser(row) });
  });

  routes.get('/api/v1/me/devices', async (c) => {
    const auth = c.var.auth;
    if (auth === undefined) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }
    const rows = await withUser(deps.db.app, { userId: auth.userId, role: auth.role }, (tx) =>
      tx.select().from(devices).orderBy(desc(devices.lastSeenAt)),
    );
    const items: Device[] = rows.map((row) => ({
      id: row.id,
      name: row.name,
      client: mapClientKind(row.client),
      userAgent: row.userAgent,
      createdAt: row.createdAt.toISOString(),
      lastSeenAt: row.lastSeenAt.toISOString(),
      lastSeenIp: row.lastSeenIp,
      expiresAt: row.expiresAt.toISOString(),
      revokedAt: row.revokedAt === null ? null : row.revokedAt.toISOString(),
      revokedReason: row.revokedReason,
      current: row.id === auth.deviceId,
    }));
    return c.json(DeviceList.parse({ items }));
  });

  routes.delete('/api/v1/me/devices/:id', async (c) => {
    const auth = c.var.auth;
    if (auth === undefined) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }
    const { id } = IdParam.parse(c.req.param());
    const now = deps.clock.now();
    const outcome = await withUser(deps.db.app, { userId: auth.userId, role: auth.role }, async (tx) => {
      const revoked = await tx
        .update(devices)
        .set({ revokedAt: now, revokedReason: 'user' })
        .where(and(eq(devices.id, id), isNull(devices.revokedAt)))
        .returning({ id: devices.id });
      if (revoked.length > 0) {
        return { kind: 'revoked' as const, deviceId: revoked[0]?.id ?? id };
      }
      const existing = await tx.select({ id: devices.id }).from(devices).where(eq(devices.id, id)).limit(1);
      return existing[0] === undefined ? { kind: 'missing' as const } : { kind: 'already' as const };
    });
    if (outcome.kind === 'missing') {
      throw new HttpError(404, 'not_found', 'Device not found');
    }
    if (outcome.kind === 'revoked') {
      await deps.audit.write({
        action: 'session.revoked',
        actorUserId: auth.userId,
        subjectUserId: auth.userId,
        deviceId: outcome.deviceId,
        ip: c.var.clientIp,
        userAgent: c.req.header('User-Agent') ?? null,
        data: { reason: 'user' },
      });
    }
    return c.body(null, 204);
  });

  routes.get('/api/v1/me/passkeys', async (c) => {
    const auth = c.var.auth;
    if (auth === undefined) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }
    const rows = await withUser(deps.db.app, { userId: auth.userId, role: auth.role }, (tx) =>
      tx.select().from(passkeys).orderBy(passkeys.createdAt),
    );
    const items: Passkey[] = rows.map((row) => ({
      id: row.id,
      name: row.name,
      deviceType: mapDeviceType(row.deviceType),
      backedUp: row.backedUp,
      transports: row.transports,
      createdAt: row.createdAt.toISOString(),
      lastUsedAt: row.lastUsedAt === null ? null : row.lastUsedAt.toISOString(),
    }));
    return c.json(PasskeyList.parse({ items }));
  });

  routes.patch('/api/v1/me/passkeys/:id', async (c) => {
    const auth = c.var.auth;
    if (auth === undefined) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }
    const { id } = IdParam.parse(c.req.param());
    const body = await readJson(c, RenamePasskeyRequest);
    const rows = await withUser(deps.db.app, { userId: auth.userId, role: auth.role }, (tx) =>
      tx.update(passkeys).set({ name: body.name }).where(eq(passkeys.id, id)).returning({
        id: passkeys.id,
        name: passkeys.name,
        deviceType: passkeys.deviceType,
        backedUp: passkeys.backedUp,
        transports: passkeys.transports,
        createdAt: passkeys.createdAt,
        lastUsedAt: passkeys.lastUsedAt,
      }),
    );
    const row = rows[0];
    if (row === undefined) {
      throw new HttpError(404, 'not_found', 'Passkey not found');
    }
    const passkey: Passkey = {
      id: row.id,
      name: row.name,
      deviceType: mapDeviceType(row.deviceType),
      backedUp: row.backedUp,
      transports: row.transports,
      createdAt: row.createdAt.toISOString(),
      lastUsedAt: row.lastUsedAt === null ? null : row.lastUsedAt.toISOString(),
    };
    await deps.audit.write({
      action: 'auth.passkey_renamed',
      actorUserId: auth.userId,
      subjectUserId: auth.userId,
      ip: c.var.clientIp,
      userAgent: c.req.header('User-Agent') ?? null,
      data: { passkeyId: passkey.id },
    });
    return c.json(PasskeyResponse.parse({ passkey }));
  });

  routes.delete('/api/v1/me/passkeys/:id', async (c) => {
    const auth = c.var.auth;
    if (auth === undefined) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }
    const { id } = IdParam.parse(c.req.param());
    const outcome = await withUser(deps.db.app, { userId: auth.userId, role: auth.role }, async (tx) => {
      const owned = await tx.select({ id: passkeys.id }).from(passkeys).orderBy(passkeys.id).for('update');
      if (!owned.some((row) => row.id === id)) {
        return { kind: 'missing' as const };
      }
      if (owned.length === 1) {
        return { kind: 'last' as const };
      }
      await tx.delete(passkeys).where(eq(passkeys.id, id));
      return { kind: 'deleted' as const };
    });
    if (outcome.kind === 'missing') {
      throw new HttpError(404, 'not_found', 'Passkey not found');
    }
    if (outcome.kind === 'last') {
      throw new HttpError(409, 'last_passkey', 'Cannot remove your only passkey');
    }
    await deps.audit.write({
      action: 'auth.passkey_removed',
      actorUserId: auth.userId,
      subjectUserId: auth.userId,
      ip: c.var.clientIp,
      userAgent: c.req.header('User-Agent') ?? null,
      notify: true,
      data: { passkeyId: id },
    });
    return c.body(null, 204);
  });

  return routes;
}
