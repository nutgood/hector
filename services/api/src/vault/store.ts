import { open, seal } from '@hector/core';
import { and, approvals, eq, gt, isNotNull, isNull, secrets, type Tx } from '@hector/db';
import { SecretKind } from '@hector/protocol';
import type { Deps } from '../deps';
import { archiveApprovalBlockers } from '../inbox/approvals';
import { createRedactor, type RedactionEntry, type Redactor } from './redact';

const HANDLE_PREFIX = 'secret://';

export type SecretMaterial = { value: string } | { fields: Record<string, unknown> };

export type SecretRow = Omit<typeof secrets.$inferSelect, 'valueEnc'>;

export const secretColumns = {
  id: secrets.id,
  ownerId: secrets.ownerId,
  name: secrets.name,
  kind: secrets.kind,
  allowedHosts: secrets.allowedHosts,
  integrations: secrets.integrations,
  createdAt: secrets.createdAt,
  rotatedAt: secrets.rotatedAt,
  lastUsedAt: secrets.lastUsedAt,
  revokedAt: secrets.revokedAt,
  needsReconnect: secrets.needsReconnect,
};

export interface StoreSecretInput {
  ownerId: string;
  name: string;
  kind: SecretKind;
  material: SecretMaterial;
  allowedHosts: string[];
  integrations: string[];
}

export interface StoredSecret {
  secret: SecretRow;
  rotated: boolean;
}

export interface SecretPatch {
  material?: SecretMaterial;
  allowedHosts?: string[];
  integrations?: string[];
}

export function secretHandle(name: string): string {
  return `${HANDLE_PREFIX}${name}`;
}

function handleName(handle: string): string | null {
  return handle.startsWith(HANDLE_PREFIX) ? handle.slice(HANDLE_PREFIX.length) : null;
}

export function materialMatchesKind(kind: SecretKind, material: SecretMaterial): boolean {
  if (kind === 'password' || kind === 'api_key') return 'value' in material;
  return 'fields' in material;
}

function encodeMaterial(material: SecretMaterial): string {
  return 'value' in material ? material.value : JSON.stringify(material.fields);
}

export function decodeMaterial(kind: string, plaintext: string): SecretMaterial {
  if (kind === 'password' || kind === 'api_key') return { value: plaintext };
  const parsed: unknown = JSON.parse(plaintext);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('stored secret fields are not an object');
  }
  return { fields: Object.fromEntries(Object.entries(parsed)) };
}

const OAUTH_TOKEN_FIELDS = ['access_token', 'refresh_token'];

function materialStrings(kind: string, material: SecretMaterial): string[] {
  if ('value' in material) return [material.value];
  const entries = Object.entries(material.fields).filter(
    ([key]) => kind !== 'oauth' || OAUTH_TOKEN_FIELDS.includes(key),
  );
  return entries.map(([, entry]) => entry).filter((entry): entry is string => typeof entry === 'string');
}

async function upsertSecret(deps: Deps, tx: Tx, input: StoreSecretInput, now: Date): Promise<StoredSecret> {
  const valueEnc = await seal(encodeMaterial(input.material), deps.secretKey);
  const existing = await tx
    .select({ id: secrets.id, integrations: secrets.integrations })
    .from(secrets)
    .where(and(eq(secrets.ownerId, input.ownerId), eq(secrets.name, input.name)))
    .for('update');
  const current = existing[0];
  if (current === undefined) {
    const inserted = await tx
      .insert(secrets)
      .values({
        ownerId: input.ownerId,
        name: input.name,
        kind: input.kind,
        valueEnc,
        allowedHosts: input.allowedHosts,
        integrations: [...new Set(input.integrations)],
        createdAt: now,
      })
      .returning(secretColumns);
    const secret = inserted[0];
    if (secret === undefined) throw new Error('secret insert returned no row');
    return { secret, rotated: false };
  }
  const updated = await tx
    .update(secrets)
    .set({
      kind: input.kind,
      valueEnc,
      allowedHosts: input.allowedHosts,
      integrations: [...new Set([...current.integrations, ...input.integrations])],
      rotatedAt: now,
      revokedAt: null,
      needsReconnect: false,
    })
    .where(eq(secrets.id, current.id))
    .returning(secretColumns);
  const secret = updated[0];
  if (secret === undefined) throw new Error('secret update returned no row');
  return { secret, rotated: true };
}

