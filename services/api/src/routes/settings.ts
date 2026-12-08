import { HttpError, seal } from '@hector/core';
import { eq, instanceSettings, providers, sql, type Tx, users, withUser } from '@hector/db';
import {
  AdminSettings,
  type McpServerInput,
  type PursuitSettings,
  type PursuitSettingsInput,
  ToolPolicy,
  UpdateAdminSettingsRequest,
  UpdateUserSettingsRequest,
  UserSettings,
  type WebSearchSettingsInput,
} from '@hector/protocol';
import { type Context, Hono } from 'hono';
import { z } from 'zod';
import { stopRunningPursuits } from '../admin/store';
import { requireAdmin, requireSession } from '../auth/require-session';
import type { Deps } from '../deps';
import type { AppEnv, AuthContext } from '../http/env';
import { readJson } from '../http/validate';
import { syncHeartbeat } from '../inbox/jobs';
import { mergeNotificationSettings, notificationSettingsFrom } from '../inbox/settings';
import { clearEmbeddings } from '../memory/embed-sweep';
import { defineRoutes } from '../openapi/route-spec';
import {
  assertOwnPersonalRunner,
  mergePursuitSettings,
  type PursuitInstanceSettings,
  pursuitSettingKeys,
  pursuitSettingsFrom,
  readPursuitInstanceSettings,
} from '../pursuits/settings';
import {
  DEFAULT_MODEL_CHAIN_KEY,
  readDefaultModelChain,
  readSetting,
  type StoredMcpServer,
  StoredMcpServers,
  StoredWebSearch,
  sealHeaders,
  TrustedMcpServers,
  writeSetting,
} from '../settings/instance';
import { assertChainEnabled, splitModelId } from './models';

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
    mcpServers: ((await readSetting(tx, 'mcpServers', StoredMcpServers)) ?? []).map((server) => ({
      name: server.name,
      url: server.url,
      allowPrivate: server.allowPrivate,
      hasHeaders: server.headersEnc !== undefined,
    })),
    trustedMcpServers: (await readSetting(tx, 'trustedMcpServers', TrustedMcpServers)) ?? [],
    defaultModelChain: await readDefaultModelChain(tx),
    ...(await readPursuitInstanceSettings(tx)),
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

