import { and, type Db, devices, eq, isNull, lt, sessionTokens, type Tx, users } from '@hector/db';
import type { ClientKind, Role, User } from '@hector/protocol';
import { ACCESS_TTL_MS, DEVICE_TTL_MS, LAST_SEEN_WRITE_INTERVAL_MS, REFRESH_TTL_MS } from './constants';
import { generateToken, hashToken, tokenKind } from './tokens';

const userAgentLimit = 512;

export interface DeviceSessionInput {
  userId: string;
  name: string;
  client: ClientKind;
  userAgent: string;
  ip: string;
  now: Date;
}

export interface IssuedSession {
  deviceId: string;
  client: ClientKind;
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: Date;
  refreshExpiresAt: Date;
}

export type AccessLookup =
  | { status: 'valid'; userId: string; role: Role; deviceId: string; deviceLastSeenAt: Date }
  | { status: 'expired' }
  | { status: 'invalid' };

export type RefreshOutcome =
  | { kind: 'rotated'; userId: string; role: Role; session: IssuedSession }
  | { kind: 'reused'; userId: string; deviceId: string }
  | { kind: 'expired' }
  | { kind: 'unknown' };

export type RevokeReason = 'logout' | 'user' | 'admin' | 'refresh_reuse' | 'user_disabled' | 'signout_all';

function isDb(executor: Db | Tx): executor is Db {
  return '$client' in executor;
}

function inTransaction<T>(executor: Db | Tx, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return isDb(executor) ? executor.transaction(fn) : fn(executor);
}

function asRole(value: string): Role | null {
  return value === 'admin' || value === 'member' ? value : null;
}

function asClientKind(value: string): ClientKind | null {
  return value === 'web' || value === 'native' || value === 'cli' ? value : null;
}

function earliest(a: Date, b: Date): Date {
  return a.getTime() <= b.getTime() ? a : b;
}

export async function createDeviceSession(executor: Db | Tx, input: DeviceSessionInput): Promise<IssuedSession> {
  return inTransaction(executor, async (tx) => {
    const deviceExpiresAt = new Date(input.now.getTime() + DEVICE_TTL_MS);
    const [device] = await tx
      .insert(devices)
      .values({
        userId: input.userId,
        name: input.name,
        client: input.client,
        userAgent: input.userAgent.slice(0, userAgentLimit),
        createdIp: input.ip,
        createdAt: input.now,
        expiresAt: deviceExpiresAt,
        lastSeenAt: input.now,
        lastSeenIp: input.ip,
      })
      .returning({ id: devices.id });
    if (device === undefined) {
      throw new Error('device insert returned no row');
    }
    const accessToken = generateToken('access');
    const refreshToken = generateToken('refresh');
    const accessExpiresAt = new Date(input.now.getTime() + ACCESS_TTL_MS);
    const refreshExpiresAt = earliest(new Date(input.now.getTime() + REFRESH_TTL_MS), deviceExpiresAt);
    await tx.insert(sessionTokens).values([
      {
        deviceId: device.id,
        userId: input.userId,
        kind: 'access',
        tokenHash: hashToken(accessToken),
        expiresAt: accessExpiresAt,
        createdAt: input.now,
      },
      {
        deviceId: device.id,
        userId: input.userId,
        kind: 'refresh',
        tokenHash: hashToken(refreshToken),
        expiresAt: refreshExpiresAt,
        createdAt: input.now,
      },
    ]);
    return {
      deviceId: device.id,
      client: input.client,
      accessToken,
      refreshToken,
      accessExpiresAt,
      refreshExpiresAt,
    };
  });
}

export async function findAccessSession(db: Db | Tx, tokenHash: Uint8Array, now: Date): Promise<AccessLookup> {
  const rows = await db
    .select({
      userId: sessionTokens.userId,
      role: users.role,
      status: users.status,
      deviceId: devices.id,
      deviceLastSeenAt: devices.lastSeenAt,
      deviceRevokedAt: devices.revokedAt,
      deviceExpiresAt: devices.expiresAt,
      tokenExpiresAt: sessionTokens.expiresAt,
    })
    .from(sessionTokens)
    .innerJoin(devices, eq(sessionTokens.deviceId, devices.id))
    .innerJoin(users, eq(sessionTokens.userId, users.id))
    .where(and(eq(sessionTokens.kind, 'access'), eq(sessionTokens.tokenHash, tokenHash)))
    .limit(1);
  const row = rows[0];
  if (row === undefined) {
    return { status: 'invalid' };
  }
  const role = asRole(row.role);
  if (row.deviceRevokedAt !== null || row.status !== 'active' || role === null) {
    return { status: 'invalid' };
  }
  if (row.tokenExpiresAt.getTime() <= now.getTime() || row.deviceExpiresAt.getTime() <= now.getTime()) {
    return { status: 'expired' };
  }
  return { status: 'valid', userId: row.userId, role, deviceId: row.deviceId, deviceLastSeenAt: row.deviceLastSeenAt };
}

