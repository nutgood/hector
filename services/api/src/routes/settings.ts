import { HttpError } from '@hector/core';
import { eq, instanceSettings, providers, sql, withUser } from '@hector/db';
import { AdminSettings } from '@hector/protocol';
import { Hono } from 'hono';
import { requireAdmin } from '../auth/require-session';
import type { Deps } from '../deps';
import type { AppEnv } from '../http/env';
import { readJson } from '../http/validate';
import { clearEmbeddings } from '../memory/embed-sweep';
import { defineRoutes } from '../openapi/route-spec';
import { splitModelId } from './models';

export const settingsRouteSpecs = defineRoutes([
  {
    method: 'get',
    path: '/api/v1/admin/settings',
    operationId: 'adminGetSettings',
    summary: 'Get instance settings',
    tag: 'admin',
    auth: 'admin',
    responses: { 200: { description: 'Instance settings', schema: AdminSettings } },
    errors: [401, 403],
  },
  {
    method: 'put',
    path: '/api/v1/admin/settings',
    operationId: 'adminPutSettings',
    summary: 'Update instance settings',
    tag: 'admin',
    auth: 'admin',
    request: { body: AdminSettings },
    responses: { 200: { description: 'Instance settings', schema: AdminSettings } },
    errors: [400, 401, 403],
  },
]);

export function settingsRoutes(deps: Deps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  routes.use('/api/v1/admin/settings', requireAdmin(deps));
  routes.get('/api/v1/admin/settings', async (c) => {
    const auth = c.var.auth;
    if (!auth) throw new HttpError(401, 'unauthorized', 'Authentication required');
    const rows = await withUser(deps.db.app, auth, (tx) =>
      tx.select().from(instanceSettings).where(eq(instanceSettings.key, 'embeddingModel')),
    );
    return c.json(AdminSettings.parse({ embeddingModel: rows[0]?.value ?? null }));
  });
  routes.put('/api/v1/admin/settings', async (c) => {
    const auth = c.var.auth;
    if (!auth) throw new HttpError(401, 'unauthorized', 'Authentication required');
    const body = await readJson(c, AdminSettings);
    await withUser(deps.db.app, auth, async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('hector.embeddingModel'))`);
      if (body.embeddingModel !== null) {
        const ref = splitModelId(body.embeddingModel);
        const rows = await tx
          .select({ kind: providers.kind, enabled: providers.enabled, models: providers.models })
          .from(providers)
          .where(eq(providers.id, ref.providerId));
        const provider = rows[0];
        if (!provider?.enabled || provider.kind === 'anthropic' || !provider.models.includes(ref.modelId))
          throw new HttpError(400, 'validation_failed', 'Invalid embedding model');
      }
      const current = await tx.select().from(instanceSettings).where(eq(instanceSettings.key, 'embeddingModel'));
      if ((current[0]?.value ?? null) === body.embeddingModel) return;
      await clearEmbeddings(deps);
      await tx
        .insert(instanceSettings)
        .values({ key: 'embeddingModel', value: body.embeddingModel, updatedAt: deps.clock.now() })
        .onConflictDoUpdate({
          target: instanceSettings.key,
          set: { value: body.embeddingModel, updatedAt: deps.clock.now() },
        });
    });
    return c.json(body);
  });
  return routes;
}
