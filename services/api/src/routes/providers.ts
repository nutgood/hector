import { HttpError, seal } from '@hector/core';
import { and, asc, eq, isNotNull, providers, withUser } from '@hector/db';
import {
  CreateProviderRequest,
  IdParam,
  type Provider,
  type ProviderKind,
  ProviderList,
  ProviderResponse,
  UpdateProviderRequest,
} from '@hector/protocol';
import { Hono } from 'hono';
import { requireAdmin } from '../auth/require-session';
import type { Deps } from '../deps';
import type { AppEnv, AuthContext } from '../http/env';
import { readJson } from '../http/validate';
import { defineRoutes } from '../openapi/route-spec';

export const providersRouteSpecs = defineRoutes([
  {
    method: 'get',
    path: '/api/v1/admin/providers',
    operationId: 'adminListProviders',
    summary: 'List model providers',
    tag: 'admin',
    auth: 'admin',
    responses: { 200: { description: 'Providers', schema: ProviderList } },
    errors: [401, 403],
  },
  {
    method: 'post',
    path: '/api/v1/admin/providers',
    operationId: 'adminCreateProvider',
    summary: 'Create a model provider',
    tag: 'admin',
    auth: 'admin',
    request: { body: CreateProviderRequest },
    responses: { 201: { description: 'The created provider', schema: ProviderResponse } },
    errors: [400, 401, 403],
  },
  {
    method: 'patch',
    path: '/api/v1/admin/providers/:id',
    operationId: 'adminUpdateProvider',
    summary: 'Update a model provider',
    tag: 'admin',
    auth: 'admin',
    request: { params: IdParam, body: UpdateProviderRequest },
    responses: { 200: { description: 'The updated provider', schema: ProviderResponse } },
    errors: [400, 401, 403, 404],
  },
  {
    method: 'delete',
    path: '/api/v1/admin/providers/:id',
    operationId: 'adminDeleteProvider',
    summary: 'Delete a model provider',
    tag: 'admin',
    auth: 'admin',
    request: { params: IdParam },
    responses: { 204: { description: 'Provider deleted' } },
    errors: [401, 403, 404],
  },
]);

const providerColumns = {
  id: providers.id,
  name: providers.name,
  kind: providers.kind,
  baseUrl: providers.baseUrl,
  models: providers.models,
  enabled: providers.enabled,
  createdAt: providers.createdAt,
};

interface ProviderRow {
  id: string;
  name: string;
  kind: string;
  baseUrl: string | null;
  models: string[];
  enabled: boolean;
  createdAt: Date;
}

type ProviderPatch = Partial<
  Pick<typeof providers.$inferInsert, 'name' | 'kind' | 'baseUrl' | 'models' | 'enabled' | 'apiKeyEnc'>
>;

function mapKind(value: string): ProviderKind {
  if (value === 'openai_compatible' || value === 'openai' || value === 'anthropic') {
    return value;
  }
  throw new HttpError(500, 'internal', 'Unexpected provider kind');
}

function mapProvider(row: ProviderRow, hasApiKey: boolean): Provider {
  return {
    id: row.id,
    name: row.name,
    kind: mapKind(row.kind),
    baseUrl: row.baseUrl,
    models: row.models,
    enabled: row.enabled,
    hasApiKey,
    createdAt: row.createdAt.toISOString(),
  };
}

async function idsWithStoredKeys(deps: Deps): Promise<Set<string>> {
  const rows = await deps.db.auth.select({ id: providers.id }).from(providers).where(isNotNull(providers.apiKeyEnc));
  return new Set(rows.map((row) => row.id));
}

async function selectProvider(deps: Deps, auth: AuthContext, id: string): Promise<ProviderRow> {
  const rows = await withUser(deps.db.app, { userId: auth.userId, role: auth.role }, (tx) =>
    tx.select(providerColumns).from(providers).where(eq(providers.id, id)).limit(1),
  );
  const row = rows[0];
  if (row === undefined) {
    throw new HttpError(404, 'not_found', 'Provider not found');
  }
  return row;
}

async function hasStoredKey(deps: Deps, id: string): Promise<boolean> {
  const rows = await deps.db.auth
    .select({ id: providers.id })
    .from(providers)
    .where(and(eq(providers.id, id), isNotNull(providers.apiKeyEnc)))
    .limit(1);
  return rows.length > 0;
}

function assertBaseUrlRule(kind: string, baseUrl: string | null): void {
  if ((kind === 'openai_compatible') !== (baseUrl !== null)) {
    throw new HttpError(
      400,
      'validation_failed',
      'baseUrl is required for openai_compatible and must be absent for other kinds',
    );
  }
}