async function storedMcpServers(deps: Deps, tx: Tx, input: McpServerInput[]): Promise<StoredMcpServer[]> {
  const current = (await readSetting(tx, 'mcpServers', StoredMcpServers)) ?? [];
  return Promise.all(
    input.map(async (server) => {
      const previous = current.find((item) => item.name === server.name && item.url === server.url);
      const headersEnc =
        server.headers === undefined
          ? previous?.headersEnc
          : Object.keys(server.headers).length === 0
            ? undefined
            : await sealHeaders(server.headers, deps.secretKey);
      return {
        name: server.name,
        url: server.url,
        allowPrivate: server.allowPrivate ?? false,
        ...(headersEnc === undefined ? {} : { headersEnc }),
      };
    }),
  );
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
    let wasPaused = false;
    const settings = await withUser(deps.db.app, auth, async (tx) => {
      wasPaused = (await readPursuitInstanceSettings(tx)).pursuitsPaused;
      if (body.embeddingModel !== undefined) await applyEmbeddingModel(deps, tx, body.embeddingModel);
      if (body.webSearch === null) {
        await tx.delete(instanceSettings).where(eq(instanceSettings.key, 'webSearch'));
      } else if (body.webSearch !== undefined) {
        await writeSetting(tx, 'webSearch', await storedWebSearch(deps, tx, body.webSearch), deps.clock.now());
      }
      if (body.toolPolicy !== undefined) await writeSetting(tx, 'toolPolicy', body.toolPolicy, deps.clock.now());
      if (body.mcpServers !== undefined) {
        await writeSetting(tx, 'mcpServers', await storedMcpServers(deps, tx, body.mcpServers), deps.clock.now());
      }
      if (body.trustedMcpServers !== undefined) {
        await writeSetting(tx, 'trustedMcpServers', [...new Set(body.trustedMcpServers)], deps.clock.now());
      }
      if (body.defaultModelChain !== undefined) {
        await assertChainEnabled(tx, body.defaultModelChain);
        await writeSetting(tx, DEFAULT_MODEL_CHAIN_KEY, body.defaultModelChain, deps.clock.now());
      }
      for (const field of ['pursuitsPaused', 'maxSteps', 'maxMinutes'] as const) {
        const value = body[field];
        if (value !== undefined) await writeSetting(tx, pursuitSettingKeys[field], value, deps.clock.now());
      }
      return readAdminSettings(tx);
    });
    if (settings.pursuitsPaused !== wasPaused) await applyPursuitsPause(deps, c, auth, settings.pursuitsPaused);
    return c.json(settings);
  });

  routes.get('/api/v1/me/settings', async (c) => {
    const auth = requireAuth(c);
    const settings = await withUser(deps.db.app, auth, async (tx) =>
      toUserSettings(await readUserSettings(tx, auth.userId), await readPursuitInstanceSettings(tx)),
    );
    return c.json(settings);
  });

  routes.put('/api/v1/me/settings', async (c) => {
    const auth = requireAuth(c);
    const body = await readJson(c, UpdateUserSettingsRequest);
    const saved = await withUser(deps.db.app, auth, async (tx) => {
      const current = await readUserSettings(tx, auth.userId);
      const next = { ...current };
      if (body.bypassApprovals !== undefined) next.bypassApprovals = body.bypassApprovals;
      if (body.pursuits !== undefined)
        next.pursuits = await validPursuitSettings(tx, auth.userId, current, body.pursuits);
      if (body.notifications !== undefined) {
        const previous = notificationSettingsFrom(current);
        const notifications = mergeNotificationSettings(previous, body.notifications);
        next.notifications = notifications;
        if (notifications.heartbeatHours !== previous.heartbeatHours) {
          await syncHeartbeat(tx, auth.userId, notifications.heartbeatHours, deps.clock.now());
        }
      }
      await tx.update(users).set({ settings: next }).where(eq(users.id, auth.userId));
      return toUserSettings(next, await readPursuitInstanceSettings(tx));
    });
    return c.json(saved);
  });

  return routes;
}

function toUserSettings(settings: Record<string, unknown>, instance: PursuitInstanceSettings): UserSettings {
  return UserSettings.parse({
    bypassApprovals: settings.bypassApprovals === true,
    notifications: notificationSettingsFrom(settings),
    pursuits: pursuitSettingsFrom(settings),
    pursuitsPaused: instance.pursuitsPaused,
  });
}

async function validPursuitSettings(
  tx: Tx,
  userId: string,
  current: Record<string, unknown>,
  input: PursuitSettingsInput,
): Promise<PursuitSettings> {
  if (input.pursuitRunner !== undefined && input.pursuitRunner !== 'sandbox') {
    await assertOwnPersonalRunner(tx, userId, input.pursuitRunner);
  }
  if (input.pursuitModel !== undefined && input.pursuitModel !== null) await assertChainEnabled(tx, input.pursuitModel);
  return mergePursuitSettings(pursuitSettingsFrom(current), input);
}

async function applyPursuitsPause(deps: Deps, c: Context<AppEnv>, auth: AuthContext, paused: boolean): Promise<void> {
  const stops = paused ? await stopRunningPursuits(deps.db.auth, deps.clock.now()) : undefined;
  await deps.audit.write({
    action: paused ? 'pursuits.pause' : 'pursuits.resume',
    actorUserId: auth.userId,
    ip: c.var.clientIp,
    userAgent: c.req.header('User-Agent') ?? null,
    ...(stops === undefined ? {} : { data: stops }),
  });
}

export async function readUserSettings(tx: Tx, userId: string): Promise<Record<string, unknown>> {
  const rows = await tx.select({ settings: users.settings }).from(users).where(eq(users.id, userId)).limit(1);
  const row = rows[0];
  if (row === undefined) throw new HttpError(404, 'not_found', 'User not found');
  return row.settings;
}
