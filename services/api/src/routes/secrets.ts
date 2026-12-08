import { HttpError } from '@hector/core';
import { approvals, asc, eq, secrets, withUser } from '@hector/db';
import {
  AnswerSecretRequest,
  type Secret,
  SecretKind,
  SecretList,
  SecretNameParam,
  SecretRequest,
  SecretRequestParam,
  SecretResponse,
  UpdateSecretRequest,
} from '@hector/protocol';
import type { Context } from 'hono';
import { Hono } from 'hono';
import type { AuditAction } from '../audit';
import { requireSession } from '../auth/require-session';
import type { Deps } from '../deps';
import type { AppEnv, UserContext } from '../http/env';
import { readJson } from '../http/validate';
import { defineRoutes } from '../openapi/route-spec';
import { pendingCutoff } from '../tools/approvals';
import {
  answerSecretRequest,
  materialMatchesKind,
  revokeSecret,
  type SecretMaterial,
  type SecretRow,
  secretColumns,
  secretHandle,
  updateSecret,
} from '../vault/store';

export const secretsRouteSpecs = defineRoutes([
  {
    method: 'get',
    path: '/api/v1/secrets',
    operationId: 'secretsList',
    summary: 'List the current user vault secrets without values',
    tag: 'secrets',
    auth: 'session',
    responses: { 200: { description: 'Secrets', schema: SecretList } },
    errors: [401],
  },
  {
    method: 'put',
    path: '/api/v1/secrets/:name',
    operationId: 'secretsUpdate',
    summary: 'Rotate a secret value or update its hosts and integrations',
    tag: 'secrets',
    auth: 'session',
    request: { params: SecretNameParam, body: UpdateSecretRequest },
    responses: { 200: { description: 'The updated secret', schema: SecretResponse } },
    errors: [400, 401, 404],
  },
  {
    method: 'delete',
    path: '/api/v1/secrets/:name',
    operationId: 'secretsRevoke',
    summary: 'Revoke a secret, wiping its value and keeping the record',
    tag: 'secrets',
    auth: 'session',
    request: { params: SecretNameParam },
    responses: { 204: { description: 'Secret revoked' } },
    errors: [400, 401, 404],
  },
  {
    method: 'post',
    path: '/api/v1/secrets/requests/:approvalId',
    operationId: 'secretsAnswerRequest',
    summary: 'Answer a pending secure credential card with the value',
    tag: 'secrets',
    auth: 'session',
    request: { params: SecretRequestParam, body: AnswerSecretRequest },
    responses: { 200: { description: 'The stored secret', schema: SecretResponse } },
    errors: [400, 401, 404, 409],
  },
]);

function mapSecret(row: SecretRow): Secret {
  return {
    name: row.name,
    kind: SecretKind.parse(row.kind),
    handle: secretHandle(row.name),
    allowedHosts: row.allowedHosts,
    integrations: row.integrations,
    createdAt: row.createdAt.toISOString(),
    rotatedAt: row.rotatedAt?.toISOString() ?? null,
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
    needsReconnect: row.needsReconnect,
  };
}

function sessionUser(c: Context<AppEnv>): UserContext {
  const auth = c.var.auth;
  if (auth === undefined) throw new HttpError(401, 'unauthorized', 'Authentication required');
  return auth;
}

function bodyMaterial(body: { value?: string; fields?: Record<string, string> }): SecretMaterial | undefined {
  if (body.value !== undefined) return { value: body.value };
  if (body.fields !== undefined) return { fields: body.fields };
  return undefined;
}

function requestedMaterial(request: SecretRequest, body: AnswerSecretRequest): SecretMaterial {
  if (request.kind === 'oauth') {
    throw new HttpError(400, 'bad_request', 'OAuth credentials are connected through the OAuth flow');
  }
  const material = bodyMaterial(body);
  if (material === undefined || !materialMatchesKind(request.kind, material)) {
    throw new HttpError(400, 'bad_request', 'The answer does not match the requested credential kind');
  }
  if ('fields' in material) {
    const expected = (request.fields ?? []).map((field) => field.name).sort();
    const given = Object.keys(material.fields).sort();
    if (expected.join('\n') !== given.join('\n')) {
      throw new HttpError(400, 'bad_request', 'The answer must contain exactly the requested fields');
    }
  }
  return material;
}

