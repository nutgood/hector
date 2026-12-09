import { HttpError } from '@hector/core';
import { and, eq, isNull, runners, withUser } from '@hector/db';
import {
  IdParam,
  Runner,
  RunnerList,
  RunnerPairApproveRequest,
  RunnerPairPollRequest,
  RunnerPairPollResponse,
  RunnerPairStartRequest,
  RunnerPairStartResponse,
  RunnerResponse,
  RunnerUpdateRequest,
} from '@hector/protocol';
import { Hono } from 'hono';
import { enforce, RATE_RULES } from '../auth/rate-limit';
import { requireSession } from '../auth/require-session';
import type { Deps } from '../deps';
import { rateLimitKey } from '../http/client-ip';
import type { AppEnv } from '../http/env';
import { readJson } from '../http/validate';
import { defineRoutes } from '../openapi/route-spec';
import { approvePairing, deleteRunnerProvider, pollPairing, startPairing } from '../runners/store';

export const runnersRouteSpecs = defineRoutes([
  {
    method: 'post',
    path: '/api/v1/runners/pair/start',
    operationId: 'runnerPairStart',
    summary: 'Start runner pairing',
    tag: 'runners',
    auth: 'none',
    request: { body: RunnerPairStartRequest },
    responses: { 200: { description: 'Pairing started', schema: RunnerPairStartResponse } },
    errors: [400, 429],
  },
  {
    method: 'post',
    path: '/api/v1/runners/pair/poll',
    operationId: 'runnerPairPoll',
    summary: 'Poll runner pairing',
    tag: 'runners',
    auth: 'none',
    request: { body: RunnerPairPollRequest },
    responses: { 200: { description: 'Pairing status', schema: RunnerPairPollResponse } },
    errors: [400, 404, 429],
  },
  {
    method: 'post',
    path: '/api/v1/runners/pair/approve',
    operationId: 'runnerPairApprove',
    summary: 'Approve runner pairing',
    tag: 'runners',
    auth: 'session',
    request: { body: RunnerPairApproveRequest },
    responses: { 204: { description: 'Pairing approved' } },
    errors: [400, 401, 404],
  },
  {
    method: 'get',
    path: '/api/v1/runners',
    operationId: 'runnerList',
    summary: 'List runners',
    tag: 'runners',
    auth: 'session',
    responses: { 200: { description: 'Runners', schema: RunnerList } },
    errors: [401],
  },
  {
    method: 'patch',
    path: '/api/v1/runners/:id',
    operationId: 'runnerUpdate',
    summary: 'Update a runner',
    tag: 'runners',
    auth: 'session',
    request: { params: IdParam, body: RunnerUpdateRequest },
    responses: { 200: { description: 'Updated runner', schema: RunnerResponse } },
    errors: [400, 401, 404],
  },
  {
    method: 'delete',
    path: '/api/v1/runners/:id',
    operationId: 'runnerRevoke',
    summary: 'Revoke a runner',
    tag: 'runners',
    auth: 'session',
    request: { params: IdParam },
    responses: { 204: { description: 'Runner revoked' } },
    errors: [401, 404],
  },
]);

const columns = {
  id: runners.id,
  ownerId: runners.ownerId,
  name: runners.name,
  kind: runners.kind,
  platform: runners.platform,
  version: runners.version,
  capabilities: runners.capabilities,
  allowedDirs: runners.allowedDirs,
  sharedWithHousehold: runners.sharedWithHousehold,
  lastSeenAt: runners.lastSeenAt,
  createdAt: runners.createdAt,
};
type Row = { [K in keyof typeof columns]: (typeof runners.$inferSelect)[K] };
function mapRunner(row: Row, online: Set<string>) {
  return Runner.parse({
    ...row,
    lastSeenAt: row.lastSeenAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    online: online.has(row.id),
  });
}
async function onlineRunners(deps: Deps): Promise<Set<string>> {
  try {
    return await deps.broker.online();
  } catch (err) {
    deps.logger.warn({ err }, 'broker unreachable; reporting runners offline');
    return new Set();
  }
}
function missing(): never {
  throw new HttpError(404, 'not_found', 'Runner or pairing not found');
}

