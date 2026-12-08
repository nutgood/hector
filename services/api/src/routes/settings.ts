import { HttpError, seal } from '@hector/core';
import { eq, instanceSettings, providers, sql, type Tx, users, withUser } from '@hector/db';
import {
  AdminSettings,
  ToolPolicy,
  UpdateAdminSettingsRequest,
  UpdateUserSettingsRequest,
  UserSettings,
  type WebSearchSettingsInput,
} from '@hector/protocol';
import { Hono } from 'hono';
import { z } from 'zod';
import { requireAdmin, requireSession } from '../auth/require-session';
import type { Deps } from '../deps';
import type { AppEnv, AuthContext } from '../http/env';
import { readJson } from '../http/validate';
import { clearEmbeddings } from '../memory/embed-sweep';
import { defineRoutes } from '../openapi/route-spec';
import { readSetting, StoredWebSearch, writeSetting } from '../settings/instance';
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
    summary: 'Update instance settings; omitted fields keep their value and secrets are write-only',
    tag: 'admin',
    auth: 'admin',
    request: { body: UpdateAdminSettingsRequest },
    responses: { 200: { description: 'Instance settings', schema: AdminSettings } },
    errors: [400, 401, 403],
  },
  {
    method: 'get',
    path: '/api/v1/me/settings',
    operationId: 'meGetSettings',
    summary: 'Get the current user settings',
    tag: 'me',
    auth: 'session',
    responses: { 200: { description: 'User settings', schema: UserSettings } },
    errors: [401],
  },
  {
    method: 'put',
    path: '/api/v1/me/settings',
    operationId: 'mePutSettings',
    summary: 'Update the current user settings',
    tag: 'me',
    auth: 'session',
    request: { body: UpdateUserSettingsRequest },
    responses: { 200: { description: 'User settings', schema: UserSettings } },
    errors: [400, 401],
  },
]);

function requireAuth(c: { var: { auth?: AuthContext } }): AuthContext {
  const auth = c.var.auth;
  if (auth === undefined) throw new HttpError(401, 'unauthorized', 'Authentication required');
  return auth;
}

function invalid(message: string): never {
  throw new HttpError(400, 'validation_failed', message);
}

async function readAdminSettings(tx: Tx): Promise<AdminSettings> {
  const webSearch = await readSetting(tx, 'webSearch', StoredWebSearch);
  return AdminSettings.parse({
    embeddingModel: await readSetting(tx, 'embeddingModel', z.string()),
    webSearch:
      webSearch === null
        ? null
        : {
            provider: webSearch.provider,
            baseUrl: webSearch.baseUrl ?? null,
            hasApiKey: webSearch.apiKeyEnc !== undefined,
          },
    toolPolicy: (await readSetting(tx, 'toolPolicy', ToolPolicy)) ?? {},
  });
}

async function applyEmbeddingModel(deps: Deps, tx: Tx, model: string | null): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('hector.embeddingModel'))`);
  if (model !== null) {
    const ref = splitModelId(model);
    const rows = await tx
      .select({ kind: providers.kind, enabled: providers.enabled, models: providers.models })
      .from(providers)
      .where(eq(providers.id, ref.providerId));
    const provider = rows[0];
    if (!provider?.enabled || provider.kind === 'anthropic' || !provider.models.includes(ref.modelId))
      invalid('Invalid embedding model');
  }
  if ((await readSetting(tx, 'embeddingModel', z.string())) === model) return;
  await clearEmbeddings(deps);
  await writeSetting(tx, 'embeddingModel', model, deps.clock.now());
}

async function storedWebSearch(deps: Deps, tx: Tx, input: WebSearchSettingsInput): Promise<StoredWebSearch> {
  if (input.provider === 'searxng') {
    if (input.baseUrl === undefined) invalid('searxng needs a baseUrl');
    return { provider: 'searxng', baseUrl: input.baseUrl };
  }
  if (input.apiKey !== undefined) {
    const sealed = await seal(input.apiKey, deps.secretKey);
    return { provider: input.provider, apiKeyEnc: Buffer.from(sealed).toString('base64') };
  }
  const current = await readSetting(tx, 'webSearch', StoredWebSearch);
  if (current?.provider !== input.provider || current.apiKeyEnc === undefined)
    invalid(`${input.provider} needs an apiKey`);
  return { provider: input.provider, apiKeyEnc: current.apiKeyEnc };
}

export function settingsRoutes(deps: Deps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  routes.use('/api/v1/admin/settings', requireAdmin(deps));
  routes.use('/api/v1/me/settings', requireSession(deps));

  routes.get('/api/v1/admin/settings', async (c) => {
    const auth = requireAuth(c);
    return c.json(await withUser(deps.db.app, auth, readAdminSettings));
  });

  routes.put('/api/v1/admin/settings', async (c) => {
    const auth = requireAuth(c);
    const body = await readJson(c, UpdateAdminSettingsRequest);
    const settings = await withUser(deps.db.app, auth, async (tx) => {
      if (body.embeddingModel !== undefined) await applyEmbeddingModel(deps, tx, body.embeddingModel);
      if (body.webSearch === null) {
        await tx.delete(instanceSettings).where(eq(instanceSettings.key, 'webSearch'));
      } else if (body.webSearch !== undefined) {
        await writeSetting(tx, 'webSearch', await storedWebSearch(deps, tx, body.webSearch), deps.clock.now());
      }
      if (body.toolPolicy !== undefined) await writeSetting(tx, 'toolPolicy', body.toolPolicy, deps.clock.now());
      return readAdminSettings(tx);
    });
    return c.json(settings);
  });

  routes.get('/api/v1/me/settings', async (c) => {
    const auth = requireAuth(c);
    const settings = await withUser(deps.db.app, auth, (tx) => readUserSettings(tx, auth.userId));
    return c.json(UserSettings.parse({ bypassApprovals: settings.bypassApprovals === true }));
  });

  routes.put('/api/v1/me/settings', async (c) => {
    const auth = requireAuth(c);
    const body = await readJson(c, UpdateUserSettingsRequest);
    await withUser(deps.db.app, auth, async (tx) => {
      const settings = await readUserSettings(tx, auth.userId);
      await tx
        .update(users)
        .set({ settings: { ...settings, bypassApprovals: body.bypassApprovals } })
        .where(eq(users.id, auth.userId));
    });
    return c.json(UserSettings.parse(body));
  });

  return routes;
}

export async function readUserSettings(tx: Tx, userId: string): Promise<Record<string, unknown>> {
  const rows = await tx.select({ settings: users.settings }).from(users).where(eq(users.id, userId)).limit(1);
  const row = rows[0];
  if (row === undefined) throw new HttpError(404, 'not_found', 'User not found');
  return row.settings;
}
