import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { type Clock, open, seal } from '@hector/core';
import { and, approvals, type Db, eq, gt, inArray, isNull, lt, oauthStates, secrets, sql, type Tx } from '@hector/db';
import {
  isOAuthEndpointUrl,
  type OAuthCallbackQuery,
  type OAuthProvider,
  SecretKind,
  SecretRequest,
} from '@hector/protocol';
import { z } from 'zod';
import type { Deps, WebOverrides } from '../deps';
import { archiveApprovalBlockers } from '../inbox/approvals';
import { assertPublicUrl, readCappedBody, SsrfError } from '../web';
import { hostAllowed } from './egress-policy';
import { answerSecretRequest, type StoredSecret } from './store';

export const OAUTH_STATE_TTL_MS = 5 * 60 * 1000;
export const OAUTH_REFRESH_MARGIN_MS = 60 * 1000;
const TOKEN_TIMEOUT_MS = 15_000;
const TOKEN_MAX_BYTES = 64 * 1024;
const CALLBACK_PATH = '/api/v1/oauth/callback';

export class OAuthReconnectRequiredError extends Error {
  constructor() {
    super('oauth secret needs to be reconnected');
    this.name = 'OAuthReconnectRequiredError';
  }
}

export class OAuthTokenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OAuthTokenError';
  }
}

export interface TokenDeps {
  db: { auth: Db };
  clock: Clock;
  secretKey: CryptoKey;
  web?: WebOverrides | undefined;
}

export interface Pkce {
  verifier: string;
  challenge: string;
}

export function pkceChallenge(verifier: string): string {
  return createHash('sha256').update(verifier, 'utf8').digest('base64url');
}

export function createPkce(): Pkce {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: pkceChallenge(verifier) };
}

export function oauthRedirectUri(publicUrl: string): string {
  return `${publicUrl}${CALLBACK_PATH}`;
}

export function buildAuthorizeUrl(
  provider: OAuthProvider,
  args: { redirectUri: string; state: string; challenge: string },
): string {
  const url = new URL(provider.authorizeUrl);
  const params: Record<string, string> = {
    response_type: 'code',
    client_id: provider.clientId,
    redirect_uri: args.redirectUri,
    state: args.state,
    code_challenge: args.challenge,
    code_challenge_method: 'S256',
  };
  if (provider.scopes.length > 0) params.scope = provider.scopes.join(' ');
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url.toString();
}