export function runnersRoutes(deps: Deps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  routes.use('/api/v1/runners', requireSession(deps));
  routes.use('/api/v1/runners/pair/approve', requireSession(deps));
  routes.use('/api/v1/runners/:id', requireSession(deps));
  routes.post('/api/v1/runners/pair/start', async (c) => {
    enforce(await deps.rateLimiter.take(`runner:pair:start:${rateLimitKey(c.var.clientIp)}`, RATE_RULES.runnerPair));
    const body = await readJson(c, RunnerPairStartRequest);
    return c.json(RunnerPairStartResponse.parse(await startPairing(deps.db.auth, { ...body, now: deps.clock.now() })));
  });
  routes.post('/api/v1/runners/pair/poll', async (c) => {
    enforce(await deps.rateLimiter.take(`runner:pair:poll:${rateLimitKey(c.var.clientIp)}`, RATE_RULES.runnerPair));
    const body = await readJson(c, RunnerPairPollRequest);
    const result = await pollPairing(deps.db.auth, { ...body, now: deps.clock.now() });
    if (result === null) return missing();
    return c.json(RunnerPairPollResponse.parse(result));
  });
  routes.post('/api/v1/runners/pair/approve', async (c) => {
    const auth = c.var.auth;
    if (auth === undefined) throw new HttpError(401, 'unauthorized', 'Authentication required');
    const body = await readJson(c, RunnerPairApproveRequest);
    const id = await approvePairing(deps.db.auth, { ...body, userId: auth.userId, now: deps.clock.now() });
    if (id === null) return missing();
    await deps.audit.write({
      action: 'runner.paired',
      actorUserId: auth.userId,
      ip: c.var.clientIp,
      data: { runnerId: id },
    });
    return c.body(null, 204);
  });
  routes.get('/api/v1/runners', async (c) => {
    const auth = c.var.auth;
    if (auth === undefined) throw new HttpError(401, 'unauthorized', 'Authentication required');
    const rows = await withUser(deps.db.app, auth, (tx) =>
      tx.select(columns).from(runners).where(isNull(runners.revokedAt)),
    );
    const online = await onlineRunners(deps);
    return c.json(
      RunnerList.parse({
        items: rows.map((row) => mapRunner(row, online)),
        sandboxEnabled: deps.sandbox !== undefined,
      }),
    );
  });
  routes.patch('/api/v1/runners/:id', async (c) => {
    const auth = c.var.auth;
    if (auth === undefined) throw new HttpError(401, 'unauthorized', 'Authentication required');
    const { id } = IdParam.parse(c.req.param());
    const body = await readJson(c, RunnerUpdateRequest);
    const rows = await withUser(deps.db.app, auth, async (tx) => {
      const where = and(eq(runners.id, id), eq(runners.ownerId, auth.userId), isNull(runners.revokedAt));
      if (Object.keys(body).length === 0) return tx.select(columns).from(runners).where(where);
      return tx.update(runners).set(body).where(where).returning(columns);
    });
    const row = rows[0];
    if (row === undefined) return missing();
    return c.json(RunnerResponse.parse({ runner: mapRunner(row, await onlineRunners(deps)) }));
  });
  routes.delete('/api/v1/runners/:id', async (c) => {
    const auth = c.var.auth;
    if (auth === undefined) throw new HttpError(401, 'unauthorized', 'Authentication required');
    const { id } = IdParam.parse(c.req.param());
    const rows = await withUser(deps.db.app, auth, (tx) =>
      tx
        .update(runners)
        .set({ revokedAt: deps.clock.now() })
        .where(and(eq(runners.id, id), eq(runners.ownerId, auth.userId), isNull(runners.revokedAt)))
        .returning({ id: runners.id }),
    );
    if (rows.length === 0) return missing();
    await deleteRunnerProvider(deps.db.auth, id);
    await deps.audit.write({
      action: 'runner.revoked',
      actorUserId: auth.userId,
      ip: c.var.clientIp,
      data: { runnerId: id },
    });
    return c.body(null, 204);
  });
  return routes;
}