export async function answerSecretRequest(
  deps: Deps,
  args: { userId: string; approvalId: string; pendingSince: Date; secret: StoreSecretInput },
): Promise<StoredSecret | null> {
  return deps.db.auth.transaction(async (tx) => {
    const now = deps.clock.now();
    const claimed = await tx
      .update(approvals)
      .set({ status: 'approved', decidedAt: now })
      .where(
        and(
          eq(approvals.id, args.approvalId),
          eq(approvals.userId, args.userId),
          eq(approvals.kind, 'secret'),
          eq(approvals.status, 'pending'),
          gt(approvals.createdAt, args.pendingSince),
        ),
      )
      .returning({ id: approvals.id });
    if (claimed.length === 0) return null;
    const stored = await upsertSecret(deps, tx, { ...args.secret, ownerId: args.userId }, now);
    await archiveApprovalBlockers(tx, [args.approvalId], now);
    return stored;
  });
}

export async function updateSecret(
  deps: Deps,
  ownerId: string,
  name: string,
  patch: SecretPatch,
): Promise<{ secret: SecretRow; rotated: boolean } | 'kind_mismatch' | null> {
  return deps.db.auth.transaction(async (tx) => {
    const rows = await tx
      .select({ id: secrets.id, kind: secrets.kind })
      .from(secrets)
      .where(and(eq(secrets.ownerId, ownerId), eq(secrets.name, name)))
      .for('update');
    const current = rows[0];
    if (current === undefined) return null;
    const changes: Partial<typeof secrets.$inferInsert> = {};
    if (patch.material !== undefined) {
      if (current.kind === 'oauth' || !materialMatchesKind(SecretKind.parse(current.kind), patch.material)) {
        return 'kind_mismatch';
      }
      changes.valueEnc = await seal(encodeMaterial(patch.material), deps.secretKey);
      changes.rotatedAt = deps.clock.now();
      changes.revokedAt = null;
    }
    if (patch.allowedHosts !== undefined) changes.allowedHosts = patch.allowedHosts;
    if (patch.integrations !== undefined) changes.integrations = [...new Set(patch.integrations)];
    const updated = await tx.update(secrets).set(changes).where(eq(secrets.id, current.id)).returning(secretColumns);
    const secret = updated[0];
    if (secret === undefined) throw new Error('secret update returned no row');
    return { secret, rotated: patch.material !== undefined };
  });
}

export async function revokeSecret(deps: Deps, ownerId: string, name: string): Promise<SecretRow | null> {
  const now = deps.clock.now();
  const rows = await deps.db.auth
    .update(secrets)
    .set({ valueEnc: null, revokedAt: now })
    .where(and(eq(secrets.ownerId, ownerId), eq(secrets.name, name)))
    .returning(secretColumns);
  return rows[0] ?? null;
}

export async function loadRedactor(deps: Deps, ownerId: string): Promise<Redactor> {
  const rows = await deps.db.auth
    .select({ name: secrets.name, kind: secrets.kind, valueEnc: secrets.valueEnc })
    .from(secrets)
    .where(and(eq(secrets.ownerId, ownerId), isNull(secrets.revokedAt), isNotNull(secrets.valueEnc)));
  const entries: RedactionEntry[] = [];
  for (const row of rows) {
    if (row.valueEnc === null) continue;
    const material = decodeMaterial(row.kind, await open(row.valueEnc, deps.secretKey));
    entries.push({ handle: secretHandle(row.name), values: materialStrings(row.kind, material) });
  }
  return createRedactor(entries);
}

export async function resolveHandle(deps: Deps, ownerId: string, handle: string): Promise<SecretMaterial | null> {
  const name = handleName(handle);
  if (name === null) return null;
  const rows = await deps.db.auth
    .update(secrets)
    .set({ lastUsedAt: deps.clock.now() })
    .where(and(eq(secrets.ownerId, ownerId), eq(secrets.name, name), isNull(secrets.revokedAt)))
    .returning({ kind: secrets.kind, valueEnc: secrets.valueEnc });
  const row = rows[0];
  if (row === undefined || row.valueEnc === null) return null;
  return decodeMaterial(row.kind, await open(row.valueEnc, deps.secretKey));
}
