import {
  and,
  asc,
  eq,
  integrationInstalls,
  integrations,
  integrationVersions,
  runners,
  sql,
  type Tx,
} from '@hector/db';
import { compareVersions, IntegrationManifest, RunnerMcpServer } from '@hector/protocol';
import { z } from 'zod';

export interface IntegrationRow {
  id: string;
  ownerId: string;
  name: string;
  published: boolean;
  ownerName: string | null;
}

export interface VersionRow {
  id: string;
  integrationId: string;
  version: string;
  manifest: IntegrationManifest;
  createdBy: 'user' | 'agent';
  createdAt: Date;
}

export interface VersionWithFiles extends VersionRow {
  files: Record<string, string>;
}

export interface InstallRow {
  integration: IntegrationRow;
  version: VersionRow;
  enabled: boolean;
}

const integrationColumns = {
  id: integrations.id,
  ownerId: integrations.ownerId,
  name: integrations.name,
  published: integrations.published,
  ownerName: sql<string | null>`hector_display_name(${integrations.ownerId})`,
};

const versionColumns = {
  id: integrationVersions.id,
  integrationId: integrationVersions.integrationId,
  version: integrationVersions.version,
  manifest: integrationVersions.manifest,
  createdBy: integrationVersions.createdBy,
  createdAt: integrationVersions.createdAt,
};

const CreatedBy = z.enum(['user', 'agent']);
const ReportedServers = z.array(RunnerMcpServer).catch([]);

function toVersion(row: { manifest: unknown; createdBy: string } & Omit<VersionRow, 'manifest' | 'createdBy'>) {
  return { ...row, manifest: IntegrationManifest.parse(row.manifest), createdBy: CreatedBy.parse(row.createdBy) };
}

export async function findVisibleIntegrations(tx: Tx, name: string): Promise<IntegrationRow[]> {
  return tx
    .select(integrationColumns)
    .from(integrations)
    .where(eq(integrations.name, name))
    .orderBy(asc(integrations.createdAt));
}

export function preferOwn(rows: readonly IntegrationRow[], userId: string): IntegrationRow | null {
  return rows.find((row) => row.ownerId === userId) ?? rows[0] ?? null;
}

export async function findOwnIntegration(tx: Tx, userId: string, name: string): Promise<IntegrationRow | null> {
  const rows = await tx
    .select(integrationColumns)
    .from(integrations)
    .where(and(eq(integrations.ownerId, userId), eq(integrations.name, name)))
    .limit(1);
  return rows[0] ?? null;
}

export async function listVisibleIntegrations(tx: Tx): Promise<IntegrationRow[]> {
  return tx.select(integrationColumns).from(integrations).orderBy(asc(integrations.name), asc(integrations.createdAt));
}

export async function listVersions(tx: Tx, integrationId: string): Promise<VersionRow[]> {
  const rows = await tx
    .select(versionColumns)
    .from(integrationVersions)
    .where(eq(integrationVersions.integrationId, integrationId));
  return rows.map(toVersion).sort((a, b) => compareVersions(b.version, a.version));
}

export async function findVersion(
  tx: Tx,
  integrationId: string,
  ref: { id?: string | undefined; version?: string | undefined } = {},
): Promise<VersionWithFiles | null> {
  const id = ref.id ?? (ref.version === undefined ? (await listVersions(tx, integrationId))[0]?.id : undefined);
  const filters = [eq(integrationVersions.integrationId, integrationId)];
  if (id !== undefined) filters.push(eq(integrationVersions.id, id));
  if (ref.version !== undefined) filters.push(eq(integrationVersions.version, ref.version));
  if (id === undefined && ref.version === undefined) return null;
  const rows = await tx
    .select({ ...versionColumns, files: integrationVersions.files })
    .from(integrationVersions)
    .where(and(...filters))
    .limit(1);
  const row = rows[0];
  return row === undefined ? null : { ...toVersion(row), files: row.files };
}

export async function ensureOwnIntegration(tx: Tx, userId: string, name: string, now: Date): Promise<IntegrationRow> {
  await tx
    .insert(integrations)
    .values({ ownerId: userId, name, createdAt: now })
    .onConflictDoNothing({ target: [integrations.ownerId, integrations.name] });
  const row = await findOwnIntegration(tx, userId, name);
  if (row === null) throw new Error('integration was not created');
  return row;
}

