import { and, type Db, eq, gt, inArray, isNotNull, isNull, providers, runnerPairings, runners, sql } from '@hector/db';
import type { RunnerMcpServer } from '@hector/protocol';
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
    models?: { id: string; baseUrl: string }[] | undefined;
    mcp?: RunnerMcpServer[] | undefined;
    now: Date;
  },
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const rows = await tx
      .update(runners)
      .set({
        version: input.version,
        platform: input.platform,
        capabilities: input.capabilities,
        allowedDirs: input.allowedDirs,
        mcpTools: input.mcp ?? [],
        lastSeenAt: input.now,
      })
      .where(and(eq(runners.id, input.runnerId), isNull(runners.revokedAt)))
      .returning({ id: runners.id, name: runners.name });
    const runner = rows[0];
    if (runner === undefined) return false;
    const first = input.models?.[0];
    if (first === undefined) {
      await tx.delete(providers).where(eq(providers.runnerId, runner.id));
      return true;
    }
    const values = {
      name: `${runner.name} (local)`,
      baseUrl: first.baseUrl,
      models: [...new Set(input.models?.map((model) => model.id))],
    };
    await tx
      .insert(providers)
      .values({ ...values, kind: 'openai_compatible', runnerId: runner.id, enabled: true })
      .onConflictDoUpdate({ target: providers.runnerId, set: values });
    return true;
  });
}