function digest(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

function hashState(state: string): Uint8Array {
  return digest(state);
}

function stateFromStartToken(startToken: string): string {
  return digest(`oauth-state:${startToken}`).toString('base64url');
}

export function oauthStateCookieValue(state: string): string {
  return digest(state).toString('base64url');
}

function cookieMatchesState(cookie: string | null, state: string): boolean {
  if (cookie === null) return false;
  const expected = Buffer.from(oauthStateCookieValue(state), 'utf8');
  const actual = Buffer.from(cookie, 'utf8');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function tokenHostAllowed(tokenUrl: string, allowedHosts: readonly string[]): boolean {
  return URL.canParse(tokenUrl) && hostAllowed(new URL(tokenUrl).hostname, allowedHosts);
}

export interface OAuthRedirect {
  authorizeUrl: string;
  stateCookie: string;
}

interface StateInsert {
  userId: string;
  approvalId: string;
  state: string;
  verifier: string;
  startTokenHash: Uint8Array | null;
}

async function insertState(deps: Deps, input: StateInsert): Promise<string> {
  const now = deps.clock.now();
  const redirectUri = oauthRedirectUri(deps.config.publicUrl);
  await deps.db.auth.delete(oauthStates).where(lt(oauthStates.expiresAt, now));
  await deps.db.auth.insert(oauthStates).values({
    stateHash: hashState(input.state),
    approvalId: input.approvalId,
    userId: input.userId,
    codeVerifierEnc: await seal(input.verifier, deps.secretKey),
    redirectUri,
    startTokenHash: input.startTokenHash,
    createdAt: now,
    expiresAt: new Date(now.getTime() + OAUTH_STATE_TTL_MS),
  });
  return redirectUri;
}

export async function beginOAuth(
  deps: Deps,
  args: { userId: string; approvalId: string; provider: OAuthProvider },
): Promise<OAuthRedirect> {
  const state = randomBytes(32).toString('base64url');
  const pkce = createPkce();
  const redirectUri = await insertState(deps, { ...args, state, verifier: pkce.verifier, startTokenHash: null });
  return {
    authorizeUrl: buildAuthorizeUrl(args.provider, { redirectUri, state, challenge: pkce.challenge }),
    stateCookie: oauthStateCookieValue(state),
  };
}

export async function issueOAuthStart(deps: Deps, args: { userId: string; approvalId: string }): Promise<string> {
  const startToken = randomBytes(32).toString('base64url');
  await insertState(deps, {
    ...args,
    state: stateFromStartToken(startToken),
    verifier: createPkce().verifier,
    startTokenHash: digest(startToken),
  });
  return startToken;
}

export async function redeemOAuthStart(
  deps: Deps,
  args: { startToken: string; sessionUserId: string | null; pendingSince: Date },
): Promise<OAuthRedirect | null> {
  const state = stateFromStartToken(args.startToken);
  const rows = await deps.db.auth
    .update(oauthStates)
    .set({ startTokenHash: null })
    .where(
      and(
        eq(oauthStates.stateHash, hashState(state)),
        eq(oauthStates.startTokenHash, digest(args.startToken)),
        gt(oauthStates.expiresAt, deps.clock.now()),
      ),
    )
    .returning({
      approvalId: oauthStates.approvalId,
      userId: oauthStates.userId,
      codeVerifierEnc: oauthStates.codeVerifierEnc,
      redirectUri: oauthStates.redirectUri,
    });
  const row = rows[0];
  if (row === undefined) return null;
  if (args.sessionUserId !== null && args.sessionUserId !== row.userId) return null;
  const request = await pendingOAuthRequest(deps, { ...row, pendingSince: args.pendingSince });
  if (request === null) return null;
  const challenge = pkceChallenge(await open(row.codeVerifierEnc, deps.secretKey));
  return {
    authorizeUrl: buildAuthorizeUrl(request.oauth, { redirectUri: row.redirectUri, state, challenge }),
    stateCookie: oauthStateCookieValue(state),
  };
}

const TokenResponse = z.object({
  access_token: z.string().min(1),
  token_type: z.string().min(1),
  expires_in: z.coerce.number().positive().optional(),
  refresh_token: z.string().min(1).optional(),
});
type TokenResponse = z.infer<typeof TokenResponse>;

const TokenErrorResponse = z.object({ error: z.string() });

type TokenResult = { ok: true; tokens: TokenResponse } | { ok: false; error: string | null };

const OAuthMaterial = z.object({
  access_token: z.string(),
  refresh_token: z.string().optional(),
  expires_at: z.string().nullable(),
  token_type: z.string(),
  token_url: z.string(),
  client_id: z.string(),
  client_secret_name: z.string().optional(),
});
type OAuthMaterial = z.infer<typeof OAuthMaterial>;

interface ClientConfig {
  tokenUrl: string;
  clientId: string;
  clientSecretName?: string;
}

interface TokenClient extends ClientConfig {
  clientSecret: string | null;
}

function basicCredentials(clientId: string, clientSecret: string): string {
  const pair = `${encodeURIComponent(clientId)}:${encodeURIComponent(clientSecret)}`;
  return `Basic ${Buffer.from(pair, 'utf8').toString('base64')}`;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function postTokenRequest(
  deps: TokenDeps,
  client: TokenClient,
  params: Record<string, string>,
): Promise<TokenResult> {
  if (!isOAuthEndpointUrl(client.tokenUrl)) return { ok: false, error: null };
  try {
    await assertPublicUrl(client.tokenUrl, deps.web?.resolver);
  } catch (error) {
    if (error instanceof SsrfError) return { ok: false, error: null };
    throw error;
  }
  const headers: Record<string, string> = {
    'content-type': 'application/x-www-form-urlencoded',
    accept: 'application/json',
  };
  if (client.clientSecret !== null) headers.authorization = basicCredentials(client.clientId, client.clientSecret);
  let response: Response;
  let parsed: unknown;
  try {
    response = await (deps.web?.fetch ?? fetch)(client.tokenUrl, {
      method: 'POST',
      headers,
      body: new URLSearchParams({ ...params, client_id: client.clientId }).toString(),
      redirect: 'manual',
      signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
    });
    const { body, truncated } = await readCappedBody(response, TOKEN_MAX_BYTES);
    parsed = truncated ? null : parseJson(body);
  } catch {
    return { ok: false, error: null };
  }
  if (response.ok) {
    const tokens = TokenResponse.safeParse(parsed);
    return tokens.success ? { ok: true, tokens: tokens.data } : { ok: false, error: null };
  }
  const failure = TokenErrorResponse.safeParse(parsed);
  return { ok: false, error: failure.success ? failure.data.error : null };
}

function tokenMaterial(
  client: ClientConfig,
  tokens: TokenResponse,
  now: Date,
  previousRefreshToken?: string,
): OAuthMaterial {
  const refreshToken = tokens.refresh_token ?? previousRefreshToken;
  return {
    access_token: tokens.access_token,
    ...(refreshToken === undefined ? {} : { refresh_token: refreshToken }),
    expires_at:
      tokens.expires_in === undefined ? null : new Date(now.getTime() + tokens.expires_in * 1000).toISOString(),
    token_type: tokens.token_type,
    token_url: client.tokenUrl,
    client_id: client.clientId,
    ...(client.clientSecretName === undefined ? {} : { client_secret_name: client.clientSecretName }),
  };
}

async function tokenClient(
  deps: TokenDeps,
  db: Db | Tx,
  ownerId: string,
  config: ClientConfig,
): Promise<TokenClient | null> {
  if (config.clientSecretName === undefined) return { ...config, clientSecret: null };
  const rows = await db
    .select({ id: secrets.id, valueEnc: secrets.valueEnc, allowedHosts: secrets.allowedHosts })
    .from(secrets)
    .where(
      and(
        eq(secrets.ownerId, ownerId),
        eq(secrets.name, config.clientSecretName),
        inArray(secrets.kind, ['password', 'api_key']),
        isNull(secrets.revokedAt),
      ),
    )
    .limit(1);
  const row = rows[0];
  if (row === undefined || row.valueEnc === null || !tokenHostAllowed(config.tokenUrl, row.allowedHosts)) return null;
  await db.update(secrets).set({ lastUsedAt: deps.clock.now() }).where(eq(secrets.id, row.id));
  return { ...config, clientSecret: await open(row.valueEnc, deps.secretKey) };
}

async function denyPendingRequest(deps: Deps, args: { userId: string; approvalId: string }): Promise<void> {
  await deps.db.auth.transaction(async (tx) => {
    const now = deps.clock.now();
    const denied = await tx
      .update(approvals)
      .set({ status: 'denied', decidedAt: now })
      .where(
        and(
          eq(approvals.id, args.approvalId),
          eq(approvals.userId, args.userId),
          eq(approvals.kind, 'secret'),
          eq(approvals.status, 'pending'),
        ),
      )
      .returning({ id: approvals.id });
    if (denied.length > 0) await archiveApprovalBlockers(tx, [args.approvalId], now);
  });
}

async function pendingOAuthRequest(
  deps: Deps,
  args: { userId: string; approvalId: string; pendingSince: Date },
): Promise<(SecretRequest & { oauth: OAuthProvider }) | null> {
  const rows = await deps.db.auth
    .select({ payload: approvals.payload })
    .from(approvals)
    .where(
      and(
        eq(approvals.id, args.approvalId),
        eq(approvals.userId, args.userId),
        eq(approvals.kind, 'secret'),
        eq(approvals.status, 'pending'),
        gt(approvals.createdAt, args.pendingSince),
      ),
    )
    .limit(1);
  const request = SecretRequest.safeParse(rows[0]?.payload);
  if (!request.success || request.data.oauth === undefined) return null;
  return { ...request.data, oauth: request.data.oauth };
}

async function consumeState(deps: Deps, state: string) {
  const rows = await deps.db.auth
    .delete(oauthStates)
    .where(and(eq(oauthStates.stateHash, hashState(state)), isNull(oauthStates.startTokenHash)))
    .returning({
      approvalId: oauthStates.approvalId,
      userId: oauthStates.userId,
      codeVerifierEnc: oauthStates.codeVerifierEnc,
      redirectUri: oauthStates.redirectUri,
      expiresAt: oauthStates.expiresAt,
    });
  const row = rows[0];
  if (row === undefined || row.expiresAt <= deps.clock.now()) return null;
  return row;
}

export type OAuthCallbackOutcome =
  | { status: 'connected'; userId: string; approvalId: string; stored: StoredSecret }
  | { status: 'denied'; userId: string; approvalId: string }
  | { status: 'failed' };

export async function completeOAuth(
  deps: Deps,
  args: { query: OAuthCallbackQuery; stateCookie: string | null; sessionUserId: string | null; pendingSince: Date },
): Promise<OAuthCallbackOutcome> {
  const { query } = args;
  if (query.state === undefined || !cookieMatchesState(args.stateCookie, query.state)) return { status: 'failed' };
  const state = await consumeState(deps, query.state);
  if (state === null) return { status: 'failed' };
  if (args.sessionUserId !== null && args.sessionUserId !== state.userId) return { status: 'failed' };
  const { userId, approvalId } = state;
  const request = await pendingOAuthRequest(deps, { userId, approvalId, pendingSince: args.pendingSince });
  if (request === null) return { status: 'failed' };
  if (query.error !== undefined) {
    await denyPendingRequest(deps, { userId, approvalId });
    return { status: 'denied', userId, approvalId };
  }
  if (query.code === undefined) return { status: 'failed' };
  const client = await tokenClient(deps, deps.db.auth, userId, request.oauth);
  if (client === null) return { status: 'failed' };
  const result = await postTokenRequest(deps, client, {
    grant_type: 'authorization_code',
    code: query.code,
    redirect_uri: state.redirectUri,
    code_verifier: await open(state.codeVerifierEnc, deps.secretKey),
  });
  if (!result.ok) return { status: 'failed' };
  const stored = await answerSecretRequest(deps, {
    userId,
    approvalId,
    pendingSince: args.pendingSince,
    secret: {
      ownerId: userId,
      name: request.name,
      kind: 'oauth',
      material: { fields: tokenMaterial(client, result.tokens, deps.clock.now()) },
      allowedHosts: request.allowedHosts,
      integrations: request.integration === undefined ? [] : [request.integration],
    },
  });
  if (stored === null) return { status: 'failed' };
  return { status: 'connected', userId, approvalId, stored };
}

interface OAuthSecret {
  ownerId: string;
  material: OAuthMaterial;
}

async function loadOAuthSecret(deps: TokenDeps, db: Db | Tx, secretId: string): Promise<OAuthSecret> {
  const rows = await db
    .select({
      ownerId: secrets.ownerId,
      kind: secrets.kind,
      valueEnc: secrets.valueEnc,
      revokedAt: secrets.revokedAt,
      needsReconnect: secrets.needsReconnect,
    })
    .from(secrets)
    .where(eq(secrets.id, secretId))
    .limit(1);
  const row = rows[0];
  if (row === undefined || row.valueEnc === null || row.revokedAt !== null) {
    throw new OAuthTokenError('oauth secret is unavailable');
  }
  if (SecretKind.parse(row.kind) !== 'oauth') throw new OAuthTokenError('secret is not an oauth secret');
  if (row.needsReconnect) throw new OAuthReconnectRequiredError();
  const material = OAuthMaterial.parse(JSON.parse(await open(row.valueEnc, deps.secretKey)));
  return { ownerId: row.ownerId, material };
}

function isFresh(material: OAuthMaterial, now: Date): boolean {
  if (material.expires_at === null) return true;
  return Date.parse(material.expires_at) - now.getTime() > OAUTH_REFRESH_MARGIN_MS;
}

type RefreshOutcome = { token: string } | { reconnect: true } | { failed: true };

async function refreshLocked(deps: TokenDeps, tx: Tx, secretId: string): Promise<RefreshOutcome> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`oauth-refresh:${secretId}`}, 0))`);
  const { ownerId, material } = await loadOAuthSecret(deps, tx, secretId);
  if (isFresh(material, deps.clock.now())) return { token: material.access_token };
  const markReconnect = async (): Promise<RefreshOutcome> => {
    await tx.update(secrets).set({ needsReconnect: true }).where(eq(secrets.id, secretId));
    return { reconnect: true };
  };
  if (material.refresh_token === undefined) return markReconnect();
  const client = await tokenClient(deps, tx, ownerId, {
    tokenUrl: material.token_url,
    clientId: material.client_id,
    clientSecretName: material.client_secret_name,
  });
  if (client === null) return { failed: true };
  const result = await postTokenRequest(deps, client, {
    grant_type: 'refresh_token',
    refresh_token: material.refresh_token,
  });
  if (!result.ok) return result.error === 'invalid_grant' ? markReconnect() : { failed: true };
  const next = tokenMaterial(client, result.tokens, deps.clock.now(), material.refresh_token);
  await tx
    .update(secrets)
    .set({ valueEnc: await seal(JSON.stringify(next), deps.secretKey) })
    .where(eq(secrets.id, secretId));
  return { token: next.access_token };
}

export async function accessToken(deps: TokenDeps, secretId: string): Promise<string> {
  const current = await loadOAuthSecret(deps, deps.db.auth, secretId);
  if (isFresh(current.material, deps.clock.now())) return current.material.access_token;
  const outcome = await deps.db.auth.transaction((tx) => refreshLocked(deps, tx, secretId));
  if ('reconnect' in outcome) throw new OAuthReconnectRequiredError();
  if ('failed' in outcome) throw new OAuthTokenError('oauth token refresh failed');
  return outcome.token;
}
