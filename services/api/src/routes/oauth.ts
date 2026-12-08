import { HttpError } from '@hector/core';
import { OAuthCallbackQuery, OAuthStartQuery, OAuthStartRequest, OAuthStartResponse } from '@hector/protocol';
import type { Context } from 'hono';
import { Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { enforce, RATE_RULES } from '../auth/rate-limit';
import { authenticateRequest } from '../auth/require-session';
import { readAccessToken } from '../auth/sessions';
import type { Deps } from '../deps';
import { rateLimitKey } from '../http/client-ip';
import { oauthStateCookieName } from '../http/cookie-names';
import type { AppEnv, UserContext } from '../http/env';
import { readJson } from '../http/validate';
import { defineRoutes } from '../openapi/route-spec';
import { pendingCutoff } from '../tools/approvals';
import {
  beginOAuth,
  completeOAuth,
  issueOAuthStart,
  OAUTH_STATE_TTL_MS,
  type OAuthCallbackOutcome,
  type OAuthRedirect,
  redeemOAuthStart,
} from '../vault/oauth';
import { pendingSecretRequest } from './secrets';

export const oauthRouteSpecs = defineRoutes([
  {
    method: 'get',
    path: '/api/v1/oauth/start',
    operationId: 'oauthStart',
    summary: 'Start the OAuth connect flow in this browser, with a session or a one-time start token',
    tag: 'secrets',
    auth: 'none',
    request: { query: OAuthStartQuery },
    responses: { 302: { description: 'Redirect to the provider authorization page' } },
    errors: [400, 401, 404, 409, 429],
  },
  {
    method: 'post',
    path: '/api/v1/oauth/start',
    operationId: 'oauthStartUrl',
    summary: 'Return a one-time start URL to open the OAuth connect flow in a browser without a session',
    tag: 'secrets',
    auth: 'session',
    request: { body: OAuthStartRequest },
    responses: { 200: { description: 'The one-time start URL', schema: OAuthStartResponse } },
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

async function pendingProvider(deps: Deps, auth: UserContext | undefined, approval: string) {
  if (auth === undefined) throw new HttpError(401, 'unauthorized', 'Authentication required');
  const request = await pendingSecretRequest(deps, auth, approval);
  if (request.oauth === undefined)
    throw new HttpError(400, 'bad_request', 'Credential request is not an OAuth request');
  return { auth, provider: request.oauth };
}

function startFailed(): HttpError {
  return new HttpError(400, 'bad_request', 'The connect link is invalid or has expired');
}

function redirectWithStateCookie(c: Context<AppEnv>, deps: Deps, redirect: OAuthRedirect): Response {
  setCookie(c, oauthStateCookieName(deps.config), redirect.stateCookie, {
    httpOnly: true,
    secure: deps.config.publicUrl.startsWith('https:'),
    // Lax, not Strict: the provider's redirect back to the callback is a cross-site top-level navigation
    sameSite: 'Lax',
    path: '/',
    maxAge: OAUTH_STATE_TTL_MS / 1000,
  });
  return c.redirect(redirect.authorizeUrl, 302);
}

export function oauthRoutes(deps: Deps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.get('/api/v1/oauth/start', async (c) => {
    const query = OAuthStartQuery.parse(c.req.query());
    if (query.start !== undefined) {
      enforce(await deps.rateLimiter.take(`auth:ip:${rateLimitKey(c.var.clientIp)}`, RATE_RULES.authIp));
      const redirect = await redeemOAuthStart(deps, {
        startToken: query.start,
        sessionUserId: await sessionUserId(deps, c),
        pendingSince: pendingCutoff(deps),
      });
      if (redirect === null) throw startFailed();
      return redirectWithStateCookie(c, deps, redirect);
    }
    if (query.approval === undefined) throw startFailed();
    const { auth } = await authenticateRequest(deps, c);
    const { provider } = await pendingProvider(deps, auth, query.approval);
    const redirect = await beginOAuth(deps, { userId: auth.userId, approvalId: query.approval, provider });
    return redirectWithStateCookie(c, deps, redirect);
  });

  routes.post('/api/v1/oauth/start', async (c) => {
    const { auth: session } = await authenticateRequest(deps, c);
    const { approval } = await readJson(c, OAuthStartRequest);
    const { auth } = await pendingProvider(deps, session, approval);
    const startToken = await issueOAuthStart(deps, { userId: auth.userId, approvalId: approval });
    const url = `${deps.config.publicUrl}/api/v1/oauth/start?start=${encodeURIComponent(startToken)}`;
    return c.json(OAuthStartResponse.parse({ url }));
  });

  routes.get('/api/v1/oauth/callback', async (c) => {
    enforce(await deps.rateLimiter.take(`auth:ip:${rateLimitKey(c.var.clientIp)}`, RATE_RULES.authIp));
    const query = OAuthCallbackQuery.safeParse(c.req.query());
    if (!query.success) return resultPage(c, 'failed');
    const outcome = await completeOAuth(deps, {
      query: query.data,
      stateCookie: getCookie(c, oauthStateCookieName(deps.config)) ?? null,
      sessionUserId: await sessionUserId(deps, c),
      pendingSince: pendingCutoff(deps),
    });
    deleteCookie(c, oauthStateCookieName(deps.config), {
      path: '/',
      secure: deps.config.publicUrl.startsWith('https:'),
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