export async function deleteRunnerProvider(db: Db, runnerId: string): Promise<void> {
  await db.delete(providers).where(eq(providers.runnerId, runnerId));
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

export const SANDBOX_CAPABILITIES = ['shell', 'fs'];
export const SANDBOX_WORKSPACE = '/workspace';

export async function findThreadSandbox(db: Db, input: { ownerId: string; threadId: string }): Promise<string | null> {
  const rows = await db
    .select({ id: runners.id })
    .from(runners)
    .where(
      and(
        eq(runners.ownerId, input.ownerId),
        eq(runners.threadId, input.threadId),
        eq(runners.kind, 'sandbox'),
        isNull(runners.revokedAt),
      ),
    )
    .limit(1);
  return rows[0]?.id ?? null;
}

export async function createSandboxRunner(
  db: Db,
  input: { ownerId: string; threadId: string; token: string; now: Date },
): Promise<string> {
  const rows = await db
    .insert(runners)
    .values({
      ownerId: input.ownerId,
      threadId: input.threadId,
      name: 'sandbox',
      kind: 'sandbox',
      platform: 'linux',
      capabilities: SANDBOX_CAPABILITIES,
      allowedDirs: [SANDBOX_WORKSPACE],
      tokenHash: hashToken(input.token),
      createdAt: input.now,
    })
    .returning({ id: runners.id });
  const row = rows[0];
  if (row === undefined) throw new Error('sandbox runner insert returned no row');
  return row.id;
}

export async function rotateSandboxToken(db: Db, runnerId: string, token: string): Promise<boolean> {
  const rows = await db
    .update(runners)
    .set({ tokenHash: hashToken(token) })
    .where(and(eq(runners.id, runnerId), eq(runners.kind, 'sandbox'), isNull(runners.revokedAt)))
    .returning({ id: runners.id });
  return rows.length > 0;
}

export async function findWorkspaceClaim(db: Db, runnerId: string): Promise<string | null> {
  const rows = await db
    .select({ workspaceClaim: runners.workspaceClaim })
    .from(runners)
    .where(eq(runners.id, runnerId))
    .limit(1);
  return rows[0]?.workspaceClaim ?? null;
}

export async function setWorkspaceClaim(db: Db, runnerId: string, claim: string): Promise<boolean> {
  const rows = await db
    .update(runners)
    .set({ workspaceClaim: claim })
    .where(and(eq(runners.id, runnerId), eq(runners.kind, 'sandbox'), isNull(runners.revokedAt)))
    .returning({ id: runners.id });
  return rows.length > 0;
}

export async function createPoolRunner(
  db: Db,
  input: { token: string; now: Date; workspaceClaim: string | null },
): Promise<string> {
  const rows = await db
    .insert(runners)
    .values({
      ownerId: null,
      threadId: null,
      name: 'sandbox',
      kind: 'sandbox',
      platform: 'linux',
      capabilities: SANDBOX_CAPABILITIES,
      allowedDirs: [SANDBOX_WORKSPACE],
      tokenHash: hashToken(input.token),
      createdAt: input.now,
      pooledAt: input.now,
      workspaceClaim: input.workspaceClaim,
    })
    .returning({ id: runners.id });
  const row = rows[0];
  if (row === undefined) throw new Error('pool runner insert returned no row');
  return row.id;
}

export interface ClaimedPoolRunner {
  id: string;
  workspaceClaim: string | null;
}

export async function claimPoolRunner(
  db: Db,
  input: { ownerId: string; threadId: string; onlineIds: readonly string[] | null },
): Promise<ClaimedPoolRunner | null> {
  if (input.onlineIds !== null && input.onlineIds.length === 0) return null;
  const onlineFilter =
    input.onlineIds === null ? sql`` : sql`and id = any(string_to_array(${input.onlineIds.join(',')}, ',')::uuid[])`;
  const rows = await db.execute<{ id: string; workspace_claim: string | null }>(sql`
    update runners
    set owner_id = ${input.ownerId}, thread_id = ${input.threadId}, pooled_at = null
    where id = (
      select id from runners
      where pooled_at is not null and owner_id is null and kind = 'sandbox'
        and revoked_at is null
        ${onlineFilter}
      order by pooled_at
      limit 1
      for update skip locked
    )
    returning id, workspace_claim
  `);
  const row = rows[0];
  if (row === undefined) return null;
  return { id: row.id, workspaceClaim: row.workspace_claim };
}

export async function deleteUnclaimedPoolRunner(db: Db, runnerId: string): Promise<boolean> {
  const rows = await db
    .delete(runners)
    .where(and(eq(runners.id, runnerId), isNull(runners.ownerId), isNotNull(runners.pooledAt)))
    .returning({ id: runners.id });
  return rows.length > 0;
}

export async function deleteThreadSandboxes(
  db: Db,
  input: { ownerId: string; threadId: string },
): Promise<{ id: string; workspaceClaim: string | null }[]> {
  const rows = await db
    .delete(runners)
    .where(and(eq(runners.ownerId, input.ownerId), eq(runners.threadId, input.threadId), eq(runners.kind, 'sandbox')))
    .returning({ id: runners.id, workspaceClaim: runners.workspaceClaim });
  return rows;
}

export async function activeSandboxRunners(db: Db, ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await db
    .select({ id: runners.id })
    .from(runners)
    .where(and(inArray(runners.id, ids), eq(runners.kind, 'sandbox'), isNull(runners.revokedAt)));
  return new Set(rows.map((row) => row.id));
}

export async function findOrCreateIntegrationRunner(
  db: Db,
  input: { ownerId: string; integrationId: string; token: string; now: Date },
): Promise<string> {
  await db
    .insert(runners)
    .values({
      ownerId: input.ownerId,
      integrationId: input.integrationId,
      name: 'integration',
      kind: 'sandbox',
      platform: 'linux',
      capabilities: [],
      allowedDirs: [SANDBOX_WORKSPACE],
      tokenHash: hashToken(input.token),
      createdAt: input.now,
    })
    .onConflictDoNothing({ target: [runners.ownerId, runners.integrationId] });
  const rows = await db
    .select({ id: runners.id })
    .from(runners)
    .where(and(eq(runners.ownerId, input.ownerId), eq(runners.integrationId, input.integrationId)))
    .limit(1);
  const row = rows[0];
  if (row === undefined) throw new Error('integration runner was not created');
  return row.id;
}

export async function deleteIntegrationRunner(
  db: Db,
  input: { ownerId: string; integrationId: string },
): Promise<string | null> {
  const rows = await db
    .delete(runners)
    .where(and(eq(runners.ownerId, input.ownerId), eq(runners.integrationId, input.integrationId)))
    .returning({ id: runners.id });
  return rows[0]?.id ?? null;
}