export async function touchDevice(db: Db | Tx, deviceId: string, ip: string, now: Date): Promise<void> {
  const threshold = new Date(now.getTime() - LAST_SEEN_WRITE_INTERVAL_MS);
  await db
    .update(devices)
    .set({ lastSeenAt: now, lastSeenIp: ip })
    .where(and(eq(devices.id, deviceId), lt(devices.lastSeenAt, threshold)));
}

export async function rotateRefresh(
  db: Db,
  refreshToken: string,
  ctx: { ip: string; now: Date },
): Promise<RefreshOutcome> {
  if (tokenKind(refreshToken) !== 'refresh') {
    return { kind: 'unknown' };
  }
  const tokenHash = hashToken(refreshToken);
  return db.transaction(async (tx) => {
    const rows = await tx
      .select({
        tokenId: sessionTokens.id,
        tokenUsedAt: sessionTokens.usedAt,
        tokenExpiresAt: sessionTokens.expiresAt,
        deviceId: devices.id,
        deviceClient: devices.client,
        deviceExpiresAt: devices.expiresAt,
        deviceRevokedAt: devices.revokedAt,
        userId: users.id,
        role: users.role,
        status: users.status,
      })
      .from(sessionTokens)
      .innerJoin(devices, eq(sessionTokens.deviceId, devices.id))
      .innerJoin(users, eq(sessionTokens.userId, users.id))
      .where(and(eq(sessionTokens.kind, 'refresh'), eq(sessionTokens.tokenHash, tokenHash)))
      .limit(1)
      .for('update');
    const row = rows[0];
    if (row === undefined) {
      return { kind: 'unknown' };
    }
    if (row.tokenUsedAt !== null) {
      await revokeDevice(tx, row.deviceId, 'refresh_reuse', ctx.now);
      return { kind: 'reused', userId: row.userId, deviceId: row.deviceId };
    }
    const role = asRole(row.role);
    const client = asClientKind(row.deviceClient);
    if (
      row.tokenExpiresAt.getTime() <= ctx.now.getTime() ||
      row.deviceRevokedAt !== null ||
      row.deviceExpiresAt.getTime() <= ctx.now.getTime() ||
      row.status !== 'active' ||
      role === null ||
      client === null
    ) {
      return { kind: 'expired' };
    }
    await tx.update(sessionTokens).set({ usedAt: ctx.now }).where(eq(sessionTokens.id, row.tokenId));
    const accessToken = generateToken('access');
    const refreshTokenNew = generateToken('refresh');
    const accessExpiresAt = new Date(ctx.now.getTime() + ACCESS_TTL_MS);
    const refreshExpiresAt = earliest(new Date(ctx.now.getTime() + REFRESH_TTL_MS), row.deviceExpiresAt);
    await tx.insert(sessionTokens).values([
      {
        deviceId: row.deviceId,
        userId: row.userId,
        kind: 'access',
        tokenHash: hashToken(accessToken),
        expiresAt: accessExpiresAt,
        createdAt: ctx.now,
      },
      {
        deviceId: row.deviceId,
        userId: row.userId,
        kind: 'refresh',
        tokenHash: hashToken(refreshTokenNew),
        expiresAt: refreshExpiresAt,
        createdAt: ctx.now,
      },
    ]);
    await tx.update(devices).set({ lastSeenAt: ctx.now, lastSeenIp: ctx.ip }).where(eq(devices.id, row.deviceId));
    return {
      kind: 'rotated',
      userId: row.userId,
      role,
      session: {
        deviceId: row.deviceId,
        client,
        accessToken,
        refreshToken: refreshTokenNew,
        accessExpiresAt,
        refreshExpiresAt,
      },
    };
  });
}

export async function revokeDevice(db: Db | Tx, deviceId: string, reason: RevokeReason, now: Date): Promise<boolean> {
  const rows = await db
    .update(devices)
    .set({ revokedAt: now, revokedReason: reason })
    .where(and(eq(devices.id, deviceId), isNull(devices.revokedAt)))
    .returning({ id: devices.id });
  return rows.length > 0;
}

export async function findUser(db: Db | Tx, userId: string): Promise<User | null> {
  const rows = await db
    .select({
      id: users.id,
      displayName: users.displayName,
      email: users.email,
      role: users.role,
      status: users.status,
      createdAt: users.createdAt,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  const row = rows[0];
  if (row === undefined) {
    return null;
  }
  const role = asRole(row.role);
  const status = row.status === 'active' || row.status === 'disabled' ? row.status : null;
  if (role === null || status === null) {
    return null;
  }
  return {
    id: row.id,
    displayName: row.displayName,
    email: row.email,
    role,
    status,
    createdAt: row.createdAt.toISOString(),
  };
}
