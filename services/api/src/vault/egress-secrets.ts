import { open } from '@hector/core';
import { and, type Db, eq, inArray, isNull, secrets } from '@hector/db';
import { hostAllowed } from './egress-policy';
import { accessToken, type TokenDeps } from './oauth';
import { BASIC_PASSWORD_FIELD, BASIC_USERNAME_FIELD, basicCredentials, type PlaceholderRef } from './placeholders';
import type { RedactionEntry } from './redact';
import { decodeMaterial, type SecretMaterial, secretHandle } from './store';

export interface SecretUseScope {
  userId: string;
  integration: string;
  host: string;
}

export interface ResolvedPlaceholders {
  values: Map<string, string>;
  redactions: RedactionEntry[];
  used: { id: string; name: string }[];
}

interface PlaceholderValue {
  value: string;
  redact: string[];
}

interface UsableSecret {
  id: string;
  kind: string;
  material: SecretMaterial;
}

function fieldString(material: SecretMaterial, field: string): string | null {
  if (!('fields' in material)) return null;
  const value = material.fields[field];
  return typeof value === 'string' ? value : null;
}

function basicValue(secret: UsableSecret): PlaceholderValue | null {
  if (secret.kind !== 'fields') return null;
  const username = fieldString(secret.material, BASIC_USERNAME_FIELD);
  const password = fieldString(secret.material, BASIC_PASSWORD_FIELD);
  if (username === null || password === null) return null;
  const value = basicCredentials(username, password);
  // the username is left unredacted: CalDAV and similar servers echo it in every href
  return { value, redact: [value, password] };
}

async function placeholderValue(
  deps: TokenDeps,
  secret: UsableSecret,
  ref: PlaceholderRef,
): Promise<PlaceholderValue | null> {
  if (ref.basic) return basicValue(secret);
  const { material } = secret;
  const { field } = ref;
  if ('value' in material) return field === undefined ? { value: material.value, redact: [material.value] } : null;
  if (field === undefined) return null;
  if (secret.kind === 'oauth' && field !== 'access_token') return null;
  const value = secret.kind === 'oauth' ? await accessToken(deps, secret.id) : fieldString(material, field);
  return value === null ? null : { value, redact: [value] };
}

async function usableSecrets(
  { db: { auth: db }, secretKey }: TokenDeps,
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
  deps: TokenDeps,
  scope: SecretUseScope,
  refs: readonly PlaceholderRef[],
): Promise<ResolvedPlaceholders | null> {
  const names = [...new Set(refs.map((ref) => ref.name))];
  const usable = await usableSecrets(deps, scope, names);
  if (usable === null) return null;
  const values = new Map<string, string>();
  const redactions: RedactionEntry[] = [];
  for (const ref of refs) {
    const secret = usable.get(ref.name);
    const resolved = secret === undefined ? null : await placeholderValue(deps, secret, ref);
    if (resolved === null) return null;
    values.set(ref.key, resolved.value);
    redactions.push({ handle: secretHandle(ref.name), values: resolved.redact });
  }
  const used = names.flatMap((name) => {
    const secret = usable.get(name);
    return secret === undefined ? [] : [{ id: secret.id, name }];
  });
  return { values, redactions, used };
}

export async function markSecretsUsed(db: Db, ids: string[], at: Date): Promise<void> {
  if (ids.length === 0) return;
  await db.update(secrets).set({ lastUsedAt: at }).where(inArray(secrets.id, ids));
}