export function providersRoutes(deps: Deps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.use('/api/v1/admin/providers', requireAdmin(deps));
  routes.use('/api/v1/admin/providers/*', requireAdmin(deps));

  routes.get('/api/v1/admin/providers', async (c) => {
    const auth = c.var.auth;
    if (auth === undefined) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }
    const rows = await withUser(deps.db.app, { userId: auth.userId, role: auth.role }, (tx) =>
      tx.select(providerColumns).from(providers).orderBy(asc(providers.createdAt)),
    );
    const withKeys = await idsWithStoredKeys(deps);
    return c.json(ProviderList.parse({ items: rows.map((row) => mapProvider(row, withKeys.has(row.id))) }));
  });

  routes.post('/api/v1/admin/providers', async (c) => {
    const auth = c.var.auth;
    if (auth === undefined) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }
    const body = await readJson(c, CreateProviderRequest);
    const baseUrl = body.baseUrl ?? null;
    assertBaseUrlRule(body.kind, baseUrl);
    const apiKeyEnc = body.apiKey === undefined ? null : await seal(body.apiKey, deps.secretKey);
    const rows = await withUser(deps.db.app, { userId: auth.userId, role: auth.role }, (tx) =>
      tx
        .insert(providers)
        .values({
          name: body.name,
          kind: body.kind,
          baseUrl,
          apiKeyEnc,
          models: body.models,
          enabled: body.enabled,
        })
        .returning(providerColumns),
    );
    const row = rows[0];
    if (row === undefined) {
      throw new HttpError(500, 'internal', 'Provider insert returned no row');
    }
    await deps.audit.write({
      action: 'provider.created',
      actorUserId: auth.userId,
      ip: c.var.clientIp,
      userAgent: c.req.header('User-Agent') ?? null,
      data: { providerId: row.id, kind: row.kind, enabled: row.enabled },
    });
    return c.json(ProviderResponse.parse({ provider: mapProvider(row, apiKeyEnc !== null) }), 201);
  });

  routes.patch('/api/v1/admin/providers/:id', async (c) => {
    const auth = c.var.auth;
    if (auth === undefined) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }
    const { id } = IdParam.parse(c.req.param());
    const body = await readJson(c, UpdateProviderRequest);
    const current = await selectProvider(deps, auth, id);
    const effectiveBaseUrl = body.baseUrl === undefined ? current.baseUrl : body.baseUrl;
    assertBaseUrlRule(body.kind ?? current.kind, effectiveBaseUrl);
    const patch: ProviderPatch = {};
    if (body.name !== undefined) {
      patch.name = body.name;
    }
    if (body.kind !== undefined) {
      patch.kind = body.kind;
    }
    if (body.baseUrl !== undefined) {
      patch.baseUrl = body.baseUrl;
    }
    if (body.models !== undefined) {
      patch.models = body.models;
    }
    if (body.enabled !== undefined) {
      patch.enabled = body.enabled;
    }
    if (body.apiKey !== undefined) {
      patch.apiKeyEnc = body.apiKey === null ? null : await seal(body.apiKey, deps.secretKey);
    }
    const hasApiKey = patch.apiKeyEnc === undefined ? await hasStoredKey(deps, id) : patch.apiKeyEnc !== null;
    if (Object.keys(patch).length === 0) {
      return c.json(ProviderResponse.parse({ provider: mapProvider(current, hasApiKey) }));
    }
    const rows = await withUser(deps.db.app, { userId: auth.userId, role: auth.role }, (tx) =>
      tx.update(providers).set(patch).where(eq(providers.id, id)).returning(providerColumns),
    );
    const row = rows[0];
    if (row === undefined) {
      throw new HttpError(404, 'not_found', 'Provider not found');
    }
    await deps.audit.write({
      action: 'provider.updated',
      actorUserId: auth.userId,
      ip: c.var.clientIp,
      userAgent: c.req.header('User-Agent') ?? null,
      data: { providerId: id },
    });
    return c.json(ProviderResponse.parse({ provider: mapProvider(row, hasApiKey) }));
  });

  routes.delete('/api/v1/admin/providers/:id', async (c) => {
    const auth = c.var.auth;
    if (auth === undefined) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }
    const { id } = IdParam.parse(c.req.param());
    const deleted = await withUser(deps.db.app, { userId: auth.userId, role: auth.role }, (tx) =>
      tx.delete(providers).where(eq(providers.id, id)).returning({ id: providers.id }),
    );
    if (deleted.length === 0) {
      throw new HttpError(404, 'not_found', 'Provider not found');
    }
    await deps.audit.write({
      action: 'provider.deleted',
      actorUserId: auth.userId,
      ip: c.var.clientIp,
      userAgent: c.req.header('User-Agent') ?? null,
      data: { providerId: id },
    });
    return c.body(null, 204);
  });

  return routes;
}
