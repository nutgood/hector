import { HttpError } from '@hector/core';
import { OAuthCallbackQuery, OAuthStartQuery, OAuthStartRequest, OAuthStartResponse } from '@hector/protocol';
import type { Context } from 'hono';
import { Hono } from 'hono';
import { enforce, RATE_RULES } from '../auth/rate-limit';
import { authenticateRequest, requireSession } from '../auth/require-session';
import { readAccessToken } from '../auth/sessions';
import type { Deps } from '../deps';
import { rateLimitKey } from '../http/client-ip';
import type { AppEnv, UserContext } from '../http/env';
import { readJson } from '../http/validate';
import { defineRoutes } from '../openapi/route-spec';
import { pendingCutoff } from '../tools/approvals';
import { beginOAuth, completeOAuth, type OAuthCallbackOutcome } from '../vault/oauth';
import { pendingSecretRequest } from './secrets';

export const oauthRouteSpecs = defineRoutes([
  {
    method: 'get',
    path: '/api/v1/oauth/start',
    operationId: 'oauthStart',
    summary: 'Start the OAuth connect flow for a pending OAuth credential card',
    tag: 'secrets',
    auth: 'session',
    request: { query: OAuthStartQuery },
    responses: { 302: { description: 'Redirect to the provider authorization page' } },
    errors: [400, 401, 404, 409],
  },
  {
    method: 'post',
    path: '/api/v1/oauth/start',
    operationId: 'oauthStartUrl',
    summary: 'Start the OAuth connect flow and return the provider authorization URL',
    tag: 'secrets',
    auth: 'session',
    request: { body: OAuthStartRequest },
    responses: { 200: { description: 'The provider authorization URL', schema: OAuthStartResponse } },
    errors: [400, 401, 404, 409],
  },
  {
    method: 'get',
    path: '/api/v1/oauth/callback',
    operationId: 'oauthCallback',
    summary: 'Finish the OAuth connect flow from the provider redirect',
    tag: 'secrets',
    auth: 'none',
    request: { query: OAuthCallbackQuery },
    responses: { 200: { description: 'A page saying whether the account was connected', contentType: 'text/html' } },
    errors: [400, 429],
  },
]);

const PAGES = {
  connected: { status: 200, title: 'Connected', message: 'Connected. You can close this window.' },
  denied: { status: 200, title: 'Not connected', message: 'The connection was cancelled. You can close this window.' },
  failed: {
    status: 400,
    title: 'Connection failed',
    message: 'The account could not be connected. Return to Hector and try again.',
  },
} as const;

function resultPage(c: Context<AppEnv>, outcome: OAuthCallbackOutcome['status']): Response {
  const page = PAGES[outcome];
  return c.html(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${page.title}</title></head><body><main><h1>${page.title}</h1><p>${page.message}</p></main></body></html>`,
    page.status,
  );
}

async function sessionUserId(deps: Deps, c: Context<AppEnv>): Promise<string | null> {
  if (readAccessToken(c, deps.config) === null) return null;
  try {
    return (await authenticateRequest(deps, c)).auth.userId;
  } catch (error) {
    if (error instanceof HttpError) return null;
    throw error;
  }
}

async function authorizeUrl(deps: Deps, auth: UserContext | undefined, approval: string): Promise<string> {
  if (auth === undefined) throw new HttpError(401, 'unauthorized', 'Authentication required');
  const request = await pendingSecretRequest(deps, auth, approval);
  if (request.oauth === undefined)
    throw new HttpError(400, 'bad_request', 'Credential request is not an OAuth request');
  return beginOAuth(deps, { userId: auth.userId, approvalId: approval, provider: request.oauth });
}

export function oauthRoutes(deps: Deps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  routes.use('/api/v1/oauth/start', requireSession(deps));

  routes.get('/api/v1/oauth/start', async (c) => {
    const { approval } = OAuthStartQuery.parse(c.req.query());
    return c.redirect(await authorizeUrl(deps, c.var.auth, approval), 302);
  });

  routes.post('/api/v1/oauth/start', async (c) => {
    const { approval } = await readJson(c, OAuthStartRequest);
    return c.json(OAuthStartResponse.parse({ url: await authorizeUrl(deps, c.var.auth, approval) }));
  });

  routes.get('/api/v1/oauth/callback', async (c) => {
    enforce(await deps.rateLimiter.take(`auth:ip:${rateLimitKey(c.var.clientIp)}`, RATE_RULES.authIp));
    const query = OAuthCallbackQuery.safeParse(c.req.query());
    if (!query.success) return resultPage(c, 'failed');
    const outcome = await completeOAuth(deps, {
      query: query.data,
      sessionUserId: await sessionUserId(deps, c),
      pendingSince: pendingCutoff(deps),
    });
    if (outcome.status === 'connected') {
      const { secret, rotated } = outcome.stored;
      await deps.audit.write({
        action: rotated ? 'secret.rotate' : 'secret.store',
        actorUserId: outcome.userId,
        subjectUserId: outcome.userId,
        ip: c.var.clientIp,
        userAgent: c.req.header('User-Agent') ?? null,
        data: { name: secret.name, kind: secret.kind, hosts: secret.allowedHosts, approvalId: outcome.approvalId },
      });
    }
    if (outcome.status !== 'failed') {
      deps.wsHub.sendToUser(outcome.userId, { type: 'approval', approvalId: outcome.approvalId });
    }
    return resultPage(c, outcome.status);
  });

  return routes;
}