export async function pendingSecretRequest(deps: Deps, auth: UserContext, approvalId: string): Promise<SecretRequest> {
  const rows = await withUser(deps.db.app, auth, (tx) =>
    tx
      .select({
        kind: approvals.kind,
        status: approvals.status,
        createdAt: approvals.createdAt,
        payload: approvals.payload,
      })
      .from(approvals)
      .where(eq(approvals.id, approvalId))
      .limit(1),
  );
  const row = rows[0];
  if (row === undefined || row.kind !== 'secret') throw new HttpError(404, 'not_found', 'Credential request not found');
  if (row.status !== 'pending' || row.createdAt <= pendingCutoff(deps)) {
    throw new HttpError(409, 'conflict', 'Credential request is already answered');
  }
  const request = SecretRequest.safeParse(row.payload);
  if (!request.success) throw new HttpError(409, 'conflict', 'Credential request is malformed');
  return request.data;
}

export function secretsRoutes(deps: Deps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  routes.use('/api/v1/secrets', requireSession(deps));
  routes.use('/api/v1/secrets/*', requireSession(deps));

  const audit = (c: Context<AppEnv>, action: AuditAction, auth: UserContext, data: Record<string, unknown>) =>
    deps.audit.write({
      action,
      actorUserId: auth.userId,
      subjectUserId: auth.userId,
      ip: c.var.clientIp,
      userAgent: c.req.header('User-Agent') ?? null,
      data,
    });

  routes.get('/api/v1/secrets', async (c) => {
    const auth = sessionUser(c);
    const rows = await withUser(deps.db.app, auth, (tx) =>
      tx.select(secretColumns).from(secrets).orderBy(asc(secrets.name)),
    );
    return c.json(SecretList.parse({ items: rows.map(mapSecret) }));
  });

  routes.post('/api/v1/secrets/requests/:approvalId', async (c) => {
    const auth = sessionUser(c);
    const { approvalId } = SecretRequestParam.parse(c.req.param());
    const body = await readJson(c, AnswerSecretRequest);
    const request = await pendingSecretRequest(deps, auth, approvalId);
    const stored = await answerSecretRequest(deps, {
      userId: auth.userId,
      approvalId,
      pendingSince: pendingCutoff(deps),
      secret: {
        ownerId: auth.userId,
        name: request.name,
        kind: request.kind,
        material: requestedMaterial(request, body),
        allowedHosts: request.allowedHosts,
        integrations: request.integration === undefined ? [] : [request.integration],
      },
    });
    if (stored === null) throw new HttpError(409, 'conflict', 'Credential request is already answered');
    await audit(c, stored.rotated ? 'secret.rotate' : 'secret.store', auth, {
      name: stored.secret.name,
      kind: stored.secret.kind,
      hosts: stored.secret.allowedHosts,
      approvalId,
    });
    deps.wsHub.sendToUser(auth.userId, { type: 'approval', approvalId });
    return c.json(SecretResponse.parse({ secret: mapSecret(stored.secret) }));
  });

  routes.put('/api/v1/secrets/:name', async (c) => {
    const auth = sessionUser(c);
    const { name } = SecretNameParam.parse(c.req.param());
    const body = await readJson(c, UpdateSecretRequest);
    const result = await updateSecret(deps, auth.userId, name, {
      material: bodyMaterial(body),
      allowedHosts: body.allowedHosts,
      integrations: body.integrations,
    });
    if (result === null) throw new HttpError(404, 'not_found', 'Secret not found');
    if (result === 'kind_mismatch') {
      throw new HttpError(400, 'bad_request', 'The value does not match the secret kind');
    }
    await audit(c, result.rotated ? 'secret.rotate' : 'secret.update', auth, {
      name: result.secret.name,
      kind: result.secret.kind,
      hosts: result.secret.allowedHosts,
      integrations: result.secret.integrations,
    });
    return c.json(SecretResponse.parse({ secret: mapSecret(result.secret) }));
  });

  routes.delete('/api/v1/secrets/:name', async (c) => {
    const auth = sessionUser(c);
    const { name } = SecretNameParam.parse(c.req.param());
    const revoked = await revokeSecret(deps, auth.userId, name);
    if (revoked === null) throw new HttpError(404, 'not_found', 'Secret not found');
    await audit(c, 'secret.revoke', auth, { name: revoked.name, kind: revoked.kind });
    return c.body(null, 204);
  });

  return routes;
}
