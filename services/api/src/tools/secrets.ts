import { and, eq, inArray, isNull, secrets, withUser } from '@hector/db';
import { type OAuthProvider, SecretRequest, type SecretRequestPayload } from '@hector/protocol';
import { manifestOAuthProvider } from '../integrations/install';
import { tokenHostAllowed } from '../vault/oauth';
import { secretHandle } from '../vault/store';
import { requestApproval } from './approvals';
import { type ToolContext, type ToolDefinition, toolError } from './registry';

export const SECRETS_REQUEST_TOOL = 'secrets_request';

async function clientSecretProblem(ctx: ToolContext, provider: OAuthProvider): Promise<string | null> {
  if (provider.clientSecretName === undefined) return null;
  const name = provider.clientSecretName;
  const rows = await withUser(ctx.deps.db.app, ctx.auth, (tx) =>
    tx
      .select({ allowedHosts: secrets.allowedHosts })
      .from(secrets)
      .where(
        and(
          eq(secrets.ownerId, ctx.auth.userId),
          eq(secrets.name, name),
          inArray(secrets.kind, ['password', 'api_key']),
          isNull(secrets.revokedAt),
        ),
      )
      .limit(1),
  );
  const row = rows[0];
  if (row === undefined) return 'client_secret_not_found';
  return tokenHostAllowed(provider.tokenUrl, row.allowedHosts) ? null : 'client_secret_host_not_allowed';
}

async function pinnedRequest(ctx: ToolContext, request: SecretRequest): Promise<SecretRequestPayload> {
  if (request.oauth === undefined) return request;
  const pinned =
    request.integration === undefined
      ? null
      : await manifestOAuthProvider(ctx.deps, ctx.auth, request.integration, request.name);
  const oauth = pinned ?? request.oauth;
  return { ...request, oauth, tokenHost: new URL(oauth.tokenUrl).hostname };
}

export const secretsRequestTool: ToolDefinition = {
  spec: {
    name: SECRETS_REQUEST_TOOL,
    description:
      'Ask the user to save a credential to the vault through a secure card. Never ask for passwords or keys in chat. ' +
      'allowedHosts lists the hostnames the credential may be sent to. Waits for the user and returns only a ' +
      'secret://<name> handle; the value is never shown to you. Saving under an existing name rotates that secret. ' +
      'For kind oauth, pass oauth { authorizeUrl, tokenUrl, scopes, clientId, clientSecretName? }; the user connects ' +
      'through the provider. clientSecretName names a password or api_key secret already holding the client secret, ' +
      "whose allowedHosts must include the token URL's host. When integration names one whose manifest declares an " +
      'oauth provider, that provider is used instead of the one you pass.',
    inputSchema: SecretRequest,
  },
  tier: 1,
  taints: false,
  async execute(ctx, input) {
    const request = await pinnedRequest(ctx, SecretRequest.parse(input));
    const problem = request.oauth === undefined ? null : await clientSecretProblem(ctx, request.oauth);
    if (problem !== null) return toolError(problem);
    const outcome = await requestApproval(
      ctx.deps,
      ctx.auth,
      {
        threadId: ctx.threadId,
        messageId: ctx.messageId,
        kind: 'secret',
        reason: request.purpose,
        tool: SECRETS_REQUEST_TOOL,
        input: request,
        payload: request,
        tier: 1,
        tainted: ctx.tainted,
        runner: null,
      },
      ctx,
    );
    if (outcome === 'cancelled') return toolError('cancelled');
    if (outcome !== 'approved') return toolError('denied');
    ctx.secretsChanged();
    return { output: { handle: secretHandle(request.name) }, isError: false };
  },
};
