import { HttpError } from '@hector/core';
import { asc, eq, providers, type Tx, users, withUser } from '@hector/db';
import { type Model, ModelChain, ModelChainRequest, ModelList } from '@hector/protocol';
import { Hono } from 'hono';
import { requireSession } from '../auth/require-session';
import { resolveChain } from '../chat/chain';
import type { Deps } from '../deps';
import type { AppEnv } from '../http/env';
import { readJson } from '../http/validate';
import { defineRoutes } from '../openapi/route-spec';
import { readDefaultModelChain } from '../settings/instance';

export const modelsRouteSpecs = defineRoutes([
  {
    method: 'get',
    path: '/api/v1/models',
    operationId: 'modelsList',
    summary: 'List the models of the enabled providers',
    tag: 'chat',
    auth: 'session',
    responses: { 200: { description: 'Models', schema: ModelList } },
    errors: [401],
  },
  {
    method: 'get',
    path: '/api/v1/me/model-chain',
    operationId: 'meGetModelChain',
    summary: 'Get the current user model chain',
    tag: 'me',
    auth: 'session',
    responses: { 200: { description: 'The model chain', schema: ModelChain } },
    errors: [401],
  },
  {
    method: 'put',
    path: '/api/v1/me/model-chain',
    operationId: 'meSetModelChain',
    summary: 'Set the current user model chain',
    tag: 'me',
    auth: 'session',
    request: { body: ModelChainRequest },
    responses: { 200: { description: 'The stored model chain', schema: ModelChain } },
    errors: [400, 401, 404],
  },
]);

const modelIdSeparator = '/';
const providerIdLength = 36;

export function splitModelId(entry: string): { providerId: string; modelId: string } {
  return {
    providerId: entry.slice(0, providerIdLength),
    modelId: entry.slice(providerIdLength + modelIdSeparator.length),
  };
}

export function chainFromSettings(settings: Record<string, unknown>): string[] {
  const raw = settings.modelChain;
  if (Array.isArray(raw) && raw.every((item) => typeof item === 'string')) {
    return raw;
  }
  return [];
}

export function modelsRoutes(deps: Deps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.use('/api/v1/models', requireSession(deps));
  routes.use('/api/v1/me/model-chain', requireSession(deps));

  routes.get('/api/v1/models', async (c) => {
    const auth = c.var.auth;
    if (auth === undefined) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }
    const { rows, instanceDefault } = await withUser(
      deps.db.app,
      { userId: auth.userId, role: auth.role },
      async (tx) => ({
        rows: await tx
          .select({ id: providers.id, name: providers.name, models: providers.models, runnerId: providers.runnerId })
          .from(providers)
          .where(eq(providers.enabled, true))
          .orderBy(asc(providers.createdAt)),
        instanceDefault: await readDefaultModelChain(tx),
      }),
    );
    const items: Model[] = rows.flatMap((row) =>
      row.models.map((modelId) => ({
        id: `${row.id}${modelIdSeparator}${modelId}`,
        providerName: row.name,
        modelId,
      })),
    );
    const defaultChain = resolveChain(null, [], instanceDefault, new Map(rows.map((row) => [row.id, row]))).map(
      (ref) => `${ref.providerId}${modelIdSeparator}${ref.modelId}`,
    );
    return c.json(ModelList.parse({ items, defaultChain }));
  });

  routes.get('/api/v1/me/model-chain', async (c) => {
    const auth = c.var.auth;
    if (auth === undefined) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }
    const chain = await withUser(deps.db.app, { userId: auth.userId, role: auth.role }, async (tx) => {
      const rows = await tx.select({ settings: users.settings }).from(users).where(eq(users.id, auth.userId)).limit(1);
      const row = rows[0];
      if (row === undefined) {
        throw new HttpError(404, 'not_found', 'User not found');
      }
      return chainFromSettings(row.settings);
    });
    return c.json(ModelChain.parse({ chain }));
  });

  routes.put('/api/v1/me/model-chain', async (c) => {
    const auth = c.var.auth;
    if (auth === undefined) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }
    const body = await readJson(c, ModelChainRequest);
    await withUser(deps.db.app, { userId: auth.userId, role: auth.role }, async (tx) => {
      await assertChainEnabled(tx, body.chain);
      const rows = await tx.select({ settings: users.settings }).from(users).where(eq(users.id, auth.userId)).limit(1);
      const row = rows[0];
      if (row === undefined) {
        throw new HttpError(404, 'not_found', 'User not found');
      }
      await tx
        .update(users)
        .set({ settings: { ...row.settings, modelChain: body.chain } })
        .where(eq(users.id, auth.userId));
    });
    return c.json(ModelChain.parse({ chain: body.chain }));
  });

  return routes;
}

export async function assertChainEnabled(tx: Tx, chain: string[]): Promise<void> {
  const enabled = await tx
    .select({ id: providers.id, models: providers.models })
    .from(providers)
    .where(eq(providers.enabled, true));
  const modelsByProvider = new Map(enabled.map((row) => [row.id, new Set(row.models)]));
  for (const entry of chain) {
    const { providerId, modelId } = splitModelId(entry);
    const models = modelsByProvider.get(providerId);
    if (models === undefined || !models.has(modelId)) {
      throw new HttpError(400, 'validation_failed', `Model ${entry} is not from an enabled provider`);
    }
  }
}
