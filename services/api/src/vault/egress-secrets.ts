import { open } from '@hector/core';
import { and, type Db, eq, inArray, isNull, secrets } from '@hector/db';
import { accessTokenFor } from './access-token';
import { hostAllowed } from './egress-policy';
import type { PlaceholderRef } from './placeholders';
import { decodeMaterial, type SecretMaterial } from './store';

export interface SecretUseScope {
  userId: string;
  integration: string;
  host: string;
}

export interface ResolvedPlaceholders {
  values: Map<string, string>;
  used: { id: string; name: string }[];
}

interface UsableSecret {
  id: string;
  kind: string;
  material: SecretMaterial;
}

async function placeholderValue(secret: UsableSecret, field: string | undefined): Promise<string | null> {
  const { material } = secret;
  if ('value' in material) return field === undefined ? material.value : null;
  if (field === undefined) return null;
  if (secret.kind === 'oauth') {
    return field === 'access_token' ? accessTokenFor({ id: secret.id, fields: material.fields }) : null;
  }
  const value = material.fields[field];
  return typeof value === 'string' ? value : null;
}

async function usableSecrets(
  db: Db,
  secretKey: CryptoKey,
  scope: SecretUseScope,
  names: string[],
): Promise<Map<string, UsableSecret> | null> {
  const rows = await db
    .select({
      id: secrets.id,
      name: secrets.name,
      kind: secrets.kind,
      valueEnc: secrets.valueEnc,
      allowedHosts: secrets.allowedHosts,
      integrations: secrets.integrations,
    })
    .from(secrets)
    .where(and(eq(secrets.ownerId, scope.userId), inArray(secrets.name, names), isNull(secrets.revokedAt)));
  const usable = new Map<string, UsableSecret>();
  for (const row of rows) {
    if (row.valueEnc === null) continue;
    if (!row.integrations.includes(scope.integration) || !hostAllowed(scope.host, row.allowedHosts)) continue;
    usable.set(row.name, {
      id: row.id,
      kind: row.kind,
      material: decodeMaterial(row.kind, await open(row.valueEnc, secretKey)),
    });
  }
  return names.every((name) => usable.has(name)) ? usable : null;
}

export async function resolvePlaceholders(
  db: Db,
  secretKey: CryptoKey,
  scope: SecretUseScope,
  refs: readonly PlaceholderRef[],
): Promise<ResolvedPlaceholders | null> {
  const names = [...new Set(refs.map((ref) => ref.name))];
  const usable = await usableSecrets(db, secretKey, scope, names);
  if (usable === null) return null;
  const values = new Map<string, string>();
  for (const ref of refs) {
    const secret = usable.get(ref.name);
    const value = secret === undefined ? null : await placeholderValue(secret, ref.field);
    if (value === null) return null;
    values.set(ref.key, value);
  }
  const used = names.flatMap((name) => {
    const secret = usable.get(name);
    return secret === undefined ? [] : [{ id: secret.id, name }];
  });
  return { values, used };
}

export async function markSecretsUsed(db: Db, ids: string[], at: Date): Promise<void> {
  if (ids.length === 0) return;
  await db.update(secrets).set({ lastUsedAt: at }).where(inArray(secrets.id, ids));
}
