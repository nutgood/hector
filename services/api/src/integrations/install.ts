import { and, approvals, eq, gt, inboxItems, sql, type Tx, withUser } from '@hector/db';
import {
  addsPermissions,
  describeManifest,
  type IntegrationInstallPayload,
  permissionsOf,
  secretsOf,
  toolsOf,
} from '@hector/protocol';
import type { Deps } from '../deps';
import type { UserContext } from '../http/env';
import { archiveApprovalBlockers } from '../inbox/approvals';
import { deliverNewItem } from '../inbox/dispatch';
import { pendingCutoff } from '../tools/approvals';
import {
  currentInstall,
  ensureOwnIntegration,
  findVersion,
  findVisibleIntegration,
  type InstallRow,
  type IntegrationRow,
  insertVersion,
  upsertInstall,
  type VersionWithFiles,
} from './store';

export interface IntegrationTarget {
  integration: IntegrationRow;
  version: VersionWithFiles;
}

export interface VersionRef {
  id?: string | undefined;
  version?: string | undefined;
}

async function adoptCatalogEntry(deps: Deps, tx: Tx, auth: UserContext, name: string, ref: VersionRef) {
  const entry = deps.catalog?.find((candidate) => candidate.manifest.name === name);
  if (entry === undefined || ref.id !== undefined) return null;
  if (ref.version !== undefined && ref.version !== entry.manifest.version) return null;
  const now = deps.clock.now();
  const integration = await ensureOwnIntegration(tx, auth.userId, name, now);
  await insertVersion(tx, {
    integrationId: integration.id,
    manifest: entry.manifest,
    files: entry.files,
    createdBy: 'user',
    now,
  });
  const version = await findVersion(tx, integration.id, { version: entry.manifest.version });
  return version === null ? null : { integration, version };
}

export async function resolveTarget(
  deps: Deps,
  auth: UserContext,
  name: string,
  ref: VersionRef = {},
): Promise<IntegrationTarget | null> {
  return withUser(deps.db.app, auth, async (tx) => {
    const integration = await findVisibleIntegration(tx, auth.userId, name);
    if (integration === null) return adoptCatalogEntry(deps, tx, auth, name, ref);
    const version = await findVersion(tx, integration.id, ref);
    return version === null ? null : { integration, version };
  });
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
  };
}

export async function installedFor(deps: Deps, auth: UserContext, integrationId: string): Promise<InstallRow | null> {
  return withUser(deps.db.app, auth, (tx) => currentInstall(tx, auth.userId, integrationId));
}

export async function applyInstall(deps: Deps, auth: UserContext, target: IntegrationTarget): Promise<void> {
  const resolved = await withUser(deps.db.app, auth, async (tx) => {
    const now = deps.clock.now();
    await upsertInstall(tx, {
      userId: auth.userId,
      integrationId: target.integration.id,
      versionId: target.version.id,
      now,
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
    return ids;
  });
  await deps.audit.write({
    action: 'integration.install',
    actorUserId: auth.userId,
    subjectUserId: auth.userId,
    data: { name: target.integration.name, version: target.version.version, versionId: target.version.id },
  });
  for (const approvalId of resolved) deps.wsHub.sendToUser(auth.userId, { type: 'approval', approvalId });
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
