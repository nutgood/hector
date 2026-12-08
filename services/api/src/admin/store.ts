import { and, type Db, desc, devices, eq, invites, isNull, pursuits, type Tx, users } from '@hector/db';
import type { AdminPursuit, PursuitStatus, Role, User } from '@hector/protocol';
import { generateToken, hashToken } from '../auth/tokens';
import { PURSUIT_LIST_LIMIT, stoppable, stopRequest, toPursuit } from '../pursuits/store';

const HOUR_MS = 60 * 60 * 1000;

export type RevokeAllReason = 'user_disabled' | 'signout_all';

function mapUser(row: typeof users.$inferSelect): User | null {
  const role = row.role === 'admin' || row.role === 'member' ? (row.role as Role) : null;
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

export async function revokeAllDevices(
  db: Db | Tx,
  input: { userId?: string; reason: RevokeAllReason; now: Date },
): Promise<number> {
  const where =
    input.userId === undefined
      ? isNull(devices.revokedAt)
      : and(eq(devices.userId, input.userId), isNull(devices.revokedAt));
  const rows = await db
    .update(devices)
    .set({ revokedAt: input.now, revokedReason: input.reason })
    .where(where)
    .returning({ id: devices.id });
  return rows.length;
}

export async function setUserStatus(
  db: Db,
  input: { userId: string; status: 'active' | 'disabled'; now: Date },
): Promise<User | null> {
  return db.transaction(async (tx) => {
    const rows = await tx.update(users).set({ status: input.status }).where(eq(users.id, input.userId)).returning();
    const row = rows[0];
    if (row === undefined) {
      return null;
    }
    if (input.status === 'disabled') {
      await revokeAllDevices(tx, { userId: input.userId, reason: 'user_disabled', now: input.now });
    }
    return mapUser(row);
  });
}

export async function createCliInvite(
  db: Db,
  input: { name: string; email: string | null; role: Role; ttlHours: number; now: Date },
): Promise<{ inviteId: string; token: string }> {
  const token = generateToken('invite');
  const expiresAt = new Date(input.now.getTime() + input.ttlHours * HOUR_MS);
  const rows = await db
    .insert(invites)
    .values({
      tokenHash: hashToken(token),
      name: input.name,
      email: input.email === null ? null : input.email.toLowerCase(),
      role: input.role,
      createdBy: null,
      createdAt: input.now,
      expiresAt,
    })
    .returning({ id: invites.id });
  const row = rows[0];
  if (row === undefined) {
    throw new Error('invite insert returned no row');
  }
  return { inviteId: row.id, token };
}

export async function listAllPursuits(db: Db, status: PursuitStatus | undefined): Promise<AdminPursuit[]> {
  const rows = await db
    .select({ pursuit: pursuits, displayName: users.displayName })
    .from(pursuits)
    .innerJoin(users, eq(users.id, pursuits.userId))
    .where(status === undefined ? undefined : eq(pursuits.status, status))
    .orderBy(desc(pursuits.createdAt), desc(pursuits.id))
    .limit(PURSUIT_LIST_LIMIT);
  return rows.map((row) => ({ ...toPursuit(row.pursuit), userId: row.pursuit.userId, displayName: row.displayName }));
}

export async function stopAllPursuits(db: Db, now: Date): Promise<{ stopped: number; stopping: number }> {
  const rows = await db.update(pursuits).set(stopRequest(now)).where(stoppable).returning({ status: pursuits.status });
  const stopped = rows.filter((row) => row.status === 'stopped').length;
  return { stopped, stopping: rows.length - stopped };
}
