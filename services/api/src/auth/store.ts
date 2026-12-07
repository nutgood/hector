import { createHash, timingSafeEqual } from 'node:crypto';
import { HttpError } from '@hector/core';
import {
  and,
  count,
  type Db,
  devices,
  eq,
  gt,
  invites,
  isNull,
  lt,
  nativeCodes,
  passkeys,
  recoveryCodes,
  sessionTokens,
  type Tx,
  users,
  webauthnChallenges,
} from '@hector/db';
import type { ClientKind, Passkey, Role, User } from '@hector/protocol';
import {
  ACCESS_TTL_MS,
  CHALLENGE_TTL_MS,
  DEVICE_TTL_MS,
  LAST_SEEN_WRITE_INTERVAL_MS,
  NATIVE_CODE_TTL_MS,
  REFRESH_TTL_MS,
} from './constants';
import { generateToken, hashToken, tokenKind } from './tokens';
import type { VerifiedPasskey } from './webauthn';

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

function asDeviceType(value: string): 'singleDevice' | 'multiDevice' | null {
  return value === 'singleDevice' || value === 'multiDevice' ? value : null;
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

export type ChallengePurpose = 'invite' | 'login' | 'add_passkey' | 'recovery';

export interface StoredChallenge {
  id: string;
  challenge: string;
  purpose: ChallengePurpose;
  userId: string | null;
  inviteId: string | null;
}

function asPurpose(value: string): ChallengePurpose | null {
  return value === 'invite' || value === 'login' || value === 'add_passkey' || value === 'recovery' ? value : null;
}

export async function storeChallenge(
  db: Db | Tx,
  input: {
    id: string;
    challenge: string;
    purpose: ChallengePurpose;
    userId?: string;
    inviteId?: string;
    now: Date;
  },
): Promise<void> {
  await db.insert(webauthnChallenges).values({
    id: input.id,
    challenge: input.challenge,
    purpose: input.purpose,
    userId: input.userId ?? null,
    inviteId: input.inviteId ?? null,
    createdAt: input.now,
    expiresAt: new Date(input.now.getTime() + CHALLENGE_TTL_MS),
  });
}

export async function consumeChallenge(
  db: Db | Tx,
  id: string,
  purpose: ChallengePurpose,
  now: Date,
): Promise<StoredChallenge | null> {
  const rows = await db
    .update(webauthnChallenges)
    .set({ consumedAt: now })
    .where(
      and(
        eq(webauthnChallenges.id, id),
        eq(webauthnChallenges.purpose, purpose),
        isNull(webauthnChallenges.consumedAt),
        gt(webauthnChallenges.expiresAt, now),
      ),
    )
    .returning();
  const row = rows[0];
  if (row === undefined) {
    return null;
  }
  const rowPurpose = asPurpose(row.purpose);
  if (rowPurpose === null) {
    return null;
  }
  return {
    id: row.id,
    challenge: row.challenge,
    purpose: rowPurpose,
    userId: row.userId,
    inviteId: row.inviteId,
  };
}

export interface RedeemableInvite {
  id: string;
  name: string;
  email: string | null;
  role: Role;
}

export async function findRedeemableInvite(
  db: Db | Tx,
  tokenHash: Uint8Array,
  now: Date,
): Promise<RedeemableInvite | null> {
  const rows = await db
    .select({ id: invites.id, name: invites.name, email: invites.email, role: invites.role })
    .from(invites)
    .where(
      and(
        eq(invites.tokenHash, tokenHash),
        isNull(invites.usedAt),
        isNull(invites.revokedAt),
        gt(invites.expiresAt, now),
      ),
    )
    .limit(1);
  const row = rows[0];
  if (row === undefined) {
    return null;
  }
  const role = asRole(row.role);
  if (role === null) {
    return null;
  }
  return { id: row.id, name: row.name, email: row.email, role };
}

export interface NewPasskey extends VerifiedPasskey {
  name: string;
}

function passkeyRow(
  userId: string,
  passkey: NewPasskey,
  createdAt: Date,
): {
  userId: string;
  credentialId: string;
  publicKey: Uint8Array;
  signCount: number;
  transports: string[];
  aaguid: string;
  deviceType: string;
  backedUp: boolean;
  name: string;
  createdAt: Date;
} {
  return {
    userId,
    credentialId: passkey.credentialId,
    publicKey: passkey.publicKey,
    signCount: passkey.signCount,
    transports: passkey.transports,
    aaguid: passkey.aaguid,
    deviceType: passkey.deviceType,
    backedUp: passkey.backedUp,
    name: passkey.name,
    createdAt,
  };
}

class InviteNotRedeemableError extends Error {}

function isUniqueViolation(err: unknown): boolean {
  let current: unknown = err;
  for (let depth = 0; depth < 5 && typeof current === 'object' && current !== null; depth += 1) {
    const record = current as { code?: unknown; cause?: unknown };
    if (record.code === '23505') {
      return true;
    }
    current = record.cause;
  }
  return false;
}

export async function redeemInvite(
  db: Db,
  input: {
    inviteId: string;
    tokenHash: Uint8Array;
    userId: string;
    passkey: NewPasskey;
    recoveryCodeHashes: Uint8Array[];
    device: DeviceSessionInput;
  },
): Promise<{ user: User; session: IssuedSession } | null> {
  const now = input.device.now;
  try {
    return await db.transaction(async (tx) => {
      const inviteRows = await tx
        .select({ name: invites.name, email: invites.email, role: invites.role })
        .from(invites)
        .where(eq(invites.id, input.inviteId))
        .limit(1);
      const invite = inviteRows[0];
      const role = invite === undefined ? null : asRole(invite.role);
      if (invite === undefined || role === null) {
        throw new InviteNotRedeemableError('invite row is missing or invalid');
      }
      await tx.insert(users).values({
        id: input.userId,
        displayName: invite.name,
        email: invite.email === null ? null : invite.email.toLowerCase(),
        role,
        status: 'active',
        createdAt: now,
      });
      const redeemed = await tx
        .update(invites)
        .set({ usedAt: now, usedBy: input.userId })
        .where(
          and(
            eq(invites.id, input.inviteId),
            eq(invites.tokenHash, input.tokenHash),
            isNull(invites.usedAt),
            isNull(invites.revokedAt),
            gt(invites.expiresAt, now),
          ),
        )
        .returning({ id: invites.id });
      if (redeemed.length === 0) {
        throw new InviteNotRedeemableError('invite was not redeemable');
      }
      await tx.insert(passkeys).values(passkeyRow(input.userId, input.passkey, now));
      await tx
        .insert(recoveryCodes)
        .values(input.recoveryCodeHashes.map((codeHash) => ({ userId: input.userId, codeHash, createdAt: now })));
      const session = await createDeviceSession(tx, input.device);
      const user = await findUser(tx, input.userId);
      if (user === null) {
        throw new Error('user row missing after invite redeem');
      }
      return { user, session };
    });
  } catch (err) {
    if (err instanceof InviteNotRedeemableError || isUniqueViolation(err)) {
      return null;
    }
    throw err;
  }
}

export interface LoginPasskey {
  id: string;
  userId: string;
  credentialId: string;
  publicKey: Uint8Array;
  signCount: number;
  transports: string[];
  userStatus: 'active' | 'disabled';
}

export async function findPasskeyByCredentialId(db: Db | Tx, credentialId: string): Promise<LoginPasskey | null> {
  const rows = await db
    .select({
      id: passkeys.id,
      userId: passkeys.userId,
      credentialId: passkeys.credentialId,
      publicKey: passkeys.publicKey,
      signCount: passkeys.signCount,
      transports: passkeys.transports,
      userStatus: users.status,
    })
    .from(passkeys)
    .innerJoin(users, eq(passkeys.userId, users.id))
    .where(eq(passkeys.credentialId, credentialId))
    .limit(1);
  const row = rows[0];
  if (row === undefined) {
    return null;
  }
  const userStatus = row.userStatus === 'active' || row.userStatus === 'disabled' ? row.userStatus : null;
  if (userStatus === null) {
    return null;
  }
  return {
    id: row.id,
    userId: row.userId,
    credentialId: row.credentialId,
    publicKey: row.publicKey,
    signCount: row.signCount,
    transports: row.transports,
    userStatus,
  };
}

export class CounterRegressionError extends Error {}

export class UserInactiveError extends Error {}

export async function completeLogin(
  db: Db,
  input: { passkeyId: string; newCounter: number; device: DeviceSessionInput },
): Promise<{ user: User; session: IssuedSession }> {
  return db.transaction(async (tx) => {
    const locked = await tx
      .select({ status: users.status })
      .from(users)
      .where(eq(users.id, input.device.userId))
      .limit(1)
      .for('update');
    if (locked[0]?.status !== 'active') {
      throw new UserInactiveError('user is missing or not active');
    }
    const updated = await tx
      .update(passkeys)
      .set({ signCount: input.newCounter, lastUsedAt: input.device.now })
      .where(and(eq(passkeys.id, input.passkeyId), lt(passkeys.signCount, input.newCounter)))
      .returning({ id: passkeys.id });
    if (updated.length === 0) {
      const stored = await tx
        .select({ signCount: passkeys.signCount })
        .from(passkeys)
        .where(eq(passkeys.id, input.passkeyId))
        .limit(1);
      if (input.newCounter !== 0 || stored[0]?.signCount !== 0) {
        throw new CounterRegressionError('passkey sign counter did not advance');
      }
      await tx.update(passkeys).set({ lastUsedAt: input.device.now }).where(eq(passkeys.id, input.passkeyId));
    }
    const session = await createDeviceSession(tx, input.device);
    const user = await findUser(tx, input.device.userId);
    if (user === null) {
      throw new Error('user row missing during login');
    }
    return { user, session };
  });
}

export async function findRecoveryUser(
  db: Db | Tx,
  codeHash: Uint8Array,
): Promise<{ userId: string; displayName: string; email: string | null } | null> {
  const rows = await db
    .select({ userId: recoveryCodes.userId, displayName: users.displayName, email: users.email })
    .from(recoveryCodes)
    .innerJoin(users, eq(recoveryCodes.userId, users.id))
    .where(and(eq(recoveryCodes.codeHash, codeHash), isNull(recoveryCodes.usedAt), eq(users.status, 'active')))
    .limit(1);
  const row = rows[0];
  if (row === undefined) {
    return null;
  }
  return { userId: row.userId, displayName: row.displayName, email: row.email };
}

export async function listPasskeyDescriptors(
  db: Db | Tx,
  userId: string,
): Promise<{ id: string; transports: string[] }[]> {
  return db
    .select({ id: passkeys.credentialId, transports: passkeys.transports })
    .from(passkeys)
    .where(eq(passkeys.userId, userId));
}

class RecoveryCodeSpentError extends Error {}

export async function recoverWithCode(
  db: Db,
  input: {
    userId: string;
    codeHash: Uint8Array;
    passkey: NewPasskey;
    device: DeviceSessionInput;
  },
): Promise<{ user: User; session: IssuedSession; remainingRecoveryCodes: number } | null> {
  const now = input.device.now;
  try {
    return await db.transaction(async (tx) => {
      const locked = await tx
        .select({ status: users.status })
        .from(users)
        .where(eq(users.id, input.userId))
        .limit(1)
        .for('update');
      if (locked[0]?.status !== 'active') {
        throw new UserInactiveError('user is missing or not active');
      }
      const spent = await tx
        .update(recoveryCodes)
        .set({ usedAt: now })
        .where(
          and(
            eq(recoveryCodes.codeHash, input.codeHash),
            eq(recoveryCodes.userId, input.userId),
            isNull(recoveryCodes.usedAt),
          ),
        )
        .returning({ id: recoveryCodes.id });
      if (spent.length === 0) {
        throw new RecoveryCodeSpentError('recovery code is missing or already used');
      }
      await tx.insert(passkeys).values(passkeyRow(input.userId, input.passkey, now));
      const session = await createDeviceSession(tx, input.device);
      const remaining = await tx
        .select({ total: count() })
        .from(recoveryCodes)
        .where(and(eq(recoveryCodes.userId, input.userId), isNull(recoveryCodes.usedAt)));
      const user = await findUser(tx, input.userId);
      if (user === null) {
        throw new Error('user row missing during recovery');
      }
      return { user, session, remainingRecoveryCodes: remaining[0]?.total ?? 0 };
    });
  } catch (err) {
    if (err instanceof RecoveryCodeSpentError || err instanceof UserInactiveError) {
      return null;
    }
    throw err;
  }
}

export async function addPasskey(db: Db, input: { userId: string; passkey: NewPasskey; now: Date }): Promise<Passkey> {
  let row: typeof passkeys.$inferSelect | undefined;
  try {
    const rows = await db
      .insert(passkeys)
      .values(passkeyRow(input.userId, input.passkey, input.now))
      .returning();
    row = rows[0];
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw new HttpError(409, 'conflict', 'Passkey already registered');
    }
    throw err;
  }
  const deviceType = row === undefined ? null : asDeviceType(row.deviceType);
  if (row === undefined || deviceType === null) {
    throw new Error('passkey insert returned no row');
  }
  return {
    id: row.id,
    name: row.name,
    deviceType,
    backedUp: row.backedUp,
    transports: row.transports,
    createdAt: row.createdAt.toISOString(),
    lastUsedAt: row.lastUsedAt === null ? null : row.lastUsedAt.toISOString(),
  };
}

