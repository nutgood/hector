import { and, approvals, eq, gt, inboxItems, sql, type Tx, withUser } from '@hector/db';
import {
  addsPermissions,
  describeManifest,
  type IntegrationInstallPayload,
  type IntegrationManifest,
  type IntegrationSourceKind,
  type OAuthProvider,
  permissionsOf,
  secretsOf,
  toolsOf,
} from '@hector/protocol';
import type { Deps } from '../deps';
import type { UserContext } from '../http/env';
import { archiveApprovalBlockers } from '../inbox/approvals';
import { deliverNewItem } from '../inbox/dispatch';
import { pendingCutoff } from '../tools/approvals';
import type { CatalogEntry } from './catalog';
import {
  currentInstall,
  ensureOwnIntegration,
  findVersion,
  findVisibleIntegrations,
  type InstallRow,
  type IntegrationRow,
  insertVersion,
  listInstalls,
  listVersions,
  upsertInstall,
  type VersionWithFiles,
} from './store';

export interface IntegrationTarget {
  integration: IntegrationRow;
  version: VersionWithFiles;
  source: IntegrationSourceKind;
}

export interface VersionRef {
  id?: string | undefined;
  version?: string | undefined;
}

function sourceOf(integration: IntegrationRow, userId: string): 'own' | 'household' {
  return integration.ownerId === userId ? 'own' : 'household';
}

function catalogEntry(deps: Deps, name: string): CatalogEntry | undefined {
  return deps.catalog?.find((candidate) => candidate.manifest.name === name);
}

async function adoptCatalogEntry(
  deps: Deps,
  tx: Tx,
  auth: UserContext,
  entry: CatalogEntry,
  ref: VersionRef,
): Promise<IntegrationTarget | null> {
  if (ref.version !== undefined && ref.version !== entry.manifest.version) return null;
  const now = deps.clock.now();
  const integration = await ensureOwnIntegration(tx, auth.userId, entry.manifest.name, now);
  await insertVersion(tx, {
    integrationId: integration.id,
    manifest: entry.manifest,
    files: entry.files,
    createdBy: 'user',
    now,
  });
  const version = await findVersion(tx, integration.id, { version: entry.manifest.version });
  return version === null ? null : { integration, version, source: 'catalog' };
}

async function withVersion(
  tx: Tx,
  integration: IntegrationRow,
  ref: VersionRef,
  source: IntegrationSourceKind,
): Promise<IntegrationTarget | null> {
  const version = await findVersion(tx, integration.id, ref);
  return version === null ? null : { integration, version, source };
}

async function targetByVersionId(
  tx: Tx,
  userId: string,
  rows: readonly IntegrationRow[],
  id: string,
): Promise<IntegrationTarget | null> {
  for (const integration of rows) {
    const target = await withVersion(tx, integration, { id }, sourceOf(integration, userId));
    if (target !== null) return target;
  }
  return null;
}

export async function resolveTarget(
  deps: Deps,
  auth: UserContext,
  name: string,
  ref: VersionRef = {},
  source?: IntegrationSourceKind,
): Promise<IntegrationTarget | null> {
  return withUser(deps.db.app, auth, async (tx) => {
    const rows = await findVisibleIntegrations(tx, name);
    if (ref.id !== undefined) return targetByVersionId(tx, auth.userId, rows, ref.id);
    const own = rows.find((row) => row.ownerId === auth.userId);
    const household = rows.find((row) => row.ownerId !== auth.userId);
    const entry = catalogEntry(deps, name);
    const pick = source ?? (own !== undefined ? 'own' : entry !== undefined ? 'catalog' : 'household');
    if (pick === 'own') return own === undefined ? null : withVersion(tx, own, ref, 'own');
    if (pick === 'catalog') return entry === undefined ? null : adoptCatalogEntry(deps, tx, auth, entry, ref);
    return household === undefined ? null : withVersion(tx, household, ref, 'household');
  });
}

async function latestManifest(tx: Tx, integration: IntegrationRow | undefined): Promise<IntegrationManifest | null> {
  if (integration === undefined) return null;
  return (await listVersions(tx, integration.id))[0]?.manifest ?? null;
}

