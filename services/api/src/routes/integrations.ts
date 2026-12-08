import { HttpError } from '@hector/core';
import { type Tx, withUser } from '@hector/db';
import {
  describeManifest,
  InstallIntegrationRequest,
  IntegrationDiff,
  IntegrationDiffQuery,
  IntegrationList,
  type IntegrationListItem,
  IntegrationNameParam,
  IntegrationResponse,
  IntegrationVersionList,
  IntegrationVersionParam,
  permissionsOf,
  releaseOf,
  UpdateIntegrationRequest,
} from '@hector/protocol';
import { type Context, Hono } from 'hono';
import { requireSession } from '../auth/require-session';
import type { Deps } from '../deps';
import type { AppEnv, UserContext } from '../http/env';
import { readJson, readQuery } from '../http/validate';
import { diffVersions } from '../integrations/diff';
import {
  applyInstall,
  auditPublish,
  installNameTaken,
  resolveTarget,
  stopIntegrationPod,
} from '../integrations/install';
import {
  deleteInstall,
  deleteIntegration,
  findOwnIntegration,
  findVersion,
  findVisibleIntegrations,
  type IntegrationRow,
  listInstalls,
  listVersions,
  listVisibleIntegrations,
  ownerNames,
  preferOwn,
  setInstallEnabled,
  setPublished,
} from '../integrations/store';
import { defineRoutes } from '../openapi/route-spec';

export const integrationsRouteSpecs = defineRoutes([
  {
    method: 'get',
    path: '/api/v1/integrations',
    operationId: 'integrationsList',
    summary: 'List own, household-published and catalog integrations with installed state',
    tag: 'integrations',
    auth: 'session',
    responses: { 200: { description: 'Integrations', schema: IntegrationList } },
    errors: [401],
  },
  {
    method: 'get',
    path: '/api/v1/integrations/:name/versions',
    operationId: 'integrationsVersions',
    summary: 'List the versions of an integration, newest first',
    tag: 'integrations',
    auth: 'session',
    request: { params: IntegrationNameParam },
    responses: { 200: { description: 'Versions', schema: IntegrationVersionList } },
    errors: [400, 401, 404],
  },
  {
    method: 'get',
    path: '/api/v1/integrations/:name/versions/:id/diff',
    operationId: 'integrationsDiff',
    summary: 'Line diff of a version against another (default: the previous version)',
    tag: 'integrations',
    auth: 'session',
    request: { params: IntegrationVersionParam, query: IntegrationDiffQuery },
    responses: { 200: { description: 'Diff', schema: IntegrationDiff } },
    errors: [400, 401, 404],
  },
  {
    method: 'post',
    path: '/api/v1/integrations/:name/install',
    operationId: 'integrationsInstall',
    summary: 'Install or roll back to a version, resolving a pending install card for it',
    tag: 'integrations',
    auth: 'session',
    request: { params: IntegrationNameParam, body: InstallIntegrationRequest },
    responses: { 200: { description: 'The installed integration', schema: IntegrationResponse } },
    errors: [400, 401, 404, 409],
  },
  {
    method: 'patch',
    path: '/api/v1/integrations/:name',
    operationId: 'integrationsUpdate',
    summary: 'Publish to the household or enable and disable an install',
    tag: 'integrations',
    auth: 'session',
    request: { params: IntegrationNameParam, body: UpdateIntegrationRequest },
    responses: { 200: { description: 'The updated integration', schema: IntegrationResponse } },
    errors: [400, 401, 403, 404],
  },
  {
    method: 'delete',
    path: '/api/v1/integrations/:name',
    operationId: 'integrationsDelete',
    summary: 'Uninstall an integration; deletes it entirely when it is your own',
    tag: 'integrations',
    auth: 'session',
    request: { params: IntegrationNameParam },
    responses: { 204: { description: 'Uninstalled or deleted' } },
    errors: [400, 401, 404],
  },
]);

function sessionUser(c: Context<AppEnv>): UserContext {
  const auth = c.var.auth;
  if (auth === undefined) throw new HttpError(401, 'unauthorized', 'Authentication required');
  return auth;
}

function notFound(): HttpError {
  return new HttpError(404, 'not_found', 'Integration not found');
}

async function listItems(deps: Deps, auth: UserContext, tx: Tx): Promise<IntegrationListItem[]> {
  const installs = new Map((await listInstalls(tx, auth.userId)).map((row) => [row.integration.id, row]));
  const names = await ownerNames(tx);
  const items: IntegrationListItem[] = [];
  for (const integration of await listVisibleIntegrations(tx)) {
    const latest = (await listVersions(tx, integration.id))[0];
    if (latest === undefined) continue;
    const install = installs.get(integration.id);
    items.push({
      name: integration.name,
      source: integration.ownerId === auth.userId ? 'own' : 'household',
      author: (install?.version ?? latest).createdBy,
      ownerId: integration.ownerId,
      ownerName: names.get(integration.ownerId) ?? null,
      published: integration.published,
      latest: { versionId: latest.id, ...releaseOf(latest.manifest) },
      installed:
        install === undefined
          ? null
          : { versionId: install.version.id, ...releaseOf(install.version.manifest), enabled: install.enabled },
    });
  }
  const own = new Set(items.filter((item) => item.source === 'own').map((item) => item.name));
  for (const { manifest } of deps.catalog ?? []) {
    if (own.has(manifest.name)) continue;
    items.push({
      name: manifest.name,
      source: 'catalog',
      author: 'catalog',
      ownerId: null,
      ownerName: null,
      published: false,
      latest: { versionId: null, ...releaseOf(manifest) },
      installed: null,
    });
  }
  return items;
}

