import { and, type Db, eq, gt, isNull, runnerPairings, runners } from '@hector/db';
import { generateRunnerUserCode, generateToken, hashToken, normalizeRunnerUserCode } from '../auth/tokens';

export async function startPairing(
  db: Db,
  input: { name: string; platform: string; capabilities: string[]; now: Date },
) {
  const userCode = generateRunnerUserCode();
  const normalized = normalizeRunnerUserCode(userCode);
  if (normalized === null) throw new Error('invalid generated user code');
  const pollSecret = generateToken('runner_poll');
  const expiresAt = new Date(input.now.getTime() + 600_000);
  const rows = await db
    .insert(runnerPairings)
    .values({
      userCodeHash: hashToken(normalized),
      pollSecretHash: hashToken(pollSecret),
      name: input.name,
      platform: input.platform,
      capabilities: input.capabilities,
      expiresAt,
    })
    .returning({ id: runnerPairings.id });
  const row = rows[0];
  if (row === undefined) throw new Error('pairing insert returned no row');
  return { pairingId: row.id, userCode, pollSecret, expiresAt: expiresAt.toISOString() };
}

export async function approvePairing(
  db: Db,
  input: { userCode: string; name?: string; userId: string; now: Date },
): Promise<string | null> {
  const normalized = normalizeRunnerUserCode(input.userCode);
  if (normalized === null) return null;
  return db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(runnerPairings)
      .where(
        and(
          eq(runnerPairings.userCodeHash, hashToken(normalized)),
          gt(runnerPairings.expiresAt, input.now),
          isNull(runnerPairings.approvedBy),
        ),
      )
      .limit(1)
      .for('update');
    const pairing = rows[0];
    if (pairing === undefined) return null;
    const created = await tx
      .insert(runners)
      .values({
        ownerId: input.userId,
        name: input.name ?? pairing.name,
        kind: 'personal',
        platform: pairing.platform,
        capabilities: pairing.capabilities,
        tokenHash: hashToken(generateToken('runner')),
        createdAt: input.now,
      })
      .returning({ id: runners.id });
    const runner = created[0];
    if (runner === undefined) throw new Error('runner insert returned no row');
    await tx
      .update(runnerPairings)
      .set({ approvedBy: input.userId, runnerId: runner.id })
      .where(eq(runnerPairings.id, pairing.id));
    return runner.id;
  });
}

export async function pollPairing(
  db: Db,
  input: { pairingId: string; pollSecret: string; now: Date },
): Promise<{ status: 'pending' } | { status: 'approved'; runnerId: string; token: string } | null> {
  return db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(runnerPairings)
      .where(
        and(
          eq(runnerPairings.id, input.pairingId),
          eq(runnerPairings.pollSecretHash, hashToken(input.pollSecret)),
          gt(runnerPairings.expiresAt, input.now),
        ),
      )
      .limit(1)
      .for('update');
    const pairing = rows[0];
    if (pairing === undefined) return null;
    if (pairing.runnerId === null) return { status: 'pending' };
    const token = generateToken('runner');
    await tx
      .update(runners)
      .set({ tokenHash: hashToken(token) })
      .where(eq(runners.id, pairing.runnerId));
    await tx.delete(runnerPairings).where(eq(runnerPairings.id, pairing.id));
    return { status: 'approved', runnerId: pairing.runnerId, token };
  });
}

export async function findActiveRunnerByToken(db: Db, token: string): Promise<string | null> {
  const rows = await db
    .select({ id: runners.id })
    .from(runners)
    .where(and(eq(runners.tokenHash, hashToken(token)), isNull(runners.revokedAt)))
    .limit(1);
  return rows[0]?.id ?? null;
}

export async function recordHello(
  db: Db,
  input: {
    runnerId: string;
    version: string;
    platform: string;
    capabilities: string[];
    allowedDirs: string[];
    now: Date;
  },
): Promise<boolean> {
  const rows = await db
    .update(runners)
    .set({
      version: input.version,
      platform: input.platform,
      capabilities: input.capabilities,
      allowedDirs: input.allowedDirs,
      lastSeenAt: input.now,
    })
    .where(and(eq(runners.id, input.runnerId), isNull(runners.revokedAt)))
    .returning({ id: runners.id });
  return rows.length > 0;
}

export async function touchRunner(db: Db, runnerId: string, now: Date): Promise<boolean> {
  const rows = await db
    .update(runners)
    .set({ lastSeenAt: now })
    .where(and(eq(runners.id, runnerId), isNull(runners.revokedAt)))
    .returning({ id: runners.id });
  return rows.length > 0;
}

export async function isRunnerActive(db: Db, runnerId: string): Promise<boolean> {
  const rows = await db
    .select({ id: runners.id })
    .from(runners)
    .where(and(eq(runners.id, runnerId), isNull(runners.revokedAt)))
    .limit(1);
  return rows.length > 0;
}