export async function insertVersion(
  tx: Tx,
  input: {
    integrationId: string;
    manifest: IntegrationManifest;
    files: Record<string, string>;
    createdBy: 'user' | 'agent';
    now: Date;
  },
): Promise<VersionRow | 'version_exists'> {
  const existing = await findVersion(tx, input.integrationId, { version: input.manifest.version });
  if (existing !== null) return 'version_exists';
  const rows = await tx
    .insert(integrationVersions)
    .values({
      integrationId: input.integrationId,
      version: input.manifest.version,
      manifest: input.manifest,
      files: input.files,
      createdBy: input.createdBy,
      createdAt: input.now,
    })
    .returning(versionColumns);
  const row = rows[0];
  if (row === undefined) throw new Error('integration version insert returned no row');
  return toVersion(row);
}

export async function listInstalls(tx: Tx, userId: string): Promise<InstallRow[]> {
  const rows = await tx
    .select({ integration: integrationColumns, version: versionColumns, enabled: integrationInstalls.enabled })
    .from(integrationInstalls)
    .innerJoin(integrations, eq(integrations.id, integrationInstalls.integrationId))
    .innerJoin(integrationVersions, eq(integrationVersions.id, integrationInstalls.versionId))
    .where(eq(integrationInstalls.userId, userId))
    .orderBy(asc(integrations.name));
  return rows.map((row) => ({ ...row, version: toVersion(row.version) }));
}

export async function currentInstall(tx: Tx, userId: string, integrationId: string): Promise<InstallRow | null> {
  const installs = await listInstalls(tx, userId);
  return installs.find((install) => install.integration.id === integrationId) ?? null;
}

export async function upsertInstall(
  tx: Tx,
  input: { userId: string; integrationId: string; versionId: string; now: Date; enable: boolean },
): Promise<void> {
  const { enable, ...row } = input;
  await tx
    .insert(integrationInstalls)
    .values({ ...row, enabled: true, installedAt: input.now })
    .onConflictDoUpdate({
      target: [integrationInstalls.userId, integrationInstalls.integrationId],
      set: { versionId: input.versionId, installedAt: input.now, ...(enable ? { enabled: true } : {}) },
    });
}

export async function setInstallEnabled(
  tx: Tx,
  userId: string,
  integrationId: string,
  enabled: boolean,
): Promise<boolean> {
  const rows = await tx
    .update(integrationInstalls)
    .set({ enabled })
    .where(and(eq(integrationInstalls.userId, userId), eq(integrationInstalls.integrationId, integrationId)))
    .returning({ versionId: integrationInstalls.versionId });
  return rows.length > 0;
}

export async function deleteInstall(tx: Tx, userId: string, integrationId: string): Promise<boolean> {
  const rows = await tx
    .delete(integrationInstalls)
    .where(and(eq(integrationInstalls.userId, userId), eq(integrationInstalls.integrationId, integrationId)))
    .returning({ versionId: integrationInstalls.versionId });
  return rows.length > 0;
}

export async function setPublished(tx: Tx, ownerId: string, integrationId: string, published: boolean) {
  const rows = await tx
    .update(integrations)
    .set({ published })
    .where(and(eq(integrations.id, integrationId), eq(integrations.ownerId, ownerId)))
    .returning({ id: integrations.id });
  return rows.length > 0;
}

export async function deleteIntegration(tx: Tx, ownerId: string, integrationId: string): Promise<boolean> {
  const rows = await tx
    .delete(integrations)
    .where(and(eq(integrations.id, integrationId), eq(integrations.ownerId, ownerId)))
    .returning({ id: integrations.id });
  return rows.length > 0;
}

export async function reportedToolSchemas(tx: Tx, userId: string): Promise<Map<string, Map<string, unknown>>> {
  const rows = await tx
    .select({ integrationId: runners.integrationId, mcpTools: runners.mcpTools })
    .from(runners)
    .where(and(eq(runners.ownerId, userId), sql`${runners.integrationId} is not null`));
  const schemas = new Map<string, Map<string, unknown>>();
  for (const row of rows) {
    if (row.integrationId === null) continue;
    const tools = ReportedServers.parse(row.mcpTools).flatMap((server) => server.tools);
    schemas.set(row.integrationId, new Map(tools.map((tool) => [tool.name, tool.inputSchema])));
  }
  return schemas;
}

export async function ownerNames(tx: Tx): Promise<Map<string, string>> {
  const rows = await tx
    .selectDistinct({
      id: integrations.ownerId,
      name: sql<string | null>`hector_display_name(${integrations.ownerId})`,
    })
    .from(integrations);
  return new Map(rows.flatMap((row) => (row.name === null ? [] : [[row.id, row.name] as const])));
}