export async function manifestOAuthProvider(
  deps: Deps,
  auth: UserContext,
  integrationName: string,
  secretName: string,
): Promise<OAuthProvider | null> {
  const manifest = await withUser(deps.db.app, auth, async (tx) => {
    const installed = (await listInstalls(tx, auth.userId)).find((row) => row.integration.name === integrationName);
    if (installed !== undefined) return installed.version.manifest;
    const rows = await findVisibleIntegrations(tx, integrationName);
    const own = await latestManifest(
      tx,
      rows.find((row) => row.ownerId === auth.userId),
    );
    if (own !== null) return own;
    const entry = catalogEntry(deps, integrationName);
    if (entry !== undefined) return entry.manifest;
    return latestManifest(
      tx,
      rows.find((row) => row.ownerId !== auth.userId),
    );
  });
  const declared = manifest?.secrets.filter((secret) => secret.oauth !== undefined) ?? [];
  return (declared.find((secret) => secret.name === secretName) ?? declared[0])?.oauth ?? null;
}

export function installPayload(target: IntegrationTarget, installed: InstallRow | null): IntegrationInstallPayload {
  const { manifest } = target.version;
  const permissions = permissionsOf(manifest);
  return {
    integrationId: target.integration.id,
    versionId: target.version.id,
    name: target.integration.name,
    version: target.version.version,
    description: manifest.description,
    summary: describeManifest(manifest),
    tools: toolsOf(manifest),
    secrets: secretsOf(manifest),
    permissions,
    addsPermissions: addsPermissions(
      installed === null ? null : permissionsOf(installed.version.manifest),
      permissions,
    ),
    source: target.source,
    ownerName: target.source === 'catalog' ? null : target.integration.ownerName,
  };
}

export async function installedFor(deps: Deps, auth: UserContext, integrationId: string): Promise<InstallRow | null> {
  return withUser(deps.db.app, auth, (tx) => currentInstall(tx, auth.userId, integrationId));
}

export async function installNameTaken(deps: Deps, auth: UserContext, target: IntegrationTarget): Promise<boolean> {
  const installs = await withUser(deps.db.app, auth, (tx) => listInstalls(tx, auth.userId));
  return installs.some(
    (row) => row.integration.name === target.integration.name && row.integration.id !== target.integration.id,
  );
}

export async function applyInstall(
  deps: Deps,
  auth: UserContext,
  target: IntegrationTarget,
  options: { enable: boolean },
): Promise<void> {
  const { resolved, versionChanged } = await withUser(deps.db.app, auth, async (tx) => {
    const now = deps.clock.now();
    const previous = await currentInstall(tx, auth.userId, target.integration.id);
    await upsertInstall(tx, {
      userId: auth.userId,
      integrationId: target.integration.id,
      versionId: target.version.id,
      now,
      enable: options.enable,
    });
    const rows = await tx
      .update(approvals)
      .set({ status: 'approved', decidedAt: now })
      .where(
        and(
          eq(approvals.status, 'pending'),
          gt(approvals.createdAt, pendingCutoff(deps)),
          eq(approvals.kind, 'install'),
          sql`${approvals.payload}->>'versionId' = ${target.version.id}`,
        ),
      )
      .returning({ id: approvals.id });
    const ids = rows.map((row) => row.id);
    await archiveApprovalBlockers(tx, ids, now);
    return { resolved: ids, versionChanged: previous?.version.id !== target.version.id };
  });
  await deps.audit.write({
    action: 'integration.install',
    actorUserId: auth.userId,
    subjectUserId: auth.userId,
    data: { name: target.integration.name, version: target.version.version, versionId: target.version.id },
  });
  if (versionChanged) await stopIntegrationPod(deps, auth, target.integration);
  for (const approvalId of resolved) deps.wsHub.sendToUser(auth.userId, { type: 'approval', approvalId });
}

export async function stopIntegrationPod(deps: Deps, auth: UserContext, integration: IntegrationRow): Promise<void> {
  await deps.integrationPods?.stop({ userId: auth.userId, integrationId: integration.id, name: integration.name });
}

export async function auditPublish(deps: Deps, auth: UserContext, name: string, published: boolean): Promise<void> {
  await deps.audit.write({
    action: 'integration.publish',
    actorUserId: auth.userId,
    subjectUserId: auth.userId,
    data: { name, published },
  });
}

export async function postUpdateNotice(deps: Deps, auth: UserContext, target: IntegrationTarget): Promise<void> {
  const itemId = await withUser(deps.db.app, auth, async (tx) => {
    const rows = await tx
      .insert(inboxItems)
      .values({
        userId: auth.userId,
        kind: 'system',
        priority: 'normal',
        title: `Updated ${target.integration.name} to ${target.version.version}`,
        createdAt: deps.clock.now(),
      })
      .returning({ id: inboxItems.id });
    return rows[0]?.id;
  });
  if (itemId !== undefined) await deliverNewItem(deps, auth, itemId);
}