export async function regenerateRecoveryCodes(
  db: Db,
  input: { userId: string; codeHashes: Uint8Array[]; now: Date },
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.select({ id: users.id }).from(users).where(eq(users.id, input.userId)).limit(1).for('update');
    await tx.delete(recoveryCodes).where(eq(recoveryCodes.userId, input.userId));
    await tx
      .insert(recoveryCodes)
      .values(input.codeHashes.map((codeHash) => ({ userId: input.userId, codeHash, createdAt: input.now })));
  });
}

export async function createNativeCode(
  db: Db | Tx,
  input: { userId: string; challenge: string; now: Date },
): Promise<string> {
  const code = generateToken('native_code');
  await db
    .insert(nativeCodes)
    .values({
      codeHash: hashToken(code),
      challenge: input.challenge,
      userId: input.userId,
      createdAt: input.now,
      expiresAt: new Date(input.now.getTime() + NATIVE_CODE_TTL_MS),
    })
    .returning({ id: nativeCodes.id });
  return code;
}

class NativeCodeRejectedError extends Error {}

function pkceChallengeMatches(stored: string, verifier: string): boolean {
  const recomputed = createHash('sha256').update(verifier, 'utf8').digest('base64url');
  const storedBytes = Buffer.from(stored, 'utf8');
  const recomputedBytes = Buffer.from(recomputed, 'utf8');
  if (storedBytes.length !== recomputedBytes.length) {
    return false;
  }
  return timingSafeEqual(storedBytes, recomputedBytes);
}