async function itemFor(deps: Deps, auth: UserContext, integration: IntegrationRow): Promise<IntegrationListItem> {
  const items = await withUser(deps.db.app, auth, (tx) => listItems(deps, auth, tx));
  const item = items.find(
    (candidate) => candidate.ownerId === integration.ownerId && candidate.name === integration.name,
  );
  if (item === undefined) throw notFound();
  return item;
}

async function visibleOrThrow(deps: Deps, auth: UserContext, name: string): Promise<IntegrationRow> {
  const integration = await withUser(deps.db.app, auth, async (tx) =>
    preferOwn(await findVisibleIntegrations(tx, name), auth.userId),
  );
  if (integration === null) throw notFound();
  return integration;
}

export function integrationsRoutes(deps: Deps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  routes.use('/api/v1/integrations', requireSession(deps));
  routes.use('/api/v1/integrations/*', requireSession(deps));

  routes.get('/api/v1/integrations', async (c) => {
    const auth = sessionUser(c);
    const items = await withUser(deps.db.app, auth, (tx) => listItems(deps, auth, tx));
    return c.json(IntegrationList.parse({ items }));
  });

  routes.get('/api/v1/integrations/:name/versions', async (c) => {
    const auth = sessionUser(c);
    const { name } = IntegrationNameParam.parse(c.req.param());
    const integration = await visibleOrThrow(deps, auth, name);
    const versions = await withUser(deps.db.app, auth, (tx) => listVersions(tx, integration.id));
    const items = versions.map((version) => ({
      id: version.id,
      version: version.version,
      createdBy: version.createdBy,
      createdAt: version.createdAt.toISOString(),
      summary: describeManifest(version.manifest),
      permissions: permissionsOf(version.manifest),
    }));
    return c.json(IntegrationVersionList.parse({ items }));
  });

  routes.get('/api/v1/integrations/:name/versions/:id/diff', async (c) => {
    const auth = sessionUser(c);
    const { name, id } = IntegrationVersionParam.parse(c.req.param());
    const { from } = readQuery(c, IntegrationDiffQuery);
    const integration = await visibleOrThrow(deps, auth, name);
    const { to, base } = await withUser(deps.db.app, auth, async (tx) => {
      const target = await findVersion(tx, integration.id, { id });
      if (target === null) throw notFound();
      if (from !== undefined) return { to: target, base: await findVersion(tx, integration.id, { id: from }) };
      const versions = await listVersions(tx, integration.id);
      const previous = versions[versions.findIndex((version) => version.id === id) + 1];
      return { to: target, base: previous === undefined ? null : await findVersion(tx, integration.id, previous) };
    });
    if (from !== undefined && base === null) throw notFound();
    return c.json(
      IntegrationDiff.parse({ fromVersionId: base?.id ?? null, toVersionId: to.id, files: diffVersions(base, to) }),
    );
  });

  routes.post('/api/v1/integrations/:name/install', async (c) => {
    const auth = sessionUser(c);
    const { name } = IntegrationNameParam.parse(c.req.param());
    const { versionId } = await readJson(c, InstallIntegrationRequest);
    const target = await resolveTarget(deps, auth, name, { id: versionId });
    if (target === null) throw notFound();
    if (await installNameTaken(deps, auth, target)) {
      throw new HttpError(409, 'conflict', 'Another integration with this name is installed');
    }
    await applyInstall(deps, auth, target, { enable: true });
    return c.json(IntegrationResponse.parse({ integration: await itemFor(deps, auth, target.integration) }));
  });

  routes.patch('/api/v1/integrations/:name', async (c) => {
    const auth = sessionUser(c);
    const { name } = IntegrationNameParam.parse(c.req.param());
    const { published, enabled } = await readJson(c, UpdateIntegrationRequest);
    const integration = await visibleOrThrow(deps, auth, name);
    await withUser(deps.db.app, auth, async (tx) => {
      if (published !== undefined && !(await setPublished(tx, auth.userId, integration.id, published))) {
        throw new HttpError(403, 'forbidden', 'Only the owner can publish an integration');
      }
      if (enabled !== undefined && !(await setInstallEnabled(tx, auth.userId, integration.id, enabled))) {
        throw new HttpError(404, 'not_found', 'Integration is not installed');
      }
    });
    if (published !== undefined) await auditPublish(deps, auth, integration.name, published);
    if (enabled === false) await stopIntegrationPod(deps, auth, integration);
    return c.json(IntegrationResponse.parse({ integration: await itemFor(deps, auth, integration) }));
  });

  routes.delete('/api/v1/integrations/:name', async (c) => {
    const auth = sessionUser(c);
    const { name } = IntegrationNameParam.parse(c.req.param());
    const integration = await visibleOrThrow(deps, auth, name);
    await stopIntegrationPod(deps, auth, integration);
    const removed = await withUser(deps.db.app, auth, async (tx) => {
      if ((await findOwnIntegration(tx, auth.userId, name)) !== null) {
        return (await deleteIntegration(tx, auth.userId, integration.id)) ? 'deleted' : null;
      }
      return (await deleteInstall(tx, auth.userId, integration.id)) ? 'uninstalled' : null;
    });
    if (removed === null) throw new HttpError(404, 'not_found', 'Integration is not installed');
    await deps.audit.write({
      action: 'integration.uninstall',
      actorUserId: auth.userId,
      subjectUserId: auth.userId,
      ip: c.var.clientIp,
      userAgent: c.req.header('User-Agent') ?? null,
      data: { name, deleted: removed === 'deleted' },
    });
    return c.body(null, 204);
  });

  return routes;
}
