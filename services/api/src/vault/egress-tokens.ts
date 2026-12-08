import type { Clock } from '@hector/core';
import { and, type Db, egressTokens, eq, gt, isNull } from '@hector/db';
import { generateToken, hashToken, tokenKind } from '../auth/tokens';

export const DEFAULT_EGRESS_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

export interface MintEgressTokenInput {
  userId: string;
  integration: string;
  integrationId: string;
  allowedHosts: string[];
  versionId?: string;
  ttlMs?: number;
}

export interface MintedEgressToken {
  id: string;
  token: string;
  expiresAt: Date;
}

export interface EgressGrant {
  tokenId: string;
  userId: string;
  integration: string;
  versionId: string | null;
  allowedHosts: string[];
}

export async function mintEgressToken(db: Db, clock: Clock, input: MintEgressTokenInput): Promise<MintedEgressToken> {
  const token = generateToken('egress');
  const now = clock.now();
  const expiresAt = new Date(now.getTime() + (input.ttlMs ?? DEFAULT_EGRESS_TOKEN_TTL_MS));
  const rows = await db
    .insert(egressTokens)
    .values({
      tokenHash: hashToken(token),
      userId: input.userId,
      integration: input.integration,
      integrationId: input.integrationId,
      versionId: input.versionId ?? null,
      allowedHosts: input.allowedHosts,
      createdAt: now,
      expiresAt,
    })
    .returning({ id: egressTokens.id });
  const row = rows[0];
  if (row === undefined) throw new Error('egress token insert returned no row');
  return { id: row.id, token, expiresAt };
}

export async function revokeEgressTokens(db: Db, clock: Clock, userId: string, integrationId: string): Promise<number> {
  const rows = await db
    .update(egressTokens)
    .set({ revokedAt: clock.now() })
    .where(
      and(
        eq(egressTokens.userId, userId),
        eq(egressTokens.integrationId, integrationId),
        isNull(egressTokens.revokedAt),
      ),
    )
    .returning({ id: egressTokens.id });
  return rows.length;
}

export async function findEgressGrant(db: Db, clock: Clock, token: string): Promise<EgressGrant | null> {
  if (tokenKind(token) !== 'egress') return null;
  const rows = await db
    .select({
      tokenId: egressTokens.id,
      userId: egressTokens.userId,
      integration: egressTokens.integration,
      versionId: egressTokens.versionId,
      allowedHosts: egressTokens.allowedHosts,
    })
    .from(egressTokens)
    .where(
      and(
        eq(egressTokens.tokenHash, hashToken(token)),
        isNull(egressTokens.revokedAt),
        gt(egressTokens.expiresAt, clock.now()),
      ),
    );
  return rows[0] ?? null;
}