export async function consumeNativeCode(
  db: Db,
  input: { code: string; verifier: string; device: Omit<DeviceSessionInput, 'userId'> },
): Promise<{ user: User; session: IssuedSession } | null> {
  const now = input.device.now;
  const codeHash = hashToken(input.code);
  let burnOnChallengeMismatch = false;
  try {
    return await db.transaction(async (tx) => {
      const rows = await tx
        .update(nativeCodes)
        .set({ consumedAt: now })
        .where(and(eq(nativeCodes.codeHash, codeHash), isNull(nativeCodes.consumedAt), gt(nativeCodes.expiresAt, now)))
        .returning({ id: nativeCodes.id, challenge: nativeCodes.challenge, userId: nativeCodes.userId });
      const row = rows[0];
      if (row === undefined) {
        return null;
      }
      if (!pkceChallengeMatches(row.challenge, input.verifier)) {
        burnOnChallengeMismatch = true;
        throw new NativeCodeRejectedError('pkce challenge does not match');
      }
      const locked = await tx
        .select({ status: users.status })
        .from(users)
        .where(eq(users.id, row.userId))
        .limit(1)
        .for('update');
      if (locked[0]?.status !== 'active') {
        throw new NativeCodeRejectedError('user is missing or not active');
      }
      const session = await createDeviceSession(tx, { ...input.device, userId: row.userId });
      const user = await findUser(tx, row.userId);
      if (user === null) {
        throw new Error('user row missing during native code exchange');
      }
      return { user, session };
    });
  } catch (err) {
    if (!(err instanceof NativeCodeRejectedError)) {
      throw err;
    }
    if (burnOnChallengeMismatch) {
      await db
        .update(nativeCodes)
        .set({ consumedAt: now })
        .where(and(eq(nativeCodes.codeHash, codeHash), isNull(nativeCodes.consumedAt)));
    }
    return null;
  }
}
